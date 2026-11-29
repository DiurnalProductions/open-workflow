import type {
  ArtifactStorageAdapter,
  FulfillmentAdapter,
  PublicMirrorAdapter,
  WorkflowBackendAdapter,
} from "../adapters/types";
import {
  WebhookDispatcher,
  type OutboundWebhookEvent,
} from "./webhooks";
import { verifySignedActionToken, type ActionDecisionType } from "./action-tokens";
import {
  DEFAULT_SAFE_BUNDLE_VALIDATOR,
  computeArtifactDiffs,
  inferMimeType,
  inspectZipArchive,
  mergeValidationReports,
  packFilesIntoZip,
  sanitizeArchivePath,
  type ArtifactValidator,
} from "./artifacts";
import {
  computeRevisionHash,
  computeSignatureDigest,
  sha256BytesHex,
  sha256Hex,
  verifyRevisionChain,
  type AuditSignature,
  type ChainVerificationResult,
} from "./audit-ledger";
import { computeDocumentDiff } from "./diff";
import {
  resolveRoleFromIdentityGroups,
  type ExternalIdentityClaims,
  type IdentitySyncResult,
} from "./identity-sync";
import { DocumentImporterRegistry, type DocumentImporter } from "./importers";
import {
  addBusinessHours,
  inspectDocumentBlockers,
  type DocumentDiagnosticReport,
} from "./workflow-diagnostics";
import {
  assertPermission,
  canApproveAtStage,
  canEditAtStage,
  canRedlineAtStage,
  canVoteAtStage,
  hasPermission,
} from "./permissions";

export class ConcurrencyConflictError extends Error {
  readonly expectedVersion?: number;
  readonly actualVersion: number;
  readonly conflictingSectionIds: string[];

  constructor(
    message: string,
    actualVersion: number,
    expectedVersion?: number,
    conflictingSectionIds: string[] = []
  ) {
    super(message);
    this.name = "ConcurrencyConflictError";
    this.actualVersion = actualVersion;
    this.expectedVersion = expectedVersion;
    this.conflictingSectionIds = conflictingSectionIds;
  }
}
import {
  PluginManifestSchema,
  type ApprovalRecord,
  type ArtifactDiffEntry,
  type ArtifactValidationReport,
  type DocumentComment,
  type DocumentRevision,
  type DocumentSection,
  type DocumentTemplate,
  type OpenWorkflowPluginManifest,
  type Permission,
  type ProposedAmendment,
  type PublicPortalData,
  type PublicRelease,
  type RoleDefinition,
  type SubmissionCommerceConfig,
  type SubmissionFulfillmentRecord,
  type SubmissionKind,
  type SubmissionLink,
  type Tenant,
  type TenantMember,
  type TenantWorkspaceState,
  type TransitionCondition,
  type UiProfile,
  type VoteBallot,
  type VoteSession,
  type WebhookDeliveryRecord,
  type WorkflowArtifact,
  type WorkflowDefinition,
  type WorkflowDocument,
  type WorkflowStage,
  type WorkflowTransition,
} from "./types";

function makeId(prefix: string): string {
  const random = Math.random().toString(36).slice(2, 10);
  const time = Date.now().toString(36);
  return `${prefix}-${time}-${random}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

function getPathValue(source: Record<string, unknown>, path: string): unknown {
  const parts = path.split(".");
  let cursor: unknown = source;
  for (const part of parts) {
    if (cursor && typeof cursor === "object" && part in (cursor as Record<string, unknown>)) {
      cursor = (cursor as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return cursor;
}

export function evaluateCondition(
  doc: WorkflowDocument,
  condition?: TransitionCondition
): boolean {
  if (!condition) return true;
  const scope: Record<string, unknown> = {
    status: doc.status,
    documentType: doc.documentType,
    identifier: doc.identifier,
    currentStageId: doc.currentStageId,
    metadata: doc.metadata,
  };
  const actual = getPathValue(scope, condition.field);

  switch (condition.operator) {
    case "eq":
      return actual === condition.value;
    case "neq":
      return actual !== condition.value;
    case "gt":
      return typeof actual === "number" && typeof condition.value === "number" && actual > condition.value;
    case "lt":
      return typeof actual === "number" && typeof condition.value === "number" && actual < condition.value;
    case "contains":
      if (typeof actual === "string" && typeof condition.value === "string") {
        return actual.toLowerCase().includes(condition.value.toLowerCase());
      }
      if (Array.isArray(actual)) {
        return actual.includes(condition.value);
      }
      return false;
    case "truthy":
      return Boolean(actual);
    default:
      return false;
  }
}

export interface ActorResolution {
  member: TenantMember;
  role: RoleDefinition;
}

export interface WorkflowEngineHookEvent {
  tenantId: string;
  action: string;
  documentId?: string;
  actorUid: string;
  document?: WorkflowDocument;
  release?: PublicRelease;
  fulfillment?: SubmissionFulfillmentRecord;
}

export type WorkflowEngineHook = (event: WorkflowEngineHookEvent) => void | Promise<void>;

export interface WorkflowEngineOptions {
  pluginHooks?: WorkflowEngineHook[];
  artifactStorage?: ArtifactStorageAdapter;
  validators?: ArtifactValidator[];
  fulfillmentAdapters?: FulfillmentAdapter[];
  inlineBlobLimitBytes?: number;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(b64, "base64"));
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function stripInlineBlobs(artifacts?: WorkflowArtifact[]): WorkflowArtifact[] | undefined {
  if (!artifacts) return undefined;
  return artifacts.map((art) => {
    const copy: WorkflowArtifact = { ...art };
    delete copy.inlineBase64;
    return copy;
  });
}

export class WorkflowEngine {
  readonly backend: WorkflowBackendAdapter;
  readonly publicMirror?: PublicMirrorAdapter;
  readonly artifactStorage?: ArtifactStorageAdapter;
  private readonly pluginHooks: WorkflowEngineHook[];
  private readonly validators: ArtifactValidator[];
  private readonly fulfillmentAdapters: FulfillmentAdapter[];
  private readonly inlineBlobLimitBytes: number;

  constructor(
    backend: WorkflowBackendAdapter,
    publicMirror?: PublicMirrorAdapter,
    options?: WorkflowEngineOptions
  ) {
    this.backend = backend;
    this.publicMirror = publicMirror;
    this.artifactStorage = options?.artifactStorage;
    this.pluginHooks = options?.pluginHooks ?? [];
    this.validators = options?.validators ?? [];
    this.fulfillmentAdapters = options?.fulfillmentAdapters ?? [];
    this.inlineBlobLimitBytes = options?.inlineBlobLimitBytes ?? 262144;
  }

  private async emitHook(event: WorkflowEngineHookEvent): Promise<void> {
    for (const hook of this.pluginHooks) {
      await hook(event);
    }
  }

  async createTenant(tenant: Tenant): Promise<Tenant> {
    await this.backend.saveTenant(tenant);
    return tenant;
  }

  async seedWorkspace(state: TenantWorkspaceState): Promise<TenantWorkspaceState> {
    if (this.backend.seedWorkspace) {
      await this.backend.seedWorkspace(state);
      return state;
    }
    await this.backend.saveTenant(state.tenant);
    for (const role of state.roles) {
      await this.backend.saveRole(state.tenant.id, role);
    }
    for (const member of state.members) {
      await this.backend.saveMember(state.tenant.id, member);
    }
    for (const workflow of state.workflows) {
      await this.backend.saveWorkflow(state.tenant.id, workflow);
    }
    for (const template of state.templates) {
      await this.backend.saveTemplate(state.tenant.id, template);
    }
    for (const doc of state.documents) {
      await this.backend.saveDocument(state.tenant.id, doc);
      const revisions = state.revisionsByDocument[doc.id] ?? [];
      for (const rev of revisions) {
        await this.backend.appendRevision(state.tenant.id, rev);
      }
    }
    for (const release of state.publicReleases) {
      await this.backend.savePublicRelease(state.tenant.id, release);
    }
    for (const plugin of state.installedPlugins ?? []) {
      await this.backend.savePlugin(state.tenant.id, plugin);
    }
    return state;
  }

  async getTenantWorkspace(tenantId: string): Promise<TenantWorkspaceState> {
    const tenant = await this.backend.getTenant(tenantId);
    if (!tenant) {
      throw new Error(`Tenant "${tenantId}" not found`);
    }
    const [roles, members, workflows, templates, documents, publicReleases, installedPlugins] =
      await Promise.all([
        this.backend.listRoles(tenantId),
        this.backend.listMembers(tenantId),
        this.backend.listWorkflows(tenantId),
        this.backend.listTemplates(tenantId),
        this.backend.listDocuments(tenantId),
        this.backend.listPublicReleases(tenantId),
        this.backend.listPlugins(tenantId),
      ]);

    const revisionsByDocument: Record<string, DocumentRevision[]> = {};
    for (const doc of documents) {
      const revs = await this.backend.listRevisions(tenantId, doc.id);
      revisionsByDocument[doc.id] = revs.sort((a, b) => a.versionNumber - b.versionNumber);
    }

    return {
      tenant,
      roles,
      members,
      workflows,
      templates,
      documents: documents.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      revisionsByDocument,
      publicReleases: publicReleases.filter((r) => r.published),
      installedPlugins,
    };
  }

  async resolveActor(tenantId: string, actorUid: string): Promise<ActorResolution> {
    const member = await this.backend.getMember(tenantId, actorUid);
    if (!member) {
      throw new Error(`User "${actorUid}" is not a member of tenant "${tenantId}"`);
    }
    const roles = await this.backend.listRoles(tenantId);
    const role = roles.find((r) => r.id === member.roleId);
    if (!role) {
      throw new Error(`Role "${member.roleId}" not found in tenant "${tenantId}"`);
    }
    return { member, role };
  }

  private async getDocAndWorkflow(
    tenantId: string,
    documentId: string
  ): Promise<{ doc: WorkflowDocument; workflow: WorkflowDefinition; stage: WorkflowStage }> {
    const doc = await this.backend.getDocument(tenantId, documentId);
    if (!doc) {
      throw new Error(`Document "${documentId}" not found in tenant "${tenantId}"`);
    }
    const workflow = await this.backend.getWorkflow(tenantId, doc.workflowId);
    if (!workflow) {
      throw new Error(`Workflow "${doc.workflowId}" not found`);
    }
    const stage = workflow.stages.find((s) => s.id === doc.currentStageId);
    if (!stage) {
      throw new Error(`Stage "${doc.currentStageId}" not found in workflow "${workflow.id}"`);
    }
    return { doc, workflow, stage };
  }

  private async recordRevision(
    tenantId: string,
    doc: WorkflowDocument,
    stage: WorkflowStage,
    actor: ActorResolution,
    actionType: DocumentRevision["actionType"],
    summary: string,
    previousSections: DocumentSection[],
    publicVisible: boolean,
    attestationStatement?: string,
    artifactDiffs?: ArtifactDiffEntry[]
  ): Promise<DocumentRevision> {
    const existing = await this.backend.listRevisions(tenantId, doc.id);
    const sorted = [...existing].sort((a, b) => a.versionNumber - b.versionNumber);
    const latest = sorted[sorted.length - 1];
    const prevHash = latest?.entryHash ?? "GENESIS";
    const timestamp = doc.updatedAt || nowIso();

    const snapshot = {
      title: doc.title,
      subtitle: doc.subtitle,
      sections: doc.sections.map((s) => ({ ...s })),
      metadata: { ...doc.metadata },
      artifacts: stripInlineBlobs(doc.artifacts),
    };

    const entryHash = await computeRevisionHash(
      {
        documentId: doc.id,
        versionNumber: doc.versionNumber,
        stageId: stage.id,
        actorUid: actor.member.uid,
        actionType,
        summary,
        timestamp,
        snapshot,
      },
      prevHash
    );

    let signature: AuditSignature | undefined;
    if (attestationStatement && attestationStatement.trim()) {
      const contentHash = await sha256Hex(JSON.stringify(snapshot));
      const digest = await computeSignatureDigest({
        documentId: doc.id,
        versionNumber: doc.versionNumber,
        stageId: stage.id,
        signerUid: actor.member.uid,
        statement: attestationStatement.trim(),
        signedAt: timestamp,
        contentHash,
      });
      signature = {
        signerUid: actor.member.uid,
        signerName: actor.member.displayName,
        signerRole: actor.role.name,
        statement: attestationStatement.trim(),
        signedAt: timestamp,
        digest,
      };
    }

    const rev: DocumentRevision = {
      id: makeId("rev"),
      documentId: doc.id,
      versionNumber: doc.versionNumber,
      stageId: stage.id,
      stageName: stage.name,
      actorUid: actor.member.uid,
      actorName: actor.member.displayName,
      actorRole: actor.role.name,
      actionType,
      summary,
      publicVisible,
      timestamp,
      prevHash,
      entryHash,
      signature,
      snapshot,
      diffs: computeDocumentDiff(previousSections, doc.sections),
      artifactDiffs,
    };
    await this.backend.appendRevision(tenantId, rev);
    return rev;
  }

  private assertNotUnderLegalHold(doc: WorkflowDocument): void {
    if (doc.legalHold?.active) {
      throw new Error(
        `Document "${doc.identifier}" is under an active Legal Hold (${doc.legalHold.reason})`
      );
    }
  }

  private assertSectionWriteAccess(
    actor: ActorResolution,
    stage: WorkflowStage,
    section: DocumentSection | undefined
  ): void {
    const isOverride = hasPermission(actor.member, actor.role, "workflow:override");
    if (section?.editableByRoles && section.editableByRoles.length > 0) {
      const canEditSpecificSection =
        section.editableByRoles.includes(actor.role.id) &&
        hasPermission(actor.member, actor.role, "document:edit");
      if (!canEditSpecificSection && !isOverride) {
        assertPermission(
          actor.member,
          actor.role,
          "document:edit",
          `Section "${section.heading}" is restricted to roles: ${section.editableByRoles.join(", ")}`
        );
        throw new Error(
          `Section "${section.heading}" is restricted to roles: ${section.editableByRoles.join(", ")}`
        );
      }
      return;
    }
    if (!canEditAtStage(actor.member, actor.role, stage)) {
      assertPermission(actor.member, actor.role, "document:edit", `Cannot edit in stage "${stage.name}"`);
      throw new Error(`Role "${actor.role.name}" cannot directly edit in stage "${stage.name}"`);
    }
  }

  async verifyDocumentAuditChain(
    tenantId: string,
    documentId: string
  ): Promise<ChainVerificationResult> {
    const revisions = await this.backend.listRevisions(tenantId, documentId);
    return verifyRevisionChain(revisions);
  }

  private pickAutoTransition(
    doc: WorkflowDocument,
    workflow: WorkflowDefinition,
    trigger: WorkflowTransition["trigger"],
    roleId: string
  ): WorkflowTransition | undefined {
    const candidates = workflow.transitions.filter(
      (t) =>
        t.fromStageId === doc.currentStageId &&
        t.trigger === trigger &&
        t.autoExecute &&
        (t.allowedRoles.includes(roleId) || t.allowedRoles.includes("*"))
    );
    const conditionalMatch = candidates.find((t) => t.condition && evaluateCondition(doc, t.condition));
    if (conditionalMatch) return conditionalMatch;
    return candidates.find((t) => !t.condition);
  }

  private deriveStatusFromStage(stage: WorkflowStage): WorkflowDocument["status"] {
    if (stage.kind === "terminal") {
      return stage.id.includes("reject") ? "rejected" : "completed";
    }
    return "active";
  }

  private assertLayoverElapsed(
    doc: WorkflowDocument,
    stage: WorkflowStage,
    actor: ActorResolution,
    referenceNowIso: string
  ): void {
    if (!stage.slaConfig || stage.slaConfig.kind !== "mandatory_layover") return;
    if (hasPermission(actor.member, actor.role, "workflow:override")) return;
    const enteredAt = doc.stageEnteredAt || doc.updatedAt;
    const dueIso = addBusinessHours(
      enteredAt,
      stage.slaConfig.durationHours,
      Boolean(stage.slaConfig.businessDaysOnly)
    );
    if (Date.parse(referenceNowIso) < Date.parse(dueIso)) {
      throw new Error(
        `Mandatory layover in "${stage.name}" has not elapsed (eligible after ${dueIso})`
      );
    }
  }

  private resolveTransitionBranchState(
    workflow: WorkflowDefinition,
    transition: WorkflowTransition | undefined,
    targetStage: WorkflowStage,
    enteredAt: string
  ): {
    activeBranchStageIds: string[];
    completedBranchStageIds: string[];
    branchEnteredAt: Record<string, string>;
  } {
    const fanOut =
      transition?.fanOutStageIds && transition.fanOutStageIds.length > 0
        ? transition.fanOutStageIds
        : targetStage.kind === "parallel_join" && targetStage.parallelBranchStageIds
          ? targetStage.parallelBranchStageIds
          : [];
    if (fanOut.length === 0) {
      return {
        activeBranchStageIds: [],
        completedBranchStageIds: [],
        branchEnteredAt: {},
      };
    }
    const validBranches = fanOut.filter((id) => workflow.stages.some((s) => s.id === id));
    const branchEnteredAt: Record<string, string> = {};
    for (const id of validBranches) {
      branchEnteredAt[id] = enteredAt;
    }
    return {
      activeBranchStageIds: validBranches,
      completedBranchStageIds: [],
      branchEnteredAt,
    };
  }

  private isJoinSatisfied(
    joinStage: WorkflowStage,
    totalBranches: number,
    completedCount: number
  ): boolean {
    const policy = joinStage.joinPolicy ?? "all";
    if (policy === "any") return completedCount >= 1;
    if (policy === "quorum") {
      const needed = joinStage.joinQuorumCount ?? Math.ceil(totalBranches / 2);
      return completedCount >= needed;
    }
    return completedCount >= totalBranches;
  }

  async createDocument(input: {
    tenantId: string;
    actorUid: string;
    title: string;
    subtitle?: string;
    identifier?: string;
    documentType?: string;
    submissionKind?: SubmissionKind;
    commerce?: Partial<SubmissionCommerceConfig>;
    templateId?: string;
    workflowId?: string;
    sections?: DocumentSection[];
    metadata?: Record<string, unknown>;
  }): Promise<WorkflowDocument> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    assertPermission(actor.member, actor.role, "document:create");

    const template = input.templateId
      ? await this.backend.getTemplate(input.tenantId, input.templateId)
      : null;

    const workflowId = input.workflowId || template?.defaultWorkflowId;
    if (!workflowId) {
      throw new Error("A workflowId or templateId with a defaultWorkflowId is required");
    }
    const workflow = await this.backend.getWorkflow(input.tenantId, workflowId);
    if (!workflow) {
      throw new Error(`Workflow "${workflowId}" not found`);
    }
    const sortedStages = [...workflow.stages].sort((a, b) => a.order - b.order);
    const initialStage = sortedStages[0];
    if (!initialStage) {
      throw new Error(`Workflow "${workflow.id}" has no stages`);
    }

    const baseMetadata: Record<string, unknown> = {};
    if (template) {
      for (const field of template.fields) {
        if (field.defaultValue !== undefined) {
          baseMetadata[field.key] = field.defaultValue;
        }
      }
    }
    const mergedMetadata = { ...baseMetadata, ...(input.metadata ?? {}) };
    const sections =
      input.sections && input.sections.length > 0
        ? input.sections.map((s, idx) => ({ ...s, order: s.order ?? idx + 1, version: s.version ?? 1 }))
        : template
          ? template.defaultSections.map((s) => ({ ...s, id: makeId("sec"), version: 1 }))
          : [{ id: makeId("sec"), heading: "Section 1. Purpose", body: "", order: 1, version: 1 }];

    const timestamp = nowIso();
    const docId = makeId("doc");
    const identifier =
      input.identifier ||
      `${template?.identifierPrefix ?? "DOC"}-${Math.floor(1000 + Math.random() * 9000)}`;

    const resolvedSubmissionKind: SubmissionKind =
      input.submissionKind ?? template?.submissionKind ?? "document";
    const mergedCommerce: SubmissionCommerceConfig | undefined =
      input.commerce || template?.defaultCommerce
        ? {
            enabled: input.commerce?.enabled ?? template?.defaultCommerce?.enabled ?? false,
            priceCents: Math.max(
              0,
              Math.round(input.commerce?.priceCents ?? template?.defaultCommerce?.priceCents ?? 0)
            ),
            currency: input.commerce?.currency ?? template?.defaultCommerce?.currency ?? "usd",
            platformFeeBps: Math.min(
              5000,
              Math.max(
                0,
                Math.round(
                  input.commerce?.platformFeeBps ??
                    template?.defaultCommerce?.platformFeeBps ??
                    1000
                )
              )
            ),
            creatorUid: input.commerce?.creatorUid ?? actor.member.uid,
            creatorEmail: input.commerce?.creatorEmail ?? actor.member.email,
            creatorPayoutAccountId: input.commerce?.creatorPayoutAccountId,
            creatorPayoutStatus: input.commerce?.creatorPayoutStatus ?? "unlinked",
            licenseType: input.commerce?.licenseType ?? template?.defaultCommerce?.licenseType,
            productId: input.commerce?.productId,
            checkoutUrl: input.commerce?.checkoutUrl,
          }
        : undefined;

    const doc: WorkflowDocument = {
      id: docId,
      tenantId: input.tenantId,
      identifier,
      title: input.title,
      subtitle: input.subtitle,
      documentType: input.documentType || template?.documentType || "Document",
      submissionKind: resolvedSubmissionKind,
      templateId: template?.id,
      workflowId: workflow.id,
      currentStageId: initialStage.id,
      status: this.deriveStatusFromStage(initialStage),
      versionNumber: 1,
      stageEnteredAt: timestamp,
      sections,
      metadata: mergedMetadata,
      artifacts: [],
      commerce: mergedCommerce,
      amendments: [],
      comments: [],
      approvals: [],
      votes: [],
      publicRelease: { published: false },
      createdByUid: actor.member.uid,
      createdByName: actor.member.displayName,
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    await this.backend.saveDocument(input.tenantId, doc);
    await this.recordRevision(
      input.tenantId,
      doc,
      initialStage,
      actor,
      "create",
      `Introduced ${doc.identifier}: ${doc.title}`,
      [],
      true
    );
    return doc;
  }

  async updateDocument(input: {
    tenantId: string;
    documentId: string;
    actorUid: string;
    title?: string;
    subtitle?: string;
    identifier?: string;
    sections?: DocumentSection[];
    metadata?: Record<string, unknown>;
    summary?: string;
    expectedVersion?: number;
    expectedSectionVersions?: Record<string, number>;
  }): Promise<WorkflowDocument> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    const { doc, stage } = await this.getDocAndWorkflow(input.tenantId, input.documentId);
    this.assertNotUnderLegalHold(doc);

    if (input.sections) {
      const hasAnySectionChange = input.sections.some((sec) => {
        const prev = doc.sections.find((p) => p.id === sec.id);
        return !prev || prev.heading !== sec.heading || prev.body !== sec.body;
      });
      if (hasAnySectionChange) {
        for (const sec of input.sections) {
          const prev = doc.sections.find((p) => p.id === sec.id);
          const changed = !prev || prev.heading !== sec.heading || prev.body !== sec.body;
          if (changed) {
            this.assertSectionWriteAccess(actor, stage, prev ?? sec);
          }
        }
      } else if (!canEditAtStage(actor.member, actor.role, stage)) {
        assertPermission(actor.member, actor.role, "document:edit", `Cannot edit in stage "${stage.name}"`);
        throw new Error(`Role "${actor.role.name}" cannot directly edit in stage "${stage.name}"`);
      }
    } else if (!canEditAtStage(actor.member, actor.role, stage)) {
      assertPermission(actor.member, actor.role, "document:edit", `Cannot edit in stage "${stage.name}"`);
      throw new Error(`Role "${actor.role.name}" cannot directly edit in stage "${stage.name}"`);
    }

    if (input.expectedVersion !== undefined && doc.versionNumber !== input.expectedVersion) {
      throw new ConcurrencyConflictError(
        `Version conflict on "${doc.identifier}": expected v${input.expectedVersion}, found v${doc.versionNumber}`,
        doc.versionNumber,
        input.expectedVersion
      );
    }

    if (input.expectedSectionVersions) {
      const conflicts: string[] = [];
      for (const [secId, expectedVer] of Object.entries(input.expectedSectionVersions)) {
        const existingSec = doc.sections.find((s) => s.id === secId);
        const actualVer = existingSec?.version ?? 1;
        if (actualVer !== expectedVer) {
          conflicts.push(secId);
        }
      }
      if (conflicts.length > 0) {
        throw new ConcurrencyConflictError(
          `Section version conflict on ${conflicts.join(", ")}`,
          doc.versionNumber,
          input.expectedVersion,
          conflicts
        );
      }
    }

    const previousSections = doc.sections.map((s) => ({ ...s }));
    const nextSections = input.sections
      ? input.sections.map((s, i) => {
          const prev = doc.sections.find((p) => p.id === s.id);
          const changed = !prev || prev.heading !== s.heading || prev.body !== s.body;
          const prevVer = prev?.version ?? 1;
          return {
            ...s,
            order: s.order ?? i + 1,
            version: changed ? prevVer + 1 : prevVer,
          };
        })
      : doc.sections;

    const updated: WorkflowDocument = {
      ...doc,
      title: input.title ?? doc.title,
      subtitle: input.subtitle !== undefined ? input.subtitle : doc.subtitle,
      identifier: input.identifier ?? doc.identifier,
      sections: nextSections,
      metadata: input.metadata ? { ...doc.metadata, ...input.metadata } : doc.metadata,
      versionNumber: doc.versionNumber + 1,
      updatedAt: nowIso(),
    };

    await this.backend.saveDocument(input.tenantId, updated);
    await this.recordRevision(
      input.tenantId,
      updated,
      stage,
      actor,
      "edit",
      input.summary || `Updated document content in ${stage.name}`,
      previousSections,
      true
    );
    return updated;
  }

  async updateSection(input: {
    tenantId: string;
    documentId: string;
    actorUid: string;
    sectionId: string;
    heading?: string;
    body: string;
    expectedSectionVersion?: number;
    summary?: string;
  }): Promise<WorkflowDocument> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    const { doc, stage } = await this.getDocAndWorkflow(input.tenantId, input.documentId);
    this.assertNotUnderLegalHold(doc);

    const target = doc.sections.find((s) => s.id === input.sectionId);
    if (!target) {
      throw new Error(`Section "${input.sectionId}" not found`);
    }

    this.assertSectionWriteAccess(actor, stage, target);

    const actualSecVersion = target.version ?? 1;
    if (input.expectedSectionVersion !== undefined && actualSecVersion !== input.expectedSectionVersion) {
      throw new ConcurrencyConflictError(
        `Section "${target.heading}" changed remotely (expected section v${input.expectedSectionVersion}, actual v${actualSecVersion})`,
        doc.versionNumber,
        undefined,
        [target.id]
      );
    }

    const previousSections = doc.sections.map((s) => ({ ...s }));
    const nextSections = doc.sections.map((s) =>
      s.id === input.sectionId
        ? {
            ...s,
            heading: input.heading ?? s.heading,
            body: input.body,
            version: actualSecVersion + 1,
          }
        : s
    );

    const updated: WorkflowDocument = {
      ...doc,
      sections: nextSections,
      versionNumber: doc.versionNumber + 1,
      updatedAt: nowIso(),
    };

    await this.backend.saveDocument(input.tenantId, updated);
    await this.recordRevision(
      input.tenantId,
      updated,
      stage,
      actor,
      "edit",
      input.summary || `Updated section "${target.heading}" in ${stage.name}`,
      previousSections,
      true
    );
    return updated;
  }

  async importDocument(input: {
    tenantId: string;
    actorUid: string;
    bytes: Uint8Array;
    filename: string;
    workflowId?: string;
    templateId?: string;
    identifier?: string;
    documentType?: string;
    importTrackedChangesAsRedlines?: boolean;
    customImporters?: DocumentImporter[];
  }): Promise<WorkflowDocument> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    assertPermission(actor.member, actor.role, "document:create");

    const registry = new DocumentImporterRegistry(input.customImporters);
    const parsed = await registry.importFile(input.bytes, input.filename);

    const workflows = await this.backend.listWorkflows(input.tenantId);
    const template = input.templateId
      ? await this.backend.getTemplate(input.tenantId, input.templateId)
      : null;
    const workflowId = input.workflowId || template?.defaultWorkflowId || workflows[0]?.id;
    if (!workflowId) {
      throw new Error("A workflowId or existing tenant workflow is required to import a document");
    }
    const workflow = await this.backend.getWorkflow(input.tenantId, workflowId);
    if (!workflow) {
      throw new Error(`Workflow "${workflowId}" not found`);
    }
    const sortedStages = [...workflow.stages].sort((a, b) => a.order - b.order);
    const initialStage = sortedStages[0];
    if (!initialStage) {
      throw new Error(`Workflow "${workflow.id}" has no stages`);
    }

    const timestamp = nowIso();
    const docId = makeId("doc");
    const identifier =
      input.identifier ||
      `${template?.identifierPrefix ?? "IMP"}-${Math.floor(1000 + Math.random() * 9000)}`;

    const importedAmendments: ProposedAmendment[] =
      input.importTrackedChangesAsRedlines === false
        ? []
        : parsed.trackedAmendments.map((ta) => ({
            id: makeId("amd"),
            sectionId: ta.sectionId,
            authorUid: actor.member.uid,
            authorName: ta.authorName,
            authorRole: actor.role.name,
            sourceAuthor: ta.authorName,
            rationale: ta.rationale,
            originalBody: ta.originalBody,
            proposedBody: ta.proposedBody,
            status: "pending",
            createdAt: ta.createdAt || timestamp,
          }));

    const doc: WorkflowDocument = {
      id: docId,
      tenantId: input.tenantId,
      identifier,
      title: parsed.title,
      subtitle: parsed.subtitle,
      documentType: input.documentType || template?.documentType || "Imported Document",
      templateId: template?.id,
      workflowId: workflow.id,
      currentStageId: initialStage.id,
      status: this.deriveStatusFromStage(initialStage),
      versionNumber: 1,
      stageEnteredAt: timestamp,
      sections: parsed.sections,
      metadata: {
        importedFromFilename: input.filename,
        importedTrackedChangesCount: importedAmendments.length,
      },
      amendments: importedAmendments,
      comments: [],
      approvals: [],
      votes: [],
      publicRelease: { published: false },
      createdByUid: actor.member.uid,
      createdByName: actor.member.displayName,
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    await this.backend.saveDocument(input.tenantId, doc);
    await this.recordRevision(
      input.tenantId,
      doc,
      initialStage,
      actor,
      "import",
      `Imported "${doc.title}" from ${input.filename}${importedAmendments.length > 0 ? ` (${importedAmendments.length} Word Track Changes converted to redlines)` : ""}`,
      [],
      true
    );
    return doc;
  }

  async proposeAmendment(input: {
    tenantId: string;
    documentId: string;
    actorUid: string;
    sectionId: string;
    proposedBody: string;
    rationale: string;
    parentAmendmentId?: string;
  }): Promise<WorkflowDocument> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    const { doc, stage } = await this.getDocAndWorkflow(input.tenantId, input.documentId);
    this.assertNotUnderLegalHold(doc);

    if (!canRedlineAtStage(actor.member, actor.role, stage)) {
      assertPermission(actor.member, actor.role, "document:redline");
      throw new Error(`Role "${actor.role.name}" cannot propose redlines in stage "${stage.name}"`);
    }

    const section = doc.sections.find((s) => s.id === input.sectionId);
    if (!section) {
      throw new Error(`Section "${input.sectionId}" not found`);
    }

    let baselineBody = section.body;
    if (input.parentAmendmentId) {
      const parentAmd = doc.amendments.find((a) => a.id === input.parentAmendmentId);
      if (!parentAmd) {
        throw new Error(`Parent amendment "${input.parentAmendmentId}" not found`);
      }
      if (parentAmd.sectionId !== section.id) {
        throw new Error(`Secondary amendment must target the same section as parent amendment "${parentAmd.id}"`);
      }
      baselineBody = parentAmd.proposedBody;
    }

    const amendment: ProposedAmendment = {
      id: makeId("amd"),
      sectionId: section.id,
      parentAmendmentId: input.parentAmendmentId,
      authorUid: actor.member.uid,
      authorName: actor.member.displayName,
      authorRole: actor.role.name,
      rationale: input.rationale,
      originalBody: baselineBody,
      proposedBody: input.proposedBody,
      status: "pending",
      createdAt: nowIso(),
    };

    const updated: WorkflowDocument = {
      ...doc,
      amendments: [...doc.amendments, amendment],
      versionNumber: doc.versionNumber + 1,
      updatedAt: nowIso(),
    };

    await this.backend.saveDocument(input.tenantId, updated);
    await this.recordRevision(
      input.tenantId,
      updated,
      stage,
      actor,
      "redline_proposed",
      `Proposed redline to "${section.heading}": ${input.rationale}`,
      doc.sections,
      false
    );
    return updated;
  }

  async resolveAmendment(input: {
    tenantId: string;
    documentId: string;
    actorUid: string;
    amendmentId: string;
    decision: "accepted" | "rejected";
  }): Promise<WorkflowDocument> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    const { doc, stage } = await this.getDocAndWorkflow(input.tenantId, input.documentId);
    this.assertNotUnderLegalHold(doc);

    if (
      !canEditAtStage(actor.member, actor.role, stage) &&
      !hasPermission(actor.member, actor.role, "workflow:approve") &&
      !hasPermission(actor.member, actor.role, "workflow:override")
    ) {
      assertPermission(actor.member, actor.role, "document:edit");
    }

    const amendment = doc.amendments.find((a) => a.id === input.amendmentId);
    if (!amendment) {
      throw new Error(`Amendment "${input.amendmentId}" not found`);
    }
    if (amendment.status !== "pending") {
      throw new Error(`Amendment "${input.amendmentId}" is already ${amendment.status}`);
    }

    const previousSections = doc.sections.map((s) => ({ ...s }));
    const nextSections =
      input.decision === "accepted"
        ? doc.sections.map((s) =>
            s.id === amendment.sectionId ? { ...s, body: amendment.proposedBody } : s
          )
        : doc.sections;

    const nextAmendments = doc.amendments.map((a) =>
      a.id === input.amendmentId
        ? {
            ...a,
            status: input.decision,
            resolvedByUid: actor.member.uid,
            resolvedByName: actor.member.displayName,
            resolvedAt: nowIso(),
          }
        : a
    );

    const updated: WorkflowDocument = {
      ...doc,
      sections: nextSections,
      amendments: nextAmendments,
      versionNumber: doc.versionNumber + 1,
      updatedAt: nowIso(),
    };

    await this.backend.saveDocument(input.tenantId, updated);
    await this.recordRevision(
      input.tenantId,
      updated,
      stage,
      actor,
      input.decision === "accepted" ? "redline_accepted" : "redline_rejected",
      `${input.decision === "accepted" ? "Accepted" : "Rejected"} redline by ${amendment.authorName}`,
      previousSections,
      input.decision === "accepted"
    );
    return updated;
  }

  async addComment(input: {
    tenantId: string;
    documentId: string;
    actorUid: string;
    body: string;
    sectionId?: string;
    visibility?: "internal" | "public";
  }): Promise<WorkflowDocument> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    assertPermission(actor.member, actor.role, "document:comment");
    const { doc, stage } = await this.getDocAndWorkflow(input.tenantId, input.documentId);

    const comment: DocumentComment = {
      id: makeId("cmt"),
      sectionId: input.sectionId,
      authorUid: actor.member.uid,
      authorName: actor.member.displayName,
      authorRole: actor.role.name,
      body: input.body,
      visibility: input.visibility ?? "internal",
      resolved: false,
      createdAt: nowIso(),
    };

    const updated: WorkflowDocument = {
      ...doc,
      comments: [...doc.comments, comment],
      versionNumber: doc.versionNumber + 1,
      updatedAt: nowIso(),
    };

    await this.backend.saveDocument(input.tenantId, updated);
    await this.recordRevision(
      input.tenantId,
      updated,
      stage,
      actor,
      "comment",
      `Added ${comment.visibility} note`,
      doc.sections,
      comment.visibility === "public"
    );
    return updated;
  }

  async resolveComment(input: {
    tenantId: string;
    documentId: string;
    actorUid: string;
    commentId: string;
  }): Promise<WorkflowDocument> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    assertPermission(actor.member, actor.role, "document:comment");
    const { doc } = await this.getDocAndWorkflow(input.tenantId, input.documentId);

    const updated: WorkflowDocument = {
      ...doc,
      comments: doc.comments.map((c) => (c.id === input.commentId ? { ...c, resolved: true } : c)),
      updatedAt: nowIso(),
    };
    await this.backend.saveDocument(input.tenantId, updated);
    return updated;
  }

  async submitDocument(input: {
    tenantId: string;
    documentId: string;
    actorUid: string;
    transitionId?: string;
    note?: string;
    nowIso?: string;
  }): Promise<WorkflowDocument> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    assertPermission(actor.member, actor.role, "workflow:transition");
    const { doc, workflow, stage } = await this.getDocAndWorkflow(input.tenantId, input.documentId);
    const timestamp = input.nowIso || nowIso();

    this.assertLayoverElapsed(doc, stage, actor, timestamp);

    const transition = input.transitionId
      ? workflow.transitions.find(
          (t) =>
            t.id === input.transitionId &&
            t.fromStageId === doc.currentStageId &&
            (t.allowedRoles.includes(actor.role.id) ||
              t.allowedRoles.includes("*") ||
              hasPermission(actor.member, actor.role, "workflow:override"))
        )
      : this.pickAutoTransition(doc, workflow, "submit", actor.role.id) ||
        workflow.transitions.find(
          (t) =>
            t.fromStageId === doc.currentStageId &&
            (t.trigger === "submit" || t.trigger === "manual") &&
            evaluateCondition(doc, t.condition) &&
            (t.allowedRoles.includes(actor.role.id) ||
              t.allowedRoles.includes("*") ||
              hasPermission(actor.member, actor.role, "workflow:override"))
        );

    if (!transition) {
      throw new Error(`No valid submit transition from "${stage.name}" for role "${actor.role.name}"`);
    }

    const targetStage = workflow.stages.find((s) => s.id === transition.toStageId);
    if (!targetStage) {
      throw new Error(`Target stage "${transition.toStageId}" not found`);
    }

    const branchState = this.resolveTransitionBranchState(
      workflow,
      transition,
      targetStage,
      timestamp
    );

    const updated: WorkflowDocument = {
      ...doc,
      currentStageId: targetStage.id,
      status: this.deriveStatusFromStage(targetStage),
      versionNumber: doc.versionNumber + 1,
      stageEnteredAt: targetStage.id !== doc.currentStageId ? timestamp : doc.stageEnteredAt,
      activeBranchStageIds: branchState.activeBranchStageIds,
      completedBranchStageIds: branchState.completedBranchStageIds,
      branchEnteredAt: branchState.branchEnteredAt,
      updatedAt: timestamp,
    };

    await this.backend.saveDocument(input.tenantId, updated);
    await this.recordRevision(
      input.tenantId,
      updated,
      targetStage,
      actor,
      "submit",
      input.note ||
        `${transition.label}: moved from ${stage.name} to ${targetStage.name}${branchState.activeBranchStageIds.length > 0 ? ` (parallel branches: ${branchState.activeBranchStageIds.join(", ")})` : ""}`,
      doc.sections,
      true
    );
    return updated;
  }

  async recordDecision(input: {
    tenantId: string;
    documentId: string;
    actorUid: string;
    decision: "approved" | "rejected" | "changes_requested";
    note: string;
    branchStageId?: string;
    nowIso?: string;
    attestationStatement?: string;
    actionTokenNonce?: string;
  }): Promise<WorkflowDocument> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    const { doc, workflow, stage } = await this.getDocAndWorkflow(input.tenantId, input.documentId);
    const timestamp = input.nowIso || nowIso();

    if (input.decision === "approved") {
      assertPermission(actor.member, actor.role, "workflow:approve");
    } else {
      assertPermission(actor.member, actor.role, "workflow:reject");
    }

    const activeBranches = doc.activeBranchStageIds ?? [];
    if (activeBranches.length > 0) {
      const targetBranchId =
        input.branchStageId ||
        activeBranches.find((bid) => {
          const st = workflow.stages.find((s) => s.id === bid);
          return st ? canApproveAtStage(actor.member, actor.role, st) : false;
        });
      const branchStage = targetBranchId
        ? workflow.stages.find((s) => s.id === targetBranchId)
        : undefined;

      if (!branchStage || !activeBranches.includes(branchStage.id)) {
        throw new Error(`No active parallel branch matches role "${actor.role.name}"`);
      }
      if (!canApproveAtStage(actor.member, actor.role, branchStage)) {
        throw new Error(`Role "${actor.role.name}" cannot decide parallel branch "${branchStage.name}"`);
      }

      const branchSig: AuditSignature | undefined = input.attestationStatement?.trim()
        ? {
            signerUid: actor.member.uid,
            signerName: actor.member.displayName,
            signerRole: actor.role.name,
            statement: input.attestationStatement.trim(),
            signedAt: timestamp,
            digest: await computeSignatureDigest({
              documentId: doc.id,
              versionNumber: doc.versionNumber + 1,
              stageId: branchStage.id,
              signerUid: actor.member.uid,
              statement: input.attestationStatement.trim(),
              signedAt: timestamp,
              contentHash: await sha256Hex(JSON.stringify(doc.sections)),
            }),
          }
        : undefined;

      const approval: ApprovalRecord = {
        id: makeId("apr"),
        stageId: branchStage.id,
        actorUid: actor.member.uid,
        actorName: actor.member.displayName,
        actorRole: actor.role.name,
        decision: input.decision,
        note: input.note,
        timestamp,
        signature: branchSig,
        actionTokenNonce: input.actionTokenNonce,
      };
      const nextApprovals = [...doc.approvals, approval];

      if (input.decision === "rejected" || input.decision === "changes_requested") {
        const rejectTransition =
          workflow.transitions.find(
            (t) =>
              (t.fromStageId === branchStage.id || t.fromStageId === stage.id) &&
              t.trigger === "reject" &&
              evaluateCondition(doc, t.condition)
          ) ?? undefined;
        const target = rejectTransition
          ? workflow.stages.find((s) => s.id === rejectTransition.toStageId) ?? stage
          : stage;
        const updated: WorkflowDocument = {
          ...doc,
          approvals: nextApprovals,
          currentStageId: target.id,
          status: this.deriveStatusFromStage(target),
          versionNumber: doc.versionNumber + 1,
          stageEnteredAt: timestamp,
          activeBranchStageIds: [],
          completedBranchStageIds: [],
          branchEnteredAt: {},
          updatedAt: timestamp,
        };
        await this.backend.saveDocument(input.tenantId, updated);
        await this.recordRevision(
          input.tenantId,
          updated,
          target,
          actor,
          "reject",
          `${actor.member.displayName} disapproved parallel branch "${branchStage.name}" (${input.note}) -> returned to ${target.name}`,
          doc.sections,
          true,
          input.attestationStatement
        );
        return updated;
      }

      const branchApprovalsCount = nextApprovals.filter(
        (a) => a.stageId === branchStage.id && a.decision === "approved"
      ).length;
      const nextCompleted = [...(doc.completedBranchStageIds ?? [])];
      let nextActive = [...activeBranches];
      if (branchApprovalsCount >= Math.max(1, branchStage.requiredApprovals)) {
        if (!nextCompleted.includes(branchStage.id)) {
          nextCompleted.push(branchStage.id);
        }
        nextActive = nextActive.filter((id) => id !== branchStage.id);
      }

      const totalBranches = nextCompleted.length + nextActive.length;
      const joinSatisfied = this.isJoinSatisfied(stage, totalBranches, nextCompleted.length);

      let nextStage = stage;
      let finalActiveBranches = nextActive;
      let finalCompletedBranches = nextCompleted;
      let finalBranchEntered = { ...(doc.branchEnteredAt ?? {}) };
      let summary = `${actor.member.displayName} approved parallel branch "${branchStage.name}" (${nextCompleted.length}/${totalBranches} complete)`;

      if (joinSatisfied) {
        const joinTransition =
          this.pickAutoTransition(doc, workflow, "approve", actor.role.id) ||
          workflow.transitions.find(
            (t) =>
              t.fromStageId === stage.id &&
              t.trigger === "approve" &&
              t.autoExecute &&
              evaluateCondition(doc, t.condition)
          );
        if (joinTransition) {
          const target = workflow.stages.find((s) => s.id === joinTransition.toStageId);
          if (target) {
            nextStage = target;
            const nextBranchState = this.resolveTransitionBranchState(
              workflow,
              joinTransition,
              target,
              timestamp
            );
            finalActiveBranches = nextBranchState.activeBranchStageIds;
            finalCompletedBranches = nextBranchState.completedBranchStageIds;
            finalBranchEntered = nextBranchState.branchEnteredAt;
            summary = `${actor.member.displayName} approved "${branchStage.name}", satisfying "${stage.name}" join gate -> auto-routed to ${target.name}`;
          }
        }
      }

      const updated: WorkflowDocument = {
        ...doc,
        approvals: nextApprovals,
        currentStageId: nextStage.id,
        status: this.deriveStatusFromStage(nextStage),
        versionNumber: doc.versionNumber + 1,
        stageEnteredAt: nextStage.id !== doc.currentStageId ? timestamp : doc.stageEnteredAt,
        activeBranchStageIds: finalActiveBranches,
        completedBranchStageIds: finalCompletedBranches,
        branchEnteredAt: finalBranchEntered,
        updatedAt: timestamp,
      };
      await this.backend.saveDocument(input.tenantId, updated);
      await this.recordRevision(
        input.tenantId,
        updated,
        nextStage,
        actor,
        "approve",
        summary,
        doc.sections,
        true,
        input.attestationStatement
      );
      return updated;
    }

    if (!canApproveAtStage(actor.member, actor.role, stage)) {
      throw new Error(`Role "${actor.role.name}" cannot decide stage "${stage.name}"`);
    }

    if (input.decision === "approved") {
      this.assertLayoverElapsed(doc, stage, actor, timestamp);
    }

    const stageSig: AuditSignature | undefined = input.attestationStatement?.trim()
      ? {
          signerUid: actor.member.uid,
          signerName: actor.member.displayName,
          signerRole: actor.role.name,
          statement: input.attestationStatement.trim(),
          signedAt: timestamp,
          digest: await computeSignatureDigest({
            documentId: doc.id,
            versionNumber: doc.versionNumber + 1,
            stageId: stage.id,
            signerUid: actor.member.uid,
            statement: input.attestationStatement.trim(),
            signedAt: timestamp,
            contentHash: await sha256Hex(JSON.stringify(doc.sections)),
          }),
        }
      : undefined;

    const approval: ApprovalRecord = {
      id: makeId("apr"),
      stageId: stage.id,
      actorUid: actor.member.uid,
      actorName: actor.member.displayName,
      actorRole: actor.role.name,
      decision: input.decision,
      note: input.note,
      timestamp,
      signature: stageSig,
      actionTokenNonce: input.actionTokenNonce,
    };

    const nextApprovals = [...doc.approvals, approval];
    let nextStage = stage;
    const actionType: DocumentRevision["actionType"] =
      input.decision === "approved" ? "approve" : "reject";
    let summary = `${actor.member.displayName} (${actor.role.name}) ${input.decision} in ${stage.name}: ${input.note}`;
    let chosenTransition: WorkflowTransition | undefined;

    if (input.decision === "rejected" || input.decision === "changes_requested") {
      const rejectTransition =
        this.pickAutoTransition(doc, workflow, "reject", actor.role.id) ||
        workflow.transitions.find(
          (t) =>
            t.fromStageId === stage.id &&
            t.trigger === "reject" &&
            evaluateCondition(doc, t.condition)
        );
      if (rejectTransition) {
        const target = workflow.stages.find((s) => s.id === rejectTransition.toStageId);
        if (target) {
          chosenTransition = rejectTransition;
          nextStage = target;
          summary = `${actor.member.displayName} disapproved in ${stage.name} (${input.note}) -> auto-routed to ${target.name}`;
        }
      }
    } else {
      const stageApprovalCount = nextApprovals.filter(
        (a) => a.stageId === stage.id && a.decision === "approved"
      ).length;
      if (stageApprovalCount >= Math.max(1, stage.requiredApprovals)) {
        const approveTransition =
          this.pickAutoTransition(doc, workflow, "approve", actor.role.id) ||
          workflow.transitions.find(
            (t) =>
              t.fromStageId === stage.id &&
              t.trigger === "approve" &&
              t.autoExecute &&
              evaluateCondition(doc, t.condition)
          );
        if (approveTransition) {
          const target = workflow.stages.find((s) => s.id === approveTransition.toStageId);
          if (target) {
            chosenTransition = approveTransition;
            nextStage = target;
            summary = `${actor.member.displayName} approved ${stage.name} -> auto-routed to ${target.name}`;
          }
        }
      }
    }

    const stageChanged = nextStage.id !== doc.currentStageId;
    const branchState = stageChanged
      ? this.resolveTransitionBranchState(workflow, chosenTransition, nextStage, timestamp)
      : {
          activeBranchStageIds: doc.activeBranchStageIds ?? [],
          completedBranchStageIds: doc.completedBranchStageIds ?? [],
          branchEnteredAt: doc.branchEnteredAt ?? {},
        };

    const updated: WorkflowDocument = {
      ...doc,
      approvals: nextApprovals,
      currentStageId: nextStage.id,
      status: this.deriveStatusFromStage(nextStage),
      versionNumber: doc.versionNumber + 1,
      stageEnteredAt: stageChanged ? timestamp : doc.stageEnteredAt,
      activeBranchStageIds: branchState.activeBranchStageIds,
      completedBranchStageIds: branchState.completedBranchStageIds,
      branchEnteredAt: branchState.branchEnteredAt,
      updatedAt: timestamp,
    };

    await this.backend.saveDocument(input.tenantId, updated);
    await this.recordRevision(
      input.tenantId,
      updated,
      nextStage,
      actor,
      actionType,
      summary,
      doc.sections,
      true,
      input.attestationStatement
    );
    return updated;
  }

  async openVoteSession(input: {
    tenantId: string;
    documentId: string;
    actorUid: string;
    question: string;
    publicVisible?: boolean;
  }): Promise<WorkflowDocument> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    if (
      !hasPermission(actor.member, actor.role, "workflow:transition") &&
      !hasPermission(actor.member, actor.role, "workflow:override")
    ) {
      assertPermission(actor.member, actor.role, "workflow:transition");
    }
    const { doc, stage } = await this.getDocAndWorkflow(input.tenantId, input.documentId);
    const members = await this.backend.listMembers(input.tenantId);

    const eligibleCount = Math.max(
      1,
      members.filter(
        (m) => stage.voterRoles.includes(m.roleId) || stage.voterRoles.includes("*")
      ).length
    );

    const session: VoteSession = {
      id: makeId("vote"),
      stageId: stage.id,
      stageName: stage.name,
      question: input.question,
      status: "open",
      openedAt: nowIso(),
      quorumPercent: stage.voteConfig?.quorumPercent ?? 50,
      passThresholdPercent: stage.voteConfig?.passThresholdPercent ?? 50,
      eligibleVoterCount: eligibleCount,
      publicVisible: input.publicVisible ?? stage.voteConfig?.publicLiveTally ?? true,
      ballots: [],
    };

    const updated: WorkflowDocument = {
      ...doc,
      votes: [...doc.votes, session],
      versionNumber: doc.versionNumber + 1,
      updatedAt: nowIso(),
    };

    await this.backend.saveDocument(input.tenantId, updated);
    await this.recordRevision(
      input.tenantId,
      updated,
      stage,
      actor,
      "vote_opened",
      `Opened roll-call vote in ${stage.name}: "${input.question}"`,
      doc.sections,
      session.publicVisible
    );

    if (doc.publicRelease.published) {
      await this.syncPublicReleaseSnapshots(input.tenantId, updated, stage);
    }
    return updated;
  }

  async castVote(input: {
    tenantId: string;
    documentId: string;
    actorUid: string;
    voteSessionId: string;
    choice: "yea" | "nay" | "abstain";
  }): Promise<WorkflowDocument> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    const { doc, stage } = await this.getDocAndWorkflow(input.tenantId, input.documentId);

    if (!canVoteAtStage(actor.member, actor.role, stage)) {
      assertPermission(actor.member, actor.role, "workflow:vote");
      throw new Error(`Role "${actor.role.name}" cannot vote in stage "${stage.name}"`);
    }

    const session = doc.votes.find((v) => v.id === input.voteSessionId);
    if (!session) {
      throw new Error(`Vote session "${input.voteSessionId}" not found`);
    }
    if (session.status !== "open") {
      throw new Error(`Vote session "${input.voteSessionId}" is already ${session.status}`);
    }

    const ballot: VoteBallot = {
      voterUid: actor.member.uid,
      voterName: actor.member.displayName,
      voterTitle: actor.member.title,
      choice: input.choice,
      castAt: nowIso(),
    };

    const nextBallots = [
      ...session.ballots.filter((b) => b.voterUid !== actor.member.uid),
      ballot,
    ];

    const updated: WorkflowDocument = {
      ...doc,
      votes: doc.votes.map((v) =>
        v.id === input.voteSessionId ? { ...v, ballots: nextBallots } : v
      ),
      versionNumber: doc.versionNumber + 1,
      updatedAt: nowIso(),
    };

    await this.backend.saveDocument(input.tenantId, updated);
    await this.recordRevision(
      input.tenantId,
      updated,
      stage,
      actor,
      "vote_cast",
      `${actor.member.displayName} voted ${input.choice.toUpperCase()} on "${session.question}"`,
      doc.sections,
      session.publicVisible
    );

    if (doc.publicRelease.published) {
      await this.syncPublicReleaseSnapshots(input.tenantId, updated, stage);
    }
    return updated;
  }

  async closeVoteSession(input: {
    tenantId: string;
    documentId: string;
    actorUid: string;
    voteSessionId: string;
    nowIso?: string;
  }): Promise<WorkflowDocument> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    if (
      !hasPermission(actor.member, actor.role, "workflow:transition") &&
      !hasPermission(actor.member, actor.role, "workflow:override")
    ) {
      assertPermission(actor.member, actor.role, "workflow:transition");
    }

    const { doc, workflow, stage } = await this.getDocAndWorkflow(input.tenantId, input.documentId);
    const timestamp = input.nowIso || nowIso();
    this.assertLayoverElapsed(doc, stage, actor, timestamp);
    const session = doc.votes.find((v) => v.id === input.voteSessionId);
    if (!session) {
      throw new Error(`Vote session "${input.voteSessionId}" not found`);
    }

    const yea = session.ballots.filter((b) => b.choice === "yea").length;
    const nay = session.ballots.filter((b) => b.choice === "nay").length;
    const totalCast = session.ballots.length;
    const quorumMet = (totalCast / Math.max(1, session.eligibleVoterCount)) * 100 >= session.quorumPercent;
    const decisiveVotes = yea + nay;
    const yeaPct = decisiveVotes > 0 ? (yea / decisiveVotes) * 100 : 0;
    const passed = quorumMet && yeaPct > session.passThresholdPercent;

    const trigger: WorkflowTransition["trigger"] = passed ? "vote_pass" : "vote_fail";
    const autoTransition = workflow.transitions.find(
      (t) =>
        t.fromStageId === stage.id &&
        t.trigger === trigger &&
        t.autoExecute &&
        evaluateCondition(doc, t.condition)
    );

    const nextStage = autoTransition
      ? workflow.stages.find((s) => s.id === autoTransition.toStageId) ?? stage
      : stage;

    const closedStatus: VoteSession["status"] = passed ? "passed" : "failed";
    const updatedVotes = doc.votes.map((v) =>
      v.id === input.voteSessionId
        ? { ...v, status: closedStatus, closedAt: timestamp }
        : v
    );

    const stageChanged = nextStage.id !== doc.currentStageId;
    const branchState = stageChanged
      ? this.resolveTransitionBranchState(workflow, autoTransition, nextStage, timestamp)
      : {
          activeBranchStageIds: doc.activeBranchStageIds ?? [],
          completedBranchStageIds: doc.completedBranchStageIds ?? [],
          branchEnteredAt: doc.branchEnteredAt ?? {},
        };

    const updated: WorkflowDocument = {
      ...doc,
      votes: updatedVotes,
      currentStageId: nextStage.id,
      status: this.deriveStatusFromStage(nextStage),
      versionNumber: doc.versionNumber + 1,
      stageEnteredAt: stageChanged ? timestamp : doc.stageEnteredAt,
      activeBranchStageIds: branchState.activeBranchStageIds,
      completedBranchStageIds: branchState.completedBranchStageIds,
      branchEnteredAt: branchState.branchEnteredAt,
      updatedAt: timestamp,
    };

    await this.backend.saveDocument(input.tenantId, updated);
    await this.recordRevision(
      input.tenantId,
      updated,
      nextStage,
      actor,
      "vote_closed",
      `Vote ${closedStatus.toUpperCase()} (${yea} Yea / ${nay} Nay) -> moved to ${nextStage.name}`,
      doc.sections,
      session.publicVisible
    );

    if (doc.publicRelease.published) {
      await this.syncPublicReleaseSnapshots(input.tenantId, updated, nextStage);
    }
    return updated;
  }

  async clerkOverrideStage(input: {
    tenantId: string;
    documentId: string;
    actorUid: string;
    targetStageId: string;
    reason: string;
  }): Promise<WorkflowDocument> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    assertPermission(actor.member, actor.role, "workflow:override");
    const { doc, workflow, stage } = await this.getDocAndWorkflow(input.tenantId, input.documentId);
    const targetStage = workflow.stages.find((s) => s.id === input.targetStageId);
    if (!targetStage) {
      throw new Error(`Target stage "${input.targetStageId}" not found`);
    }

    const timestamp = nowIso();
    const branchState = this.resolveTransitionBranchState(
      workflow,
      undefined,
      targetStage,
      timestamp
    );

    const updated: WorkflowDocument = {
      ...doc,
      currentStageId: targetStage.id,
      status: this.deriveStatusFromStage(targetStage),
      versionNumber: doc.versionNumber + 1,
      stageEnteredAt: timestamp,
      activeBranchStageIds: branchState.activeBranchStageIds,
      completedBranchStageIds: branchState.completedBranchStageIds,
      branchEnteredAt: branchState.branchEnteredAt,
      updatedAt: timestamp,
    };

    await this.backend.saveDocument(input.tenantId, updated);
    await this.recordRevision(
      input.tenantId,
      updated,
      targetStage,
      actor,
      "clerk_override",
      `Clerk override from "${stage.name}" to "${targetStage.name}": ${input.reason}`,
      doc.sections,
      true
    );
    return updated;
  }

  async evaluateSlaEscalations(input: {
    tenantId: string;
    documentId: string;
    actorUid: string;
    nowIso?: string;
  }): Promise<{ escalated: boolean; document: WorkflowDocument; diagnostic: DocumentDiagnosticReport }> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    if (
      !hasPermission(actor.member, actor.role, "workflow:transition") &&
      !hasPermission(actor.member, actor.role, "workflow:override")
    ) {
      assertPermission(actor.member, actor.role, "workflow:transition");
    }
    const timestamp = input.nowIso || nowIso();
    const { doc, workflow, stage } = await this.getDocAndWorkflow(input.tenantId, input.documentId);
    const [members, roles] = await Promise.all([
      this.backend.listMembers(input.tenantId),
      this.backend.listRoles(input.tenantId),
    ]);

    const diagnostic = inspectDocumentBlockers(doc, workflow, members, roles, timestamp);
    const overdueStageIds = diagnostic.blockers
      .filter((b) => b.code === "sla_overdue")
      .map((b) => b.stageId);

    for (const overdueId of overdueStageIds) {
      const overdueStage = workflow.stages.find((s) => s.id === overdueId);
      const escalateTargetId = overdueStage?.slaConfig?.escalateToStageId;
      if (!overdueStage || !escalateTargetId) continue;
      const targetStage = workflow.stages.find((s) => s.id === escalateTargetId);
      if (!targetStage) continue;

      const branchState = this.resolveTransitionBranchState(
        workflow,
        undefined,
        targetStage,
        timestamp
      );

      const updated: WorkflowDocument = {
        ...doc,
        currentStageId: targetStage.id,
        status: this.deriveStatusFromStage(targetStage),
        versionNumber: doc.versionNumber + 1,
        stageEnteredAt: timestamp,
        activeBranchStageIds: branchState.activeBranchStageIds,
        completedBranchStageIds: branchState.completedBranchStageIds,
        branchEnteredAt: branchState.branchEnteredAt,
        updatedAt: timestamp,
      };
      await this.backend.saveDocument(input.tenantId, updated);
      await this.recordRevision(
        input.tenantId,
        updated,
        targetStage,
        actor,
        "sla_escalated",
        `SLA deadline expired in "${overdueStage.name}" -> auto-escalated to "${targetStage.name}"`,
        doc.sections,
        true
      );
      const nextDiag = inspectDocumentBlockers(updated, workflow, members, roles, timestamp);
      return { escalated: true, document: updated, diagnostic: nextDiag };
    }

    return { escalated: false, document: doc, diagnostic };
  }

  async setLegalHold(input: {
    tenantId: string;
    documentId: string;
    actorUid: string;
    active: boolean;
    reason: string;
  }): Promise<WorkflowDocument> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    if (
      !hasPermission(actor.member, actor.role, "workflow:override") &&
      !hasPermission(actor.member, actor.role, "tenant:manage")
    ) {
      assertPermission(actor.member, actor.role, "workflow:override");
    }
    const { doc, stage } = await this.getDocAndWorkflow(input.tenantId, input.documentId);
    const timestamp = nowIso();
    const updated: WorkflowDocument = {
      ...doc,
      legalHold: {
        active: input.active,
        reason: input.reason,
        setByUid: actor.member.uid,
        setByName: actor.member.displayName,
        setAt: timestamp,
      },
      versionNumber: doc.versionNumber + 1,
      updatedAt: timestamp,
    };

    await this.backend.saveDocument(input.tenantId, updated);
    await this.recordRevision(
      input.tenantId,
      updated,
      stage,
      actor,
      "legal_hold_updated",
      `${input.active ? "Activated" : "Released"} Legal Hold: ${input.reason}`,
      doc.sections,
      true
    );
    return updated;
  }

  async restoreRevision(input: {
    tenantId: string;
    documentId: string;
    actorUid: string;
    versionNumber: number;
  }): Promise<WorkflowDocument> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    assertPermission(actor.member, actor.role, "workflow:override");
    const { doc, stage } = await this.getDocAndWorkflow(input.tenantId, input.documentId);
    this.assertNotUnderLegalHold(doc);
    const revisions = await this.backend.listRevisions(input.tenantId, input.documentId);
    const target = revisions.find((r) => r.versionNumber === input.versionNumber);
    if (!target) {
      throw new Error(`Revision v${input.versionNumber} not found`);
    }

    const previousSections = doc.sections.map((s) => ({ ...s }));
    const updated: WorkflowDocument = {
      ...doc,
      title: target.snapshot.title,
      subtitle: target.snapshot.subtitle,
      sections: target.snapshot.sections.map((s) => ({ ...s })),
      metadata: { ...target.snapshot.metadata },
      versionNumber: doc.versionNumber + 1,
      updatedAt: nowIso(),
    };

    await this.backend.saveDocument(input.tenantId, updated);
    await this.recordRevision(
      input.tenantId,
      updated,
      stage,
      actor,
      "restore",
      `Restored document state from v${input.versionNumber}`,
      previousSections,
      true
    );
    return updated;
  }

  private async buildPublicReleaseObject(
    tenantId: string,
    doc: WorkflowDocument,
    stage: WorkflowStage,
    actor: ActorResolution,
    githubMirrorUrl?: string
  ): Promise<PublicRelease> {
    const revisions = await this.backend.listRevisions(tenantId, doc.id);
    const publicHistory = revisions
      .filter((r) => r.publicVisible)
      .sort((a, b) => a.versionNumber - b.versionNumber)
      .map((r) => ({
        versionNumber: r.versionNumber,
        stageName: r.stageName,
        actionType: r.actionType,
        summary: r.summary,
        actorName: r.actorName,
        actorRole: r.actorRole,
        timestamp: r.timestamp,
      }));

    const visibleVotes = doc.votes.filter((v) => v.publicVisible);
    const activeVote = visibleVotes.find((v) => v.status === "open");
    const closedVotes = visibleVotes.filter((v) => v.status !== "open");

    return {
      documentId: doc.id,
      tenantId,
      identifier: doc.identifier,
      title: doc.title,
      subtitle: doc.subtitle,
      documentType: doc.documentType,
      submissionKind: doc.submissionKind,
      published: true,
      publishedVersion: doc.versionNumber,
      publishedAt: nowIso(),
      publishedByUid: actor.member.uid,
      publishedByName: actor.member.displayName,
      stageName: stage.name,
      statusLabel: doc.status === "completed" ? "Enacted / Complete" : stage.name,
      cleanSections: doc.sections.map((s) => ({ ...s })),
      metadata: { ...doc.metadata },
      artifacts: stripInlineBlobs(doc.artifacts),
      commerce: doc.commerce ? { ...doc.commerce } : undefined,
      fulfillment: doc.fulfillment ? { ...doc.fulfillment } : undefined,
      publicHistory,
      activeVote,
      closedVotes,
      githubMirrorUrl,
    };
  }

  private async syncPublicReleaseSnapshots(
    tenantId: string,
    doc: WorkflowDocument,
    stage: WorkflowStage
  ): Promise<void> {
    const existing = await this.backend.getPublicRelease(tenantId, doc.id);
    if (!existing || !existing.published) return;
    const revisions = await this.backend.listRevisions(tenantId, doc.id);
    const publicHistory = revisions
      .filter((r) => r.publicVisible)
      .sort((a, b) => a.versionNumber - b.versionNumber)
      .map((r) => ({
        versionNumber: r.versionNumber,
        stageName: r.stageName,
        actionType: r.actionType,
        summary: r.summary,
        actorName: r.actorName,
        actorRole: r.actorRole,
        timestamp: r.timestamp,
      }));
    const visibleVotes = doc.votes.filter((v) => v.publicVisible);
    const updatedRelease: PublicRelease = {
      ...existing,
      stageName: stage.name,
      statusLabel: doc.status === "completed" ? "Enacted / Complete" : stage.name,
      publicHistory,
      activeVote: visibleVotes.find((v) => v.status === "open"),
      closedVotes: visibleVotes.filter((v) => v.status !== "open"),
    };
    await this.backend.savePublicRelease(tenantId, updatedRelease);
  }

  async publishCleanDocument(input: {
    tenantId: string;
    documentId: string;
    actorUid: string;
    mirrorToGitHub?: boolean;
  }): Promise<{ document: WorkflowDocument; release: PublicRelease }> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    assertPermission(actor.member, actor.role, "public:publish");
    const tenant = await this.backend.getTenant(input.tenantId);
    if (!tenant) throw new Error(`Tenant "${input.tenantId}" not found`);
    const { doc, stage } = await this.getDocAndWorkflow(input.tenantId, input.documentId);

    const updatedDoc: WorkflowDocument = {
      ...doc,
      versionNumber: doc.versionNumber + 1,
      updatedAt: nowIso(),
      publicRelease: {
        published: true,
        publishedVersion: doc.versionNumber + 1,
        publishedAt: nowIso(),
        publishedByUid: actor.member.uid,
        publishedByName: actor.member.displayName,
      },
    };

    await this.backend.saveDocument(input.tenantId, updatedDoc);
    await this.recordRevision(
      input.tenantId,
      updatedDoc,
      stage,
      actor,
      "publish",
      `Published clean bill v${updatedDoc.versionNumber} to Public Portal`,
      doc.sections,
      true
    );

    let release = await this.buildPublicReleaseObject(input.tenantId, updatedDoc, stage, actor);

    if (input.mirrorToGitHub && this.publicMirror) {
      const mirrored = await this.publicMirror.publishCleanRelease(tenant, release);
      if (mirrored.url) {
        release = { ...release, githubMirrorUrl: mirrored.url };
        updatedDoc.publicRelease.githubMirrorUrl = mirrored.url;
        await this.backend.saveDocument(input.tenantId, updatedDoc);
      }
    }

    let fulfillment: SubmissionFulfillmentRecord | undefined;
    if (this.fulfillmentAdapters.length > 0 && (updatedDoc.artifacts?.length ?? 0) > 0) {
      const adapter = this.fulfillmentAdapters[0];
      fulfillment = await adapter.fulfillRelease({
        tenant,
        document: updatedDoc,
        release,
        artifacts: updatedDoc.artifacts ?? [],
      });
      updatedDoc.fulfillment = fulfillment;
      release = { ...release, fulfillment };
      await this.backend.saveDocument(input.tenantId, updatedDoc);
      await this.recordRevision(
        input.tenantId,
        updatedDoc,
        stage,
        actor,
        "fulfilled",
        `Embedded ${updatedDoc.identifier} via ${adapter.name} (${fulfillment.status})`,
        doc.sections,
        true
      );
    }

    await this.backend.savePublicRelease(input.tenantId, release);
    await this.emitHook({
      tenantId: input.tenantId,
      action: "publish",
      documentId: updatedDoc.id,
      actorUid: actor.member.uid,
      document: updatedDoc,
      release,
      fulfillment,
    });
    return { document: updatedDoc, release };
  }

  async unpublishDocument(input: {
    tenantId: string;
    documentId: string;
    actorUid: string;
  }): Promise<WorkflowDocument> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    assertPermission(actor.member, actor.role, "public:unpublish");
    const tenant = await this.backend.getTenant(input.tenantId);
    const { doc, stage } = await this.getDocAndWorkflow(input.tenantId, input.documentId);
    this.assertNotUnderLegalHold(doc);

    let nextFulfillment = doc.fulfillment;
    if (tenant && doc.fulfillment && doc.fulfillment.status === "embedded") {
      const matchingAdapter = this.fulfillmentAdapters.find(
        (a) => a.id === doc.fulfillment?.adapterId
      );
      if (matchingAdapter?.revokeRelease) {
        await matchingAdapter.revokeRelease({ tenant, document: doc });
      }
      nextFulfillment = {
        ...doc.fulfillment,
        status: "revoked",
      };
    }

    const updatedDoc: WorkflowDocument = {
      ...doc,
      versionNumber: doc.versionNumber + 1,
      updatedAt: nowIso(),
      publicRelease: { published: false },
      fulfillment: nextFulfillment,
    };

    await this.backend.saveDocument(input.tenantId, updatedDoc);
    await this.backend.deletePublicRelease(input.tenantId, doc.id);
    await this.recordRevision(
      input.tenantId,
      updatedDoc,
      stage,
      actor,
      "unpublish",
      `Removed ${doc.identifier} from Public Portal`,
      doc.sections,
      false
    );
    await this.emitHook({
      tenantId: input.tenantId,
      action: "unpublish",
      documentId: updatedDoc.id,
      actorUid: actor.member.uid,
      document: updatedDoc,
      fulfillment: nextFulfillment,
    });
    return updatedDoc;
  }

  async uploadArtifact(input: {
    tenantId: string;
    documentId: string;
    actorUid: string;
    filename: string;
    path?: string;
    mimeType?: string;
    bytes: Uint8Array;
    tags?: string[];
    metadata?: Record<string, unknown>;
    extraValidators?: ArtifactValidator[];
  }): Promise<{
    document: WorkflowDocument;
    artifact: WorkflowArtifact;
    validation: ArtifactValidationReport;
  }> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    if (
      !hasPermission(actor.member, actor.role, "document:edit") &&
      !hasPermission(actor.member, actor.role, "document:create")
    ) {
      assertPermission(actor.member, actor.role, "document:edit");
    }

    const { doc, stage } = await this.getDocAndWorkflow(input.tenantId, input.documentId);
    this.assertNotUnderLegalHold(doc);

    if (
      stage.kind !== "draft" &&
      !canEditAtStage(actor.member, actor.role, stage) &&
      !hasPermission(actor.member, actor.role, "workflow:override")
    ) {
      throw new Error(`Role "${actor.role.name}" cannot upload artifacts at stage "${stage.name}"`);
    }

    const rawPath = input.path || input.filename;
    const pathCheck = sanitizeArchivePath(rawPath);
    if (!pathCheck.safe) {
      throw new Error(`Unsafe artifact path "${rawPath}"`);
    }

    const mimeType = input.mimeType || inferMimeType(input.filename);
    const isArchive =
      input.filename.toLowerCase().endsWith(".zip") || mimeType === "application/zip";
    const sha256 = await sha256BytesHex(input.bytes);
    const artifactId = makeId("art");
    const timestamp = nowIso();
    const nextVersion = doc.versionNumber + 1;

    let archiveEntries: WorkflowArtifact["archiveEntries"];
    let zipIssues: ArtifactValidationReport["issues"] = [];
    let extractedJsonFiles: Record<string, unknown> = {};

    if (isArchive) {
      const inspected = await inspectZipArchive(input.bytes);
      archiveEntries = inspected.entries;
      zipIssues = inspected.issues;
      extractedJsonFiles = inspected.extractedJsonFiles;
    }

    let storageKey = `inline://${input.tenantId}/${doc.id}/${artifactId}/${pathCheck.normalized}`;
    let downloadUrl: string | undefined;
    let inlineBase64: string | undefined;

    if (this.artifactStorage) {
      const stored = await this.artifactStorage.putBlob({
        tenantId: input.tenantId,
        documentId: doc.id,
        artifactId,
        filename: input.filename,
        mimeType,
        bytes: input.bytes,
      });
      storageKey = stored.storageKey;
      downloadUrl = stored.downloadUrl;
    } else if (input.bytes.byteLength <= this.inlineBlobLimitBytes) {
      inlineBase64 = bytesToBase64(input.bytes);
    }

    const draftArtifact: WorkflowArtifact = {
      id: artifactId,
      filename: input.filename,
      path: pathCheck.normalized,
      mimeType,
      sizeBytes: input.bytes.byteLength,
      sha256,
      kind: isArchive ? "archive" : "file",
      storageKey,
      downloadUrl,
      inlineBase64,
      versionNumber: nextVersion,
      uploadedByUid: actor.member.uid,
      uploadedByName: actor.member.displayName,
      uploadedAt: timestamp,
      archiveEntries,
      tags: input.tags,
      metadata: input.metadata,
    };

    const existingArtifacts = doc.artifacts ?? [];
    const nextArtifactsWithoutVal = [
      ...existingArtifacts.filter((a) => a.path !== pathCheck.normalized),
      draftArtifact,
    ];

    const effectiveKind: SubmissionKind =
      doc.submissionKind && doc.submissionKind !== "document"
        ? doc.submissionKind
        : isArchive
          ? "archive"
          : "file_bundle";

    const candidateDoc: WorkflowDocument = {
      ...doc,
      submissionKind: effectiveKind,
      artifacts: nextArtifactsWithoutVal,
    };

    const reports: ArtifactValidationReport[] = [];
    if (zipIssues.length > 0) {
      reports.push({
        validatorId: "zip-inspector",
        valid: !zipIssues.some((i) => i.severity === "error"),
        issues: zipIssues,
        checkedAt: timestamp,
      });
    }

    const allValidators: ArtifactValidator[] = [
      DEFAULT_SAFE_BUNDLE_VALIDATOR,
      ...this.validators,
      ...(input.extraValidators ?? []),
    ];

    for (const validator of allValidators) {
      if (
        validator.supportedSubmissionKinds &&
        validator.supportedSubmissionKinds.length > 0 &&
        !validator.supportedSubmissionKinds.includes(effectiveKind)
      ) {
        continue;
      }
      const report = await validator.validate({
        document: candidateDoc,
        artifact: draftArtifact,
        artifacts: nextArtifactsWithoutVal,
        bytes: input.bytes,
        archiveEntries,
        extractedJsonFiles,
      });
      reports.push(report);
    }

    const validation = mergeValidationReports(reports);
    const finalArtifact: WorkflowArtifact = {
      ...draftArtifact,
      validation,
    };
    const nextArtifacts = [
      ...existingArtifacts.filter((a) => a.path !== pathCheck.normalized),
      finalArtifact,
    ];
    const artifactDiffs = computeArtifactDiffs(existingArtifacts, nextArtifacts);

    const updatedDoc: WorkflowDocument = {
      ...doc,
      submissionKind: effectiveKind,
      versionNumber: nextVersion,
      artifacts: nextArtifacts,
      updatedAt: timestamp,
    };

    await this.backend.saveDocument(input.tenantId, updatedDoc);
    await this.recordRevision(
      input.tenantId,
      updatedDoc,
      stage,
      actor,
      "artifact_uploaded",
      `Uploaded ${finalArtifact.kind} "${finalArtifact.filename}" (${finalArtifact.sizeBytes} bytes, sha256:${finalArtifact.sha256.slice(0, 12)})`,
      doc.sections,
      true,
      undefined,
      artifactDiffs
    );
    await this.emitHook({
      tenantId: input.tenantId,
      action: "artifact_uploaded",
      documentId: updatedDoc.id,
      actorUid: actor.member.uid,
      document: updatedDoc,
    });

    return { document: updatedDoc, artifact: finalArtifact, validation };
  }

  async uploadFileBundle(input: {
    tenantId: string;
    documentId: string;
    actorUid: string;
    bundleFilename?: string;
    files: Array<{ path: string; bytes: Uint8Array; mimeType?: string }>;
    tags?: string[];
    metadata?: Record<string, unknown>;
    extraValidators?: ArtifactValidator[];
  }): Promise<{
    document: WorkflowDocument;
    artifact: WorkflowArtifact;
    validation: ArtifactValidationReport;
  }> {
    if (!input.files || input.files.length === 0) {
      throw new Error("At least one file is required to create a bundle");
    }
    const { doc } = await this.getDocAndWorkflow(input.tenantId, input.documentId);
    const packed = packFilesIntoZip(
      input.files.map((f) => ({ path: f.path, bytes: f.bytes }))
    );
    const slug = doc.identifier.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "submission";
    const filename = input.bundleFilename?.trim() || `${slug}-bundle.zip`;
    return this.uploadArtifact({
      tenantId: input.tenantId,
      documentId: input.documentId,
      actorUid: input.actorUid,
      filename: filename.toLowerCase().endsWith(".zip") ? filename : `${filename}.zip`,
      mimeType: "application/zip",
      bytes: packed,
      tags: input.tags,
      metadata: {
        ...(input.metadata ?? {}),
        packedFileCount: input.files.length,
      },
      extraValidators: input.extraValidators,
    });
  }

  async removeArtifact(input: {
    tenantId: string;
    documentId: string;
    actorUid: string;
    artifactId: string;
  }): Promise<WorkflowDocument> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    assertPermission(actor.member, actor.role, "document:edit");
    const { doc, stage } = await this.getDocAndWorkflow(input.tenantId, input.documentId);
    this.assertNotUnderLegalHold(doc);

    const existing = doc.artifacts ?? [];
    const target = existing.find((a) => a.id === input.artifactId);
    if (!target) {
      throw new Error(`Artifact "${input.artifactId}" not found`);
    }

    if (this.artifactStorage && !target.storageKey.startsWith("inline://")) {
      await this.artifactStorage.deleteBlob(target.storageKey);
    }

    const nextArtifacts = existing.filter((a) => a.id !== input.artifactId);
    const artifactDiffs = computeArtifactDiffs(existing, nextArtifacts);
    const updatedDoc: WorkflowDocument = {
      ...doc,
      versionNumber: doc.versionNumber + 1,
      artifacts: nextArtifacts,
      updatedAt: nowIso(),
    };

    await this.backend.saveDocument(input.tenantId, updatedDoc);
    await this.recordRevision(
      input.tenantId,
      updatedDoc,
      stage,
      actor,
      "artifact_removed",
      `Removed artifact "${target.filename}"`,
      doc.sections,
      true,
      undefined,
      artifactDiffs
    );
    return updatedDoc;
  }

  async getArtifactBytes(input: {
    tenantId: string;
    documentId: string;
    artifactId: string;
  }): Promise<{ artifact: WorkflowArtifact; bytes: Uint8Array; mimeType: string } | null> {
    const doc = await this.backend.getDocument(input.tenantId, input.documentId);
    if (!doc) return null;
    const artifact = (doc.artifacts ?? []).find((a) => a.id === input.artifactId);
    if (!artifact) return null;

    if (this.artifactStorage && !artifact.storageKey.startsWith("inline://")) {
      const stored = await this.artifactStorage.getBlob(artifact.storageKey);
      if (stored) {
        return {
          artifact,
          bytes: stored.bytes,
          mimeType: stored.mimeType || artifact.mimeType,
        };
      }
    }

    if (artifact.inlineBase64) {
      return {
        artifact,
        bytes: base64ToBytes(artifact.inlineBase64),
        mimeType: artifact.mimeType,
      };
    }

    return null;
  }

  async updateCommerceConfig(input: {
    tenantId: string;
    documentId: string;
    actorUid: string;
    commerce: Partial<SubmissionCommerceConfig>;
  }): Promise<WorkflowDocument> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    if (
      !hasPermission(actor.member, actor.role, "document:edit") &&
      !hasPermission(actor.member, actor.role, "tenant:manage")
    ) {
      assertPermission(actor.member, actor.role, "document:edit");
    }

    const { doc, stage } = await this.getDocAndWorkflow(input.tenantId, input.documentId);
    this.assertNotUnderLegalHold(doc);

    const prev = doc.commerce;
    const priceCents =
      input.commerce.priceCents !== undefined
        ? Math.round(input.commerce.priceCents)
        : (prev?.priceCents ?? 0);
    const platformFeeBps =
      input.commerce.platformFeeBps !== undefined
        ? Math.round(input.commerce.platformFeeBps)
        : (prev?.platformFeeBps ?? 1000);

    if (priceCents < 0) {
      throw new Error("Price must be zero or positive");
    }
    if (platformFeeBps < 0 || platformFeeBps > 5000) {
      throw new Error("Platform fee must be between 0 and 5000 basis points (0%-50%)");
    }

    const nextCommerce: SubmissionCommerceConfig = {
      enabled: input.commerce.enabled ?? prev?.enabled ?? true,
      priceCents,
      currency: input.commerce.currency ?? prev?.currency ?? "usd",
      platformFeeBps,
      creatorUid: input.commerce.creatorUid ?? prev?.creatorUid ?? doc.createdByUid,
      creatorEmail: input.commerce.creatorEmail ?? prev?.creatorEmail ?? actor.member.email,
      creatorPayoutAccountId:
        input.commerce.creatorPayoutAccountId ?? prev?.creatorPayoutAccountId,
      creatorPayoutStatus:
        input.commerce.creatorPayoutStatus ?? prev?.creatorPayoutStatus ?? "unlinked",
      licenseType: input.commerce.licenseType ?? prev?.licenseType,
      productId: input.commerce.productId ?? prev?.productId,
      checkoutUrl: input.commerce.checkoutUrl ?? prev?.checkoutUrl,
    };

    const updatedDoc: WorkflowDocument = {
      ...doc,
      versionNumber: doc.versionNumber + 1,
      commerce: nextCommerce,
      updatedAt: nowIso(),
    };

    await this.backend.saveDocument(input.tenantId, updatedDoc);
    await this.recordRevision(
      input.tenantId,
      updatedDoc,
      stage,
      actor,
      "commerce_updated",
      `Updated marketplace pricing (${nextCommerce.enabled ? `$${(nextCommerce.priceCents / 100).toFixed(2)}, ${(nextCommerce.platformFeeBps / 100).toFixed(1)}% platform fee` : "disabled"})`,
      doc.sections,
      false
    );
    await this.syncPublicReleaseSnapshots(input.tenantId, updatedDoc, stage);
    return updatedDoc;
  }

  async getPublicPortalData(tenantId: string): Promise<PublicPortalData> {
    const tenant = await this.backend.getTenant(tenantId);
    if (!tenant) {
      throw new Error(`Tenant "${tenantId}" not found`);
    }
    if (!tenant.publicPortalEnabled) {
      return {
        tenant: {
          id: tenant.id,
          name: tenant.name,
          slug: tenant.slug,
          domain: tenant.domain,
          publicPortalEnabled: false,
          publicPortalTitle: tenant.publicPortalTitle,
          publicPortalDescription: tenant.publicPortalDescription,
        },
        releases: [],
      };
    }
    const [releases, installedPlugins] = await Promise.all([
      this.backend.listPublicReleases(tenantId),
      this.backend.listPlugins(tenantId),
    ]);
    const publicWidgets = installedPlugins
      .filter((p) => p.enabled)
      .flatMap((p) => p.widgets ?? [])
      .filter((w) => w.slot === "public_banner");

    return {
      tenant: {
        id: tenant.id,
        name: tenant.name,
        slug: tenant.slug,
        domain: tenant.domain,
        publicPortalEnabled: tenant.publicPortalEnabled,
        publicPortalTitle: tenant.publicPortalTitle,
        publicPortalDescription: tenant.publicPortalDescription,
      },
      releases: releases
        .filter((r) => r.published)
        .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)),
      publicWidgets,
    };
  }

  async installPlugin(input: {
    tenantId: string;
    actorUid: string;
    manifest: OpenWorkflowPluginManifest;
  }): Promise<OpenWorkflowPluginManifest> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    if (
      !hasPermission(actor.member, actor.role, "tenant:manage") &&
      !hasPermission(actor.member, actor.role, "workflow:design")
    ) {
      assertPermission(actor.member, actor.role, "tenant:manage");
    }

    const parsed = PluginManifestSchema.parse(input.manifest) as OpenWorkflowPluginManifest;
    const saved: OpenWorkflowPluginManifest = {
      ...parsed,
      enabled: parsed.enabled ?? true,
    };

    await this.backend.savePlugin(input.tenantId, saved);

    for (const role of saved.roles ?? []) {
      await this.backend.saveRole(input.tenantId, role);
    }
    for (const wf of saved.workflows ?? []) {
      await this.backend.saveWorkflow(input.tenantId, {
        ...wf,
        updatedAt: nowIso(),
      });
    }
    for (const tpl of saved.documentTemplates ?? []) {
      await this.backend.saveTemplate(input.tenantId, {
        ...tpl,
        updatedAt: nowIso(),
      });
    }

    await this.emitHook({
      tenantId: input.tenantId,
      action: "install_plugin",
      actorUid: input.actorUid,
    });
    return saved;
  }

  async togglePlugin(input: {
    tenantId: string;
    actorUid: string;
    pluginId: string;
    enabled: boolean;
  }): Promise<OpenWorkflowPluginManifest> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    if (
      !hasPermission(actor.member, actor.role, "tenant:manage") &&
      !hasPermission(actor.member, actor.role, "workflow:design")
    ) {
      assertPermission(actor.member, actor.role, "tenant:manage");
    }
    const plugins = await this.backend.listPlugins(input.tenantId);
    const existing = plugins.find((p) => p.id === input.pluginId);
    if (!existing) {
      throw new Error(`Plugin "${input.pluginId}" is not installed`);
    }
    const updated: OpenWorkflowPluginManifest = {
      ...existing,
      enabled: input.enabled,
    };
    await this.backend.savePlugin(input.tenantId, updated);
    return updated;
  }

  async uninstallPlugin(input: {
    tenantId: string;
    actorUid: string;
    pluginId: string;
  }): Promise<void> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    if (
      !hasPermission(actor.member, actor.role, "tenant:manage") &&
      !hasPermission(actor.member, actor.role, "workflow:design")
    ) {
      assertPermission(actor.member, actor.role, "tenant:manage");
    }
    await this.backend.deletePlugin(input.tenantId, input.pluginId);
  }

  async saveWorkflow(input: {
    tenantId: string;
    actorUid: string;
    workflow: WorkflowDefinition;
  }): Promise<WorkflowDefinition> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    if (input.workflow.isTemplate) {
      assertPermission(actor.member, actor.role, "template:manage");
    } else {
      assertPermission(actor.member, actor.role, "workflow:design");
    }
    const saved: WorkflowDefinition = {
      ...input.workflow,
      updatedAt: nowIso(),
    };
    await this.backend.saveWorkflow(input.tenantId, saved);
    return saved;
  }

  async deleteWorkflow(input: {
    tenantId: string;
    actorUid: string;
    workflowId: string;
  }): Promise<void> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    assertPermission(actor.member, actor.role, "workflow:design");
    await this.backend.deleteWorkflow(input.tenantId, input.workflowId);
  }

  async assignDocumentWorkflow(input: {
    tenantId: string;
    documentId: string;
    actorUid: string;
    workflowId: string;
    targetStageId?: string;
    reason?: string;
  }): Promise<WorkflowDocument> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    if (
      !hasPermission(actor.member, actor.role, "workflow:override") &&
      !hasPermission(actor.member, actor.role, "workflow:design")
    ) {
      assertPermission(actor.member, actor.role, "workflow:design");
    }

    const { doc } = await this.getDocAndWorkflow(input.tenantId, input.documentId);
    this.assertNotUnderLegalHold(doc);

    const targetWorkflow = await this.backend.getWorkflow(input.tenantId, input.workflowId);
    if (!targetWorkflow) {
      throw new Error(`Workflow "${input.workflowId}" not found`);
    }
    const sortedStages = [...targetWorkflow.stages].sort((a, b) => a.order - b.order);
    const targetStage = input.targetStageId
      ? sortedStages.find((s) => s.id === input.targetStageId)
      : sortedStages[0];
    if (!targetStage) {
      throw new Error(
        input.targetStageId
          ? `Stage "${input.targetStageId}" not found in workflow "${targetWorkflow.name}"`
          : `Workflow "${targetWorkflow.name}" has no stages`
      );
    }

    const timestamp = nowIso();
    const branchState = this.resolveTransitionBranchState(
      targetWorkflow,
      undefined,
      targetStage,
      timestamp
    );

    const updated: WorkflowDocument = {
      ...doc,
      workflowId: targetWorkflow.id,
      currentStageId: targetStage.id,
      status: this.deriveStatusFromStage(targetStage),
      versionNumber: doc.versionNumber + 1,
      stageEnteredAt: timestamp,
      activeBranchStageIds: branchState.activeBranchStageIds,
      completedBranchStageIds: branchState.completedBranchStageIds,
      branchEnteredAt: branchState.branchEnteredAt,
      updatedAt: timestamp,
    };

    await this.backend.saveDocument(input.tenantId, updated);
    await this.recordRevision(
      input.tenantId,
      updated,
      targetStage,
      actor,
      "transition",
      `Assigned workflow "${targetWorkflow.name}" (stage: ${targetStage.name})${input.reason ? `: ${input.reason}` : ""}`,
      doc.sections,
      true
    );
    return updated;
  }

  async saveDocumentTemplate(input: {
    tenantId: string;
    actorUid: string;
    template: DocumentTemplate;
  }): Promise<DocumentTemplate> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    assertPermission(actor.member, actor.role, "template:manage");
    const saved: DocumentTemplate = {
      ...input.template,
      updatedAt: nowIso(),
    };
    await this.backend.saveTemplate(input.tenantId, saved);
    return saved;
  }

  async deleteDocumentTemplate(input: {
    tenantId: string;
    actorUid: string;
    templateId: string;
  }): Promise<void> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    assertPermission(actor.member, actor.role, "template:manage");
    await this.backend.deleteTemplate(input.tenantId, input.templateId);
  }

  async saveRole(input: {
    tenantId: string;
    actorUid: string;
    role: RoleDefinition;
  }): Promise<RoleDefinition> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    assertPermission(actor.member, actor.role, "users:manage");
    await this.backend.saveRole(input.tenantId, input.role);
    return input.role;
  }

  async upsertMember(input: {
    tenantId: string;
    actorUid: string;
    member: Omit<TenantMember, "joinedAt"> & { joinedAt?: string };
  }): Promise<TenantMember> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    assertPermission(actor.member, actor.role, "users:manage");
    const saved: TenantMember = {
      ...input.member,
      joinedAt: input.member.joinedAt || nowIso(),
    };
    await this.backend.saveMember(input.tenantId, saved);
    return saved;
  }

  async updateMemberPermissions(input: {
    tenantId: string;
    actorUid: string;
    targetUid: string;
    roleId?: string;
    grant?: Permission[];
    revoke?: Permission[];
  }): Promise<TenantMember> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    assertPermission(actor.member, actor.role, "users:manage");
    const target = await this.backend.getMember(input.tenantId, input.targetUid);
    if (!target) {
      throw new Error(`Member "${input.targetUid}" not found`);
    }
    const updated: TenantMember = {
      ...target,
      roleId: input.roleId ?? target.roleId,
      permissionOverrides: {
        grant: input.grant ?? target.permissionOverrides?.grant ?? [],
        revoke: input.revoke ?? target.permissionOverrides?.revoke ?? [],
      },
    };
    await this.backend.saveMember(input.tenantId, updated);
    return updated;
  }

  async updateTenantSettings(input: {
    tenantId: string;
    actorUid: string;
    patch: Partial<
      Pick<
        Tenant,
        | "name"
        | "publicPortalEnabled"
        | "publicPortalTitle"
        | "publicPortalDescription"
        | "githubMirror"
        | "identityGroupMappings"
        | "webhooks"
        | "retentionPolicy"
      >
    >;
  }): Promise<Tenant> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    assertPermission(actor.member, actor.role, "tenant:manage");
    const tenant = await this.backend.getTenant(input.tenantId);
    if (!tenant) throw new Error(`Tenant "${input.tenantId}" not found`);
    const updated: Tenant = {
      ...tenant,
      ...input.patch,
      updatedAt: nowIso(),
    };
    await this.backend.saveTenant(updated);
    return updated;
  }

  async syncExternalIdentityMember(input: {
    tenantId: string;
    actorUid: string;
    claims: ExternalIdentityClaims;
    fallbackRoleId?: string;
  }): Promise<IdentitySyncResult> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    if (
      !hasPermission(actor.member, actor.role, "users:manage") &&
      !hasPermission(actor.member, actor.role, "tenant:manage")
    ) {
      assertPermission(actor.member, actor.role, "users:manage");
    }

    const [tenant, roles, existing] = await Promise.all([
      this.backend.getTenant(input.tenantId),
      this.backend.listRoles(input.tenantId),
      this.backend.getMember(input.tenantId, input.claims.uid),
    ]);
    if (!tenant) {
      throw new Error(`Tenant "${input.tenantId}" not found`);
    }

    const fallback =
      input.fallbackRoleId ||
      roles.find((r) => r.uiProfile === "basic")?.id ||
      roles[0]?.id ||
      "basic_viewer";

    const { roleId, matchedMapping } = resolveRoleFromIdentityGroups(
      input.claims.groups,
      input.claims.provider,
      tenant.identityGroupMappings ?? [],
      fallback
    );

    const resolvedRole = roles.some((r) => r.id === roleId) ? roleId : fallback;

    if (!existing) {
      const created: TenantMember = {
        uid: input.claims.uid,
        email: input.claims.email,
        displayName: input.claims.displayName,
        title: input.claims.title,
        roleId: resolvedRole,
        joinedAt: nowIso(),
      };
      await this.backend.saveMember(input.tenantId, created);
      return { member: created, action: "created", matchedMapping };
    }

    const roleChanged = existing.roleId !== resolvedRole;
    const updated: TenantMember = {
      ...existing,
      email: input.claims.email,
      displayName: input.claims.displayName,
      title: input.claims.title ?? existing.title,
      roleId: resolvedRole,
    };
    if (roleChanged || existing.email !== input.claims.email || existing.displayName !== input.claims.displayName) {
      await this.backend.saveMember(input.tenantId, updated);
    }
    return {
      member: updated,
      action: roleChanged ? "role_updated" : "unchanged",
      matchedMapping,
    };
  }

  async executeSignedDecisionToken(input: {
    token: string;
    secret: string;
    decision: ActionDecisionType;
    note: string;
    attestationStatement?: string;
    nowMs?: number;
  }): Promise<WorkflowDocument> {
    const payload = await verifySignedActionToken(input.token, input.secret, input.nowMs);
    if (!payload.allowedDecisions.includes(input.decision)) {
      throw new Error(`Decision "${input.decision}" is not permitted by this signed token`);
    }

    const { doc } = await this.getDocAndWorkflow(payload.tenantId, payload.documentId);
    if (doc.currentStageId !== payload.stageId) {
      throw new Error(
        `Document has already moved past stage "${payload.stageId}" (currently "${doc.currentStageId}")`
      );
    }
    if (doc.approvals.some((a) => a.actionTokenNonce === payload.nonce)) {
      throw new Error("Action token has already been used");
    }

    return this.recordDecision({
      tenantId: payload.tenantId,
      documentId: payload.documentId,
      actorUid: payload.actorUid,
      decision: input.decision,
      note: input.note,
      branchStageId: payload.branchStageId,
      attestationStatement: input.attestationStatement,
      actionTokenNonce: payload.nonce,
    });
  }

  getRecommendedUiProfile(actor: ActorResolution): UiProfile {
    return actor.role.uiProfile;
  }

  async addDocumentLink(input: {
    tenantId: string;
    documentId: string;
    actorUid: string;
    targetDocumentId: string;
    relation: SubmissionLink["relation"];
    label?: string;
  }): Promise<WorkflowDocument> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    assertPermission(actor.member, actor.role, "document:edit");
    const { doc, stage } = await this.getDocAndWorkflow(input.tenantId, input.documentId);
    this.assertNotUnderLegalHold(doc);

    if (input.targetDocumentId === doc.id) {
      throw new Error("A submission cannot link to itself");
    }
    const targetDoc = await this.backend.getDocument(input.tenantId, input.targetDocumentId);
    if (!targetDoc) {
      throw new Error(`Target document "${input.targetDocumentId}" not found`);
    }

    const link: SubmissionLink = {
      id: makeId("lnk"),
      targetDocumentId: targetDoc.id,
      relation: input.relation,
      label: input.label?.trim() || `${targetDoc.identifier}: ${targetDoc.title}`,
      createdByUid: actor.member.uid,
      createdAt: nowIso(),
    };

    const existingLinks = doc.links ?? [];
    const filtered = existingLinks.filter(
      (l) => !(l.targetDocumentId === targetDoc.id && l.relation === input.relation)
    );
    const updated: WorkflowDocument = {
      ...doc,
      versionNumber: doc.versionNumber + 1,
      links: [...filtered, link],
      updatedAt: nowIso(),
    };

    await this.backend.saveDocument(input.tenantId, updated);
    await this.recordRevision(
      input.tenantId,
      updated,
      stage,
      actor,
      "edit",
      `Linked (${input.relation}) -> ${targetDoc.identifier}`,
      doc.sections,
      false
    );
    return updated;
  }

  async removeDocumentLink(input: {
    tenantId: string;
    documentId: string;
    actorUid: string;
    linkId: string;
  }): Promise<WorkflowDocument> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    assertPermission(actor.member, actor.role, "document:edit");
    const { doc, stage } = await this.getDocAndWorkflow(input.tenantId, input.documentId);
    this.assertNotUnderLegalHold(doc);

    const nextLinks = (doc.links ?? []).filter((l) => l.id !== input.linkId);
    const updated: WorkflowDocument = {
      ...doc,
      versionNumber: doc.versionNumber + 1,
      links: nextLinks,
      updatedAt: nowIso(),
    };

    await this.backend.saveDocument(input.tenantId, updated);
    await this.recordRevision(
      input.tenantId,
      updated,
      stage,
      actor,
      "edit",
      `Removed linked item ${input.linkId}`,
      doc.sections,
      false
    );
    return updated;
  }

  async bulkAdvanceOrAssign(input: {
    tenantId: string;
    actorUid: string;
    documentIds: string[];
    action: "assign_workflow" | "archive";
    workflowId?: string;
    reason?: string;
  }): Promise<{
    updatedIds: string[];
    skipped: Array<{ documentId: string; reason: string }>;
  }> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    const updatedIds: string[] = [];
    const skipped: Array<{ documentId: string; reason: string }> = [];

    for (const documentId of input.documentIds) {
      try {
        if (input.action === "assign_workflow") {
          if (!input.workflowId) {
            throw new Error("workflowId is required for bulk assign_workflow");
          }
          await this.assignDocumentWorkflow({
            tenantId: input.tenantId,
            documentId,
            actorUid: input.actorUid,
            workflowId: input.workflowId,
            reason: input.reason || "Bulk workflow assignment",
          });
          updatedIds.push(documentId);
        } else {
          if (
            !hasPermission(actor.member, actor.role, "workflow:override") &&
            !hasPermission(actor.member, actor.role, "document:edit")
          ) {
            assertPermission(actor.member, actor.role, "document:edit");
          }
          const { doc, stage } = await this.getDocAndWorkflow(input.tenantId, documentId);
          this.assertNotUnderLegalHold(doc);
          const timestamp = nowIso();
          const archived: WorkflowDocument = {
            ...doc,
            status: "archived",
            archivedAt: timestamp,
            versionNumber: doc.versionNumber + 1,
            updatedAt: timestamp,
          };
          await this.backend.saveDocument(input.tenantId, archived);
          await this.recordRevision(
            input.tenantId,
            archived,
            stage,
            actor,
            "transition",
            input.reason || "Bulk archived",
            doc.sections,
            false
          );
          updatedIds.push(documentId);
        }
      } catch (err) {
        skipped.push({
          documentId,
          reason: err instanceof Error ? err.message : "Failed",
        });
      }
    }

    return { updatedIds, skipped };
  }

  async runScheduledMaintenance(input: {
    tenantId: string;
    actorUid: string;
    nowIso?: string;
    webhookDispatcher?: WebhookDispatcher;
    fetchImpl?: typeof fetch;
  }): Promise<{
    evaluatedCount: number;
    escalatedDocumentIds: string[];
    archivedDocumentIds: string[];
    skippedLegalHoldIds: string[];
    webhookDeliveries: WebhookDeliveryRecord[];
  }> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    const tenant = await this.backend.getTenant(input.tenantId);
    if (!tenant) {
      throw new Error(`Tenant "${input.tenantId}" not found`);
    }

    const nowStr = input.nowIso ?? nowIso();
    const nowMs = Date.parse(nowStr);
    const docs = await this.backend.listDocuments(input.tenantId);
    const escalatedDocumentIds: string[] = [];
    const archivedDocumentIds: string[] = [];
    const skippedLegalHoldIds: string[] = [];
    const webhookDeliveries: WebhookDeliveryRecord[] = [];
    const dispatcher = input.webhookDispatcher ?? new WebhookDispatcher();
    const subscriptions = tenant.webhooks ?? [];

    for (const doc of docs) {
      if (doc.status === "active") {
        const { document: nextDoc, escalated } = await this.evaluateSlaEscalations({
          tenantId: input.tenantId,
          documentId: doc.id,
          actorUid: input.actorUid,
          nowIso: nowStr,
        });
        if (escalated) {
          escalatedDocumentIds.push(doc.id);
          if (subscriptions.length > 0) {
            const event: OutboundWebhookEvent = {
              id: makeId("evt"),
              tenantId: input.tenantId,
              type: "sla.escalated",
              occurredAt: nowStr,
              documentId: nextDoc.id,
              identifier: nextDoc.identifier,
              title: nextDoc.title,
              summary: `SLA escalation triggered; moved to stage "${nextDoc.currentStageId}"`,
              actorUid: input.actorUid,
            };
            const deliveries = await dispatcher.dispatch(subscriptions, event, {
              fetchImpl: input.fetchImpl,
            });
            webhookDeliveries.push(...deliveries);
          }
        }
      }

      if (
        tenant.retentionPolicy?.enabled &&
        (doc.status === "completed" || doc.status === "rejected")
      ) {
        const updatedMs = Date.parse(doc.updatedAt);
        const ageDays = (nowMs - updatedMs) / 86_400_000;
        if (ageDays >= tenant.retentionPolicy.archiveAfterDays) {
          if (tenant.retentionPolicy.respectLegalHold && doc.legalHold?.active) {
            skippedLegalHoldIds.push(doc.id);
          } else {
            const { stage } = await this.getDocAndWorkflow(input.tenantId, doc.id);
            const archivedDoc: WorkflowDocument = {
              ...doc,
              status: "archived",
              archivedAt: nowStr,
              versionNumber: doc.versionNumber + 1,
              updatedAt: nowStr,
            };
            await this.backend.saveDocument(input.tenantId, archivedDoc);
            await this.recordRevision(
              input.tenantId,
              archivedDoc,
              stage,
              actor,
              "transition",
              `Auto-archived by ${tenant.retentionPolicy.archiveAfterDays}-day retention policy`,
              doc.sections,
              false
            );
            archivedDocumentIds.push(doc.id);
            if (subscriptions.length > 0) {
              const event: OutboundWebhookEvent = {
                id: makeId("evt"),
                tenantId: input.tenantId,
                type: "retention.archived",
                occurredAt: nowStr,
                documentId: archivedDoc.id,
                identifier: archivedDoc.identifier,
                title: archivedDoc.title,
                summary: `Auto-archived under ${tenant.retentionPolicy.archiveAfterDays}-day retention policy`,
                actorUid: input.actorUid,
              };
              const deliveries = await dispatcher.dispatch(subscriptions, event, {
                fetchImpl: input.fetchImpl,
              });
              webhookDeliveries.push(...deliveries);
            }
          }
        }
      }
    }

    return {
      evaluatedCount: docs.length,
      escalatedDocumentIds,
      archivedDocumentIds,
      skippedLegalHoldIds,
      webhookDeliveries,
    };
  }

  async exportSiemAuditLog(input: {
    tenantId: string;
    actorUid: string;
    format: "jsonl" | "csv";
  }): Promise<{
    filename: string;
    mimeType: string;
    content: string;
    recordCount: number;
  }> {
    const actor = await this.resolveActor(input.tenantId, input.actorUid);
    if (
      !hasPermission(actor.member, actor.role, "tenant:manage") &&
      !hasPermission(actor.member, actor.role, "users:manage") &&
      !hasPermission(actor.member, actor.role, "document:export")
    ) {
      assertPermission(actor.member, actor.role, "document:export");
    }

    const docs = await this.backend.listDocuments(input.tenantId);
    const rows: Array<{
      tenantId: string;
      documentId: string;
      identifier: string;
      versionNumber: number;
      actionType: string;
      stageName: string;
      actorUid: string;
      actorName: string;
      actorRole: string;
      timestamp: string;
      summary: string;
      entryHash: string;
    }> = [];

    for (const doc of docs) {
      const revs = await this.backend.listRevisions(input.tenantId, doc.id);
      for (const r of revs) {
        rows.push({
          tenantId: input.tenantId,
          documentId: doc.id,
          identifier: doc.identifier,
          versionNumber: r.versionNumber,
          actionType: r.actionType,
          stageName: r.stageName,
          actorUid: r.actorUid,
          actorName: r.actorName,
          actorRole: r.actorRole,
          timestamp: r.timestamp,
          summary: r.summary,
          entryHash: r.entryHash ?? "",
        });
      }
    }

    rows.sort((a, b) => a.timestamp.localeCompare(b.timestamp));

    if (input.format === "csv") {
      const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const header = [
        "timestamp",
        "tenantId",
        "documentId",
        "identifier",
        "versionNumber",
        "actionType",
        "stageName",
        "actorUid",
        "actorName",
        "actorRole",
        "summary",
        "entryHash",
      ].join(",");
      const body = rows.map((r) =>
        [
          r.timestamp,
          r.tenantId,
          r.documentId,
          r.identifier,
          r.versionNumber,
          r.actionType,
          r.stageName,
          r.actorUid,
          r.actorName,
          r.actorRole,
          r.summary,
          r.entryHash,
        ]
          .map(esc)
          .join(",")
      );
      return {
        filename: `siem-audit-${input.tenantId}.csv`,
        mimeType: "text/csv; charset=utf-8",
        content: [header, ...body].join("\n"),
        recordCount: rows.length,
      };
    }

    return {
      filename: `siem-audit-${input.tenantId}.jsonl`,
      mimeType: "application/x-ndjson; charset=utf-8",
      content: rows.map((r) => JSON.stringify(r)).join("\n"),
      recordCount: rows.length,
    };
  }
}
