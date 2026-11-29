import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  setDoc,
  where,
  type Firestore,
} from "firebase/firestore";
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
import type { WorkflowBackendAdapter } from "./types";

export interface FirebaseAdapterOptions {
  rootCollection?: string;
}

export function getTenantCollectionPaths(tenantId: string, rootCollection = "openWorkflowTenants") {
  const base = `${rootCollection}/${tenantId}`;
  return {
    tenantDoc: base,
    roles: `${base}/roles`,
    members: `${base}/members`,
    workflows: `${base}/workflows`,
    templates: `${base}/documentTemplates`,
    documents: `${base}/documents`,
    revisions: `${base}/revisions`,
    publicReleases: `${base}/publicReleases`,
    plugins: `${base}/plugins`,
  };
}

function stripUndefined<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export class FirebaseClientWorkflowAdapter implements WorkflowBackendAdapter {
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
    const snap = await getDoc(doc(this.db, this.rootCollection, tenantId));
    return snap.exists() ? (snap.data() as Tenant) : null;
  }

  async saveTenant(tenant: Tenant): Promise<void> {
    await setDoc(doc(this.db, this.rootCollection, tenant.id), stripUndefined(tenant));
  }

  async listTenantsForUser(uid: string): Promise<Tenant[]> {
    const allTenantsSnap = await getDocs(
      query(collection(this.db, this.rootCollection), where("ownerUid", "==", uid))
    );
    return allTenantsSnap.docs.map((d) => d.data() as Tenant);
  }

  async listRoles(tenantId: string): Promise<RoleDefinition[]> {
    const snap = await getDocs(collection(this.db, this.paths(tenantId).roles));
    return snap.docs.map((d) => d.data() as RoleDefinition);
  }

  async saveRole(tenantId: string, role: RoleDefinition): Promise<void> {
    await setDoc(doc(this.db, this.paths(tenantId).roles, role.id), stripUndefined(role));
  }

  async deleteRole(tenantId: string, roleId: string): Promise<void> {
    await deleteDoc(doc(this.db, this.paths(tenantId).roles, roleId));
  }

  async listMembers(tenantId: string): Promise<TenantMember[]> {
    const snap = await getDocs(collection(this.db, this.paths(tenantId).members));
    return snap.docs.map((d) => d.data() as TenantMember);
  }

  async getMember(tenantId: string, uid: string): Promise<TenantMember | null> {
    const snap = await getDoc(doc(this.db, this.paths(tenantId).members, uid));
    return snap.exists() ? (snap.data() as TenantMember) : null;
  }

  async saveMember(tenantId: string, member: TenantMember): Promise<void> {
    await setDoc(doc(this.db, this.paths(tenantId).members, member.uid), stripUndefined(member));
  }

  async deleteMember(tenantId: string, uid: string): Promise<void> {
    await deleteDoc(doc(this.db, this.paths(tenantId).members, uid));
  }

  async listWorkflows(tenantId: string): Promise<WorkflowDefinition[]> {
    const snap = await getDocs(collection(this.db, this.paths(tenantId).workflows));
    return snap.docs.map((d) => d.data() as WorkflowDefinition);
  }

  async getWorkflow(tenantId: string, workflowId: string): Promise<WorkflowDefinition | null> {
    const snap = await getDoc(doc(this.db, this.paths(tenantId).workflows, workflowId));
    return snap.exists() ? (snap.data() as WorkflowDefinition) : null;
  }

  async saveWorkflow(tenantId: string, workflow: WorkflowDefinition): Promise<void> {
    await setDoc(
      doc(this.db, this.paths(tenantId).workflows, workflow.id),
      stripUndefined(workflow)
    );
  }

  async deleteWorkflow(tenantId: string, workflowId: string): Promise<void> {
    await deleteDoc(doc(this.db, this.paths(tenantId).workflows, workflowId));
  }

  async listTemplates(tenantId: string): Promise<DocumentTemplate[]> {
    const snap = await getDocs(collection(this.db, this.paths(tenantId).templates));
    return snap.docs.map((d) => d.data() as DocumentTemplate);
  }

  async getTemplate(tenantId: string, templateId: string): Promise<DocumentTemplate | null> {
    const snap = await getDoc(doc(this.db, this.paths(tenantId).templates, templateId));
    return snap.exists() ? (snap.data() as DocumentTemplate) : null;
  }

  async saveTemplate(tenantId: string, template: DocumentTemplate): Promise<void> {
    await setDoc(
      doc(this.db, this.paths(tenantId).templates, template.id),
      stripUndefined(template)
    );
  }

  async deleteTemplate(tenantId: string, templateId: string): Promise<void> {
    await deleteDoc(doc(this.db, this.paths(tenantId).templates, templateId));
  }

  async listDocuments(tenantId: string): Promise<WorkflowDocument[]> {
    const snap = await getDocs(collection(this.db, this.paths(tenantId).documents));
    return snap.docs.map((d) => d.data() as WorkflowDocument);
  }

  async getDocument(tenantId: string, documentId: string): Promise<WorkflowDocument | null> {
    const snap = await getDoc(doc(this.db, this.paths(tenantId).documents, documentId));
    return snap.exists() ? (snap.data() as WorkflowDocument) : null;
  }

  async saveDocument(tenantId: string, document: WorkflowDocument): Promise<void> {
    await setDoc(
      doc(this.db, this.paths(tenantId).documents, document.id),
      stripUndefined(document)
    );
  }

  async deleteDocument(tenantId: string, documentId: string): Promise<void> {
    await deleteDoc(doc(this.db, this.paths(tenantId).documents, documentId));
  }

  async listRevisions(tenantId: string, documentId: string): Promise<DocumentRevision[]> {
    const snap = await getDocs(
      query(
        collection(this.db, this.paths(tenantId).revisions),
        where("documentId", "==", documentId),
        orderBy("versionNumber", "asc")
      )
    );
    return snap.docs.map((d) => d.data() as DocumentRevision);
  }

  async appendRevision(tenantId: string, revision: DocumentRevision): Promise<void> {
    await setDoc(
      doc(this.db, this.paths(tenantId).revisions, revision.id),
      stripUndefined(revision)
    );
  }

  async listPublicReleases(tenantId: string): Promise<PublicRelease[]> {
    const snap = await getDocs(
      query(
        collection(this.db, this.paths(tenantId).publicReleases),
        where("published", "==", true)
      )
    );
    return snap.docs.map((d) => d.data() as PublicRelease);
  }

  async getPublicRelease(tenantId: string, documentId: string): Promise<PublicRelease | null> {
    const snap = await getDoc(doc(this.db, this.paths(tenantId).publicReleases, documentId));
    return snap.exists() ? (snap.data() as PublicRelease) : null;
  }

  async savePublicRelease(tenantId: string, release: PublicRelease): Promise<void> {
    await setDoc(
      doc(this.db, this.paths(tenantId).publicReleases, release.documentId),
      stripUndefined(release)
    );
  }

  async deletePublicRelease(tenantId: string, documentId: string): Promise<void> {
    await deleteDoc(doc(this.db, this.paths(tenantId).publicReleases, documentId));
  }

  async listPlugins(tenantId: string): Promise<OpenWorkflowPluginManifest[]> {
    const snap = await getDocs(collection(this.db, this.paths(tenantId).plugins));
    return snap.docs.map((d) => d.data() as OpenWorkflowPluginManifest);
  }

  async savePlugin(tenantId: string, plugin: OpenWorkflowPluginManifest): Promise<void> {
    await setDoc(doc(this.db, this.paths(tenantId).plugins, plugin.id), stripUndefined(plugin));
  }

  async deletePlugin(tenantId: string, pluginId: string): Promise<void> {
    await deleteDoc(doc(this.db, this.paths(tenantId).plugins, pluginId));
  }
}
