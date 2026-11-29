import { existsSync, readFileSync } from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { LocalRuleGenUIProvider, type GenUIContext } from "../a2ui/genui-provider";
import { JsonFileWorkflowAdapter, loadPluginsFromDirectory } from "../adapters/file-adapter";
import { HttpWorkflowAdapter } from "../adapters/http-adapter";
import { InMemoryWorkflowAdapter } from "../adapters/memory-adapter";
import type { WorkflowBackendAdapter } from "../adapters/types";
import {
  buildApprovalCardPayloads,
  createSignedActionToken,
  type ActionDecisionType,
} from "../core/action-tokens";
import {
  parseSlackInteractionCallback,
  parseTeamsCardCallback,
  WebhookDispatcher,
} from "../core/webhooks";
import type { ExternalIdentityClaims } from "../core/identity-sync";
import { PermissionDeniedError } from "../core/permissions";
import type {
  DocumentRevision,
  DocumentSection,
  DocumentTemplate,
  IdentityGroupMapping,
  OpenWorkflowPluginManifest,
  Permission,
  PublicRelease,
  RoleDefinition,
  Tenant,
  TenantDomain,
  TenantMember,
  TenantWorkspaceState,
  WorkflowDefinition,
  WorkflowDocument,
} from "../core/types";
import { WorkflowEngine } from "../core/workflow-engine";
import { BUILTIN_PLUGINS } from "../plugins/builtin";
import { PluginRegistry } from "../plugins/registry";
import {
  createCongressionalDemoSeed,
  runSimulatedPersonaScenario,
  type SimulatedPersonaScenarioId,
} from "../presets/congressional-demo";

export interface OpenWorkflowServerOptions {
  port?: number;
  host?: string;
  backend?: WorkflowBackendAdapter;
  defaultTenantId?: string;
  adminEmail?: string;
  pluginsDir?: string;
  apiToken?: string;
  clientBundlePath?: string;
}

function sendJson(res: ServerResponse, status: number, data: unknown) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function sendHtml(res: ServerResponse, title: string) {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<style>body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;--ow-card-bg:#ffffff;--ow-border:#cbd5e1}</style>
</head>
<body>
<div id="open-workflow-root"></div>
<script src="/assets/client.js"></script>
</body>
</html>`;
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(html);
}

async function readTextBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const text = await readTextBody(req);
  if (!text.trim()) return {};
  return JSON.parse(text) as Record<string, unknown>;
}

export async function createBackendFromEnv(): Promise<WorkflowBackendAdapter> {
  const mode = (process.env.OPEN_WORKFLOW_BACKEND || "file").toLowerCase();
  if (mode === "memory") {
    return new InMemoryWorkflowAdapter();
  }
  if (mode === "http") {
    const baseUrl = process.env.OPEN_WORKFLOW_REMOTE_BACKEND_URL;
    if (!baseUrl) {
      throw new Error("OPEN_WORKFLOW_REMOTE_BACKEND_URL is required when OPEN_WORKFLOW_BACKEND=http");
    }
    return new HttpWorkflowAdapter({
      baseUrl,
      apiToken: process.env.OPEN_WORKFLOW_REMOTE_BACKEND_TOKEN,
    });
  }
  if (mode === "firebase") {
    const appMod = await import("firebase-admin/app");
    const fsMod = await import("firebase-admin/firestore");
    const { FirebaseAdminWorkflowAdapter } = await import("../adapters/firebase-admin-adapter");
    const app =
      appMod.getApps().length > 0
        ? appMod.getApps()[0]
        : appMod.initializeApp({
            projectId: process.env.FIREBASE_PROJECT_ID,
          });
    return new FirebaseAdminWorkflowAdapter(fsMod.getFirestore(app), {
      rootCollection: process.env.OPEN_WORKFLOW_FIRESTORE_COLLECTION || "openWorkflowTenants",
    });
  }
  const dataFile = process.env.OPEN_WORKFLOW_DATA_FILE || "./data/open-workflow.json";
  return new JsonFileWorkflowAdapter(dataFile);
}

export async function startOpenWorkflowServer(options: OpenWorkflowServerOptions = {}) {
  const port = options.port ?? Number(process.env.PORT || 8080);
  const host = options.host ?? (process.env.HOST || "0.0.0.0");
  const defaultTenantId =
    options.defaultTenantId ?? (process.env.OPEN_WORKFLOW_DEFAULT_TENANT || "default-chamber");
  const adminEmail =
    options.adminEmail ?? (process.env.OPEN_WORKFLOW_ADMIN_EMAIL || "admin@localhost");
  const pluginsDir =
    options.pluginsDir ?? (process.env.OPEN_WORKFLOW_PLUGINS_DIR || "./plugins");
  const apiToken = options.apiToken ?? process.env.OPEN_WORKFLOW_API_TOKEN;
  const backend = options.backend ?? (await createBackendFromEnv());
  const engine = new WorkflowEngine(backend);
  const genUI = new LocalRuleGenUIProvider();

  const existing = await backend.getTenant(defaultTenantId);
  if (!existing) {
    const seed = createCongressionalDemoSeed({
      tenantId: defaultTenantId,
      tenantName: process.env.OPEN_WORKFLOW_TENANT_NAME || "Self-Hosted Open Workflow",
      tenantSlug: defaultTenantId,
      adminEmail,
      adminUid: "admin-chief-clerk",
      adminName: "Chief Clerk (Admin)",
    });
    await engine.seedWorkspace(seed);
  }

  const diskPlugins = loadPluginsFromDirectory(pluginsDir);
  for (const manifest of diskPlugins) {
    await engine.installPlugin({
      tenantId: defaultTenantId,
      actorUid: "admin-chief-clerk",
      manifest,
    });
  }

  const knownTenants = new Set<string>([defaultTenantId]);
  const clientBundlePath =
    options.clientBundlePath ||
    (existsSync(path.resolve(process.cwd(), "dist/server/client.global.js"))
      ? path.resolve(process.cwd(), "dist/server/client.global.js")
      : path.resolve(process.cwd(), "dist/server/client.js"));

  const resolveUserUid = (workspace: TenantWorkspaceState, req: IncomingMessage): string => {
    const hdrUid = String(req.headers["x-user-uid"] || "").trim();
    if (hdrUid && workspace.members.some((m) => m.uid === hdrUid)) {
      return hdrUid;
    }
    const hdrEmail = String(req.headers["x-user-email"] || "").trim().toLowerCase();
    if (hdrEmail) {
      const match = workspace.members.find((m) => m.email.toLowerCase() === hdrEmail);
      if (match) return match.uid;
    }
    return "admin-chief-clerk";
  };

  const checkApiAuth = (req: IncomingMessage): boolean => {
    if (!apiToken) return true;
    const authHdr = String(req.headers.authorization || "");
    return authHdr === `Bearer ${apiToken}`;
  };

  const listAllTenants = async (): Promise<Tenant[]> => {
    const items: Tenant[] = [];
    for (const id of knownTenants) {
      const t = await backend.getTenant(id);
      if (t) items.push(t);
    }
    return items;
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = url.pathname;
    const method = (req.method || "GET").toUpperCase();

    try {
      if (pathname === "/health") {
        sendJson(res, 200, { ok: true, backend: process.env.OPEN_WORKFLOW_BACKEND || "file" });
        return;
      }

      if (pathname === "/assets/client.js") {
        if (!existsSync(clientBundlePath)) {
          res.writeHead(404);
          res.end("Client bundle not built");
          return;
        }
        const js = readFileSync(clientBundlePath, "utf8");
        res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
        res.end(js);
        return;
      }

      if (pathname === "/" || pathname === "/index.html") {
        sendHtml(res, "Open Workflow Studio");
        return;
      }

      if (pathname === "/public") {
        sendHtml(res, "Open Workflow Public Portal");
        return;
      }

      if (pathname === "/api/plugins" && method === "GET") {
        sendJson(res, 200, { builtin: BUILTIN_PLUGINS, filesystem: diskPlugins });
        return;
      }

      if (pathname === "/api/public" && method === "GET") {
        const tenantId = url.searchParams.get("tenant") || defaultTenantId;
        const portal = await engine.getPublicPortalData(tenantId);
        sendJson(res, 200, portal);
        return;
      }

      if (pathname === "/api/genui" && method === "POST") {
        const body = await readJsonBody(req);
        const prompt = String(body.prompt || "");
        const context = body.context as GenUIContext;
        if (!prompt || !context?.document || !context?.workflow || !context?.member || !context?.role) {
          sendJson(res, 400, { error: "prompt and context are required" });
          return;
        }
        const result = await genUI.generateSurface(prompt, context);
        sendJson(res, 200, result);
        return;
      }

      if (pathname === "/api/state" && method === "GET") {
        if (!checkApiAuth(req)) {
          sendJson(res, 401, { error: "Unauthorized" });
          return;
        }
        const tenantId = url.searchParams.get("tenantId") || defaultTenantId;
        knownTenants.add(tenantId);
        const workspace = await engine.getTenantWorkspace(tenantId);
        const currentUserUid = resolveUserUid(workspace, req);
        sendJson(res, 200, {
          currentUserUid,
          availableTenants: await listAllTenants(),
          workspace,
        });
        return;
      }

      if (pathname === "/api/action" && method === "POST") {
        if (!checkApiAuth(req)) {
          sendJson(res, 401, { error: "Unauthorized" });
          return;
        }
        const raw = await readJsonBody(req);
        const actionName = String(raw.actionName || "");
        const payload = (raw.payload ?? {}) as Record<string, unknown>;

        if (actionName === "create_tenant") {
          const name = String(payload.name || "New Organization");
          const domain = (payload.domain as TenantDomain) || "custom";
          const newId = `tenant-${Date.now().toString(36)}`;
          const seed = createCongressionalDemoSeed({
            tenantId: newId,
            tenantName: name,
            tenantSlug: newId,
            adminEmail,
            adminUid: "admin-chief-clerk",
            adminName: "Chief Clerk (Admin)",
          });
          seed.tenant.domain = domain;
          await engine.seedWorkspace(seed);
          knownTenants.add(newId);
          const workspace = await engine.getTenantWorkspace(newId);
          sendJson(res, 200, {
            currentUserUid: "admin-chief-clerk",
            availableTenants: await listAllTenants(),
            workspace,
          });
          return;
        }

        const tenantId = String(payload.tenantId || defaultTenantId);
        knownTenants.add(tenantId);
        const currentWs = await engine.getTenantWorkspace(tenantId);
        const actorUid = String(payload.actorUid || resolveUserUid(currentWs, req));

        switch (actionName) {
          case "create_document":
            await engine.createDocument({
              tenantId,
              actorUid,
              title: String(payload.title || "Untitled Document"),
              identifier: payload.identifier ? String(payload.identifier) : undefined,
              templateId: payload.templateId ? String(payload.templateId) : undefined,
            });
            break;
          case "update_document":
            await engine.updateDocument({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
              title: payload.title ? String(payload.title) : undefined,
              sections: payload.sections as DocumentSection[] | undefined,
              metadata: payload.metadata as Record<string, unknown> | undefined,
              summary: payload.summary ? String(payload.summary) : undefined,
              expectedVersion:
                payload.expectedVersion !== undefined ? Number(payload.expectedVersion) : undefined,
              expectedSectionVersions: payload.expectedSectionVersions as
                | Record<string, number>
                | undefined,
            });
            break;
          case "update_section":
            await engine.updateSection({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
              sectionId: String(payload.sectionId),
              heading: payload.heading ? String(payload.heading) : undefined,
              body: String(payload.body ?? ""),
              expectedSectionVersion:
                payload.expectedSectionVersion !== undefined
                  ? Number(payload.expectedSectionVersion)
                  : undefined,
              summary: payload.summary ? String(payload.summary) : undefined,
            });
            break;
          case "import_document": {
            const b64 = String(payload.fileBase64 || "");
            const bytes = new Uint8Array(Buffer.from(b64, "base64"));
            await engine.importDocument({
              tenantId,
              actorUid,
              bytes,
              filename: String(payload.filename || "imported.docx"),
              workflowId: payload.workflowId ? String(payload.workflowId) : undefined,
              templateId: payload.templateId ? String(payload.templateId) : undefined,
              identifier: payload.identifier ? String(payload.identifier) : undefined,
              documentType: payload.documentType ? String(payload.documentType) : undefined,
              importTrackedChangesAsRedlines: payload.importTrackedChangesAsRedlines !== false,
            });
            break;
          }
          case "propose_amendment":
            await engine.proposeAmendment({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
              sectionId: String(payload.sectionId),
              proposedBody: String(payload.proposedBody),
              rationale: String(payload.rationale || "Counsel amendment"),
              parentAmendmentId: payload.parentAmendmentId
                ? String(payload.parentAmendmentId)
                : undefined,
            });
            break;
          case "resolve_amendment":
            await engine.resolveAmendment({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
              amendmentId: String(payload.amendmentId),
              decision: payload.decision as "accepted" | "rejected",
            });
            break;
          case "add_comment":
            await engine.addComment({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
              body: String(payload.body),
              visibility: (payload.visibility as "internal" | "public") || "internal",
            });
            break;
          case "submit_document":
            await engine.submitDocument({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
              note: payload.note ? String(payload.note) : undefined,
            });
            break;
          case "record_decision":
            await engine.recordDecision({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
              decision: payload.decision as "approved" | "rejected" | "changes_requested",
              note: String(payload.note || "Stage decision"),
              branchStageId: payload.branchStageId ? String(payload.branchStageId) : undefined,
              attestationStatement: payload.attestationStatement
                ? String(payload.attestationStatement)
                : undefined,
            });
            break;
          case "evaluate_sla":
            await engine.evaluateSlaEscalations({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
              nowIso: payload.nowIso ? String(payload.nowIso) : undefined,
            });
            break;
          case "set_legal_hold":
            await engine.setLegalHold({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
              active: Boolean(payload.active),
              reason: String(payload.reason || "Administrative legal hold"),
            });
            break;
          case "open_vote":
            await engine.openVoteSession({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
              question: String(payload.question),
            });
            break;
          case "cast_vote":
            await engine.castVote({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
              voteSessionId: String(payload.voteSessionId),
              choice: payload.choice as "yea" | "nay" | "abstain",
            });
            break;
          case "close_vote":
            await engine.closeVoteSession({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
              voteSessionId: String(payload.voteSessionId),
            });
            break;
          case "clerk_override":
            await engine.clerkOverrideStage({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
              targetStageId: String(payload.targetStageId),
              reason: String(payload.reason || "Clerk override"),
            });
            break;
          case "restore_revision":
            await engine.restoreRevision({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
              versionNumber: Number(payload.versionNumber),
            });
            break;
          case "publish_clean":
            await engine.publishCleanDocument({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
            });
            break;
          case "unpublish_clean":
            await engine.unpublishDocument({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
            });
            break;
          case "save_workflow":
            await engine.saveWorkflow({
              tenantId,
              actorUid,
              workflow: payload.workflow as WorkflowDefinition,
            });
            break;
          case "assign_document_workflow":
            await engine.assignDocumentWorkflow({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
              workflowId: String(payload.workflowId),
              targetStageId: payload.targetStageId ? String(payload.targetStageId) : undefined,
              reason: payload.reason ? String(payload.reason) : undefined,
            });
            break;
          case "upload_artifact": {
            const bytes = new Uint8Array(Buffer.from(String(payload.fileBase64 || ""), "base64"));
            await engine.uploadArtifact({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
              filename: String(payload.filename || "artifact.bin"),
              path: payload.path ? String(payload.path) : undefined,
              mimeType: payload.mimeType ? String(payload.mimeType) : undefined,
              bytes,
              tags: Array.isArray(payload.tags) ? payload.tags.map(String) : undefined,
            });
            break;
          }
          case "upload_file_bundle": {
            const rawFiles = Array.isArray(payload.files)
              ? (payload.files as Array<{ path: string; fileBase64: string; mimeType?: string }>)
              : [];
            await engine.uploadFileBundle({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
              bundleFilename: payload.bundleFilename ? String(payload.bundleFilename) : undefined,
              files: rawFiles.map((f) => ({
                path: f.path,
                mimeType: f.mimeType,
                bytes: new Uint8Array(Buffer.from(f.fileBase64 || "", "base64")),
              })),
              tags: Array.isArray(payload.tags) ? payload.tags.map(String) : undefined,
            });
            break;
          }
          case "remove_artifact":
            await engine.removeArtifact({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
              artifactId: String(payload.artifactId),
            });
            break;
          case "update_commerce":
            await engine.updateCommerceConfig({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
              commerce: (payload.commerce ?? {}) as Record<string, unknown>,
            });
            break;
          case "add_document_link":
            await engine.addDocumentLink({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
              targetDocumentId: String(payload.targetDocumentId),
              relation: (payload.relation as "amends" | "depends_on" | "supersedes" | "bundled_with" | "related") || "related",
              label: payload.label ? String(payload.label) : undefined,
            });
            break;
          case "remove_document_link":
            await engine.removeDocumentLink({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
              linkId: String(payload.linkId),
            });
            break;
          case "bulk_action":
            await engine.bulkAdvanceOrAssign({
              tenantId,
              actorUid,
              documentIds: Array.isArray(payload.documentIds)
                ? payload.documentIds.map(String)
                : [],
              action: payload.action === "archive" ? "archive" : "assign_workflow",
              workflowId: payload.workflowId ? String(payload.workflowId) : undefined,
              reason: payload.reason ? String(payload.reason) : undefined,
            });
            break;
          case "run_scheduled_maintenance":
            await engine.runScheduledMaintenance({
              tenantId,
              actorUid,
              nowIso: payload.nowIso ? String(payload.nowIso) : undefined,
              webhookDispatcher: new WebhookDispatcher(),
            });
            break;
          case "save_template":
            await engine.saveDocumentTemplate({
              tenantId,
              actorUid,
              template: payload.template as DocumentTemplate,
            });
            break;
          case "save_role":
            await engine.saveRole({
              tenantId,
              actorUid,
              role: payload.role as RoleDefinition,
            });
            break;
          case "upsert_member":
            await engine.upsertMember({
              tenantId,
              actorUid,
              member: payload.member as TenantMember,
            });
            break;
          case "update_member_permissions":
            await engine.updateMemberPermissions({
              tenantId,
              actorUid,
              targetUid: String(payload.targetUid),
              roleId: payload.roleId ? String(payload.roleId) : undefined,
              grant: payload.grant as Permission[] | undefined,
              revoke: payload.revoke as Permission[] | undefined,
            });
            break;
          case "update_tenant_settings":
            await engine.updateTenantSettings({
              tenantId,
              actorUid,
              patch: payload.patch as Partial<Tenant>,
            });
            break;
          case "sync_identity_groups":
            await engine.updateTenantSettings({
              tenantId,
              actorUid,
              patch: {
                identityGroupMappings: payload.mappings as IdentityGroupMapping[],
              },
            });
            break;
          case "install_plugin": {
            const manifest = payload.manifestUrl
              ? await PluginRegistry.loadManifestFromUrl(String(payload.manifestUrl))
              : (payload.manifest as OpenWorkflowPluginManifest);
            await engine.installPlugin({ tenantId, actorUid, manifest });
            break;
          }
          case "toggle_plugin":
            await engine.togglePlugin({
              tenantId,
              actorUid,
              pluginId: String(payload.pluginId),
              enabled: Boolean(payload.enabled),
            });
            break;
          case "uninstall_plugin":
            await engine.uninstallPlugin({
              tenantId,
              actorUid,
              pluginId: String(payload.pluginId),
            });
            break;
          case "simulate_persona":
            await runSimulatedPersonaScenario(
              engine,
              tenantId,
              String(payload.documentId),
              payload.scenarioId as SimulatedPersonaScenarioId
            );
            break;
          default:
            sendJson(res, 400, { error: `Unsupported action: ${actionName}` });
            return;
        }

        const updatedWs = await engine.getTenantWorkspace(tenantId);
        sendJson(res, 200, {
          currentUserUid: resolveUserUid(updatedWs, req),
          availableTenants: await listAllTenants(),
          workspace: updatedWs,
        });
        return;
      }

      if (pathname === "/api/identity/sync" && method === "POST") {
        if (!checkApiAuth(req)) {
          sendJson(res, 401, { error: "Unauthorized" });
          return;
        }
        const body = await readJsonBody(req);
        const tenantId = String(body.tenantId || defaultTenantId);
        const ws = await engine.getTenantWorkspace(tenantId);
        const actorUid = String(body.actorUid || resolveUserUid(ws, req));
        const result = await engine.syncExternalIdentityMember({
          tenantId,
          actorUid,
          claims: body.claims as ExternalIdentityClaims,
          fallbackRoleId: body.fallbackRoleId ? String(body.fallbackRoleId) : undefined,
        });
        sendJson(res, 200, result);
        return;
      }

      const actionSecret =
        options.apiToken ||
        process.env.OPEN_WORKFLOW_ACTION_TOKEN_SECRET ||
        "open-workflow-dev-signing-secret";

      if (pathname === "/api/action-tokens" && method === "POST") {
        if (!checkApiAuth(req)) {
          sendJson(res, 401, { error: "Unauthorized" });
          return;
        }
        const body = await readJsonBody(req);
        const tenantId = String(body.tenantId || defaultTenantId);
        const documentId = String(body.documentId || "");
        const actorUid = String(body.actorUid || "");
        const ttlMinutes = Number(body.ttlMinutes ?? 1440);
        const ws = await engine.getTenantWorkspace(tenantId);
        const doc = ws.documents.find((d) => d.id === documentId);
        if (!doc) {
          sendJson(res, 404, { error: "Document not found" });
          return;
        }
        const wf = ws.workflows.find((w) => w.id === doc.workflowId);
        const stage = wf?.stages.find((s) => s.id === doc.currentStageId);
        if (!stage) {
          sendJson(res, 404, { error: "Stage not found" });
          return;
        }
        const nonce = `nonce-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        const exp = Date.now() + ttlMinutes * 60_000;
        const basePayload = {
          tenantId,
          documentId,
          actorUid,
          stageId: doc.currentStageId,
          branchStageId: body.branchStageId ? String(body.branchStageId) : undefined,
          exp,
          nonce,
        };
        const approveToken = await createSignedActionToken(
          { ...basePayload, allowedDecisions: ["approved"] },
          actionSecret
        );
        const rejectToken = await createSignedActionToken(
          { ...basePayload, allowedDecisions: ["rejected", "changes_requested"] },
          actionSecret
        );
        const origin = String(body.baseUrl || `http://${host}:${port}`);
        const cards = buildApprovalCardPayloads({
          doc,
          stage,
          approveUrl: `${origin}/api/action-tokens/execute?token=${encodeURIComponent(approveToken)}&decision=approved`,
          rejectUrl: `${origin}/api/action-tokens/execute?token=${encodeURIComponent(rejectToken)}&decision=rejected`,
          viewUrl: `${origin}/?tenantId=${encodeURIComponent(tenantId)}&doc=${encodeURIComponent(doc.id)}`,
        });
        sendJson(res, 200, { approveToken, rejectToken, cards });
        return;
      }

      if (pathname === "/api/action-tokens/execute" && method === "POST") {
        const body = await readJsonBody(req);
        const updatedDoc = await engine.executeSignedDecisionToken({
          token: String(body.token || ""),
          secret: actionSecret,
          decision: String(body.decision || "approved") as ActionDecisionType,
          note: String(body.note || "Executed via signed approval card"),
          attestationStatement: body.attestationStatement
            ? String(body.attestationStatement)
            : undefined,
        });
        sendJson(res, 200, { document: updatedDoc });
        return;
      }

      if (pathname === "/api/cron/tick" && method === "POST") {
        if (!checkApiAuth(req)) {
          sendJson(res, 401, { error: "Unauthorized" });
          return;
        }
        const body = await readJsonBody(req);
        const tenantId = String(body.tenantId || defaultTenantId);
        const ws = await engine.getTenantWorkspace(tenantId);
        const actorUid = String(body.actorUid || resolveUserUid(ws, req));
        const report = await engine.runScheduledMaintenance({
          tenantId,
          actorUid,
          nowIso: body.nowIso ? String(body.nowIso) : undefined,
          webhookDispatcher: new WebhookDispatcher(),
        });
        sendJson(res, 200, report);
        return;
      }

      if (pathname === "/api/callbacks/slack" && method === "POST") {
        const raw = await readTextBody(req);
        const parsed = parseSlackInteractionCallback(raw);
        const updatedDoc = await engine.executeSignedDecisionToken({
          token: parsed.token,
          secret: actionSecret,
          decision: parsed.decision,
          note: parsed.note,
        });
        sendJson(res, 200, {
          text: `Recorded ${parsed.decision} for ${updatedDoc.identifier} (${updatedDoc.currentStageId})`,
        });
        return;
      }

      if (pathname === "/api/callbacks/teams" && method === "POST") {
        const body = await readJsonBody(req);
        const parsed = parseTeamsCardCallback(body);
        const updatedDoc = await engine.executeSignedDecisionToken({
          token: parsed.token,
          secret: actionSecret,
          decision: parsed.decision,
          note: parsed.note,
        });
        sendJson(res, 200, {
          type: "message",
          text: `Recorded ${parsed.decision} for ${updatedDoc.identifier} (${updatedDoc.currentStageId})`,
        });
        return;
      }

      if (pathname === "/api/audit/siem" && method === "GET") {
        if (!checkApiAuth(req)) {
          sendJson(res, 401, { error: "Unauthorized" });
          return;
        }
        const tenantId = url.searchParams.get("tenantId") || defaultTenantId;
        const format = url.searchParams.get("format") === "csv" ? "csv" : "jsonl";
        const ws = await engine.getTenantWorkspace(tenantId);
        const actorUid = url.searchParams.get("actorUid") || resolveUserUid(ws, req);
        const exportRes = await engine.exportSiemAuditLog({
          tenantId,
          actorUid,
          format,
        });
        res.writeHead(200, {
          "Content-Type": exportRes.mimeType,
          "Content-Disposition": `attachment; filename="${exportRes.filename}"`,
        });
        res.end(exportRes.content);
        return;
      }

      if (pathname.startsWith("/api/artifacts/") && method === "GET") {
        const parts = pathname.slice("/api/artifacts/".length).split("/").filter(Boolean);
        if (parts.length === 3) {
          const tenantId = decodeURIComponent(parts[0]);
          const documentId = decodeURIComponent(parts[1]);
          const artifactId = decodeURIComponent(parts[2]);
          const result = await engine.getArtifactBytes({ tenantId, documentId, artifactId });
          if (!result) {
            sendJson(res, 404, { error: "Artifact not found" });
            return;
          }
          res.writeHead(200, {
            "Content-Type": result.mimeType,
            "Content-Disposition": `attachment; filename="${result.artifact.filename.replace(/"/g, "")}"`,
            "X-Artifact-SHA256": result.artifact.sha256,
          });
          res.end(Buffer.from(result.bytes));
          return;
        }
      }

      if (pathname.startsWith("/api/storage/")) {
        if (!checkApiAuth(req)) {
          sendJson(res, 401, { error: "Unauthorized" });
          return;
        }
        const sub = pathname.slice("/api/storage".length);
        if (sub === "/tenants" && method === "GET") {
          const uid = url.searchParams.get("uid") || "";
          const email = url.searchParams.get("email") || undefined;
          sendJson(res, 200, await backend.listTenantsForUser(uid, email));
          return;
        }

        const parts = sub.split("/").filter(Boolean);
        if (parts[0] === "tenants" && parts[1]) {
          const tenantId = decodeURIComponent(parts[1]);
          if (parts.length === 2 && method === "GET") {
            const t = await backend.getTenant(tenantId);
            if (!t) {
              sendJson(res, 404, { error: "Not found" });
              return;
            }
            sendJson(res, 200, t);
            return;
          }
          if (parts.length === 2 && method === "PUT") {
            const body = (await readJsonBody(req)) as unknown as Tenant;
            await backend.saveTenant(body);
            knownTenants.add(tenantId);
            sendJson(res, 200, { ok: true });
            return;
          }
          if (parts.length === 3 && parts[2] === "seed" && method === "POST") {
            const body = (await readJsonBody(req)) as unknown as TenantWorkspaceState;
            await engine.seedWorkspace(body);
            knownTenants.add(tenantId);
            sendJson(res, 200, { ok: true });
            return;
          }

          const resource = parts[2];
          const itemId = parts[3] ? decodeURIComponent(parts[3]) : undefined;
          const nested = parts[4];

          if (resource === "documents" && itemId && nested === "revisions") {
            if (method === "GET") {
              sendJson(res, 200, await backend.listRevisions(tenantId, itemId));
              return;
            }
            if (method === "POST") {
              await backend.appendRevision(
                tenantId,
                (await readJsonBody(req)) as unknown as DocumentRevision
              );
              sendJson(res, 201, { ok: true });
              return;
            }
          }

          if (resource === "roles") {
            if (!itemId && method === "GET") return sendJson(res, 200, await backend.listRoles(tenantId));
            if (itemId && method === "PUT") {
              await backend.saveRole(tenantId, (await readJsonBody(req)) as unknown as RoleDefinition);
              return sendJson(res, 200, { ok: true });
            }
            if (itemId && method === "DELETE") {
              await backend.deleteRole(tenantId, itemId);
              return sendJson(res, 200, { ok: true });
            }
          }

          if (resource === "members") {
            if (!itemId && method === "GET") return sendJson(res, 200, await backend.listMembers(tenantId));
            if (itemId && method === "GET") {
              const m = await backend.getMember(tenantId, itemId);
              return m ? sendJson(res, 200, m) : sendJson(res, 404, { error: "Not found" });
            }
            if (itemId && method === "PUT") {
              await backend.saveMember(tenantId, (await readJsonBody(req)) as unknown as TenantMember);
              return sendJson(res, 200, { ok: true });
            }
            if (itemId && method === "DELETE") {
              await backend.deleteMember(tenantId, itemId);
              return sendJson(res, 200, { ok: true });
            }
          }

          if (resource === "workflows") {
            if (!itemId && method === "GET") return sendJson(res, 200, await backend.listWorkflows(tenantId));
            if (itemId && method === "GET") {
              const w = await backend.getWorkflow(tenantId, itemId);
              return w ? sendJson(res, 200, w) : sendJson(res, 404, { error: "Not found" });
            }
            if (itemId && method === "PUT") {
              await backend.saveWorkflow(tenantId, (await readJsonBody(req)) as unknown as WorkflowDefinition);
              return sendJson(res, 200, { ok: true });
            }
            if (itemId && method === "DELETE") {
              await backend.deleteWorkflow(tenantId, itemId);
              return sendJson(res, 200, { ok: true });
            }
          }

          if (resource === "templates") {
            if (!itemId && method === "GET") return sendJson(res, 200, await backend.listTemplates(tenantId));
            if (itemId && method === "GET") {
              const t = await backend.getTemplate(tenantId, itemId);
              return t ? sendJson(res, 200, t) : sendJson(res, 404, { error: "Not found" });
            }
            if (itemId && method === "PUT") {
              await backend.saveTemplate(tenantId, (await readJsonBody(req)) as unknown as DocumentTemplate);
              return sendJson(res, 200, { ok: true });
            }
            if (itemId && method === "DELETE") {
              await backend.deleteTemplate(tenantId, itemId);
              return sendJson(res, 200, { ok: true });
            }
          }

          if (resource === "documents") {
            if (!itemId && method === "GET") return sendJson(res, 200, await backend.listDocuments(tenantId));
            if (itemId && method === "GET") {
              const d = await backend.getDocument(tenantId, itemId);
              return d ? sendJson(res, 200, d) : sendJson(res, 404, { error: "Not found" });
            }
            if (itemId && method === "PUT") {
              await backend.saveDocument(tenantId, (await readJsonBody(req)) as unknown as WorkflowDocument);
              return sendJson(res, 200, { ok: true });
            }
            if (itemId && method === "DELETE") {
              await backend.deleteDocument(tenantId, itemId);
              return sendJson(res, 200, { ok: true });
            }
          }

          if (resource === "public-releases") {
            if (!itemId && method === "GET") return sendJson(res, 200, await backend.listPublicReleases(tenantId));
            if (itemId && method === "GET") {
              const pr = await backend.getPublicRelease(tenantId, itemId);
              return pr ? sendJson(res, 200, pr) : sendJson(res, 404, { error: "Not found" });
            }
            if (itemId && method === "PUT") {
              await backend.savePublicRelease(tenantId, (await readJsonBody(req)) as unknown as PublicRelease);
              return sendJson(res, 200, { ok: true });
            }
            if (itemId && method === "DELETE") {
              await backend.deletePublicRelease(tenantId, itemId);
              return sendJson(res, 200, { ok: true });
            }
          }

          if (resource === "plugins") {
            if (!itemId && method === "GET") return sendJson(res, 200, await backend.listPlugins(tenantId));
            if (itemId && method === "PUT") {
              await backend.savePlugin(
                tenantId,
                (await readJsonBody(req)) as unknown as OpenWorkflowPluginManifest
              );
              return sendJson(res, 200, { ok: true });
            }
            if (itemId && method === "DELETE") {
              await backend.deletePlugin(tenantId, itemId);
              return sendJson(res, 200, { ok: true });
            }
          }
        }
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      if (err instanceof PermissionDeniedError) {
        sendJson(res, 403, { error: err.message });
        return;
      }
      sendJson(res, 400, { error: err instanceof Error ? err.message : "Server error" });
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(port, host, () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : port;

  return {
    server,
    port: actualPort,
    url: `http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${actualPort}`,
    engine,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

const isCliRun =
  typeof process !== "undefined" &&
  !process.env.VITEST &&
  Boolean(process.argv[1]) &&
  process.argv[1].includes("server");

if (isCliRun) {
  startOpenWorkflowServer().then((instance) => {
    process.stdout.write(`Open Workflow server listening on ${instance.url}\n`);
  });
}
