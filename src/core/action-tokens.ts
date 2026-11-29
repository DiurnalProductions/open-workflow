import type { WorkflowDocument, WorkflowStage } from "./types";

export type ActionDecisionType = "approved" | "rejected" | "changes_requested";

export interface SignedActionTokenPayload {
  tenantId: string;
  documentId: string;
  actorUid: string;
  stageId: string;
  branchStageId?: string;
  allowedDecisions: ActionDecisionType[];
  exp: number;
  nonce: string;
}

export interface ApprovalCardPayloads {
  emailHtml: string;
  teamsAdaptiveCard: Record<string, unknown>;
  slackBlocks: Record<string, unknown>;
  webhookPayload: Record<string, unknown>;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 =
    typeof btoa === "function"
      ? btoa(binary)
      : Buffer.from(bytes).toString("base64");
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(b64u: string): Uint8Array {
  const padded = b64u.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64u.length + 3) % 4);
  if (typeof atob === "function") {
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(padded, "base64"));
}

async function hmacSha256(secret: string, message: string): Promise<Uint8Array> {
  const keyBytes = new TextEncoder().encode(secret);
  const msgBytes = new TextEncoder().encode(message);

  if (typeof globalThis !== "undefined" && globalThis.crypto?.subtle) {
    const key = await globalThis.crypto.subtle.importKey(
      "raw",
      keyBytes,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const sig = await globalThis.crypto.subtle.sign("HMAC", key, msgBytes);
    return new Uint8Array(sig);
  }

  const nodeCrypto = await import("node:crypto");
  return new Uint8Array(nodeCrypto.createHmac("sha256", keyBytes).update(msgBytes).digest());
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export async function createSignedActionToken(
  payload: SignedActionTokenPayload,
  secret: string
): Promise<string> {
  if (!secret || secret.length < 8) {
    throw new Error("Signing secret must be at least 8 characters");
  }
  const encodedPayload = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const sigBytes = await hmacSha256(secret, encodedPayload);
  return `${encodedPayload}.${bytesToBase64Url(sigBytes)}`;
}

export async function verifySignedActionToken(
  token: string,
  secret: string,
  nowMs: number = Date.now()
): Promise<SignedActionTokenPayload> {
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error("Malformed signed action token");
  }
  const [encodedPayload, encodedSig] = parts;
  const expectedSig = await hmacSha256(secret, encodedPayload);
  const actualSig = base64UrlToBytes(encodedSig);
  if (!constantTimeEqual(expectedSig, actualSig)) {
    throw new Error("Invalid action token signature");
  }

  const jsonStr = new TextDecoder().decode(base64UrlToBytes(encodedPayload));
  const payload = JSON.parse(jsonStr) as SignedActionTokenPayload;
  if (typeof payload.exp !== "number" || nowMs > payload.exp) {
    throw new Error("Action token has expired");
  }
  return payload;
}

function escapeHtmlAttr(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function buildApprovalCardPayloads(input: {
  doc: WorkflowDocument;
  stage: WorkflowStage;
  approveUrl: string;
  rejectUrl: string;
  viewUrl: string;
  summary?: string;
}): ApprovalCardPayloads {
  const { doc, stage, approveUrl, rejectUrl, viewUrl } = input;
  const summaryText =
    input.summary ||
    `${doc.identifier}: ${doc.title} is awaiting action in "${stage.name}" (v${doc.versionNumber}).`;

  const emailHtml = `
<div style="font-family:system-ui,-apple-system,sans-serif;max-width:600px;border:1px solid #cbd5e1;border-radius:12px;padding:20px;color:#0f172a">
  <div style="font-size:12px;font-weight:700;text-transform:uppercase;color:#0284c7">Open Workflow Action Request</div>
  <h2 style="margin:6px 0 8px;font-size:20px">${escapeHtmlAttr(doc.identifier)}: ${escapeHtmlAttr(doc.title)}</h2>
  <p style="margin:0 0 14px;font-size:14px;line-height:1.5">${escapeHtmlAttr(summaryText)}</p>
  <div style="display:flex;gap:10px;flex-wrap:wrap">
    <a href="${escapeHtmlAttr(approveUrl)}" style="background:#15803d;color:#ffffff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:700;font-size:13px">Approve &amp; Advance</a>
    <a href="${escapeHtmlAttr(rejectUrl)}" style="background:#b91c1c;color:#ffffff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:700;font-size:13px">Disapprove &amp; Return</a>
    <a href="${escapeHtmlAttr(viewUrl)}" style="border:1px solid #cbd5e1;color:#0f172a;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:600;font-size:13px">Inspect Full Diffs</a>
  </div>
</div>`.trim();

  const teamsAdaptiveCard = {
    type: "AdaptiveCard",
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
    version: "1.5",
    body: [
      { type: "TextBlock", text: `${doc.identifier}: ${doc.title}`, weight: "Bolder", size: "Medium" },
      { type: "TextBlock", text: summaryText, wrap: true },
      {
        type: "FactSet",
        facts: [
          { title: "Stage", value: stage.name },
          { title: "Version", value: `v${doc.versionNumber}` },
          { title: "Status", value: doc.status },
        ],
      },
    ],
    actions: [
      { type: "Action.OpenUrl", title: "Approve & Advance", url: approveUrl },
      { type: "Action.OpenUrl", title: "Disapprove & Return", url: rejectUrl },
      { type: "Action.OpenUrl", title: "Open Workspace", url: viewUrl },
    ],
  };

  const slackBlocks = {
    blocks: [
      {
        type: "header",
        text: { type: "plain_text", text: `${doc.identifier}: ${doc.title}` },
      },
      {
        type: "section",
        text: { type: "mrkdwn", text: `*Stage:* ${stage.name} (v${doc.versionNumber})\n${summaryText}` },
      },
      {
        type: "actions",
        elements: [
          { type: "button", style: "primary", text: { type: "plain_text", text: "Approve" }, url: approveUrl },
          { type: "button", style: "danger", text: { type: "plain_text", text: "Disapprove" }, url: rejectUrl },
          { type: "button", text: { type: "plain_text", text: "Inspect Diffs" }, url: viewUrl },
        ],
      },
    ],
  };

  const webhookPayload = {
    event: "open_workflow.approval_requested",
    documentId: doc.id,
    identifier: doc.identifier,
    title: doc.title,
    stageId: stage.id,
    stageName: stage.name,
    versionNumber: doc.versionNumber,
    approveUrl,
    rejectUrl,
    viewUrl,
  };

  return {
    emailHtml,
    teamsAdaptiveCard,
    slackBlocks,
    webhookPayload,
  };
}
