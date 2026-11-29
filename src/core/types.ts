import { z } from "zod";
import type { AuditSignature } from "./audit-ledger";

export const PermissionValues = [
  "document:create",
  "document:read",
  "document:edit",
  "document:redline",
  "document:comment",
  "document:export",
  "workflow:design",
  "workflow:transition",
  "workflow:approve",
  "workflow:reject",
  "workflow:override",
  "workflow:vote",
  "public:publish",
  "public:unpublish",
  "template:manage",
  "users:manage",
  "tenant:manage",
] as const;

export type Permission = (typeof PermissionValues)[number];

export type UiProfile = "admin" | "counsel" | "legislator" | "basic" | "public";

export type TenantDomain = "government" | "corporate" | "household" | "marketplace" | "custom";

export type SubmissionKind = "document" | "file_bundle" | "archive" | "hybrid";

export interface ArchiveEntrySummary {
  path: string;
  sizeBytes: number;
  mimeType: string;
  sha256: string;
  isDirectory?: boolean;
  previewText?: string;
}

export interface ArtifactValidationIssue {
  severity: "error" | "warning" | "info";
  code: string;
  path?: string;
  message: string;
}

export interface ArtifactValidationReport {
  validatorId: string;
  valid: boolean;
  issues: ArtifactValidationIssue[];
  checkedAt: string;
  extractedManifest?: Record<string, unknown>;
}

export interface WorkflowArtifact {
  id: string;
  filename: string;
  path: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  kind: "file" | "archive" | "bundle_entry";
  storageKey: string;
  downloadUrl?: string;
  inlineBase64?: string;
  versionNumber: number;
  uploadedByUid: string;
  uploadedByName: string;
  uploadedAt: string;
  archiveEntries?: ArchiveEntrySummary[];
  validation?: ArtifactValidationReport;
  tags?: string[];
  metadata?: Record<string, unknown>;
}

export interface ArtifactDiffEntry {
  path: string;
  status: "added" | "removed" | "modified" | "unchanged";
  previousSha256?: string;
  nextSha256?: string;
  previousSizeBytes?: number;
  nextSizeBytes?: number;
}

export interface SubmissionCommerceConfig {
  enabled: boolean;
  priceCents: number;
  currency: string;
  platformFeeBps: number;
  creatorUid: string;
  creatorEmail?: string;
  creatorPayoutAccountId?: string;
  creatorPayoutStatus?: "unlinked" | "onboarding" | "active" | "restricted";
  licenseType?: string;
  productId?: string;
  checkoutUrl?: string;
}

export interface SubmissionFulfillmentRecord {
  adapterId: string;
  targetName: string;
  status: "pending" | "embedded" | "failed" | "revoked";
  externalId?: string;
  embedUrl?: string;
  manifestUrl?: string;
  fulfilledAt: string;
  error?: string;
  payload?: Record<string, unknown>;
}

export type IdentityProviderKind = "entra_id" | "okta" | "google_workspace" | "oidc";

export interface IdentityGroupMapping {
  id: string;
  provider: IdentityProviderKind;
  externalGroupId: string;
  externalGroupName: string;
  targetRoleId: string;
  priority: number;
}

export type WebhookEventType =
  | "stage.entered"
  | "decision.recorded"
  | "sla.escalated"
  | "artifact.uploaded"
  | "release.published"
  | "release.unpublished"
  | "retention.archived"
  | "*";

export interface WebhookSubscription {
  id: string;
  url: string;
  secret: string;
  events: WebhookEventType[];
  enabled: boolean;
  format?: "json" | "slack" | "teams" | "discord";
  description?: string;
  createdAt: string;
}

export interface WebhookDeliveryRecord {
  id: string;
  subscriptionId: string;
  eventType: WebhookEventType;
  status: "delivered" | "failed";
  attempts: number;
  httpStatus?: number;
  error?: string;
  deliveredAt: string;
}

export interface SubmissionLink {
  id: string;
  targetDocumentId: string;
  relation: "amends" | "depends_on" | "supersedes" | "bundled_with" | "related";
  label?: string;
  createdByUid: string;
  createdAt: string;
}

export interface RetentionPolicy {
  enabled: boolean;
  archiveAfterDays: number;
  purgeAfterDays?: number;
  respectLegalHold: boolean;
}

export interface Tenant {
  id: string;
  name: string;
  slug: string;
  domain: TenantDomain;
  publicPortalEnabled: boolean;
  publicPortalTitle: string;
  publicPortalDescription: string;
  createdAt: string;
  updatedAt: string;
  ownerUid: string;
  identityGroupMappings?: IdentityGroupMapping[];
  webhooks?: WebhookSubscription[];
  retentionPolicy?: RetentionPolicy;
  githubMirror?: {
    enabled: boolean;
    owner: string;
    repo: string;
    branch: string;
    basePath?: string;
  };
}

export interface RoleDefinition {
  id: string;
  name: string;
  description: string;
  uiProfile: UiProfile;
  permissions: Permission[];
  isSystem?: boolean;
}

export interface TenantMember {
  uid: string;
  email: string;
  displayName: string;
  title?: string;
  roleId: string;
  permissionOverrides?: {
    grant: Permission[];
    revoke: Permission[];
  };
  isSimulatedPersona?: boolean;
  joinedAt: string;
}

export interface TransitionCondition {
  field: string;
  operator: "eq" | "neq" | "gt" | "lt" | "contains" | "truthy";
  value?: unknown;
}

export interface StageSlaConfig {
  durationHours: number;
  businessDaysOnly?: boolean;
  kind: "sla_deadline" | "mandatory_layover";
  escalateToRoleId?: string;
  escalateToStageId?: string;
}

export interface WorkflowStage {
  id: string;
  name: string;
  description: string;
  order: number;
  kind: "draft" | "review" | "approval" | "vote" | "publish" | "parallel_join" | "terminal";
  editableByRoles: string[];
  redlineByRoles: string[];
  approverRoles: string[];
  voterRoles: string[];
  requiredApprovals: number;
  parallelBranchStageIds?: string[];
  joinPolicy?: "all" | "any" | "quorum";
  joinQuorumCount?: number;
  slaConfig?: StageSlaConfig;
  voteConfig?: {
    quorumPercent: number;
    passThresholdPercent: number;
    allowAbstain: boolean;
    publicLiveTally: boolean;
  };
}

export interface WorkflowTransition {
  id: string;
  label: string;
  fromStageId: string;
  toStageId: string;
  trigger: "submit" | "approve" | "reject" | "vote_pass" | "vote_fail" | "manual" | "clerk_override";
  allowedRoles: string[];
  autoExecute: boolean;
  condition?: TransitionCondition;
  fanOutStageIds?: string[];
}

export interface WorkflowDefinition {
  id: string;
  name: string;
  description: string;
  domain: TenantDomain;
  version: number;
  isTemplate: boolean;
  stages: WorkflowStage[];
  transitions: WorkflowTransition[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentSection {
  id: string;
  heading: string;
  body: string;
  order: number;
  version?: number;
  editableByRoles?: string[];
}

export interface ProposedAmendment {
  id: string;
  sectionId: string;
  authorUid: string;
  authorName: string;
  authorRole: string;
  rationale: string;
  originalBody: string;
  proposedBody: string;
  status: "pending" | "accepted" | "rejected";
  createdAt: string;
  resolvedByUid?: string;
  resolvedByName?: string;
  resolvedAt?: string;
  parentAmendmentId?: string;
  sourceAuthor?: string;
}

export interface DocumentComment {
  id: string;
  sectionId?: string;
  authorUid: string;
  authorName: string;
  authorRole: string;
  body: string;
  visibility: "internal" | "public";
  resolved: boolean;
  createdAt: string;
}

export interface ApprovalRecord {
  id: string;
  stageId: string;
  actorUid: string;
  actorName: string;
  actorRole: string;
  decision: "approved" | "rejected" | "changes_requested";
  note: string;
  timestamp: string;
  signature?: AuditSignature;
  actionTokenNonce?: string;
}

export interface VoteBallot {
  voterUid: string;
  voterName: string;
  voterTitle?: string;
  choice: "yea" | "nay" | "abstain";
  castAt: string;
}

export interface VoteSession {
  id: string;
  stageId: string;
  stageName: string;
  question: string;
  status: "open" | "passed" | "failed" | "closed";
  openedAt: string;
  closedAt?: string;
  quorumPercent: number;
  passThresholdPercent: number;
  eligibleVoterCount: number;
  publicVisible: boolean;
  ballots: VoteBallot[];
}

export interface DiffChunk {
  op: "equal" | "add" | "remove";
  text: string;
}

export interface SectionDiff {
  sectionId: string;
  heading: string;
  status: "unchanged" | "modified" | "added" | "removed";
  chunks: DiffChunk[];
}

export interface DocumentRevision {
  id: string;
  documentId: string;
  versionNumber: number;
  stageId: string;
  stageName: string;
  actorUid: string;
  actorName: string;
  actorRole: string;
  actionType:
    | "create"
    | "import"
    | "edit"
    | "redline_proposed"
    | "redline_accepted"
    | "redline_rejected"
    | "comment"
    | "submit"
    | "approve"
    | "reject"
    | "transition"
    | "vote_opened"
    | "vote_cast"
    | "vote_closed"
    | "clerk_override"
    | "restore"
    | "publish"
    | "unpublish"
    | "legal_hold_updated"
    | "sla_escalated"
    | "artifact_uploaded"
    | "artifact_removed"
    | "commerce_updated"
    | "fulfilled"
    | "fulfillment_revoked";
  summary: string;
  publicVisible: boolean;
  timestamp: string;
  prevHash?: string;
  entryHash?: string;
  signature?: AuditSignature;
  snapshot: {
    title: string;
    subtitle?: string;
    sections: DocumentSection[];
    metadata: Record<string, unknown>;
    artifacts?: WorkflowArtifact[];
  };
  diffs: SectionDiff[];
  artifactDiffs?: ArtifactDiffEntry[];
}

export interface PublicRelease {
  documentId: string;
  tenantId: string;
  identifier: string;
  title: string;
  subtitle?: string;
  documentType: string;
  submissionKind?: SubmissionKind;
  published: boolean;
  publishedVersion: number;
  publishedAt: string;
  publishedByUid: string;
  publishedByName: string;
  stageName: string;
  statusLabel: string;
  cleanSections: DocumentSection[];
  metadata: Record<string, unknown>;
  artifacts?: WorkflowArtifact[];
  commerce?: SubmissionCommerceConfig;
  fulfillment?: SubmissionFulfillmentRecord;
  publicHistory: Array<{
    versionNumber: number;
    stageName: string;
    actionType: DocumentRevision["actionType"];
    summary: string;
    actorName: string;
    actorRole: string;
    timestamp: string;
  }>;
  activeVote?: VoteSession;
  closedVotes: VoteSession[];
  githubMirrorUrl?: string;
}

export interface WorkflowLegalHold {
  active: boolean;
  reason: string;
  setByUid: string;
  setByName: string;
  setAt: string;
}

export interface WorkflowDocument {
  id: string;
  tenantId: string;
  identifier: string;
  title: string;
  subtitle?: string;
  documentType: string;
  submissionKind?: SubmissionKind;
  templateId?: string;
  workflowId: string;
  currentStageId: string;
  status: "active" | "completed" | "rejected" | "archived";
  versionNumber: number;
  activeBranchStageIds?: string[];
  completedBranchStageIds?: string[];
  stageEnteredAt?: string;
  branchEnteredAt?: Record<string, string>;
  legalHold?: WorkflowLegalHold;
  sections: DocumentSection[];
  metadata: Record<string, unknown>;
  artifacts?: WorkflowArtifact[];
  commerce?: SubmissionCommerceConfig;
  fulfillment?: SubmissionFulfillmentRecord;
  links?: SubmissionLink[];
  archivedAt?: string;
  amendments: ProposedAmendment[];
  comments: DocumentComment[];
  approvals: ApprovalRecord[];
  votes: VoteSession[];
  publicRelease: {
    published: boolean;
    publishedVersion?: number;
    publishedAt?: string;
    publishedByUid?: string;
    publishedByName?: string;
    githubMirrorUrl?: string;
  };
  createdByUid: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export type WorkflowSubmission = WorkflowDocument;

export interface TemplateField {
  key: string;
  label: string;
  type: "text" | "number" | "boolean" | "select";
  options?: string[];
  required?: boolean;
  defaultValue?: string | number | boolean;
}

export interface DocumentTemplate {
  id: string;
  name: string;
  description: string;
  domain: TenantDomain;
  documentType: string;
  submissionKind?: SubmissionKind;
  acceptedExtensions?: string[];
  defaultCommerce?: Partial<SubmissionCommerceConfig>;
  defaultWorkflowId: string;
  identifierPrefix: string;
  fields: TemplateField[];
  defaultSections: DocumentSection[];
  createdAt: string;
  updatedAt: string;
}

export type WidgetSlot =
  | "document_header"
  | "document_sidebar"
  | "document_footer"
  | "public_banner"
  | "document_editor_toolbar"
  | "workflow_inspector"
  | "compliance_panel";

export interface DeclarativeWidgetDefinition {
  id: string;
  title: string;
  description?: string;
  slot: WidgetSlot;
  kind:
    | "metric_formula"
    | "checklist"
    | "callout"
    | "a2ui_surface"
    | "metadata_inspector";
  visibleToProfiles?: UiProfile[];
  requiredPermissions?: Permission[];
  config: Record<string, unknown>;
}

export interface DeclarativeExporterDefinition {
  formatId: string;
  label: string;
  extension: string;
  mimeType: string;
  template: string;
}

export interface PluginGenUIIntent {
  id: string;
  keywords: string[];
  summary: string;
  checklistItems?: string[];
  draftSnippet?: string;
}

export interface OpenWorkflowPluginManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  author?: string;
  domain?: TenantDomain;
  enabled: boolean;
  source?: "builtin" | "url" | "custom" | "filesystem";
  workflows?: WorkflowDefinition[];
  documentTemplates?: DocumentTemplate[];
  roles?: RoleDefinition[];
  widgets?: DeclarativeWidgetDefinition[];
  exportFormats?: DeclarativeExporterDefinition[];
  genuiIntents?: PluginGenUIIntent[];
}

export interface TenantWorkspaceState {
  tenant: Tenant;
  roles: RoleDefinition[];
  members: TenantMember[];
  workflows: WorkflowDefinition[];
  templates: DocumentTemplate[];
  documents: WorkflowDocument[];
  revisionsByDocument: Record<string, DocumentRevision[]>;
  publicReleases: PublicRelease[];
  installedPlugins: OpenWorkflowPluginManifest[];
}

export interface PublicPortalData {
  tenant: Pick<
    Tenant,
    "id" | "name" | "slug" | "domain" | "publicPortalEnabled" | "publicPortalTitle" | "publicPortalDescription"
  >;
  releases: PublicRelease[];
  publicWidgets?: DeclarativeWidgetDefinition[];
}

export type ExportFormat = "pdf" | "docx" | "md" | "txt" | "html" | "json" | (string & {});

export interface ExportOptions {
  mode: "clean" | "redlined";
  includeHistory: boolean;
  includeVotes: boolean;
  includeMetadata: boolean;
  watermarkText?: string;
}

export interface ExportResult {
  filename: string;
  mimeType: string;
  bytes: Uint8Array;
  text?: string;
}

export const PermissionSchema = z.enum(PermissionValues);

export const DocumentSectionSchema = z.object({
  id: z.string().min(1),
  heading: z.string().min(1),
  body: z.string(),
  order: z.number().int().nonnegative(),
});

export const ActorContextSchema = z.object({
  uid: z.string().min(1),
  email: z.string().email().optional(),
  displayName: z.string().min(1).optional(),
});

export const DeclarativeWidgetSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
  slot: z.enum([
    "document_header",
    "document_sidebar",
    "document_footer",
    "public_banner",
    "document_editor_toolbar",
    "workflow_inspector",
    "compliance_panel",
  ]),
  kind: z.enum(["metric_formula", "checklist", "callout", "a2ui_surface", "metadata_inspector"]),
  visibleToProfiles: z.array(z.enum(["admin", "counsel", "legislator", "basic", "public"])).optional(),
  requiredPermissions: z.array(PermissionSchema).optional(),
  config: z.record(z.unknown()),
});

export const DeclarativeExporterSchema = z.object({
  formatId: z.string().min(1),
  label: z.string().min(1),
  extension: z.string().min(1),
  mimeType: z.string().min(1),
  template: z.string().min(1),
});

export const PluginGenUIIntentSchema = z.object({
  id: z.string().min(1),
  keywords: z.array(z.string().min(1)).min(1),
  summary: z.string().min(1),
  checklistItems: z.array(z.string()).optional(),
  draftSnippet: z.string().optional(),
});

export const PluginManifestSchema = z.object({
  id: z.string().min(1).regex(/^[a-z0-9._-]+$/i),
  name: z.string().min(1),
  version: z.string().min(1),
  description: z.string().min(1),
  author: z.string().optional(),
  domain: z.enum(["government", "corporate", "household", "marketplace", "custom"]).optional(),
  enabled: z.boolean().default(true),
  source: z.enum(["builtin", "url", "custom", "filesystem"]).optional(),
  workflows: z.array(z.any()).optional(),
  documentTemplates: z.array(z.any()).optional(),
  roles: z.array(z.any()).optional(),
  widgets: z.array(DeclarativeWidgetSchema).optional(),
  exportFormats: z.array(DeclarativeExporterSchema).optional(),
  genuiIntents: z.array(PluginGenUIIntentSchema).optional(),
});
