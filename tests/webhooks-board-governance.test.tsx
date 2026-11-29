import React, { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { GeminiGenUIProvider } from "../src/a2ui/genui-provider";
import { OPEN_WORKFLOW_CATALOG_ID } from "../src/a2ui/schemas";
import { InMemoryWorkflowAdapter } from "../src/adapters/memory-adapter";
import { exportToPdf } from "../src/core/exporters";
import type { TenantWorkspaceState } from "../src/core/types";
import {
  WebhookDispatcher,
  formatWebhookBodyForTarget,
  parseSlackInteractionCallback,
  parseTeamsCardCallback,
  signWebhookPayload,
  verifyWebhookSignature,
} from "../src/core/webhooks";
import { WorkflowEngine } from "../src/core/workflow-engine";
import { createCongressionalDemoSeed } from "../src/presets/congressional-demo";
import { OpenWorkflowStudio } from "../src/react/OpenWorkflowStudio";

describe("SharePoint parity: webhooks, cron SLA/retention, links, watermarking, Kanban board & GeminiGenUI", () => {
  it("signs & verifies HMAC webhooks, retries transient failures, and parses Slack/Teams callbacks", async () => {
    const body = JSON.stringify({ hello: "world" });
    const header = await signWebhookPayload(body, "super-secret-key", 1700000000);
    expect(
      await verifyWebhookSignature(body, header, "super-secret-key", { nowSec: 1700000050 })
    ).toBe(true);
    expect(
      await verifyWebhookSignature(body, header, "wrong-secret", { nowSec: 1700000050 })
    ).toBe(false);
    expect(
      await verifyWebhookSignature(body, header, "super-secret-key", {
        nowSec: 1700001000,
        toleranceSec: 300,
      })
    ).toBe(false);

    let callCount = 0;
    const seenBodies: unknown[] = [];
    const mockFetch: typeof fetch = async (_url, init) => {
      callCount += 1;
      seenBodies.push(JSON.parse(String(init?.body)));
      if (callCount === 1) {
        return new Response("Server Error", { status: 500 });
      }
      return new Response("ok", { status: 200 });
    };

    const dispatcher = new WebhookDispatcher();
    const deliveries = await dispatcher.dispatch(
      [
        {
          id: "wh-1",
          url: "https://hooks.slack.com/services/test",
          secret: "whsec_123456",
          events: ["sla.escalated"],
          enabled: true,
          format: "slack",
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      {
        id: "evt-1",
        tenantId: "t1",
        type: "sla.escalated",
        occurredAt: "2026-11-29T12:00:00.000Z",
        identifier: "H.R. 100",
        summary: "Stage escalated",
      },
      { fetchImpl: mockFetch, maxRetries: 2, retryDelayMs: 0 }
    );

    expect(deliveries).toHaveLength(1);
    expect(deliveries[0].status).toBe("delivered");
    expect(deliveries[0].attempts).toBe(2);
    expect((seenBodies[1] as { blocks?: unknown[] }).blocks?.length).toBeGreaterThan(0);

    const teamsPayload = formatWebhookBodyForTarget(
      {
        id: "evt-2",
        tenantId: "t1",
        type: "release.published",
        occurredAt: "2026-11-29T12:00:00.000Z",
        summary: "Published",
      },
      "teams"
    );
    expect(teamsPayload.type).toBe("message");

    const slackParsed = parseSlackInteractionCallback(
      `payload=${encodeURIComponent(
        JSON.stringify({
          user: { username: "kyle" },
          actions: [{ value: JSON.stringify({ token: "tok.abc", decision: "approved" }) }],
        })
      )}`
    );
    expect(slackParsed.token).toBe("tok.abc");
    expect(slackParsed.decision).toBe("approved");

    const teamsParsed = parseTeamsCardCallback({
      data: { token: "tok.xyz", decision: "rejected", note: "Needs fix" },
    });
    expect(teamsParsed.decision).toBe("rejected");
    expect(teamsParsed.note).toBe("Needs fix");
  });

  it("runs scheduled SLA & retention maintenance (respecting Legal Hold), links docs, bulk archives, and exports watermarked PDF & SIEM", async () => {
    const adapter = new InMemoryWorkflowAdapter();
    const engine = new WorkflowEngine(adapter);
    const seed = createCongressionalDemoSeed({
      tenantId: "gov-ops",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    await engine.seedWorkspace(seed);

    await engine.updateTenantSettings({
      tenantId: "gov-ops",
      actorUid: "admin-chief-clerk",
      patch: {
        retentionPolicy: {
          enabled: true,
          archiveAfterDays: 30,
          respectLegalHold: true,
        },
        webhooks: [
          {
            id: "wh-siem",
            url: "https://example.org/webhook",
            secret: "whsec_abcdef",
            events: ["*"],
            enabled: true,
            format: "json",
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        ],
      },
    });

    const docs = await adapter.listDocuments("gov-ops");
    const docA = docs[0];
    const docB = await engine.createDocument({
      tenantId: "gov-ops",
      actorUid: "admin-chief-clerk",
      title: "Amendment Rider A",
      identifier: "AMDT-1",
      workflowId: docA.workflowId,
    });

    const linkedDoc = await engine.addDocumentLink({
      tenantId: "gov-ops",
      documentId: docB.id,
      actorUid: "admin-chief-clerk",
      targetDocumentId: docA.id,
      relation: "amends",
    });
    expect(linkedDoc.links).toHaveLength(1);
    expect(linkedDoc.links?.[0].targetDocumentId).toBe(docA.id);

    const oldCompleted = {
      ...linkedDoc,
      status: "completed" as const,
      updatedAt: "2025-01-01T00:00:00.000Z",
    };
    await adapter.saveDocument("gov-ops", oldCompleted);

    const heldCompleted = {
      ...docA,
      status: "completed" as const,
      updatedAt: "2025-01-01T00:00:00.000Z",
      legalHold: {
        active: true,
        reason: "Preservation notice",
        setByUid: "admin-chief-clerk",
        setByName: "Clerk",
        setAt: "2026-01-01T00:00:00.000Z",
      },
    };
    await adapter.saveDocument("gov-ops", heldCompleted);

    const dispatched: string[] = [];
    const mockFetch: typeof fetch = async (_u, init) => {
      dispatched.push(String(init?.body));
      return new Response("ok", { status: 200 });
    };

    const report = await engine.runScheduledMaintenance({
      tenantId: "gov-ops",
      actorUid: "admin-chief-clerk",
      nowIso: "2026-11-29T12:00:00.000Z",
      fetchImpl: mockFetch,
    });

    expect(report.archivedDocumentIds).toContain(docB.id);
    expect(report.skippedLegalHoldIds).toContain(docA.id);
    expect(dispatched.length).toBeGreaterThan(0);

    const bulk = await engine.bulkAdvanceOrAssign({
      tenantId: "gov-ops",
      actorUid: "admin-chief-clerk",
      documentIds: [docA.id, docB.id],
      action: "archive",
    });
    expect(bulk.skipped.some((s) => s.documentId === docA.id)).toBe(true);
    expect(bulk.updatedIds).toContain(docB.id);

    const siemJsonl = await engine.exportSiemAuditLog({
      tenantId: "gov-ops",
      actorUid: "admin-chief-clerk",
      format: "jsonl",
    });
    expect(siemJsonl.recordCount).toBeGreaterThan(0);
    expect(siemJsonl.content.split("\n").length).toBe(siemJsonl.recordCount);

    const pdfRes = await exportToPdf(docA, [], {
      mode: "clean",
      includeHistory: false,
      includeVotes: false,
      includeMetadata: false,
      watermarkText: "CONFIDENTIAL DRAFT",
    });
    expect(pdfRes.bytes.byteLength).toBeGreaterThan(500);
  });

  it("validates GeminiGenUIProvider responses against A2UI catalog and falls back on schema errors", async () => {
    const adapter = new InMemoryWorkflowAdapter();
    const engine = new WorkflowEngine(adapter);
    const seed = createCongressionalDemoSeed({
      tenantId: "gem-test",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    await engine.seedWorkspace(seed);
    const ws = await engine.getTenantWorkspace("gem-test");
    const ctx = {
      document: ws.documents[0],
      workflow: ws.workflows[0],
      member: ws.members[0],
      role: ws.roles[0],
      plugins: ws.installedPlugins,
    };

    const validProvider = new GeminiGenUIProvider({
      apiKey: "fake-key",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        summary: "AI generated review checklist",
                        messages: [
                          {
                            version: "1.0",
                            createSurface: {
                              surfaceId: "genui_ai_test",
                              catalogId: OPEN_WORKFLOW_CATALOG_ID,
                            },
                          },
                          {
                            version: "1.0",
                            updateComponents: {
                              surfaceId: "genui_ai_test",
                              components: [
                                { id: "root", component: "Column", gap: 8, children: ["hdr"] },
                                { id: "hdr", component: "Text", text: "Verified by Gemini", variant: "h2" },
                              ],
                            },
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        ),
    });

    const okRes = await validProvider.generateSurface("Show checklist", ctx);
    expect(okRes.summary).toBe("AI generated review checklist");

    const badProvider = new GeminiGenUIProvider({
      apiKey: "fake-key",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: JSON.stringify({ summary: "Broken", messages: [{ invalid: true }] }) }],
                },
              },
            ],
          }),
          { status: 200 }
        ),
    });
    const fallbackRes = await badProvider.generateSurface("Show diagnostics", ctx);
    expect(fallbackRes.messages.length).toBeGreaterThan(0);
  });

  it("renders Board & Views tab in OpenWorkflowStudio across Kanban, Table bulk selection, and Calendar", async () => {
    const adapter = new InMemoryWorkflowAdapter();
    const engine = new WorkflowEngine(adapter);
    const seed = createCongressionalDemoSeed({
      tenantId: "board-ui",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    await engine.seedWorkspace(seed);

    function Harness() {
      const [ws, setWs] = useState<TenantWorkspaceState>(seed);
      return (
        <OpenWorkflowStudio
          workspace={ws}
          currentUserUid="admin-chief-clerk"
          engine={engine}
          onWorkspaceChange={setWs}
        />
      );
    }

    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "Board & Views" }));
    expect(screen.getByTestId("workspace-board-view")).toBeInTheDocument();
    expect(screen.getByTestId("kanban-columns")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("board-view-table"));
    expect(screen.getByTestId("table-view-container")).toBeInTheDocument();

    const firstCheckbox = screen.getByLabelText(`Select ${seed.documents[0].identifier}`);
    fireEvent.click(firstCheckbox);
    await waitFor(() => {
      expect(screen.getByTestId("bulk-action-bar")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("board-view-calendar"));
    expect(screen.getByTestId("calendar-view-container")).toBeInTheDocument();
  });
});
