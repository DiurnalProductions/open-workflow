import React, { useEffect, useMemo, useState } from "react";
import type { ActionPayload } from "@a2ui/web_core";
import { LocalRuleGenUIProvider, type GenUIProvider } from "../a2ui/genui-provider";
import { buildRoleAdaptiveSurfaceMessages } from "../a2ui/surface-composer";
import {
  generateWorkflowFromNaturalLanguage,
  refineWorkflowFromNaturalLanguage,
} from "../a2ui/workflow-generator";
import { buildApprovalCardPayloads } from "../core/action-tokens";
import { verifyRevisionChain, type ChainVerificationResult } from "../core/audit-ledger";
import { computeDocumentDiff } from "../core/diff";
import {
  DocumentExporterRegistry,
  createDeclarativeExporter,
} from "../core/exporters";
import {
  ALL_PERMISSIONS,
  canEditAtStage,
  canRedlineAtStage,
  hasPermission,
  resolveEffectivePermissions,
} from "../core/permissions";
import { searchWorkspaceDocuments } from "../core/search";
import type {
  DocumentSection,
  DocumentTemplate,
  ExportFormat,
  IdentityGroupMapping,
  IdentityProviderKind,
  OpenWorkflowPluginManifest,
  Permission,
  RoleDefinition,
  SubmissionCommerceConfig,
  SubmissionKind,
  SubmissionLink,
  Tenant,
  TenantDomain,
  TenantMember,
  TenantWorkspaceState,
  WebhookSubscription,
  WorkflowArtifact,
  WorkflowDefinition,
  WorkflowDocument,
  WorkflowStage,
  WorkflowTransition,
} from "../core/types";
import type { WorkflowEngine } from "../core/workflow-engine";
import { inspectDocumentBlockers } from "../core/workflow-diagnostics";
import { BUILTIN_PLUGINS } from "../plugins/builtin";
import { PluginRegistry } from "../plugins/registry";
import {
  SIMULATED_PERSONA_SCENARIOS,
  runSimulatedPersonaScenario,
  type SimulatedPersonaScenarioId,
} from "../presets/congressional-demo";
import { A2uiSurfaceView } from "./A2uiSurfaceView";
import { ArtifactBundlePanel } from "./ArtifactBundlePanel";
import { WorkspaceBoardView } from "./WorkspaceBoardView";
import {
  PluginWidgetSlot,
  buildCatalogWithPlugins,
  type ReactCodePlugin,
} from "./PluginWidgetSlot";
import { WorkflowGraphCanvas } from "./WorkflowGraphCanvas";

export type StudioActionHandler = (
  actionName: string,
  payload: Record<string, unknown>
) => Promise<TenantWorkspaceState>;

export interface OpenWorkflowStudioProps {
  workspace: TenantWorkspaceState;
  currentUserUid: string;
  availableTenants?: Tenant[];
  engine?: WorkflowEngine;
  onExecuteAction?: StudioActionHandler;
  onWorkspaceChange?: (next: TenantWorkspaceState) => void;
  onSelectTenant?: (tenantId: string) => void | Promise<void>;
  onCreateTenant?: (input: { name: string; domain: TenantDomain }) => void | Promise<void>;
  onConnectPayoutAccount?: () => Promise<void>;
  onDownloadArtifact?: (artifact: WorkflowArtifact) => void;
  genUIProvider?: GenUIProvider;
  publicPortalHref?: string;
  enablePersonaSimulator?: boolean;
  codePlugins?: ReactCodePlugin[];
  availableBuiltinPlugins?: OpenWorkflowPluginManifest[];
}

type StudioTab =
  | "document"
  | "board"
  | "history"
  | "workflow"
  | "templates"
  | "plugins"
  | "permissions"
  | "publish";

function triggerDownload(filename: string, mimeType: string, bytes: Uint8Array) {
  const blob = new Blob([new Uint8Array(bytes)], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

const cardStyle: React.CSSProperties = {
  border: "1px solid var(--ow-border, #cbd5e1)",
  borderRadius: 12,
  padding: 16,
  background: "var(--ow-card-bg, transparent)",
};

const inputStyle: React.CSSProperties = {
  padding: "8px 10px",
  borderRadius: 8,
  border: "1px solid var(--ow-border, #cbd5e1)",
  fontSize: 13,
  background: "transparent",
  color: "inherit",
};

const btnStyle: React.CSSProperties = {
  padding: "7px 12px",
  borderRadius: 8,
  border: "1px solid var(--ow-border, #cbd5e1)",
  background: "transparent",
  fontSize: 13,
  fontWeight: 600,
  cursor: "pointer",
  color: "inherit",
};

const primaryBtnStyle: React.CSSProperties = {
  padding: "8px 14px",
  borderRadius: 8,
  border: "none",
  background: "#0369a1",
  color: "#ffffff",
  fontSize: 13,
  fontWeight: 600,
  cursor: "pointer",
};

export function OpenWorkflowStudio({
  workspace,
  currentUserUid,
  availableTenants,
  engine,
  onExecuteAction,
  onWorkspaceChange,
  onSelectTenant,
  onCreateTenant,
  onConnectPayoutAccount,
  onDownloadArtifact,
  genUIProvider,
  publicPortalHref,
  enablePersonaSimulator = true,
  codePlugins = [],
  availableBuiltinPlugins = BUILTIN_PLUGINS,
}: OpenWorkflowStudioProps) {
  const [activeTab, setActiveTab] = useState<StudioTab>("document");
  const [selectedDocId, setSelectedDocId] = useState<string>(
    workspace.documents[0]?.id ?? ""
  );
  const [actingUid, setActingUid] = useState<string>(currentUserUid);
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [genUiPrompt, setGenUiPrompt] = useState("");
  const [genUiResult, setGenUiResult] = useState<{
    summary: string;
    messages: ReturnType<typeof buildRoleAdaptiveSurfaceMessages>;
  } | null>(null);

  const [showNewDocModal, setShowNewDocModal] = useState(false);
  const [newDocTitle, setNewDocTitle] = useState("");
  const [newDocIdentifier, setNewDocIdentifier] = useState("");
  const [newDocTemplateId, setNewDocTemplateId] = useState(
    workspace.templates[0]?.id ?? ""
  );
  const [newDocSubmissionKind, setNewDocSubmissionKind] = useState<SubmissionKind>("document");

  const [showNewTenantModal, setShowNewTenantModal] = useState(false);
  const [newTenantName, setNewTenantName] = useState("");
  const [newTenantDomain, setNewTenantDomain] = useState<TenantDomain>("government");

  const [draftTitle, setDraftTitle] = useState("");
  const [draftSections, setDraftSections] = useState<DocumentSection[]>([]);
  const [draftMetadataText, setDraftMetadataText] = useState("{}");
  const [commentBody, setCommentBody] = useState("");
  const [commentVisibility, setCommentVisibility] = useState<"internal" | "public">("internal");

  const [diffBaseVersion, setDiffBaseVersion] = useState<number>(1);
  const [diffCompareVersion, setDiffCompareVersion] = useState<number>(2);

  const [exportMode, setExportMode] = useState<"clean" | "redlined">("clean");
  const [exportIncludeHistory, setExportIncludeHistory] = useState(true);

  const [newMemberName, setNewMemberName] = useState("");
  const [newMemberEmail, setNewMemberEmail] = useState("");
  const [newMemberRoleId, setNewMemberRoleId] = useState(workspace.roles[0]?.id ?? "");

  const [newStageName, setNewStageName] = useState("");
  const [newStageKind, setNewStageKind] = useState<WorkflowStage["kind"]>("review");
  const [newTrLabel, setNewTrLabel] = useState("");
  const [newTrFrom, setNewTrFrom] = useState("");
  const [newTrTo, setNewTrTo] = useState("");
  const [newTrTrigger, setNewTrTrigger] = useState<WorkflowTransition["trigger"]>("approve");

  const [newTplName, setNewTplName] = useState("");
  const [newTplPrefix, setNewTplPrefix] = useState("DOC");
  const [newTplSectionHeading, setNewTplSectionHeading] = useState("Section 1. Purpose");
  const [newTplSectionBody, setNewTplSectionBody] = useState("");

  const [pluginUrlInput, setPluginUrlInput] = useState("");
  const [pluginJsonInput, setPluginJsonInput] = useState("");
  const [legalHoldReason, setLegalHoldReason] = useState("Records preservation / litigation hold");
  const [chainVerification, setChainVerification] = useState<ChainVerificationResult | null>(null);
  const [ssoProvider, setSsoProvider] = useState<IdentityProviderKind>("entra_id");
  const [ssoGroupId, setSsoGroupId] = useState("");
  const [ssoGroupName, setSsoGroupName] = useState("");
  const [ssoTargetRoleId, setSsoTargetRoleId] = useState(workspace.roles[0]?.id ?? "");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchStatusFilter, setSearchStatusFilter] = useState<"" | WorkflowDocument["status"]>("");
  const [nlWorkflowPrompt, setNlWorkflowPrompt] = useState("");
  const [selectedWorkflowId, setSelectedWorkflowId] = useState("");
  const [draftWorkflow, setDraftWorkflow] = useState<WorkflowDefinition | null>(null);
  const [draftExplanation, setDraftExplanation] = useState<string[]>([]);
  const [refinePrompt, setRefinePrompt] = useState("");
  const [exportWatermarkText, setExportWatermarkText] = useState("");
  const [linkTargetDocId, setLinkTargetDocId] = useState(workspace.documents[1]?.id ?? "");
  const [linkRelation, setLinkRelation] = useState<SubmissionLink["relation"]>("related");
  const [newWebhookUrl, setNewWebhookUrl] = useState("");
  const [newWebhookFormat, setNewWebhookFormat] = useState<NonNullable<WebhookSubscription["format"]>>("slack");
  const [newWebhookSecret, setNewWebhookSecret] = useState("ow_whsec_demo_secret_12345");
  const [retentionDaysInput, setRetentionDaysInput] = useState(
    String(workspace.tenant.retentionPolicy?.archiveAfterDays ?? 365)
  );

  useEffect(() => {
    setActingUid(currentUserUid);
  }, [currentUserUid]);

  const activeMember = useMemo<TenantMember | undefined>(() => {
    return (
      workspace.members.find((m) => m.uid === actingUid) ??
      workspace.members.find((m) => m.uid === currentUserUid) ??
      workspace.members[0]
    );
  }, [workspace.members, actingUid, currentUserUid]);

  const realMember = useMemo<TenantMember | undefined>(() => {
    return workspace.members.find((m) => m.uid === currentUserUid) ?? activeMember;
  }, [workspace.members, currentUserUid, activeMember]);

  const activeRole = useMemo<RoleDefinition | undefined>(() => {
    return workspace.roles.find((r) => r.id === activeMember?.roleId);
  }, [workspace.roles, activeMember]);

  const realRole = useMemo<RoleDefinition | undefined>(() => {
    return workspace.roles.find((r) => r.id === realMember?.roleId);
  }, [workspace.roles, realMember]);

  const activeDoc = useMemo<WorkflowDocument | undefined>(() => {
    return (
      workspace.documents.find((d) => d.id === selectedDocId) ?? workspace.documents[0]
    );
  }, [workspace.documents, selectedDocId]);

  const activeWorkflow = useMemo<WorkflowDefinition | undefined>(() => {
    if (!activeDoc) return workspace.workflows[0];
    return (
      workspace.workflows.find((w) => w.id === activeDoc.workflowId) ??
      workspace.workflows[0]
    );
  }, [workspace.workflows, activeDoc]);

  const inspectedWorkflow = useMemo<WorkflowDefinition | undefined>(() => {
    if (draftWorkflow) return draftWorkflow;
    return workspace.workflows.find((w) => w.id === selectedWorkflowId) ?? activeWorkflow;
  }, [draftWorkflow, workspace.workflows, selectedWorkflowId, activeWorkflow]);

  const activeStage = useMemo<WorkflowStage | undefined>(() => {
    if (!activeDoc || !activeWorkflow) return undefined;
    return activeWorkflow.stages.find((s) => s.id === activeDoc.currentStageId);
  }, [activeDoc, activeWorkflow]);

  const activeRevisions = useMemo(() => {
    if (!activeDoc) return [];
    return workspace.revisionsByDocument[activeDoc.id] ?? [];
  }, [workspace.revisionsByDocument, activeDoc]);

  useEffect(() => {
    let cancelled = false;
    if (activeRevisions.length === 0) {
      setChainVerification(null);
      return;
    }
    verifyRevisionChain(activeRevisions).then((res) => {
      if (!cancelled) setChainVerification(res);
    });
    return () => {
      cancelled = true;
    };
  }, [activeRevisions]);

  useEffect(() => {
    if (activeDoc) {
      setDraftTitle(activeDoc.title);
      setDraftSections(activeDoc.sections.map((s) => ({ ...s })));
      setDraftMetadataText(JSON.stringify(activeDoc.metadata, null, 2));
      const revs = workspace.revisionsByDocument[activeDoc.id] ?? [];
      if (revs.length >= 2) {
        setDiffBaseVersion(revs[revs.length - 2].versionNumber);
        setDiffCompareVersion(revs[revs.length - 1].versionNumber);
      } else if (revs.length === 1) {
        setDiffBaseVersion(revs[0].versionNumber);
        setDiffCompareVersion(revs[0].versionNumber);
      }
    }
  }, [activeDoc, workspace.revisionsByDocument]);

  useEffect(() => {
    if (inspectedWorkflow && inspectedWorkflow.stages.length > 0) {
      setNewTrFrom(inspectedWorkflow.stages[0].id);
      setNewTrTo(inspectedWorkflow.stages[Math.min(1, inspectedWorkflow.stages.length - 1)].id);
    }
  }, [activeWorkflow]);

  const provider = useMemo(
    () => genUIProvider ?? new LocalRuleGenUIProvider(),
    [genUIProvider]
  );

  const installedPlugins = useMemo(
    () => workspace.installedPlugins ?? [],
    [workspace.installedPlugins]
  );

  const combinedPlugins = useMemo(
    () => [...installedPlugins, ...codePlugins],
    [installedPlugins, codePlugins]
  );

  const activeCatalog = useMemo(
    () => (codePlugins.length > 0 ? buildCatalogWithPlugins(codePlugins) : undefined),
    [codePlugins]
  );

  const exporterRegistry = useMemo(() => {
    const reg = new DocumentExporterRegistry();
    for (const p of installedPlugins) {
      if (!p.enabled) continue;
      for (const fmt of p.exportFormats ?? []) {
        reg.register(createDeclarativeExporter(fmt));
      }
    }
    for (const cp of codePlugins) {
      if (!cp.enabled) continue;
      for (const exp of cp.exporters ?? []) {
        reg.register(exp);
      }
    }
    return reg;
  }, [installedPlugins, codePlugins]);

  const pluginExtraFormats = useMemo(() => {
    return exporterRegistry
      .listFormats()
      .filter(
        (f) =>
          !["pdf", "docx", "md", "txt", "html", "json", "compliance_packet_zip"].includes(
            f.format
          )
      );
  }, [exporterRegistry]);

  const activeDiagnostic = useMemo(() => {
    if (!activeDoc || !activeWorkflow) return undefined;
    return inspectDocumentBlockers(
      activeDoc,
      activeWorkflow,
      workspace.members,
      workspace.roles
    );
  }, [activeDoc, activeWorkflow, workspace.members, workspace.roles]);

  const adaptiveMessages = useMemo(() => {
    if (!activeDoc || !activeWorkflow || !activeMember || !activeRole) return [];
    return buildRoleAdaptiveSurfaceMessages({
      document: activeDoc,
      workflow: activeWorkflow,
      member: activeMember,
      role: activeRole,
      members: workspace.members,
      roles: workspace.roles,
    });
  }, [activeDoc, activeWorkflow, activeMember, activeRole, workspace.members, workspace.roles]);

  const runMutation = async (
    actionName: string,
    payload: Record<string, unknown>,
    statusText: string
  ): Promise<boolean> => {
    setErrorMsg(null);
    setBusyMessage(statusText);
    try {
      let nextWorkspace: TenantWorkspaceState | undefined;
      const actorUid = activeMember?.uid || currentUserUid;
      const tenantId = workspace.tenant.id;

      if (onExecuteAction) {
        nextWorkspace = await onExecuteAction(actionName, {
          ...payload,
          tenantId,
          actorUid,
        });
      } else if (engine) {
        switch (actionName) {
          case "create_document": {
            const created = await engine.createDocument({
              tenantId,
              actorUid,
              title: String(payload.title || "Untitled Document"),
              identifier: payload.identifier ? String(payload.identifier) : undefined,
              templateId: payload.templateId ? String(payload.templateId) : undefined,
              workflowId: payload.workflowId ? String(payload.workflowId) : undefined,
              submissionKind: payload.submissionKind as SubmissionKind | undefined,
              commerce: payload.commerce as Partial<SubmissionCommerceConfig> | undefined,
            });
            setSelectedDocId(created.id);
            break;
          }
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
            const bytes = base64ToUint8(String(payload.fileBase64 || ""));
            const customImporters = codePlugins
              .filter((p) => p.enabled)
              .flatMap((p) => p.importers ?? []);
            const imported = await engine.importDocument({
              tenantId,
              actorUid,
              bytes,
              filename: String(payload.filename || "imported.docx"),
              workflowId: payload.workflowId ? String(payload.workflowId) : undefined,
              templateId: payload.templateId ? String(payload.templateId) : undefined,
              identifier: payload.identifier ? String(payload.identifier) : undefined,
              documentType: payload.documentType ? String(payload.documentType) : undefined,
              importTrackedChangesAsRedlines: payload.importTrackedChangesAsRedlines !== false,
              customImporters,
            });
            setSelectedDocId(imported.id);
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
              mirrorToGitHub: Boolean(payload.mirrorToGitHub),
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
            const bytes = base64ToUint8(String(payload.fileBase64 || ""));
            await engine.uploadArtifact({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
              filename: String(payload.filename || "artifact.bin"),
              path: payload.path ? String(payload.path) : undefined,
              mimeType: payload.mimeType ? String(payload.mimeType) : undefined,
              bytes,
              tags: Array.isArray(payload.tags) ? payload.tags.map(String) : undefined,
              extraValidators: codePlugins
                .filter((p) => p.enabled)
                .flatMap((p) => p.validators ?? []),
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
                bytes: base64ToUint8(f.fileBase64 || ""),
              })),
              tags: Array.isArray(payload.tags) ? payload.tags.map(String) : undefined,
              extraValidators: codePlugins
                .filter((p) => p.enabled)
                .flatMap((p) => p.validators ?? []),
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
              commerce: (payload.commerce ?? {}) as Partial<SubmissionCommerceConfig>,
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
          case "install_plugin":
            await engine.installPlugin({
              tenantId,
              actorUid,
              manifest: payload.manifest as OpenWorkflowPluginManifest,
            });
            break;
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
          case "add_document_link":
            await engine.addDocumentLink({
              tenantId,
              documentId: String(payload.documentId),
              actorUid,
              targetDocumentId: String(payload.targetDocumentId),
              relation: (payload.relation as SubmissionLink["relation"]) || "related",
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
            });
            break;
          default:
            throw new Error(`Unsupported studio action: ${actionName}`);
        }
        nextWorkspace = await engine.getTenantWorkspace(tenantId);
      }

      if (nextWorkspace && onWorkspaceChange) {
        onWorkspaceChange(nextWorkspace);
      }
      return true;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Action failed");
      return false;
    } finally {
      setBusyMessage(null);
    }
  };

  const handleExport = async (
    format: ExportFormat,
    modeOverride?: "clean" | "redlined"
  ) => {
    if (!activeDoc) return;
    setErrorMsg(null);
    setBusyMessage(`Exporting ${format.toUpperCase()}...`);
    try {
      const result = await exporterRegistry.exportDocument(
        format,
        activeDoc,
        activeRevisions,
        {
          mode: modeOverride ?? exportMode,
          includeHistory: exportIncludeHistory,
          includeVotes: true,
          includeMetadata: true,
          watermarkText: exportWatermarkText.trim() || undefined,
        }
      );
      triggerDownload(result.filename, result.mimeType, result.bytes);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Export failed");
    } finally {
      setBusyMessage(null);
    }
  };

  const filteredDocs = useMemo<Array<{ doc: WorkflowDocument; snippet?: string }>>(() => {
    const q = searchQuery.trim();
    if (!q && !searchStatusFilter) {
      return workspace.documents.map((d) => ({ doc: d, snippet: undefined }));
    }
    const hits = searchWorkspaceDocuments(workspace, {
      text: q || undefined,
      status: searchStatusFilter || undefined,
      includeRevisionHistory: true,
    });
    const out: Array<{ doc: WorkflowDocument; snippet?: string }> = [];
    for (const hit of hits) {
      const found = workspace.documents.find((d) => d.id === hit.documentId);
      if (found) {
        out.push({ doc: found, snippet: hit.matches[0]?.snippet });
      }
    }
    return out;
  }, [workspace, searchQuery, searchStatusFilter]);

  const handleA2uiAction = async (action: ActionPayload) => {
    const ctx = (action.context ?? {}) as Record<string, unknown>;
    if (action.name === "export_document") {
      await handleExport(
        (ctx.format as ExportFormat) || "pdf",
        (ctx.mode as "clean" | "redlined") || "clean"
      );
      return;
    }
    if (action.name === "preview_generated_workflow" && typeof ctx.workflowJson === "string") {
      const wf = JSON.parse(ctx.workflowJson) as WorkflowDefinition;
      setDraftWorkflow(wf);
      setDraftExplanation([]);
      setSelectedWorkflowId(wf.id);
      setActiveTab("workflow");
      return;
    }
    if (action.name === "install_and_assign_workflow" && typeof ctx.workflowJson === "string") {
      const wf = JSON.parse(ctx.workflowJson) as WorkflowDefinition;
      const saved = await runMutation("save_workflow", { workflow: wf }, `Installing workflow "${wf.name}"...`);
      if (saved) {
        setSelectedWorkflowId(wf.id);
        setDraftWorkflow(null);
        if (ctx.documentId) {
          await runMutation(
            "assign_document_workflow",
            {
              documentId: String(ctx.documentId),
              workflowId: wf.id,
              reason: `Assigned GenUI workflow "${wf.name}"`,
            },
            `Assigning "${wf.name}" to document...`
          );
        }
      }
      return;
    }
    if (action.name === "install_generated_workflow" && typeof ctx.workflowJson === "string") {
      const wf = JSON.parse(ctx.workflowJson) as WorkflowDefinition;
      const saved = await runMutation("save_workflow", { workflow: wf }, `Installing generated workflow "${wf.name}"...`);
      if (saved) {
        setSelectedWorkflowId(wf.id);
        setDraftWorkflow(null);
      }
      return;
    }
    await runMutation(action.name, ctx, `Running ${action.name}...`);
  };

  const handleAskGenUI = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!genUiPrompt.trim() || !activeDoc || !activeWorkflow || !activeMember || !activeRole) {
      return;
    }
    setBusyMessage("Synthesizing A2UI controls...");
    setErrorMsg(null);
    try {
      const res = await provider.generateSurface(genUiPrompt, {
        document: activeDoc,
        workflow: activeWorkflow,
        member: activeMember,
        role: activeRole,
        plugins: combinedPlugins,
        revisions: activeRevisions,
      });
      setGenUiResult({ summary: res.summary, messages: res.messages });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "GenUI synthesis failed");
    } finally {
      setBusyMessage(null);
    }
  };

  const canDesignWorkflow = hasPermission(activeMember, activeRole, "workflow:design");
  const canManageTemplates = hasPermission(activeMember, activeRole, "template:manage");
  const canManageUsers = hasPermission(activeMember, activeRole, "users:manage");
  const canPublishPublic = hasPermission(activeMember, activeRole, "public:publish");
  const canCreateDoc = hasPermission(activeMember, activeRole, "document:create");
  const canEditDoc = canEditAtStage(activeMember, activeRole, activeStage);
  const canRedlineDoc = canRedlineAtStage(activeMember, activeRole, activeStage);

  const canManagePlugins =
    hasPermission(activeMember, activeRole, "tenant:manage") ||
    hasPermission(activeMember, activeRole, "workflow:design");

  const visibleTabs: Array<{ id: StudioTab; label: string }> = [
    { id: "document", label: "Document & GenUI" },
    { id: "board", label: "Board & Views" },
    { id: "history", label: "History & Diffs" },
    ...(canDesignWorkflow ? [{ id: "workflow" as const, label: "Workflow Designer" }] : []),
    ...(canManageTemplates || canCreateDoc ? [{ id: "templates" as const, label: "Templates" }] : []),
    ...(canManagePlugins ? [{ id: "plugins" as const, label: `Plugins (${installedPlugins.length})` }] : []),
    ...(canManageUsers ? [{ id: "permissions" as const, label: "Permissions & Users" }] : []),
    ...(canPublishPublic ? [{ id: "publish" as const, label: "Public Publishing" }] : []),
  ];

  const resolvedTab: StudioTab = visibleTabs.some((t) => t.id === activeTab)
    ? activeTab
    : "document";

  const baseRevision = activeRevisions.find((r) => r.versionNumber === diffBaseVersion);
  const compareRevision = activeRevisions.find((r) => r.versionNumber === diffCompareVersion);
  const computedDiffs = useMemo(() => {
    if (!baseRevision || !compareRevision) return [];
    return computeDocumentDiff(baseRevision.snapshot.sections, compareRevision.snapshot.sections);
  }, [baseRevision, compareRevision]);

  const canUsePersonaSim =
    enablePersonaSimulator &&
    (hasPermission(realMember, realRole, "users:manage") ||
      hasPermission(realMember, realRole, "workflow:override"));

  return (
    <div className="ow-studio" style={{ maxWidth: 1280, margin: "0 auto", padding: "20px 16px", display: "flex", flexDirection: "column", gap: 16 }}>
      <header style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", color: "#0284c7" }}>
              Workspace Tenant
            </span>
            {availableTenants && availableTenants.length > 0 && onSelectTenant ? (
              <select
                aria-label="Select tenant workspace"
                value={workspace.tenant.id}
                onChange={(e) => onSelectTenant(e.target.value)}
                style={inputStyle}
              >
                {availableTenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.domain})
                  </option>
                ))}
              </select>
            ) : (
              <strong>{workspace.tenant.name}</strong>
            )}
            {onCreateTenant ? (
              <button type="button" style={btnStyle} onClick={() => setShowNewTenantModal((v) => !v)}>
                + New Tenant
              </button>
            ) : null}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span style={{ fontSize: 12, opacity: 0.8 }}>
              Acting as: <strong>{activeMember?.displayName}</strong> ({activeRole?.name})
            </span>
            {publicPortalHref ? (
              <a
                href={publicPortalHref}
                style={{ ...primaryBtnStyle, textDecoration: "none", display: "inline-block" }}
              >
                View Public Portal
              </a>
            ) : null}
          </div>
        </div>

        {showNewTenantModal && onCreateTenant ? (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", paddingTop: 8, borderTop: "1px solid var(--ow-border, #e2e8f0)" }}>
            <input
              type="text"
              placeholder="Tenant organization or household name"
              value={newTenantName}
              onChange={(e) => setNewTenantName(e.target.value)}
              style={{ ...inputStyle, flex: "1 1 220px" }}
            />
            <select
              aria-label="Tenant domain"
              value={newTenantDomain}
              onChange={(e) => setNewTenantDomain(e.target.value as TenantDomain)}
              style={inputStyle}
            >
              <option value="government">Government / Legislative</option>
              <option value="corporate">Corporate / Legal</option>
              <option value="household">Household / Personal</option>
              <option value="custom">Custom</option>
            </select>
            <button
              type="button"
              style={primaryBtnStyle}
              onClick={async () => {
                if (!newTenantName.trim()) return;
                await onCreateTenant({ name: newTenantName.trim(), domain: newTenantDomain });
                setNewTenantName("");
                setShowNewTenantModal(false);
              }}
            >
              Create Isolated Tenant
            </button>
          </div>
        ) : null}

        {canUsePersonaSim ? (
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", paddingTop: 10, borderTop: "1px solid var(--ow-border, #e2e8f0)" }}>
            <label style={{ fontSize: 12, fontWeight: 700 }}>
              Preview UI as Role / User:
              <select
                aria-label="Preview UI as user"
                value={actingUid}
                onChange={(e) => setActingUid(e.target.value)}
                style={{ ...inputStyle, marginLeft: 8 }}
              >
                {workspace.members.map((m) => {
                  const r = workspace.roles.find((role) => role.id === m.roleId);
                  return (
                    <option key={m.uid} value={m.uid}>
                      {m.displayName} — {r?.name ?? m.roleId}
                    </option>
                  );
                })}
              </select>
            </label>

            {activeDoc ? (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <span style={{ fontSize: 12, fontWeight: 700, opacity: 0.75 }}>Simulate Fake User Action:</span>
                {SIMULATED_PERSONA_SCENARIOS.map((sc) => (
                  <button
                    key={sc.id}
                    type="button"
                    title={sc.description}
                    style={{ ...btnStyle, fontSize: 11, padding: "5px 8px" }}
                    onClick={() =>
                      runMutation(
                        "simulate_persona",
                        { documentId: activeDoc.id, scenarioId: sc.id },
                        `Running ${sc.label}...`
                      )
                    }
                  >
                    {sc.label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </header>

      {busyMessage ? (
        <div style={{ padding: "8px 12px", borderRadius: 8, background: "rgba(2, 132, 199, 0.12)", fontSize: 13 }}>
          {busyMessage}
        </div>
      ) : null}

      {errorMsg ? (
        <div role="alert" style={{ padding: "8px 12px", borderRadius: 8, background: "rgba(185, 28, 28, 0.12)", color: "#b91c1c", fontSize: 13, fontWeight: 600 }}>
          {errorMsg}
        </div>
      ) : null}

      <div style={{ display: "grid", gridTemplateColumns: "minmax(240px, 290px) 1fr", gap: 16, alignItems: "start" }}>
        <aside style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <strong style={{ fontSize: 14 }}>Documents ({workspace.documents.length})</strong>
            {canCreateDoc ? (
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <label
                  style={{
                    ...btnStyle,
                    padding: "5px 8px",
                    fontSize: 11,
                    display: "inline-block",
                    cursor: "pointer",
                  }}
                  title="Import .docx (including Track Changes), .md, or .txt"
                >
                  Import .docx
                  <input
                    type="file"
                    accept=".docx,.md,.markdown,.txt"
                    style={{ display: "none" }}
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const buf = await file.arrayBuffer();
                      const fileBase64 = uint8ToBase64(new Uint8Array(buf));
                      await runMutation(
                        "import_document",
                        {
                          filename: file.name,
                          fileBase64,
                          workflowId: activeWorkflow?.id,
                        },
                        `Importing ${file.name}...`
                      );
                      e.target.value = "";
                    }}
                  />
                </label>
                <button
                  type="button"
                  style={{ ...primaryBtnStyle, padding: "5px 10px", fontSize: 12 }}
                  onClick={() => setShowNewDocModal((v) => !v)}
                >
                  + New
                </button>
              </div>
            ) : null}
          </div>

          {showNewDocModal && canCreateDoc ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: 10, borderRadius: 8, border: "1px solid var(--ow-border, #e2e8f0)" }}>
              <input
                type="text"
                placeholder="Document / Bill Title"
                value={newDocTitle}
                onChange={(e) => setNewDocTitle(e.target.value)}
                style={inputStyle}
              />
              <input
                type="text"
                placeholder="Identifier (e.g. H.R. 4200)"
                value={newDocIdentifier}
                onChange={(e) => setNewDocIdentifier(e.target.value)}
                style={inputStyle}
              />
              <select
                aria-label="Document template"
                value={newDocTemplateId}
                onChange={(e) => setNewDocTemplateId(e.target.value)}
                style={inputStyle}
              >
                {workspace.templates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Submission kind"
                value={newDocSubmissionKind}
                onChange={(e) => setNewDocSubmissionKind(e.target.value as SubmissionKind)}
                style={inputStyle}
              >
                <option value="document">Document</option>
                <option value="archive">Zip Archive / Package</option>
                <option value="file_bundle">Multi-File Collection</option>
                <option value="hybrid">Hybrid (Document + Files)</option>
              </select>
              <button
                type="button"
                style={primaryBtnStyle}
                onClick={async () => {
                  if (!newDocTitle.trim()) return;
                  await runMutation(
                    "create_document",
                    {
                      title: newDocTitle.trim(),
                      identifier: newDocIdentifier.trim() || undefined,
                      templateId: newDocTemplateId || undefined,
                      submissionKind: newDocSubmissionKind,
                    },
                    "Creating submission..."
                  );
                  setNewDocTitle("");
                  setNewDocIdentifier("");
                  setShowNewDocModal(false);
                }}
              >
                Create from Template
              </button>
              <PluginWidgetSlot
                slot="document_footer"
                installedPlugins={installedPlugins}
                codePlugins={codePlugins}
                uiProfile={activeRole?.uiProfile ?? "basic"}
                member={activeMember}
                role={activeRole}
                document={activeDoc}
                workflow={activeWorkflow}
                revisions={activeRevisions}
                onA2uiAction={handleA2uiAction}
              />
              <PluginWidgetSlot
                slot="compliance_panel"
                installedPlugins={installedPlugins}
                codePlugins={codePlugins}
                uiProfile={activeRole?.uiProfile ?? "basic"}
                member={activeMember}
                role={activeRole}
                document={activeDoc}
                workflow={activeWorkflow}
                revisions={activeRevisions}
                onA2uiAction={handleA2uiAction}
              />
            </div>
          ) : null}

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <input
              type="search"
              aria-label="Search documents and revision history"
              placeholder="Search bills, sections, votes, history..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ ...inputStyle, fontSize: 12 }}
            />
            <select
              aria-label="Filter by status"
              value={searchStatusFilter}
              onChange={(e) => setSearchStatusFilter(e.target.value as "" | WorkflowDocument["status"])}
              style={{ ...inputStyle, fontSize: 11, padding: "5px 8px" }}
            >
              <option value="">All Statuses</option>
              <option value="active">Active</option>
              <option value="completed">Completed / Enacted</option>
              <option value="rejected">Rejected</option>
              <option value="archived">Archived</option>
            </select>
          </div>

          {filteredDocs.map(({ doc, snippet }) => {
            const wf = workspace.workflows.find((w) => w.id === doc.workflowId);
            const st = wf?.stages.find((s) => s.id === doc.currentStageId);
            const isSelected = activeDoc?.id === doc.id;
            return (
              <button
                key={doc.id}
                type="button"
                onClick={() => setSelectedDocId(doc.id)}
                style={{
                  textAlign: "left",
                  padding: 10,
                  borderRadius: 10,
                  border: isSelected ? "2px solid #0284c7" : "1px solid var(--ow-border, #e2e8f0)",
                  background: isSelected ? "rgba(2, 132, 199, 0.08)" : "transparent",
                  cursor: "pointer",
                  color: "inherit",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, fontWeight: 700, opacity: 0.75 }}>
                  <span>{doc.identifier}</span>
                  <span>v{doc.versionNumber}</span>
                </div>
                <div style={{ fontWeight: 700, fontSize: 13, marginTop: 3 }}>{doc.title}</div>
                {snippet ? (
                  <div style={{ fontSize: 11, opacity: 0.72, marginTop: 3 }}>{snippet}</div>
                ) : null}
                <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 11, padding: "2px 7px", borderRadius: 999, background: "#e0f2fe", color: "#0369a1", fontWeight: 600 }}>
                    {st?.name ?? doc.currentStageId}
                  </span>
                  {doc.publicRelease.published ? (
                    <span style={{ fontSize: 11, padding: "2px 7px", borderRadius: 999, background: "#dcfce7", color: "#166534", fontWeight: 600 }}>
                      Public
                    </span>
                  ) : null}
                </div>
              </button>
            );
          })}
          {activeDoc ? (
            <PluginWidgetSlot
              slot="document_sidebar"
              installedPlugins={installedPlugins}
              codePlugins={codePlugins}
              uiProfile={activeRole?.uiProfile ?? "basic"}
              member={activeMember}
              role={activeRole}
              document={activeDoc}
              workflow={activeWorkflow}
              revisions={activeRevisions}
              onA2uiAction={handleA2uiAction}
            />
          ) : null}
        </aside>

        <main style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <nav aria-label="Workspace sections" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {visibleTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                style={resolvedTab === tab.id ? primaryBtnStyle : btnStyle}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          {resolvedTab === "document" && activeDoc ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <section style={cardStyle}>
                <div style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", color: "#0284c7", marginBottom: 8 }}>
                  A2UI Adaptive Control Surface ({activeRole?.uiProfile ?? "basic"} profile)
                </div>
                <A2uiSurfaceView
                  messages={adaptiveMessages}
                  onAction={handleA2uiAction}
                  catalog={activeCatalog}
                />

                <form onSubmit={handleAskGenUI} style={{ display: "flex", gap: 8, marginTop: 14, paddingTop: 14, borderTop: "1px solid var(--ow-border, #e2e8f0)" }}>
                  <input
                    type="text"
                    value={genUiPrompt}
                    onChange={(e) => setGenUiPrompt(e.target.value)}
                    placeholder="Ask GenUI (e.g. 'draft an amendment', 'what should I do next', 'export options')..."
                    aria-label="Ask GenUI"
                    style={{ ...inputStyle, flex: 1 }}
                  />
                  <button type="submit" style={primaryBtnStyle}>
                    Generate UI
                  </button>
                </form>

                {genUiResult ? (
                  <div style={{ marginTop: 12, padding: 12, borderRadius: 10, border: "1px dashed #0284c7" }}>
                    <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>{genUiResult.summary}</div>
                    <A2uiSurfaceView
                      messages={genUiResult.messages}
                      onAction={handleA2uiAction}
                      catalog={activeCatalog}
                    />
                  </div>
                ) : null}
              </section>

              <PluginWidgetSlot
                slot="document_header"
                installedPlugins={installedPlugins}
                codePlugins={codePlugins}
                uiProfile={activeRole?.uiProfile ?? "basic"}
                member={activeMember}
                role={activeRole}
                document={activeDoc}
                workflow={activeWorkflow}
                revisions={activeRevisions}
                onA2uiAction={handleA2uiAction}
              />

              <PluginWidgetSlot
                slot="document_editor_toolbar"
                installedPlugins={installedPlugins}
                codePlugins={codePlugins}
                uiProfile={activeRole?.uiProfile ?? "basic"}
                member={activeMember}
                role={activeRole}
                document={activeDoc}
                workflow={activeWorkflow}
                revisions={activeRevisions}
                onA2uiAction={handleA2uiAction}
              />

              <ArtifactBundlePanel
                document={activeDoc}
                canEdit={Boolean(
                  activeMember &&
                    activeRole &&
                    (canEditAtStage(activeMember, activeRole, activeStage) ||
                      activeStage?.kind === "draft" ||
                      hasPermission(activeMember, activeRole, "workflow:override"))
                )}
                canManageCommerce={Boolean(
                  activeMember &&
                    activeRole &&
                    (hasPermission(activeMember, activeRole, "document:edit") ||
                      hasPermission(activeMember, activeRole, "tenant:manage"))
                )}
                onUploadArtifact={async (input) => {
                  await runMutation(
                    "upload_artifact",
                    {
                      documentId: activeDoc.id,
                      ...input,
                    },
                    `Uploading ${input.filename}...`
                  );
                }}
                onUploadFileBundle={async (input) => {
                  await runMutation(
                    "upload_file_bundle",
                    {
                      documentId: activeDoc.id,
                      ...input,
                    },
                    `Packing ${input.files.length} files into ${input.bundleFilename}...`
                  );
                }}
                onRemoveArtifact={async (artifactId) => {
                  await runMutation(
                    "remove_artifact",
                    {
                      documentId: activeDoc.id,
                      artifactId,
                    },
                    "Removing artifact..."
                  );
                }}
                onUpdateCommerce={async (commerce) => {
                  await runMutation(
                    "update_commerce",
                    {
                      documentId: activeDoc.id,
                      commerce,
                    },
                    "Updating storefront pricing..."
                  );
                }}
                onConnectPayoutAccount={onConnectPayoutAccount}
                onDownloadArtifact={onDownloadArtifact}
              />

              <section style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                  <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>Document Content</h2>
                  {hasPermission(activeMember, activeRole, "document:export") ? (
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                      <select
                        aria-label="Export mode"
                        value={exportMode}
                        onChange={(e) => setExportMode(e.target.value as "clean" | "redlined")}
                        style={inputStyle}
                      >
                        <option value="clean">Clean Copy</option>
                        <option value="redlined">Redlined Markup</option>
                      </select>
                      <label style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 4 }}>
                        <input
                          type="checkbox"
                          checked={exportIncludeHistory}
                          onChange={(e) => setExportIncludeHistory(e.target.checked)}
                        />
                        History
                      </label>
                      <input
                        type="text"
                        aria-label="PDF watermark text"
                        placeholder="Optional PDF watermark..."
                        value={exportWatermarkText}
                        onChange={(e) => setExportWatermarkText(e.target.value)}
                        style={{ ...inputStyle, width: 150, padding: "4px 8px", fontSize: 12 }}
                      />
                      {(["pdf", "docx", "md", "txt", "html", "json"] as const).map((fmt) => (
                        <button key={fmt} type="button" style={btnStyle} onClick={() => handleExport(fmt)}>
                          {fmt.toUpperCase()}
                        </button>
                      ))}
                      <button
                        type="button"
                        style={{ ...btnStyle, borderColor: "#0f766e", color: "#0f766e" }}
                        onClick={() => handleExport("compliance_packet_zip", "clean")}
                      >
                        Compliance ZIP
                      </button>
                      {pluginExtraFormats.map((pf) => (
                        <button
                          key={pf.format}
                          type="button"
                          style={{ ...btnStyle, borderColor: "#0284c7", color: "#0284c7" }}
                          onClick={() => handleExport(pf.format)}
                        >
                          {pf.label}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>

                {hasPermission(activeMember, activeRole, "workflow:override") ||
                hasPermission(activeMember, activeRole, "tenant:manage") ? (
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", padding: "8px 10px", borderRadius: 8, border: "1px solid var(--ow-border, #e2e8f0)", fontSize: 12 }}>
                    <span style={{ fontWeight: 700, color: activeDoc.legalHold?.active ? "#b91c1c" : "#15803d" }}>
                      {activeDoc.legalHold?.active ? "LEGAL HOLD ACTIVE" : "No Legal Hold"}
                    </span>
                    <input
                      type="text"
                      value={legalHoldReason}
                      onChange={(e) => setLegalHoldReason(e.target.value)}
                      placeholder="Legal hold reason..."
                      style={{ ...inputStyle, flex: "1 1 200px", fontSize: 12 }}
                    />
                    <button
                      type="button"
                      style={{ ...btnStyle, fontSize: 12, borderColor: activeDoc.legalHold?.active ? "#15803d" : "#b91c1c", color: activeDoc.legalHold?.active ? "#15803d" : "#b91c1c" }}
                      onClick={() =>
                        runMutation(
                          "set_legal_hold",
                          {
                            documentId: activeDoc.id,
                            active: !activeDoc.legalHold?.active,
                            reason: legalHoldReason || "Administrative hold",
                          },
                          activeDoc.legalHold?.active ? "Releasing Legal Hold..." : "Applying Legal Hold..."
                        )
                      }
                    >
                      {activeDoc.legalHold?.active ? "Release Legal Hold" : "Place Legal Hold"}
                    </button>
                  </div>
                ) : null}

                {canEditDoc ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    <input
                      type="text"
                      aria-label="Document title"
                      value={draftTitle}
                      onChange={(e) => setDraftTitle(e.target.value)}
                      style={{ ...inputStyle, fontWeight: 700, fontSize: 15 }}
                    />
                    {draftSections.map((sec, idx) => (
                      <div key={sec.id} style={{ padding: 10, borderRadius: 8, border: "1px solid var(--ow-border, #e2e8f0)", display: "flex", flexDirection: "column", gap: 6 }}>
                        <input
                          type="text"
                          value={sec.heading}
                          onChange={(e) => {
                            const next = [...draftSections];
                            next[idx] = { ...sec, heading: e.target.value };
                            setDraftSections(next);
                          }}
                          style={{ ...inputStyle, fontWeight: 700 }}
                        />
                        <textarea
                          rows={3}
                          value={sec.body}
                          onChange={(e) => {
                            const next = [...draftSections];
                            next[idx] = { ...sec, body: e.target.value };
                            setDraftSections(next);
                          }}
                          style={inputStyle}
                        />
                      </div>
                    ))}
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        style={btnStyle}
                        onClick={() =>
                          setDraftSections((prev) => [
                            ...prev,
                            {
                              id: `sec-${Date.now().toString(36)}`,
                              heading: `Section ${prev.length + 1}. Additional Provision`,
                              body: "",
                              order: prev.length + 1,
                            },
                          ])
                        }
                      >
                        + Add Section
                      </button>
                      <button
                        type="button"
                        style={primaryBtnStyle}
                        onClick={() => {
                          let parsedMeta: Record<string, unknown> = activeDoc.metadata;
                          try {
                            parsedMeta = JSON.parse(draftMetadataText) as Record<string, unknown>;
                          } catch {
                            parsedMeta = activeDoc.metadata;
                          }
                          runMutation(
                            "update_document",
                            {
                              documentId: activeDoc.id,
                              title: draftTitle,
                              sections: draftSections,
                              metadata: parsedMeta,
                              expectedVersion: activeDoc.versionNumber,
                            },
                            "Saving document revision..."
                          );
                        }}
                      >
                        Save New Revision (v{activeDoc.versionNumber + 1})
                      </button>
                    </div>
                    <details>
                      <summary style={{ fontSize: 12, cursor: "pointer", opacity: 0.8 }}>Edit Structured Metadata JSON</summary>
                      <textarea
                        rows={4}
                        value={draftMetadataText}
                        onChange={(e) => setDraftMetadataText(e.target.value)}
                        style={{ ...inputStyle, width: "100%", marginTop: 6, fontFamily: "monospace" }}
                      />
                    </details>
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {activeDoc.sections.map((sec) => (
                      <div key={sec.id} style={{ padding: 12, borderRadius: 8, border: "1px solid var(--ow-border, #e2e8f0)" }}>
                        <div style={{ fontWeight: 700, marginBottom: 4 }}>{sec.heading}</div>
                        <div style={{ whiteSpace: "pre-wrap", fontSize: 14, lineHeight: 1.55 }}>{sec.body}</div>
                      </div>
                    ))}
                    {!canEditDoc && canRedlineDoc ? (
                      <div style={{ fontSize: 12, opacity: 0.75 }}>
                        Direct text editing is locked at this stage; use the Counsel Redline card above to propose tracked amendments.
                      </div>
                    ) : null}
                  </div>
                )}
              </section>

              <section style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: 10 }}>
                <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>
                  Comments & Legal Notes ({activeDoc.comments.length})
                </h3>
                {activeDoc.comments.map((cmt) => (
                  <div key={cmt.id} style={{ padding: 10, borderRadius: 8, border: "1px solid var(--ow-border, #e2e8f0)" }}>
                    <div style={{ fontSize: 12, fontWeight: 700 }}>
                      {cmt.authorName} ({cmt.authorRole}) · {cmt.visibility.toUpperCase()}
                    </div>
                    <div style={{ fontSize: 13, marginTop: 4 }}>{cmt.body}</div>
                  </div>
                ))}
                {hasPermission(activeMember, activeRole, "document:comment") ? (
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <input
                      type="text"
                      value={commentBody}
                      onChange={(e) => setCommentBody(e.target.value)}
                      placeholder="Add internal review note or public remark..."
                      style={{ ...inputStyle, flex: 1 }}
                    />
                    <select
                      aria-label="Comment visibility"
                      value={commentVisibility}
                      onChange={(e) => setCommentVisibility(e.target.value as "internal" | "public")}
                      style={inputStyle}
                    >
                      <option value="internal">Internal Only</option>
                      <option value="public">Public Visible</option>
                    </select>
                    <button
                      type="button"
                      style={primaryBtnStyle}
                      onClick={async () => {
                        if (!commentBody.trim()) return;
                        await runMutation(
                          "add_comment",
                          {
                            documentId: activeDoc.id,
                            body: commentBody.trim(),
                            visibility: commentVisibility,
                          },
                          "Adding comment..."
                        );
                        setCommentBody("");
                      }}
                    >
                      Post Note
                    </button>
                  </div>
                ) : null}
              </section>
              <PluginWidgetSlot
                slot="document_footer"
                installedPlugins={installedPlugins}
                codePlugins={codePlugins}
                uiProfile={activeRole?.uiProfile ?? "basic"}
                member={activeMember}
                role={activeRole}
                document={activeDoc}
                workflow={activeWorkflow}
                revisions={activeRevisions}
                onA2uiAction={handleA2uiAction}
              />

              <section style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: 10 }}>
                <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800 }}>
                  Linked Submissions &amp; Dependencies ({activeDoc.links?.length ?? 0})
                </h3>
                {(activeDoc.links ?? []).length === 0 ? (
                  <div style={{ fontSize: 12, opacity: 0.72 }}>
                    No cross-links yet. Link amendments, dependency bills, or expansion bundles.
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {(activeDoc.links ?? []).map((lnk) => (
                      <div
                        key={lnk.id}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 8,
                          fontSize: 12,
                          padding: "6px 10px",
                          borderRadius: 8,
                          border: "1px solid var(--ow-border, #e2e8f0)",
                        }}
                      >
                        <div>
                          <strong style={{ textTransform: "uppercase", color: "#0284c7" }}>
                            {lnk.relation.replace("_", " ")}
                          </strong>{" "}
                          · {lnk.label || lnk.targetDocumentId}
                        </div>
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            type="button"
                            style={{ ...btnStyle, padding: "4px 8px", fontSize: 11 }}
                            onClick={() => setSelectedDocId(lnk.targetDocumentId)}
                          >
                            Open Target
                          </button>
                          {canEditDoc ? (
                            <button
                              type="button"
                              style={{ ...btnStyle, padding: "4px 8px", fontSize: 11, color: "#dc2626" }}
                              onClick={() =>
                                runMutation(
                                  "remove_document_link",
                                  { documentId: activeDoc.id, linkId: lnk.id },
                                  "Removing link..."
                                )
                              }
                            >
                              Unlink
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {canEditDoc && workspace.documents.length > 1 ? (
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    <select
                      aria-label="Link relation"
                      value={linkRelation}
                      onChange={(e) => setLinkRelation(e.target.value as SubmissionLink["relation"])}
                      style={inputStyle}
                    >
                      <option value="related">Related</option>
                      <option value="amends">Amends</option>
                      <option value="depends_on">Depends On</option>
                      <option value="supersedes">Supersedes</option>
                      <option value="bundled_with">Bundled With</option>
                    </select>
                    <select
                      aria-label="Link target submission"
                      value={linkTargetDocId}
                      onChange={(e) => setLinkTargetDocId(e.target.value)}
                      style={inputStyle}
                    >
                      {workspace.documents
                        .filter((d) => d.id !== activeDoc.id)
                        .map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.identifier}: {d.title}
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      data-testid="add-document-link-btn"
                      style={btnStyle}
                      onClick={() => {
                        const target =
                          linkTargetDocId ||
                          workspace.documents.find((d) => d.id !== activeDoc.id)?.id;
                        if (!target) return;
                        runMutation(
                          "add_document_link",
                          {
                            documentId: activeDoc.id,
                            targetDocumentId: target,
                            relation: linkRelation,
                          },
                          "Linking submission..."
                        );
                      }}
                    >
                      + Link Submission
                    </button>
                  </div>
                ) : null}
              </section>
              <PluginWidgetSlot
                slot="compliance_panel"
                installedPlugins={installedPlugins}
                codePlugins={codePlugins}
                uiProfile={activeRole?.uiProfile ?? "basic"}
                member={activeMember}
                role={activeRole}
                document={activeDoc}
                workflow={activeWorkflow}
                revisions={activeRevisions}
                onA2uiAction={handleA2uiAction}
              />
            </div>
          ) : null}

          {resolvedTab === "history" && activeDoc ? (
            <section style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: 16 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>
                    Revision History & Word Diffs ({activeRevisions.length} versions)
                  </h2>
                  {chainVerification ? (
                    <span
                      data-testid="audit-chain-badge"
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        padding: "3px 9px",
                        borderRadius: 999,
                        background: chainVerification.valid ? "#dcfce7" : "#fee2e2",
                        color: chainVerification.valid ? "#166534" : "#991b1b",
                      }}
                    >
                      {chainVerification.valid
                        ? `Verified SHA-256 Chain (${chainVerification.checkedCount})`
                        : `Chain Tamper Detected @ v${chainVerification.brokenAtVersion ?? "?"}`}
                    </span>
                  ) : null}
                </div>
                {activeRevisions.length > 0 ? (
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <label style={{ fontSize: 12 }}>
                      From:
                      <select
                        value={diffBaseVersion}
                        onChange={(e) => setDiffBaseVersion(Number(e.target.value))}
                        style={{ ...inputStyle, marginLeft: 4 }}
                      >
                        {activeRevisions.map((r) => (
                          <option key={r.id} value={r.versionNumber}>
                            v{r.versionNumber} ({r.actionType})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label style={{ fontSize: 12 }}>
                      To:
                      <select
                        value={diffCompareVersion}
                        onChange={(e) => setDiffCompareVersion(Number(e.target.value))}
                        style={{ ...inputStyle, marginLeft: 4 }}
                      >
                        {activeRevisions.map((r) => (
                          <option key={r.id} value={r.versionNumber}>
                            v{r.versionNumber} ({r.actionType})
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                ) : null}
              </div>

              {computedDiffs.length > 0 ? (
                <div style={{ padding: 12, borderRadius: 10, border: "1px solid var(--ow-border, #e2e8f0)" }}>
                  <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>
                    Diff: v{diffBaseVersion} &rarr; v{diffCompareVersion}
                  </div>
                  {computedDiffs.map((sd) => (
                    <div key={sd.sectionId} style={{ marginBottom: 10 }}>
                      <div style={{ fontSize: 13, fontWeight: 700 }}>
                        {sd.heading} ({sd.status})
                      </div>
                      <div style={{ fontSize: 13, lineHeight: 1.6 }}>
                        {sd.chunks.map((c, idx) => {
                          if (c.op === "remove") {
                            return (
                              <del key={idx} style={{ background: "#fee2e2", color: "#991b1b" }}>
                                {c.text}
                              </del>
                            );
                          }
                          if (c.op === "add") {
                            return (
                              <ins key={idx} style={{ background: "#dcfce7", color: "#166534" }}>
                                {c.text}
                              </ins>
                            );
                          }
                          return <span key={idx}>{c.text}</span>;
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}

              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {[...activeRevisions].reverse().map((rev) => (
                  <div key={rev.id} style={{ padding: 12, borderRadius: 10, border: "1px solid var(--ow-border, #e2e8f0)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 700 }}>
                        v{rev.versionNumber} · {rev.stageName} · {rev.actionType}
                      </div>
                      <div style={{ fontSize: 13 }}>{rev.summary}</div>
                      <div style={{ fontSize: 11, opacity: 0.7 }}>
                        {rev.actorName} ({rev.actorRole}) · {rev.timestamp} ·{" "}
                        {rev.publicVisible ? "Public-safe milestone" : "Internal only"}
                      </div>
                    </div>
                    {hasPermission(activeMember, activeRole, "workflow:override") ? (
                      <button
                        type="button"
                        style={btnStyle}
                        onClick={() =>
                          runMutation(
                            "restore_revision",
                            { documentId: activeDoc.id, versionNumber: rev.versionNumber },
                            `Restoring v${rev.versionNumber}...`
                          )
                        }
                      >
                        Restore v{rev.versionNumber}
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {resolvedTab === "workflow" && inspectedWorkflow ? (
            <section style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: 16 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>
                    Workflow Designer: {inspectedWorkflow.name}
                    {draftWorkflow ? " (Unsaved Visual Draft)" : ""}
                  </h2>
                  <p style={{ margin: "4px 0 0", fontSize: 13, opacity: 0.78 }}>
                    {inspectedWorkflow.description}
                  </p>
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <select
                    aria-label="Select workflow to inspect"
                    value={draftWorkflow ? "__draft__" : inspectedWorkflow.id}
                    onChange={(e) => {
                      if (e.target.value === "__draft__") return;
                      setDraftWorkflow(null);
                      setDraftExplanation([]);
                      setSelectedWorkflowId(e.target.value);
                    }}
                    style={inputStyle}
                  >
                    {draftWorkflow ? (
                      <option value="__draft__">Draft: {draftWorkflow.name}</option>
                    ) : null}
                    {workspace.workflows.map((wf) => (
                      <option key={wf.id} value={wf.id}>
                        {wf.name}{activeDoc?.workflowId === wf.id ? " (Active Doc)" : ""}
                      </option>
                    ))}
                  </select>
                  {!draftWorkflow && activeDoc && inspectedWorkflow.id !== activeDoc.workflowId ? (
                    <button
                      type="button"
                      data-testid="assign-workflow-btn"
                      style={primaryBtnStyle}
                      onClick={() =>
                        runMutation(
                          "assign_document_workflow",
                          {
                            documentId: activeDoc.id,
                            workflowId: inspectedWorkflow.id,
                            reason: `Assigned workflow "${inspectedWorkflow.name}" from designer`,
                          },
                          `Assigning "${inspectedWorkflow.name}" to ${activeDoc.identifier}...`
                        )
                      }
                    >
                      Assign to {activeDoc.identifier}
                    </button>
                  ) : null}
                  {!draftWorkflow ? (
                    <button
                      type="button"
                      style={btnStyle}
                      onClick={() =>
                        runMutation(
                          "create_document",
                          {
                            title: `New ${inspectedWorkflow.name} Document`,
                            workflowId: inspectedWorkflow.id,
                          },
                          `Creating document on "${inspectedWorkflow.name}"...`
                        )
                      }
                    >
                      + New Doc on This Workflow
                    </button>
                  ) : null}
                  <button
                    type="button"
                    style={btnStyle}
                    onClick={() =>
                      runMutation(
                        "save_workflow",
                        {
                          workflow: {
                            ...inspectedWorkflow,
                            id: `wf-custom-${Date.now().toString(36)}`,
                            name: `${inspectedWorkflow.name} (Template Copy)`,
                            isTemplate: true,
                          },
                        },
                        "Saving workflow template..."
                      )
                    }
                  >
                    Save as Workflow Template
                  </button>
                </div>
              </div>

              <div style={{ padding: 12, borderRadius: 10, border: "1px dashed #0284c7", display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <input
                  type="text"
                  aria-label="Plain-English workflow prompt"
                  placeholder="Describe a workflow in plain English (e.g. 'Send bills over $500k to both Appropriations and Judiciary in parallel, enforce 48h layover before floor vote')..."
                  value={nlWorkflowPrompt}
                  onChange={(e) => setNlWorkflowPrompt(e.target.value)}
                  style={{ ...inputStyle, flex: "1 1 320px" }}
                />
                <button
                  type="button"
                  data-testid="synthesize-visual-draft-btn"
                  style={primaryBtnStyle}
                  onClick={() => {
                    if (!nlWorkflowPrompt.trim()) return;
                    const { workflow, explanation } = generateWorkflowFromNaturalLanguage(
                      nlWorkflowPrompt,
                      {
                        domain: workspace.tenant.domain,
                        createdBy: activeMember?.uid || currentUserUid,
                      }
                    );
                    setDraftWorkflow(workflow);
                    setDraftExplanation(explanation);
                    setSelectedWorkflowId(workflow.id);
                    setNlWorkflowPrompt("");
                  }}
                >
                  Synthesize Visual Draft
                </button>
              </div>

              {draftWorkflow ? (
                <div
                  data-testid="workflow-draft-banner"
                  style={{
                    padding: 12,
                    borderRadius: 10,
                    border: "1px solid #0ea5e9",
                    background: "rgba(14, 165, 233, 0.08)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 10,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                    <div style={{ fontSize: 13 }}>
                      <strong>Unsaved Visual Workflow Draft:</strong> {draftWorkflow.name} ({draftWorkflow.stages.length} stages, {draftWorkflow.transitions.length} routes). Click any node on the canvas below to edit it live.
                    </div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        data-testid="save-workflow-draft-btn"
                        style={btnStyle}
                        onClick={async () => {
                          const ok = await runMutation(
                            "save_workflow",
                            { workflow: draftWorkflow },
                            `Saving workflow "${draftWorkflow.name}"...`
                          );
                          if (ok) {
                            setSelectedWorkflowId(draftWorkflow.id);
                            setDraftWorkflow(null);
                            setDraftExplanation([]);
                          }
                        }}
                      >
                        Save Workflow
                      </button>
                      {activeDoc ? (
                        <button
                          type="button"
                          data-testid="save-and-assign-workflow-btn"
                          style={primaryBtnStyle}
                          onClick={async () => {
                            const ok = await runMutation(
                              "save_workflow",
                              { workflow: draftWorkflow },
                              `Saving workflow "${draftWorkflow.name}"...`
                            );
                            if (ok) {
                              const assigned = await runMutation(
                                "assign_document_workflow",
                                {
                                  documentId: activeDoc.id,
                                  workflowId: draftWorkflow.id,
                                  reason: `Saved and assigned workflow "${draftWorkflow.name}"`,
                                },
                                `Assigning "${draftWorkflow.name}" to ${activeDoc.identifier}...`
                              );
                              if (assigned) {
                                setSelectedWorkflowId(draftWorkflow.id);
                                setDraftWorkflow(null);
                                setDraftExplanation([]);
                              }
                            }
                          }}
                        >
                          Save &amp; Assign to {activeDoc.identifier}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        data-testid="save-and-create-doc-btn"
                        style={btnStyle}
                        onClick={async () => {
                          const ok = await runMutation(
                            "save_workflow",
                            { workflow: draftWorkflow },
                            `Saving workflow "${draftWorkflow.name}"...`
                          );
                          if (ok) {
                            await runMutation(
                              "create_document",
                              {
                                title: `New ${draftWorkflow.name} Document`,
                                workflowId: draftWorkflow.id,
                              },
                              `Creating document on "${draftWorkflow.name}"...`
                            );
                            setSelectedWorkflowId(draftWorkflow.id);
                            setDraftWorkflow(null);
                            setDraftExplanation([]);
                          }
                        }}
                      >
                        Save &amp; Start New Doc
                      </button>
                      <button
                        type="button"
                        style={btnStyle}
                        onClick={() => {
                          setDraftWorkflow(null);
                          setDraftExplanation([]);
                        }}
                      >
                        Discard Draft
                      </button>
                    </div>
                  </div>
                  {draftExplanation.length > 0 ? (
                    <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, opacity: 0.85 }}>
                      {draftExplanation.map((line, idx) => (
                        <li key={idx}>{line}</li>
                      ))}
                    </ul>
                  ) : null}
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    <input
                      type="text"
                      aria-label="Refine draft workflow prompt"
                      placeholder="Refine this visual draft (e.g. 'Add 48h layover', 'Split Finance and Legal in parallel', 'Require 2 approvals')..."
                      value={refinePrompt}
                      onChange={(e) => setRefinePrompt(e.target.value)}
                      style={{ ...inputStyle, flex: "1 1 280px" }}
                    />
                    <button
                      type="button"
                      data-testid="refine-draft-btn"
                      style={btnStyle}
                      onClick={() => {
                        if (!refinePrompt.trim()) return;
                        const refined = refineWorkflowFromNaturalLanguage(draftWorkflow, refinePrompt);
                        setDraftWorkflow(refined.workflow);
                        setDraftExplanation(refined.explanation);
                        setRefinePrompt("");
                      }}
                    >
                      Apply Prompt Refinement
                    </button>
                  </div>
                </div>
              ) : null}

              <WorkflowGraphCanvas
                workflow={inspectedWorkflow}
                document={activeDoc}
                diagnostic={activeDiagnostic}
                editable={canDesignWorkflow}
                roles={workspace.roles}
                onChangeWorkflow={(next) => setDraftWorkflow(next)}
              />

              <PluginWidgetSlot
                slot="workflow_inspector"
                installedPlugins={installedPlugins}
                codePlugins={codePlugins}
                uiProfile={activeRole?.uiProfile ?? "basic"}
                member={activeMember}
                role={activeRole}
                document={activeDoc}
                workflow={inspectedWorkflow}
                revisions={activeRevisions}
                onA2uiAction={handleA2uiAction}
              />

              <div>
                <h3 style={{ fontSize: 15, marginBottom: 8 }}>Stages ({inspectedWorkflow.stages.length})</h3>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
                  {[...inspectedWorkflow.stages]
                    .sort((a, b) => a.order - b.order)
                    .map((st) => (
                      <div key={st.id} style={{ padding: 12, borderRadius: 10, border: "1px solid var(--ow-border, #e2e8f0)" }}>
                        <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", color: "#0284c7" }}>
                          Step {st.order} · {st.kind}
                        </div>
                        <div style={{ fontWeight: 700, marginTop: 2 }}>{st.name}</div>
                        <div style={{ fontSize: 12, opacity: 0.78, marginTop: 4 }}>{st.description}</div>
                        <div style={{ fontSize: 11, marginTop: 6 }}>
                          Approvers: {st.approverRoles.join(", ") || "None"}
                        </div>
                      </div>
                    ))}
                </div>

                <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
                  <input
                    type="text"
                    placeholder="New stage name (e.g. Budget Audit)"
                    value={newStageName}
                    onChange={(e) => setNewStageName(e.target.value)}
                    style={inputStyle}
                  />
                  <select
                    value={newStageKind}
                    onChange={(e) => setNewStageKind(e.target.value as WorkflowStage["kind"])}
                    style={inputStyle}
                  >
                    <option value="draft">Draft</option>
                    <option value="review">Review / Redline</option>
                    <option value="approval">Approval Gate</option>
                    <option value="parallel_join">Parallel Join Gate</option>
                    <option value="vote">Vote</option>
                    <option value="publish">Publish</option>
                    <option value="terminal">Terminal</option>
                  </select>
                  <button
                    type="button"
                    style={primaryBtnStyle}
                    onClick={async () => {
                      if (!newStageName.trim()) return;
                      const id = `stage-${Date.now().toString(36)}`;
                      const nextStage: WorkflowStage = {
                        id,
                        name: newStageName.trim(),
                        description: "Custom workflow stage",
                        order: inspectedWorkflow.stages.length + 1,
                        kind: newStageKind,
                        editableByRoles: ["chief_clerk_admin"],
                        redlineByRoles: ["chief_clerk_admin", "legislative_counsel"],
                        approverRoles: ["chief_clerk_admin", "legislative_counsel", "committee_chair"],
                        voterRoles: ["chief_clerk_admin", "committee_chair", "bill_sponsor", "floor_member"],
                        requiredApprovals: 1,
                      };
                      const updated: WorkflowDefinition = {
                        ...inspectedWorkflow,
                        version: inspectedWorkflow.version + 1,
                        stages: [...inspectedWorkflow.stages, nextStage],
                      };
                      if (draftWorkflow) {
                        setDraftWorkflow(updated);
                      } else {
                        await runMutation("save_workflow", { workflow: updated }, "Adding workflow stage...");
                      }
                      setNewStageName("");
                    }}
                  >
                    + Add Stage
                  </button>
                </div>
              </div>

              <div>
                <h3 style={{ fontSize: 15, marginBottom: 8 }}>
                  Automated Routing Transitions ({inspectedWorkflow.transitions.length})
                </h3>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {inspectedWorkflow.transitions.map((tr) => (
                    <div key={tr.id} style={{ padding: 8, borderRadius: 8, border: "1px solid var(--ow-border, #e2e8f0)", fontSize: 13 }}>
                      <strong>{tr.label}</strong>: <code>{tr.fromStageId}</code> &rarr; <code>{tr.toStageId}</code>{" "}
                      ({tr.trigger}
                      {tr.condition ? `, if ${tr.condition.field} ${tr.condition.operator} ${String(tr.condition.value ?? "")}` : ""})
                    </div>
                  ))}
                </div>
                <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                  <input
                    type="text"
                    placeholder="Transition label"
                    value={newTrLabel}
                    onChange={(e) => setNewTrLabel(e.target.value)}
                    style={inputStyle}
                  />
                  <select value={newTrFrom} onChange={(e) => setNewTrFrom(e.target.value)} style={inputStyle}>
                    {inspectedWorkflow.stages.map((s) => (
                      <option key={s.id} value={s.id}>
                        From: {s.name}
                      </option>
                    ))}
                  </select>
                  <select value={newTrTo} onChange={(e) => setNewTrTo(e.target.value)} style={inputStyle}>
                    {inspectedWorkflow.stages.map((s) => (
                      <option key={s.id} value={s.id}>
                        To: {s.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={newTrTrigger}
                    onChange={(e) => setNewTrTrigger(e.target.value as WorkflowTransition["trigger"])}
                    style={inputStyle}
                  >
                    <option value="approve">On Approve</option>
                    <option value="reject">On Disapprove</option>
                    <option value="submit">On Submit</option>
                    <option value="vote_pass">On Vote Pass</option>
                    <option value="vote_fail">On Vote Fail</option>
                  </select>
                  <button
                    type="button"
                    style={primaryBtnStyle}
                    onClick={async () => {
                      if (!newTrLabel.trim() || !newTrFrom || !newTrTo) return;
                      const tr: WorkflowTransition = {
                        id: `tr-${Date.now().toString(36)}`,
                        label: newTrLabel.trim(),
                        fromStageId: newTrFrom,
                        toStageId: newTrTo,
                        trigger: newTrTrigger,
                        allowedRoles: ["*"],
                        autoExecute: true,
                      };
                      const updated: WorkflowDefinition = {
                        ...inspectedWorkflow,
                        version: inspectedWorkflow.version + 1,
                        transitions: [...inspectedWorkflow.transitions, tr],
                      };
                      if (draftWorkflow) {
                        setDraftWorkflow(updated);
                      } else {
                        await runMutation("save_workflow", { workflow: updated }, "Adding routing rule...");
                      }
                      setNewTrLabel("");
                    }}
                  >
                    + Add Auto-Route
                  </button>
                </div>
              </div>
            </section>
          ) : null}

          {resolvedTab === "templates" ? (
            <section style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: 16 }}>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>
                Document Templates & Workflow Templates
              </h2>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))", gap: 12 }}>
                {workspace.templates.map((tpl) => (
                  <div key={tpl.id} style={{ padding: 14, borderRadius: 10, border: "1px solid var(--ow-border, #e2e8f0)", display: "flex", flexDirection: "column", gap: 8 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", color: "#0284c7" }}>
                      {tpl.domain} · {tpl.documentType}
                    </div>
                    <div style={{ fontWeight: 700 }}>{tpl.name}</div>
                    <div style={{ fontSize: 12, opacity: 0.78 }}>{tpl.description}</div>
                    {canCreateDoc ? (
                      <button
                        type="button"
                        style={primaryBtnStyle}
                        onClick={() =>
                          runMutation(
                            "create_document",
                            {
                              title: `New ${tpl.name}`,
                              templateId: tpl.id,
                            },
                            `Creating document from ${tpl.name}...`
                          ).then(() => setActiveTab("document"))
                        }
                      >
                        Instantiate Document
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>

              {canManageTemplates ? (
                <div style={{ paddingTop: 12, borderTop: "1px solid var(--ow-border, #e2e8f0)", display: "flex", flexDirection: "column", gap: 8 }}>
                  <h3 style={{ margin: 0, fontSize: 15 }}>Create Custom Document Template</h3>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <input
                      type="text"
                      placeholder="Template name"
                      value={newTplName}
                      onChange={(e) => setNewTplName(e.target.value)}
                      style={inputStyle}
                    />
                    <input
                      type="text"
                      placeholder="Identifier prefix (e.g. ORD)"
                      value={newTplPrefix}
                      onChange={(e) => setNewTplPrefix(e.target.value)}
                      style={inputStyle}
                    />
                    <input
                      type="text"
                      placeholder="Initial section heading"
                      value={newTplSectionHeading}
                      onChange={(e) => setNewTplSectionHeading(e.target.value)}
                      style={inputStyle}
                    />
                  </div>
                  <textarea
                    rows={2}
                    placeholder="Initial boilerplate text..."
                    value={newTplSectionBody}
                    onChange={(e) => setNewTplSectionBody(e.target.value)}
                    style={inputStyle}
                  />
                  <button
                    type="button"
                    style={{ ...primaryBtnStyle, alignSelf: "flex-start" }}
                    onClick={async () => {
                      if (!newTplName.trim()) return;
                      const now = new Date().toISOString();
                      const tpl: DocumentTemplate = {
                        id: `tpl-${Date.now().toString(36)}`,
                        name: newTplName.trim(),
                        description: "Custom organization template",
                        domain: workspace.tenant.domain,
                        documentType: "Custom Document",
                        defaultWorkflowId: activeWorkflow?.id ?? workspace.workflows[0].id,
                        identifierPrefix: newTplPrefix.trim() || "DOC",
                        fields: [],
                        defaultSections: [
                          {
                            id: "sec-1",
                            heading: newTplSectionHeading.trim() || "Section 1",
                            body: newTplSectionBody,
                            order: 1,
                          },
                        ],
                        createdAt: now,
                        updatedAt: now,
                      };
                      await runMutation("save_template", { template: tpl }, "Saving document template...");
                      setNewTplName("");
                      setNewTplSectionBody("");
                    }}
                  >
                    Save Document Template
                  </button>
                </div>
              ) : null}
            </section>
          ) : null}

          {resolvedTab === "plugins" && canManagePlugins ? (
            <section style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: 18 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>
                  Plugin System &amp; Custom Extensions
                </h2>
                <p style={{ margin: "4px 0 0", fontSize: 13, opacity: 0.78 }}>
                  Install prebuilt workflow packs, custom widgets, GenUI intents, and export formats into this tenant, or load your own JSON plugin manifest.
                </p>
              </div>

              <div>
                <h3 style={{ fontSize: 15, marginBottom: 8 }}>
                  Installed Tenant Plugins ({installedPlugins.length})
                </h3>
                {installedPlugins.length === 0 ? (
                  <p style={{ fontSize: 13, opacity: 0.75 }}>
                    No plugins installed in this tenant yet. Pick a pack below or paste a custom plugin manifest.
                  </p>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {installedPlugins.map((p) => (
                      <div
                        key={p.id}
                        style={{
                          padding: 12,
                          borderRadius: 10,
                          border: "1px solid var(--ow-border, #e2e8f0)",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 10,
                          flexWrap: "wrap",
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 700, fontSize: 14 }}>
                            {p.name} <span style={{ fontSize: 11, opacity: 0.7 }}>v{p.version}</span>
                          </div>
                          <div style={{ fontSize: 12, opacity: 0.78 }}>{p.description}</div>
                          <div style={{ fontSize: 11, opacity: 0.65, marginTop: 4 }}>
                            Workflows: {p.workflows?.length ?? 0} · Templates: {p.documentTemplates?.length ?? 0} · Widgets: {p.widgets?.length ?? 0} · Exporters: {p.exportFormats?.length ?? 0}
                          </div>
                        </div>
                        <div style={{ display: "flex", gap: 8 }}>
                          <button
                            type="button"
                            style={btnStyle}
                            onClick={() =>
                              runMutation(
                                "toggle_plugin",
                                { pluginId: p.id, enabled: !p.enabled },
                                `${p.enabled ? "Disabling" : "Enabling"} ${p.name}...`
                              )
                            }
                          >
                            {p.enabled ? "Disable" : "Enable"}
                          </button>
                          <button
                            type="button"
                            style={{ ...btnStyle, borderColor: "#b91c1c", color: "#b91c1c" }}
                            onClick={() =>
                              runMutation(
                                "uninstall_plugin",
                                { pluginId: p.id },
                                `Removing ${p.name}...`
                              )
                            }
                          >
                            Uninstall
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h3 style={{ fontSize: 15, marginBottom: 8 }}>Built-in Plugin Catalog</h3>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 12 }}>
                  {availableBuiltinPlugins.map((bp) => {
                    const isInstalled = installedPlugins.some((p) => p.id === bp.id);
                    return (
                      <div key={bp.id} style={{ padding: 14, borderRadius: 10, border: "1px solid var(--ow-border, #e2e8f0)", display: "flex", flexDirection: "column", gap: 8 }}>
                        <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", color: "#0284c7" }}>
                          {bp.domain || "general"} · v{bp.version}
                        </div>
                        <div style={{ fontWeight: 700 }}>{bp.name}</div>
                        <div style={{ fontSize: 12, opacity: 0.78 }}>{bp.description}</div>
                        <button
                          type="button"
                          style={isInstalled ? btnStyle : primaryBtnStyle}
                          onClick={() =>
                            runMutation(
                              "install_plugin",
                              { manifest: bp },
                              `Installing ${bp.name}...`
                            )
                          }
                        >
                          {isInstalled ? "Reinstall / Update Plugin" : "Install Plugin"}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div style={{ paddingTop: 12, borderTop: "1px solid var(--ow-border, #e2e8f0)", display: "flex", flexDirection: "column", gap: 10 }}>
                <h3 style={{ margin: 0, fontSize: 15 }}>Load Custom Plugin from URL or JSON</h3>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <input
                    type="url"
                    aria-label="Plugin manifest URL"
                    placeholder="https://example.org/my-plugin.json"
                    value={pluginUrlInput}
                    onChange={(e) => setPluginUrlInput(e.target.value)}
                    style={{ ...inputStyle, flex: "1 1 260px" }}
                  />
                  <button
                    type="button"
                    style={primaryBtnStyle}
                    onClick={async () => {
                      if (!pluginUrlInput.trim()) return;
                      setErrorMsg(null);
                      try {
                        const manifest = await PluginRegistry.loadManifestFromUrl(
                          pluginUrlInput.trim()
                        );
                        await runMutation(
                          "install_plugin",
                          { manifest },
                          `Installing ${manifest.name} from URL...`
                        );
                        setPluginUrlInput("");
                      } catch (err) {
                        setErrorMsg(
                          err instanceof Error ? err.message : "Failed to load plugin from URL"
                        );
                      }
                    }}
                  >
                    Load from URL
                  </button>
                </div>

                <textarea
                  rows={4}
                  aria-label="Custom plugin JSON manifest"
                  placeholder='Paste OpenWorkflowPluginManifest JSON ({ "id": "...", "name": "...", "version": "1.0.0", "description": "...", "enabled": true, "widgets": [...] })'
                  value={pluginJsonInput}
                  onChange={(e) => setPluginJsonInput(e.target.value)}
                  style={{ ...inputStyle, fontFamily: "monospace" }}
                />
                <button
                  type="button"
                  style={{ ...btnStyle, alignSelf: "flex-start" }}
                  onClick={async () => {
                    if (!pluginJsonInput.trim()) return;
                    setErrorMsg(null);
                    try {
                      const raw = JSON.parse(pluginJsonInput);
                      const manifest = PluginRegistry.validateManifest({
                        ...raw,
                        source: "custom",
                      });
                      await runMutation(
                        "install_plugin",
                        { manifest },
                        `Installing ${manifest.name}...`
                      );
                      setPluginJsonInput("");
                    } catch (err) {
                      setErrorMsg(
                        err instanceof Error ? err.message : "Invalid plugin JSON manifest"
                      );
                    }
                  }}
                >
                  Install Custom JSON Plugin
                </button>
              </div>
            </section>
          ) : null}

          {resolvedTab === "permissions" && canManageUsers ? (
            <section style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: 18 }}>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>
                Permissions Matrix & Member Administration
              </h2>

              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                  <thead>
                    <tr>
                      <th style={{ textAlign: "left", padding: 6, borderBottom: "1px solid var(--ow-border, #cbd5e1)" }}>
                        Permission
                      </th>
                      {workspace.roles.map((r) => (
                        <th key={r.id} style={{ textAlign: "center", padding: 6, borderBottom: "1px solid var(--ow-border, #cbd5e1)" }}>
                          {r.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {ALL_PERMISSIONS.map((perm) => (
                      <tr key={perm}>
                        <td style={{ padding: 6, borderBottom: "1px solid var(--ow-border, #e2e8f0)" }}>
                          <code>{perm}</code>
                        </td>
                        {workspace.roles.map((role) => {
                          const checked = role.permissions.includes(perm);
                          return (
                            <td key={role.id} style={{ textAlign: "center", padding: 6, borderBottom: "1px solid var(--ow-border, #e2e8f0)" }}>
                              <input
                                type="checkbox"
                                aria-label={`${role.name} ${perm}`}
                                checked={checked}
                                onChange={() => {
                                  const nextPerms = checked
                                    ? role.permissions.filter((p) => p !== perm)
                                    : [...role.permissions, perm];
                                  runMutation(
                                    "save_role",
                                    { role: { ...role, permissions: nextPerms } },
                                    `Updating ${role.name} permissions...`
                                  );
                                }}
                              />
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div>
                <h3 style={{ fontSize: 15, marginBottom: 8 }}>Tenant Members ({workspace.members.length})</h3>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {workspace.members.map((m) => {
                    const mRole = workspace.roles.find((r) => r.id === m.roleId);
                    const eff = resolveEffectivePermissions(m, mRole);
                    return (
                      <div key={m.uid} style={{ padding: 10, borderRadius: 8, border: "1px solid var(--ow-border, #e2e8f0)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                        <div>
                          <div style={{ fontWeight: 700, fontSize: 13 }}>
                            {m.displayName} {m.isSimulatedPersona ? "(Demo Persona)" : ""}
                          </div>
                          <div style={{ fontSize: 12, opacity: 0.75 }}>
                            {m.email} · {eff.size} active permissions
                          </div>
                        </div>
                        <select
                          aria-label={`Role for ${m.displayName}`}
                          value={m.roleId}
                          onChange={(e) =>
                            runMutation(
                              "update_member_permissions",
                              { targetUid: m.uid, roleId: e.target.value },
                              `Assigning role to ${m.displayName}...`
                            )
                          }
                          style={inputStyle}
                        >
                          {workspace.roles.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>

                <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
                  <input
                    type="text"
                    placeholder="New member display name"
                    value={newMemberName}
                    onChange={(e) => setNewMemberName(e.target.value)}
                    style={inputStyle}
                  />
                  <input
                    type="email"
                    placeholder="Email address"
                    value={newMemberEmail}
                    onChange={(e) => setNewMemberEmail(e.target.value)}
                    style={inputStyle}
                  />
                  <select
                    aria-label="New member role"
                    value={newMemberRoleId}
                    onChange={(e) => setNewMemberRoleId(e.target.value)}
                    style={inputStyle}
                  >
                    {workspace.roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    style={primaryBtnStyle}
                    onClick={async () => {
                      if (!newMemberName.trim() || !newMemberEmail.trim()) return;
                      await runMutation(
                        "upsert_member",
                        {
                          member: {
                            uid: `user-${Date.now().toString(36)}`,
                            displayName: newMemberName.trim(),
                            email: newMemberEmail.trim(),
                            roleId: newMemberRoleId || workspace.roles[0].id,
                            joinedAt: new Date().toISOString(),
                          },
                        },
                        "Adding member..."
                      );
                      setNewMemberName("");
                      setNewMemberEmail("");
                    }}
                  >
                    + Add User
                  </button>
                </div>
              </div>

              <div style={{ paddingTop: 14, borderTop: "1px solid var(--ow-border, #e2e8f0)", display: "flex", flexDirection: "column", gap: 10 }}>
                <h3 style={{ margin: 0, fontSize: 15 }}>
                  Enterprise OIDC / Entra ID / Okta Group-to-Role Sync ({workspace.tenant.identityGroupMappings?.length ?? 0})
                </h3>
                {(workspace.tenant.identityGroupMappings ?? []).map((map) => (
                  <div key={map.id} style={{ padding: 8, borderRadius: 8, border: "1px solid var(--ow-border, #e2e8f0)", display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, gap: 8, flexWrap: "wrap" }}>
                    <span>
                      <strong>{map.provider.toUpperCase()}</strong> · Group <code>{map.externalGroupName}</code> ({map.externalGroupId}) &rarr; <code>{map.targetRoleId}</code>
                    </span>
                    <button
                      type="button"
                      style={btnStyle}
                      onClick={() =>
                        runMutation(
                          "sync_identity_groups",
                          {
                            mappings: (workspace.tenant.identityGroupMappings ?? []).filter(
                              (m) => m.id !== map.id
                            ),
                          },
                          "Removing IdP group mapping..."
                        )
                      }
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <select
                    aria-label="IdP provider"
                    value={ssoProvider}
                    onChange={(e) => setSsoProvider(e.target.value as IdentityProviderKind)}
                    style={inputStyle}
                  >
                    <option value="entra_id">Microsoft Entra ID</option>
                    <option value="okta">Okta</option>
                    <option value="google_workspace">Google Workspace</option>
                    <option value="oidc">Generic OIDC</option>
                  </select>
                  <input
                    type="text"
                    placeholder="External Group Object ID"
                    value={ssoGroupId}
                    onChange={(e) => setSsoGroupId(e.target.value)}
                    style={inputStyle}
                  />
                  <input
                    type="text"
                    placeholder="Group Name (e.g. SG-Clerks)"
                    value={ssoGroupName}
                    onChange={(e) => setSsoGroupName(e.target.value)}
                    style={inputStyle}
                  />
                  <select
                    aria-label="Mapped workspace role"
                    value={ssoTargetRoleId}
                    onChange={(e) => setSsoTargetRoleId(e.target.value)}
                    style={inputStyle}
                  >
                    {workspace.roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    style={primaryBtnStyle}
                    onClick={async () => {
                      if (!ssoGroupId.trim() || !ssoGroupName.trim()) return;
                      const nextMapping: IdentityGroupMapping = {
                        id: `idp-${Date.now().toString(36)}`,
                        provider: ssoProvider,
                        externalGroupId: ssoGroupId.trim(),
                        externalGroupName: ssoGroupName.trim(),
                        targetRoleId: ssoTargetRoleId || workspace.roles[0].id,
                        priority: 100,
                      };
                      await runMutation(
                        "sync_identity_groups",
                        {
                          mappings: [
                            ...(workspace.tenant.identityGroupMappings ?? []),
                            nextMapping,
                          ],
                        },
                        "Saving SSO group mapping..."
                      );
                      setSsoGroupId("");
                      setSsoGroupName("");
                    }}
                  >
                    + Bind IdP Group
                  </button>
                </div>

                {activeDoc && activeStage ? (
                  <details style={{ marginTop: 6 }}>
                    <summary style={{ fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
                      Preview Signed Off-App Approval Card (Teams / Slack / Email JSON)
                    </summary>
                    <pre
                      style={{
                        marginTop: 8,
                        padding: 10,
                        borderRadius: 8,
                        border: "1px solid var(--ow-border, #e2e8f0)",
                        fontSize: 11,
                        overflowX: "auto",
                      }}
                    >
                      {JSON.stringify(
                        buildApprovalCardPayloads({
                          doc: activeDoc,
                          stage: activeStage,
                          approveUrl: "https://app.example.gov/api/action-tokens/execute?decision=approved",
                          rejectUrl: "https://app.example.gov/api/action-tokens/execute?decision=rejected",
                          viewUrl: "https://app.example.gov/open-workflow/app",
                        }).teamsAdaptiveCard,
                        null,
                        2
                      )}
                    </pre>
                  </details>
                ) : null}
              </div>
            </section>
          ) : null}

          {resolvedTab === "publish" && canPublishPublic && activeDoc ? (
            <section style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: 14 }}>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>
                Clerk Public Portal Publishing
              </h2>
              <p style={{ margin: 0, fontSize: 13, opacity: 0.8 }}>
                Publishing creates a clean snapshot of <strong>{activeDoc.identifier}</strong> without internal comments or pending counsel redlines, and exposes only public-safe history and live roll-call votes.
              </p>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <button
                  type="button"
                  style={primaryBtnStyle}
                  onClick={() =>
                    runMutation(
                      "publish_clean",
                      { documentId: activeDoc.id },
                      "Publishing clean document to Public Portal..."
                    )
                  }
                >
                  {activeDoc.publicRelease.published
                    ? "Update Published Clean Snapshot"
                    : "Publish Clean Snapshot to Public Portal"}
                </button>
                {activeDoc.publicRelease.published &&
                hasPermission(activeMember, activeRole, "public:unpublish") ? (
                  <button
                    type="button"
                    style={{ ...btnStyle, borderColor: "#b91c1c", color: "#b91c1c" }}
                    onClick={() =>
                      runMutation(
                        "unpublish_clean",
                        { documentId: activeDoc.id },
                        "Removing from Public Portal..."
                      )
                    }
                  >
                    Unpublish from Public Portal
                  </button>
                ) : null}
              </div>

              <div style={{ paddingTop: 10, borderTop: "1px solid var(--ow-border, #e2e8f0)" }}>
                <h3 style={{ fontSize: 14, margin: "0 0 8px" }}>
                  Currently Published Releases ({workspace.publicReleases.length})
                </h3>
                {workspace.publicReleases.map((rel) => (
                  <div key={rel.documentId} style={{ fontSize: 13, padding: "6px 0" }}>
                    <strong>{rel.identifier}</strong>: {rel.title} · Clean v{rel.publishedVersion} ·{" "}
                    {rel.stageName}
                  </div>
                ))}
              </div>

              <div
                data-testid="governance-webhooks-panel"
                style={{
                  paddingTop: 12,
                  borderTop: "1px solid var(--ow-border, #e2e8f0)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                <h3 style={{ fontSize: 15, margin: 0 }}>
                  Outbound Webhooks, Retention Policy &amp; SIEM Compliance
                </h3>
                <div style={{ fontSize: 12, opacity: 0.78 }}>
                  Configured webhooks ({(workspace.tenant.webhooks ?? []).length}): dispatch HMAC-SHA256 signed events to Slack, Microsoft Teams, Discord, or custom automation endpoints.
                </div>
                {(workspace.tenant.webhooks ?? []).map((wh) => (
                  <div
                    key={wh.id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                      fontSize: 12,
                      padding: 8,
                      borderRadius: 8,
                      border: "1px solid var(--ow-border, #e2e8f0)",
                    }}
                  >
                    <span>
                      <strong>[{(wh.format ?? "json").toUpperCase()}]</strong> <code>{wh.url}</code>
                    </span>
                    <button
                      type="button"
                      style={{ ...btnStyle, padding: "4px 8px", fontSize: 11, color: "#dc2626" }}
                      onClick={() =>
                        runMutation(
                          "update_tenant_settings",
                          {
                            patch: {
                              webhooks: (workspace.tenant.webhooks ?? []).filter(
                                (item) => item.id !== wh.id
                              ),
                            },
                          },
                          "Removing webhook subscription..."
                        )
                      }
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <input
                    type="url"
                    aria-label="Webhook endpoint URL"
                    placeholder="https://hooks.slack.com/services/..."
                    value={newWebhookUrl}
                    onChange={(e) => setNewWebhookUrl(e.target.value)}
                    style={{ ...inputStyle, flex: "1 1 220px" }}
                  />
                  <select
                    aria-label="Webhook payload format"
                    value={newWebhookFormat}
                    onChange={(e) =>
                      setNewWebhookFormat(e.target.value as NonNullable<WebhookSubscription["format"]>)
                    }
                    style={inputStyle}
                  >
                    <option value="slack">Slack Block Kit</option>
                    <option value="teams">Microsoft Teams Card</option>
                    <option value="discord">Discord Embed</option>
                    <option value="json">Signed JSON</option>
                  </select>
                  <input
                    type="text"
                    aria-label="Webhook signing secret"
                    placeholder="HMAC signing secret"
                    value={newWebhookSecret}
                    onChange={(e) => setNewWebhookSecret(e.target.value)}
                    style={{ ...inputStyle, width: 170 }}
                  />
                  <button
                    type="button"
                    style={btnStyle}
                    onClick={async () => {
                      if (!newWebhookUrl.trim()) return;
                      const nextHook: WebhookSubscription = {
                        id: `wh-${Date.now().toString(36)}`,
                        url: newWebhookUrl.trim(),
                        secret: newWebhookSecret.trim() || "ow_whsec_default",
                        events: ["*"],
                        enabled: true,
                        format: newWebhookFormat,
                        createdAt: new Date().toISOString(),
                      };
                      await runMutation(
                        "update_tenant_settings",
                        {
                          patch: {
                            webhooks: [...(workspace.tenant.webhooks ?? []), nextHook],
                          },
                        },
                        "Saving webhook subscription..."
                      );
                      setNewWebhookUrl("");
                    }}
                  >
                    + Add Webhook
                  </button>
                </div>

                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", fontSize: 12 }}>
                  <span>Retention Auto-Archive (days):</span>
                  <input
                    type="number"
                    min={1}
                    aria-label="Retention archive days"
                    value={retentionDaysInput}
                    onChange={(e) => setRetentionDaysInput(e.target.value)}
                    style={{ ...inputStyle, width: 90, padding: "4px 8px" }}
                  />
                  <button
                    type="button"
                    style={btnStyle}
                    onClick={() =>
                      runMutation(
                        "update_tenant_settings",
                        {
                          patch: {
                            retentionPolicy: {
                              enabled: true,
                              archiveAfterDays: Math.max(1, Number(retentionDaysInput) || 365),
                              respectLegalHold: true,
                            },
                          },
                        },
                        "Updating retention policy..."
                      )
                    }
                  >
                    Enable Retention Policy
                  </button>
                  <button
                    type="button"
                    style={btnStyle}
                    onClick={() =>
                      runMutation(
                        "run_scheduled_maintenance",
                        {},
                        "Running SLA & retention maintenance..."
                      )
                    }
                  >
                    Run Scheduled SLA &amp; Retention Tick
                  </button>
                </div>
              </div>
            </section>
          ) : null}

          {resolvedTab === "board" ? (
            <WorkspaceBoardView
              workspace={workspace}
              activeWorkflow={activeWorkflow}
              canBulkOperate={Boolean(
                activeMember &&
                  activeRole &&
                  (hasPermission(activeMember, activeRole, "workflow:design") ||
                    hasPermission(activeMember, activeRole, "workflow:override") ||
                    hasPermission(activeMember, activeRole, "document:edit"))
              )}
              onSelectDocument={(id) => {
                setSelectedDocId(id);
                setActiveTab("document");
              }}
              onBulkAction={async (input) => {
                await runMutation("bulk_action", input, "Executing bulk operation...");
              }}
              onRunMaintenance={async () => {
                await runMutation(
                  "run_scheduled_maintenance",
                  {},
                  "Evaluating SLA & retention schedules..."
                );
              }}
              onExportSiem={
                engine
                  ? async (format) => {
                      if (!activeMember) return;
                      const out = await engine.exportSiemAuditLog({
                        tenantId: workspace.tenant.id,
                        actorUid: activeMember.uid,
                        format,
                      });
                      triggerDownload(
                        out.filename,
                        out.mimeType,
                        new TextEncoder().encode(out.content)
                      );
                    }
                  : undefined
              }
            />
          ) : null}
        </main>
      </div>
    </div>
  );
}
