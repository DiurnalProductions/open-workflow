import type { Firestore } from "firebase-admin/firestore";
import type {
  DocumentRevision,
  DocumentTemplate,
  OpenWorkflowPluginManifest,
  PublicRelease,
  RoleDefinition,
  Tenant,
  TenantMember,
  WorkflowDefinition,
  WorkflowDocument,
} from "../core/types";
import { getTenantCollectionPaths, type FirebaseAdapterOptions } from "./firebase-client-adapter";
import type { ArtifactStorageAdapter, WorkflowBackendAdapter } from "./types";

function stripUndefined<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export class FirebaseAdminWorkflowAdapter implements WorkflowBackendAdapter {
  private readonly db: Firestore;
  private readonly rootCollection: string;

  constructor(db: Firestore, options?: FirebaseAdapterOptions) {
    this.db = db;
    this.rootCollection = options?.rootCollection || "openWorkflowTenants";
  }

  private paths(tenantId: string) {
    return getTenantCollectionPaths(tenantId, this.rootCollection);
  }

  async getTenant(tenantId: string): Promise<Tenant | null> {
    const snap = await this.db.collection(this.rootCollection).doc(tenantId).get();
    return snap.exists ? (snap.data() as Tenant) : null;
  }

  async saveTenant(tenant: Tenant): Promise<void> {
    await this.db.collection(this.rootCollection).doc(tenant.id).set(stripUndefined(tenant));
  }

  async listTenantsForUser(uid: string, email?: string): Promise<Tenant[]> {
    const tenantsSnap = await this.db.collection(this.rootCollection).get();
    const out: Tenant[] = [];
    const lowerEmail = email?.toLowerCase();

    for (const tenantDoc of tenantsSnap.docs) {
      const tenant = tenantDoc.data() as Tenant;
      if (tenant.ownerUid === uid) {
        out.push(tenant);
        continue;
      }
      const memberSnap = await tenantDoc.ref.collection("members").doc(uid).get();
      if (memberSnap.exists) {
        out.push(tenant);
        continue;
      }
      if (lowerEmail) {
        const membersSnap = await tenantDoc.ref.collection("members").get();
        const foundByEmail = membersSnap.docs.some((m) => {
          const data = m.data() as TenantMember;
          return data.email.toLowerCase() === lowerEmail;
        });
        if (foundByEmail) {
          out.push(tenant);
        }
      }
    }
    return out;
  }

  async listRoles(tenantId: string): Promise<RoleDefinition[]> {
    const snap = await this.db.collection(this.paths(tenantId).roles).get();
    return snap.docs.map((d) => d.data() as RoleDefinition);
  }

  async saveRole(tenantId: string, role: RoleDefinition): Promise<void> {
    await this.db.collection(this.paths(tenantId).roles).doc(role.id).set(stripUndefined(role));
  }

  async deleteRole(tenantId: string, roleId: string): Promise<void> {
    await this.db.collection(this.paths(tenantId).roles).doc(roleId).delete();
  }

  async listMembers(tenantId: string): Promise<TenantMember[]> {
    const snap = await this.db.collection(this.paths(tenantId).members).get();
    return snap.docs.map((d) => d.data() as TenantMember);
  }

  async getMember(tenantId: string, uid: string): Promise<TenantMember | null> {
    const snap = await this.db.collection(this.paths(tenantId).members).doc(uid).get();
    return snap.exists ? (snap.data() as TenantMember) : null;
  }

  async saveMember(tenantId: string, member: TenantMember): Promise<void> {
    await this.db
      .collection(this.paths(tenantId).members)
      .doc(member.uid)
      .set(stripUndefined(member));
  }

  async deleteMember(tenantId: string, uid: string): Promise<void> {
    await this.db.collection(this.paths(tenantId).members).doc(uid).delete();
  }

  async listWorkflows(tenantId: string): Promise<WorkflowDefinition[]> {
    const snap = await this.db.collection(this.paths(tenantId).workflows).get();
    return snap.docs.map((d) => d.data() as WorkflowDefinition);
  }

  async getWorkflow(tenantId: string, workflowId: string): Promise<WorkflowDefinition | null> {
    const snap = await this.db.collection(this.paths(tenantId).workflows).doc(workflowId).get();
    return snap.exists ? (snap.data() as WorkflowDefinition) : null;
  }

  async saveWorkflow(tenantId: string, workflow: WorkflowDefinition): Promise<void> {
    await this.db
      .collection(this.paths(tenantId).workflows)
      .doc(workflow.id)
      .set(stripUndefined(workflow));
  }

  async deleteWorkflow(tenantId: string, workflowId: string): Promise<void> {
    await this.db.collection(this.paths(tenantId).workflows).doc(workflowId).delete();
  }

  async listTemplates(tenantId: string): Promise<DocumentTemplate[]> {
    const snap = await this.db.collection(this.paths(tenantId).templates).get();
    return snap.docs.map((d) => d.data() as DocumentTemplate);
  }

  async getTemplate(tenantId: string, templateId: string): Promise<DocumentTemplate | null> {
    const snap = await this.db.collection(this.paths(tenantId).templates).doc(templateId).get();
    return snap.exists ? (snap.data() as DocumentTemplate) : null;
  }

  async saveTemplate(tenantId: string, template: DocumentTemplate): Promise<void> {
    await this.db
      .collection(this.paths(tenantId).templates)
      .doc(template.id)
      .set(stripUndefined(template));
  }

  async deleteTemplate(tenantId: string, templateId: string): Promise<void> {
    await this.db.collection(this.paths(tenantId).templates).doc(templateId).delete();
  }

  async listDocuments(tenantId: string): Promise<WorkflowDocument[]> {
    const snap = await this.db.collection(this.paths(tenantId).documents).get();
    return snap.docs.map((d) => d.data() as WorkflowDocument);
  }

  async getDocument(tenantId: string, documentId: string): Promise<WorkflowDocument | null> {
    const snap = await this.db.collection(this.paths(tenantId).documents).doc(documentId).get();
    return snap.exists ? (snap.data() as WorkflowDocument) : null;
  }

  async saveDocument(tenantId: string, document: WorkflowDocument): Promise<void> {
    await this.db
      .collection(this.paths(tenantId).documents)
      .doc(document.id)
      .set(stripUndefined(document));
  }

  async deleteDocument(tenantId: string, documentId: string): Promise<void> {
    await this.db.collection(this.paths(tenantId).documents).doc(documentId).delete();
  }

  async listRevisions(tenantId: string, documentId: string): Promise<DocumentRevision[]> {
    const snap = await this.db
      .collection(this.paths(tenantId).revisions)
      .where("documentId", "==", documentId)
      .get();
    return snap.docs
      .map((d) => d.data() as DocumentRevision)
      .sort((a, b) => a.versionNumber - b.versionNumber);
  }

  async appendRevision(tenantId: string, revision: DocumentRevision): Promise<void> {
    await this.db
      .collection(this.paths(tenantId).revisions)
      .doc(revision.id)
      .set(stripUndefined(revision));
  }

  async listPublicReleases(tenantId: string): Promise<PublicRelease[]> {
    const snap = await this.db
      .collection(this.paths(tenantId).publicReleases)
      .where("published", "==", true)
      .get();
    return snap.docs.map((d) => d.data() as PublicRelease);
  }

  async getPublicRelease(tenantId: string, documentId: string): Promise<PublicRelease | null> {
    const snap = await this.db
      .collection(this.paths(tenantId).publicReleases)
      .doc(documentId)
      .get();
    return snap.exists ? (snap.data() as PublicRelease) : null;
  }

  async savePublicRelease(tenantId: string, release: PublicRelease): Promise<void> {
    await this.db
      .collection(this.paths(tenantId).publicReleases)
      .doc(release.documentId)
      .set(stripUndefined(release));
  }

  async deletePublicRelease(tenantId: string, documentId: string): Promise<void> {
    await this.db.collection(this.paths(tenantId).publicReleases).doc(documentId).delete();
  }

  async listPlugins(tenantId: string): Promise<OpenWorkflowPluginManifest[]> {
    const snap = await this.db.collection(this.paths(tenantId).plugins).get();
    return snap.docs.map((d) => d.data() as OpenWorkflowPluginManifest);
  }

  async savePlugin(tenantId: string, plugin: OpenWorkflowPluginManifest): Promise<void> {
    await this.db.collection(this.paths(tenantId).plugins).doc(plugin.id).set(stripUndefined(plugin));
  }

  async deletePlugin(tenantId: string, pluginId: string): Promise<void> {
    await this.db.collection(this.paths(tenantId).plugins).doc(pluginId).delete();
  }
}

export interface FirebaseStorageFileLike {
  save(
    data: Buffer | Uint8Array,
    options?: { contentType?: string; metadata?: Record<string, unknown> }
  ): Promise<void>;
  download(): Promise<[Buffer]>;
  delete(options?: { ignoreNotFound?: boolean }): Promise<unknown>;
  exists(): Promise<[boolean]>;
}

export interface FirebaseStorageBucketLike {
  name: string;
  file(path: string): FirebaseStorageFileLike;
}

export class FirebaseAdminArtifactStorageAdapter implements ArtifactStorageAdapter {
  private readonly bucket: FirebaseStorageBucketLike;
  private readonly prefix: string;

  constructor(bucket: FirebaseStorageBucketLike, options?: { prefix?: string }) {
    this.bucket = bucket;
    this.prefix = (options?.prefix || "open-workflow-artifacts").replace(/^\/+|\/+$/g, "");
  }

  async putBlob(input: {
    tenantId: string;
    documentId: string;
    artifactId: string;
    filename: string;
    mimeType: string;
    bytes: Uint8Array;
  }): Promise<{ storageKey: string; downloadUrl?: string }> {
    const safeName = input.filename.replace(/[^a-zA-Z0-9._-]/g, "_");
    const storageKey = `${this.prefix}/${input.tenantId}/${input.documentId}/${input.artifactId}/${safeName}`;
    const file = this.bucket.file(storageKey);
    await file.save(Buffer.from(input.bytes), {
      contentType: input.mimeType,
      metadata: {
        metadata: {
          tenantId: input.tenantId,
          documentId: input.documentId,
          artifactId: input.artifactId,
        },
      },
    });
    return { storageKey };
  }

  async getBlob(storageKey: string): Promise<{ bytes: Uint8Array; mimeType?: string } | null> {
    const file = this.bucket.file(storageKey);
    const [exists] = await file.exists();
    if (!exists) return null;
    const [buf] = await file.download();
    return { bytes: new Uint8Array(buf) };
  }

  async deleteBlob(storageKey: string): Promise<void> {
    const file = this.bucket.file(storageKey);
    await file.delete({ ignoreNotFound: true });
  }
}
