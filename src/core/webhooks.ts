import type {
  WebhookDeliveryRecord,
  WebhookEventType,
  WebhookSubscription,
} from "./types";

export interface OutboundWebhookEvent {
  id: string;
  tenantId: string;
  type: WebhookEventType;
  occurredAt: string;
  documentId?: string;
  identifier?: string;
  title?: string;
  summary: string;
  actorUid?: string;
  data?: Record<string, unknown>;
}

async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const keyBytes = new TextEncoder().encode(secret);
  const msgBytes = new TextEncoder().encode(payload);

  if (typeof globalThis !== "undefined" && globalThis.crypto?.subtle) {
    const key = await globalThis.crypto.subtle.importKey(
      "raw",
      keyBytes,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const sig = await globalThis.crypto.subtle.sign("HMAC", key, msgBytes);
    return Array.from(new Uint8Array(sig))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }

  const nodeCrypto = await import("node:crypto");
  return nodeCrypto.createHmac("sha256", keyBytes).update(msgBytes).digest("hex");
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function signWebhookPayload(
  payloadJson: string,
  secret: string,
  timestampSec: number = Math.floor(Date.now() / 1000)
): Promise<string> {
  const signedContent = `${timestampSec}.${payloadJson}`;
  const sigHex = await hmacSha256Hex(secret, signedContent);
  return `t=${timestampSec},v1=${sigHex}`;
}

export async function verifyWebhookSignature(
  payloadJson: string,
  header: string,
  secret: string,
  options?: { nowSec?: number; toleranceSec?: number }
): Promise<boolean> {
  if (!header || !secret) return false;
  const parts = header.split(",").map((p) => p.trim());
  const tsPart = parts.find((p) => p.startsWith("t="));
  const sigPart = parts.find((p) => p.startsWith("v1="));
  if (!tsPart || !sigPart) return false;

  const ts = Number(tsPart.slice(2));
  if (!Number.isFinite(ts)) return false;

  const nowSec = options?.nowSec ?? Math.floor(Date.now() / 1000);
  const toleranceSec = options?.toleranceSec ?? 300;
  if (Math.abs(nowSec - ts) > toleranceSec) return false;

  const expectedHex = await hmacSha256Hex(secret, `${ts}.${payloadJson}`);
  const actualHex = sigPart.slice(3).toLowerCase();
  return constantTimeEqualHex(expectedHex.toLowerCase(), actualHex);
}

export function formatWebhookBodyForTarget(
  event: OutboundWebhookEvent,
  format: WebhookSubscription["format"] = "json"
): Record<string, unknown> {
  if (format === "slack") {
    return {
      text: `[${event.type}] ${event.identifier ? `${event.identifier}: ` : ""}${event.summary}`,
      blocks: [
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text: `*${event.type}* · *${event.identifier || event.documentId || event.tenantId}*\n${event.summary}`,
          },
        },
        ...(event.title
          ? [
              {
                type: "context",
                elements: [
                  {
                    type: "mrkdwn",
                    text: `Item: ${event.title} · Time: ${event.occurredAt}`,
                  },
                ],
              },
            ]
          : []),
      ],
    };
  }

  if (format === "teams") {
    return {
      type: "message",
      attachments: [
        {
          contentType: "application/vnd.microsoft.card.adaptive",
          content: {
            $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
            type: "AdaptiveCard",
            version: "1.4",
            body: [
              {
                type: "TextBlock",
                text: `${event.type.toUpperCase()} — ${event.identifier || event.tenantId}`,
                weight: "Bolder",
                size: "Medium",
              },
              {
                type: "TextBlock",
                text: event.title ? `${event.title}: ${event.summary}` : event.summary,
                wrap: true,
              },
            ],
          },
        },
      ],
    };
  }

  if (format === "discord") {
    return {
      content: `**[${event.type}]** ${event.identifier ? `\`${event.identifier}\` ` : ""}${event.summary}`,
      embeds: [
        {
          title: event.title || event.identifier || event.type,
          description: event.summary,
          timestamp: event.occurredAt,
        },
      ],
    };
  }

  return event as unknown as Record<string, unknown>;
}

export class WebhookDispatcher {
  async dispatch(
    subscriptions: WebhookSubscription[],
    event: OutboundWebhookEvent,
    options?: { fetchImpl?: typeof fetch; maxRetries?: number; retryDelayMs?: number }
  ): Promise<WebhookDeliveryRecord[]> {
    const fetchImpl = options?.fetchImpl ?? fetch;
    const maxRetries = Math.max(0, options?.maxRetries ?? 2);
    const retryDelayMs = Math.max(0, options?.retryDelayMs ?? 10);
    const matching = subscriptions.filter(
      (s) => s.enabled && (s.events.includes("*") || s.events.includes(event.type))
    );

    const records: WebhookDeliveryRecord[] = [];

    for (const sub of matching) {
      const payloadJson = JSON.stringify(formatWebhookBodyForTarget(event, sub.format ?? "json"));
      const sigHeader = await signWebhookPayload(payloadJson, sub.secret);

      let attempts = 0;
      let httpStatus: number | undefined;
      let delivered = false;
      let lastError: string | undefined;

      while (attempts <= maxRetries) {
        attempts += 1;
        try {
          const resp = await fetchImpl(sub.url, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-OpenWorkflow-Event": event.type,
              "X-OpenWorkflow-Delivery": event.id,
              "X-OpenWorkflow-Signature": sigHeader,
            },
            body: payloadJson,
          });
          httpStatus = resp.status;
          if (resp.ok) {
            delivered = true;
            break;
          }
          lastError = `HTTP ${resp.status}`;
          if (resp.status < 500) {
            break;
          }
        } catch (err) {
          lastError = err instanceof Error ? err.message : "Network error";
        }

        if (attempts <= maxRetries && retryDelayMs > 0) {
          await new Promise((r) => setTimeout(r, retryDelayMs * attempts));
        }
      }

      records.push({
        id: `whd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        subscriptionId: sub.id,
        eventType: event.type,
        status: delivered ? "delivered" : "failed",
        attempts,
        httpStatus,
        error: delivered ? undefined : lastError,
        deliveredAt: new Date().toISOString(),
      });
    }

    return records;
  }
}

export function parseSlackInteractionCallback(rawPayload: string): {
  token: string;
  decision: "approved" | "rejected" | "changes_requested";
  note: string;
} {
  const decoded = rawPayload.startsWith("payload=")
    ? decodeURIComponent(rawPayload.slice("payload=".length).replace(/\+/g, " "))
    : rawPayload;
  const parsed = JSON.parse(decoded) as {
    actions?: Array<{ value?: string }>;
    user?: { username?: string; name?: string };
  };
  const valRaw = parsed.actions?.[0]?.value;
  if (!valRaw) {
    throw new Error("Missing Slack action value");
  }
  const value = JSON.parse(valRaw) as {
    token?: string;
    decision?: "approved" | "rejected" | "changes_requested";
    note?: string;
  };
  if (!value.token || !value.decision) {
    throw new Error("Slack action value missing token or decision");
  }
  const actor = parsed.user?.username || parsed.user?.name || "Slack Reviewer";
  return {
    token: value.token,
    decision: value.decision,
    note: value.note || `${value.decision} via Slack by ${actor}`,
  };
}

export function parseTeamsCardCallback(body: Record<string, unknown>): {
  token: string;
  decision: "approved" | "rejected" | "changes_requested";
  note: string;
} {
  const data = (body.data && typeof body.data === "object"
    ? body.data
    : body) as Record<string, unknown>;
  const token = String(data.token || "");
  const decision = String(data.decision || "") as
    | "approved"
    | "rejected"
    | "changes_requested";
  if (!token || !["approved", "rejected", "changes_requested"].includes(decision)) {
    throw new Error("Teams callback missing valid token or decision");
  }
  return {
    token,
    decision,
    note: data.note ? String(data.note) : `${decision} via Microsoft Teams`,
  };
}
