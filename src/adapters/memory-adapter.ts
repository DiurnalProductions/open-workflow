import type {
  DocumentRevision,
  DocumentTemplate,
  OpenWorkflowPluginManifest,
  PublicRelease,
  RoleDefinition,
  Tenant,
  TenantMember,
  TenantWorkspaceState,
  WorkflowDefinition,
  WorkflowDocument,
} from "../core/types";
import type { ArtifactStorageAdapter, WorkflowBackendAdapter } from "./types";

interface MemoryBucket {
  tenant: Tenant;
  roles: Map<string, RoleDefinition>;
  members: Map<string, TenantMember>;
  workflows: Map<string, WorkflowDefinition>;
  templates: Map<string, DocumentTemplate>;
  documents: Map<string, WorkflowDocument>;
  revisions: Map<string, DocumentRevision[]>;
  publicReleases: Map<string, PublicRelease>;
  plugins: Map<string, OpenWorkflowPluginManifest>;
}

interface SerializedState {
  tenants: Array<{
    tenant: Tenant;
    roles: RoleDefinition[];
    members: TenantMember[];
    workflows: WorkflowDefinition[];
    templates: DocumentTemplate[];
    documents: WorkflowDocument[];
    revisions: Array<[string, DocumentRevision[]]>;
    publicReleases: PublicRelease[];
    plugins?: OpenWorkflowPluginManifest[];
  }>;
}

export class InMemoryWorkflowAdapter implements WorkflowBackendAdapter {
  private readonly buckets = new Map<string, MemoryBucket>();
  private readonly storageKey?: string;

  constructor(options?: { storageKey?: string }) {
    this.storageKey = options?.storageKey;
    this.hydrate();
  }

  private hydrate(): void {
    if (!this.storageKey || typeof window === "undefined" || !window.localStorage) return;
    try {
      const raw = window.localStorage.getItem(this.storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as SerializedState;
      for (const entry of parsed.tenants) {
        this.buckets.set(entry.tenant.id, {
          tenant: entry.tenant,
          roles: new Map(entry.roles.map((r) => [r.id, r])),
          members: new Map(entry.members.map((m) => [m.uid, m])),
          workflows: new Map(entry.workflows.map((w) => [w.id, w])),
          templates: new Map(entry.templates.map((t) => [t.id, t])),
          documents: new Map(entry.documents.map((d) => [d.id, d])),
          revisions: new Map(entry.revisions),
          publicReleases: new Map(entry.publicReleases.map((p) => [p.documentId, p])),
          plugins: new Map((entry.plugins ?? []).map((p) => [p.id, p])),
        });
      }
    } catch {
      return;
    }
  }

  private persist(): void {
    if (!this.storageKey || typeof window === "undefined" || !window.localStorage) return;
    try {
      const payload: SerializedState = {
        tenants: Array.from(this.buckets.values()).map((b) => ({
          tenant: b.tenant,
          roles: Array.from(b.roles.values()),
          members: Array.from(b.members.values()),
          workflows: Array.from(b.workflows.values()),
          templates: Array.from(b.templates.values()),
          documents: Array.from(b.documents.values()),
          revisions: Array.from(b.revisions.entries()),
          publicReleases: Array.from(b.publicReleases.values()),
          plugins: Array.from(b.plugins.values()),
        })),
      };
      window.localStorage.setItem(this.storageKey, JSON.stringify(payload));
    } catch {
      return;
    }
  }

  private requireBucket(tenantId: string): MemoryBucket {
    const bucket = this.buckets.get(tenantId);
    if (!bucket) {
      throw new Error(`Tenant "${tenantId}" does not exist`);
    }
    return bucket;
  }

  async getTenant(tenantId: string): Promise<Tenant | null> {
    return this.buckets.get(tenantId)?.tenant ?? null;
  }

  async saveTenant(tenant: Tenant): Promise<void> {
    const existing = this.buckets.get(tenant.id);
    if (existing) {
      existing.tenant = structuredClone(tenant);
    } else {
      this.buckets.set(tenant.id, {
        tenant: structuredClone(tenant),
        roles: new Map(),
        members: new Map(),
        workflows: new Map(),
        templates: new Map(),
        documents: new Map(),
        revisions: new Map(),
        publicReleases: new Map(),
        plugins: new Map(),
      });
    }
    this.persist();
  }

  async listTenantsForUser(uid: string, email?: string): Promise<Tenant[]> {
    const out: Tenant[] = [];
    const lowerEmail = email?.toLowerCase();
    for (const bucket of this.buckets.values()) {
      const member =
        bucket.members.get(uid) ||
        (lowerEmail
          ? Array.from(bucket.members.values()).find((m) => m.email.toLowerCase() === lowerEmail)
          : undefined);
      if (member || bucket.tenant.ownerUid === uid) {
        out.push(structuredClone(bucket.tenant));
      }
    }
    return out;
  }

  async listRoles(tenantId: string): Promise<RoleDefinition[]> {
    return Array.from(this.requireBucket(tenantId).roles.values()).map((r) => structuredClone(r));
  }

  async saveRole(tenantId: string, role: RoleDefinition): Promise<void> {
    this.requireBucket(tenantId).roles.set(role.id, structuredClone(role));
    this.persist();
  }

  async deleteRole(tenantId: string, roleId: string): Promise<void> {
    this.requireBucket(tenantId).roles.delete(roleId);
    this.persist();
  }

  async listMembers(tenantId: string): Promise<TenantMember[]> {
    return Array.from(this.requireBucket(tenantId).members.values()).map((m) => structuredClone(m));
  }

  async getMember(tenantId: string, uid: string): Promise<TenantMember | null> {
    const member = this.requireBucket(tenantId).members.get(uid);
    return member ? structuredClone(member) : null;
  }

  async saveMember(tenantId: string, member: TenantMember): Promise<void> {
    this.requireBucket(tenantId).members.set(member.uid, structuredClone(member));
    this.persist();
  }

  async deleteMember(tenantId: string, uid: string): Promise<void> {
    this.requireBucket(tenantId).members.delete(uid);
    this.persist();
  }

  async listWorkflows(tenantId: string): Promise<WorkflowDefinition[]> {
    return Array.from(this.requireBucket(tenantId).workflows.values()).map((w) => structuredClone(w));
  }

  async getWorkflow(tenantId: string, workflowId: string): Promise<WorkflowDefinition | null> {
    const wf = this.requireBucket(tenantId).workflows.get(workflowId);
    return wf ? structuredClone(wf) : null;
  }

  async saveWorkflow(tenantId: string, workflow: WorkflowDefinition): Promise<void> {
    this.requireBucket(tenantId).workflows.set(workflow.id, structuredClone(workflow));
    this.persist();
  }

  async deleteWorkflow(tenantId: string, workflowId: string): Promise<void> {
    this.requireBucket(tenantId).workflows.delete(workflowId);
    this.persist();
  }

  async listTemplates(tenantId: string): Promise<DocumentTemplate[]> {
    return Array.from(this.requireBucket(tenantId).templates.values()).map((t) => structuredClone(t));
  }

  async getTemplate(tenantId: string, templateId: string): Promise<DocumentTemplate | null> {
    const tpl = this.requireBucket(tenantId).templates.get(templateId);
    return tpl ? structuredClone(tpl) : null;
  }

  async saveTemplate(tenantId: string, template: DocumentTemplate): Promise<void> {
    this.requireBucket(tenantId).templates.set(template.id, structuredClone(template));
    this.persist();
  }

  async deleteTemplate(tenantId: string, templateId: string): Promise<void> {
    this.requireBucket(tenantId).templates.delete(templateId);
    this.persist();
  }

  async listDocuments(tenantId: string): Promise<WorkflowDocument[]> {
    return Array.from(this.requireBucket(tenantId).documents.values()).map((d) => structuredClone(d));
  }

  async getDocument(tenantId: string, documentId: string): Promise<WorkflowDocument | null> {
    const doc = this.requireBucket(tenantId).documents.get(documentId);
    return doc ? structuredClone(doc) : null;
  }

  async saveDocument(tenantId: string, document: WorkflowDocument): Promise<void> {
    this.requireBucket(tenantId).documents.set(document.id, structuredClone(document));
    this.persist();
  }

  async deleteDocument(tenantId: string, documentId: string): Promise<void> {
    const bucket = this.requireBucket(tenantId);
    bucket.documents.delete(documentId);
    bucket.revisions.delete(documentId);
    bucket.publicReleases.delete(documentId);
    this.persist();
  }

  async listRevisions(tenantId: string, documentId: string): Promise<DocumentRevision[]> {
    const list = this.requireBucket(tenantId).revisions.get(documentId) ?? [];
    return list.map((r) => structuredClone(r));
  }

  async appendRevision(tenantId: string, revision: DocumentRevision): Promise<void> {
    const bucket = this.requireBucket(tenantId);
    const list = bucket.revisions.get(revision.documentId) ?? [];
    list.push(structuredClone(revision));
    bucket.revisions.set(revision.documentId, list);
    this.persist();
  }

  async listPublicReleases(tenantId: string): Promise<PublicRelease[]> {
    return Array.from(this.requireBucket(tenantId).publicReleases.values()).map((p) =>
      structuredClone(p)
    );
  }

  async getPublicRelease(tenantId: string, documentId: string): Promise<PublicRelease | null> {
    const rel = this.requireBucket(tenantId).publicReleases.get(documentId);
    return rel ? structuredClone(rel) : null;
  }

  async savePublicRelease(tenantId: string, release: PublicRelease): Promise<void> {
    this.requireBucket(tenantId).publicReleases.set(release.documentId, structuredClone(release));
    this.persist();
  }

  async deletePublicRelease(tenantId: string, documentId: string): Promise<void> {
    this.requireBucket(tenantId).publicReleases.delete(documentId);
    this.persist();
  }

  async listPlugins(tenantId: string): Promise<OpenWorkflowPluginManifest[]> {
    return Array.from(this.requireBucket(tenantId).plugins.values()).map((p) =>
      structuredClone(p)
    );
  }

  async savePlugin(tenantId: string, plugin: OpenWorkflowPluginManifest): Promise<void> {
    this.requireBucket(tenantId).plugins.set(plugin.id, structuredClone(plugin));
    this.persist();
  }

  async deletePlugin(tenantId: string, pluginId: string): Promise<void> {
    this.requireBucket(tenantId).plugins.delete(pluginId);
    this.persist();
  }

  async seedWorkspace(state: TenantWorkspaceState): Promise<void> {
    await this.saveTenant(state.tenant);
    const bucket = this.requireBucket(state.tenant.id);
    bucket.roles = new Map(state.roles.map((r) => [r.id, structuredClone(r)]));
    bucket.members = new Map(state.members.map((m) => [m.uid, structuredClone(m)]));
    bucket.workflows = new Map(state.workflows.map((w) => [w.id, structuredClone(w)]));
    bucket.templates = new Map(state.templates.map((t) => [t.id, structuredClone(t)]));
    bucket.documents = new Map(state.documents.map((d) => [d.id, structuredClone(d)]));
    bucket.revisions = new Map(
      Object.entries(state.revisionsByDocument).map(([docId, revs]) => [
        docId,
        revs.map((r) => structuredClone(r)),
      ])
    );
    bucket.publicReleases = new Map(
      state.publicReleases.map((p) => [p.documentId, structuredClone(p)])
    );
    bucket.plugins = new Map(
      (state.installedPlugins ?? []).map((p) => [p.id, structuredClone(p)])
    );
    this.persist();
  }

  exportSnapshot(): SerializedState {
    return {
      tenants: Array.from(this.buckets.values()).map((b) => ({
        tenant: structuredClone(b.tenant),
        roles: Array.from(b.roles.values()).map((r) => structuredClone(r)),
        members: Array.from(b.members.values()).map((m) => structuredClone(m)),
        workflows: Array.from(b.workflows.values()).map((w) => structuredClone(w)),
        templates: Array.from(b.templates.values()).map((t) => structuredClone(t)),
        documents: Array.from(b.documents.values()).map((d) => structuredClone(d)),
        revisions: Array.from(b.revisions.entries()).map(([k, v]) => [k, structuredClone(v)]),
        publicReleases: Array.from(b.publicReleases.values()).map((p) => structuredClone(p)),
        plugins: Array.from(b.plugins.values()).map((p) => structuredClone(p)),
      })),
    };
  }

  importSnapshot(snapshot: SerializedState): void {
    this.buckets.clear();
    for (const entry of snapshot.tenants) {
      this.buckets.set(entry.tenant.id, {
        tenant: structuredClone(entry.tenant),
        roles: new Map(entry.roles.map((r) => [r.id, structuredClone(r)])),
        members: new Map(entry.members.map((m) => [m.uid, structuredClone(m)])),
        workflows: new Map(entry.workflows.map((w) => [w.id, structuredClone(w)])),
        templates: new Map(entry.templates.map((t) => [t.id, structuredClone(t)])),
        documents: new Map(entry.documents.map((d) => [d.id, structuredClone(d)])),
        revisions: new Map(entry.revisions.map(([k, v]) => [k, structuredClone(v)])),
        publicReleases: new Map(entry.publicReleases.map((p) => [p.documentId, structuredClone(p)])),
        plugins: new Map((entry.plugins ?? []).map((p) => [p.id, structuredClone(p)])),
      });
    }
  }
}

export class InMemoryArtifactStorageAdapter implements ArtifactStorageAdapter {
  private readonly blobs = new Map<string, { bytes: Uint8Array; mimeType: string }>();

  async putBlob(input: {
    tenantId: string;
    documentId: string;
    artifactId: string;
    filename: string;
    mimeType: string;
    bytes: Uint8Array;
  }): Promise<{ storageKey: string; downloadUrl?: string }> {
    const safeName = input.filename.replace(/[^a-zA-Z0-9._-]/g, "_");
    const storageKey = `${input.tenantId}/${input.documentId}/${input.artifactId}/${safeName}`;
    const copy = new Uint8Array(input.bytes.byteLength);
    copy.set(input.bytes);
    this.blobs.set(storageKey, { bytes: copy, mimeType: input.mimeType });
    return { storageKey };
  }

  async getBlob(storageKey: string): Promise<{ bytes: Uint8Array; mimeType?: string } | null> {
    const found = this.blobs.get(storageKey);
    if (!found) return null;
    const copy = new Uint8Array(found.bytes.byteLength);
    copy.set(found.bytes);
    return { bytes: copy, mimeType: found.mimeType };
  }

  async deleteBlob(storageKey: string): Promise<void> {
    this.blobs.delete(storageKey);
  }
}
