import type {
  DocumentRevision,
  DocumentTemplate,
  OpenWorkflowPluginManifest,
  PublicRelease,
  RoleDefinition,
  SubmissionFulfillmentRecord,
  Tenant,
  TenantMember,
  TenantWorkspaceState,
  WorkflowArtifact,
  WorkflowDefinition,
  WorkflowDocument,
} from "../core/types";

export interface WorkflowBackendAdapter {
  getTenant(tenantId: string): Promise<Tenant | null>;
  saveTenant(tenant: Tenant): Promise<void>;
  listTenantsForUser(uid: string, email?: string): Promise<Tenant[]>;

  listRoles(tenantId: string): Promise<RoleDefinition[]>;
  saveRole(tenantId: string, role: RoleDefinition): Promise<void>;
  deleteRole(tenantId: string, roleId: string): Promise<void>;

  listMembers(tenantId: string): Promise<TenantMember[]>;
  getMember(tenantId: string, uid: string): Promise<TenantMember | null>;
  saveMember(tenantId: string, member: TenantMember): Promise<void>;
  deleteMember(tenantId: string, uid: string): Promise<void>;

  listWorkflows(tenantId: string): Promise<WorkflowDefinition[]>;
  getWorkflow(tenantId: string, workflowId: string): Promise<WorkflowDefinition | null>;
  saveWorkflow(tenantId: string, workflow: WorkflowDefinition): Promise<void>;
  deleteWorkflow(tenantId: string, workflowId: string): Promise<void>;

  listTemplates(tenantId: string): Promise<DocumentTemplate[]>;
  getTemplate(tenantId: string, templateId: string): Promise<DocumentTemplate | null>;
  saveTemplate(tenantId: string, template: DocumentTemplate): Promise<void>;
  deleteTemplate(tenantId: string, templateId: string): Promise<void>;

  listDocuments(tenantId: string): Promise<WorkflowDocument[]>;
  getDocument(tenantId: string, documentId: string): Promise<WorkflowDocument | null>;
  saveDocument(tenantId: string, document: WorkflowDocument): Promise<void>;
  deleteDocument(tenantId: string, documentId: string): Promise<void>;

  listRevisions(tenantId: string, documentId: string): Promise<DocumentRevision[]>;
  appendRevision(tenantId: string, revision: DocumentRevision): Promise<void>;

  listPublicReleases(tenantId: string): Promise<PublicRelease[]>;
  getPublicRelease(tenantId: string, documentId: string): Promise<PublicRelease | null>;
  savePublicRelease(tenantId: string, release: PublicRelease): Promise<void>;
  deletePublicRelease(tenantId: string, documentId: string): Promise<void>;

  listPlugins(tenantId: string): Promise<OpenWorkflowPluginManifest[]>;
  savePlugin(tenantId: string, plugin: OpenWorkflowPluginManifest): Promise<void>;
  deletePlugin(tenantId: string, pluginId: string): Promise<void>;

  seedWorkspace?(state: TenantWorkspaceState): Promise<void>;
}

export interface PublicMirrorAdapter {
  publishCleanRelease(tenant: Tenant, release: PublicRelease): Promise<{ url?: string }>;
  unpublishRelease?(tenant: Tenant, documentId: string, identifier: string): Promise<void>;
}

export interface ArtifactStorageAdapter {
  putBlob(input: {
    tenantId: string;
    documentId: string;
    artifactId: string;
    filename: string;
    mimeType: string;
    bytes: Uint8Array;
  }): Promise<{ storageKey: string; downloadUrl?: string }>;
  getBlob(storageKey: string): Promise<{ bytes: Uint8Array; mimeType?: string } | null>;
  deleteBlob(storageKey: string): Promise<void>;
}

export interface FulfillmentAdapter {
  id: string;
  name: string;
  fulfillRelease(input: {
    tenant: Tenant;
    document: WorkflowDocument;
    release: PublicRelease;
    artifacts: WorkflowArtifact[];
  }): Promise<SubmissionFulfillmentRecord>;
  revokeRelease?(input: { tenant: Tenant; document: WorkflowDocument }): Promise<void>;
}
