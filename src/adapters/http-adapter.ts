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
import type { WorkflowBackendAdapter } from "./types";

export interface HttpAdapterOptions {
  baseUrl: string;
  apiToken?: string;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
}

export class HttpWorkflowAdapter implements WorkflowBackendAdapter {
  private readonly baseUrl: string;
  private readonly apiToken?: string;
  private readonly customHeaders: Record<string, string>;
  private readonly fetchImpl: typeof fetch;

  constructor(options: HttpAdapterOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.apiToken = options.apiToken;
    this.customHeaders = options.headers ?? {};
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    allowNotFound = false
  ): Promise<T> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...this.customHeaders,
    };
    if (this.apiToken) {
      headers.Authorization = `Bearer ${this.apiToken}`;
    }
    const resp = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (allowNotFound && resp.status === 404) {
      return null as T;
    }
    if (!resp.ok) {
      const text = await resp.text();
      throw new Error(`HTTP backend error (${resp.status}) on ${method} ${path}: ${text}`);
    }
    if (resp.status === 204) {
      return undefined as T;
    }
    const contentType = resp.headers.get("content-type") ?? "";
    if (!contentType.includes("application/json")) {
      return undefined as T;
    }
    return (await resp.json()) as T;
  }

  async getTenant(tenantId: string): Promise<Tenant | null> {
    return this.request<Tenant | null>("GET", `/tenants/${encodeURIComponent(tenantId)}`, undefined, true);
  }

  async saveTenant(tenant: Tenant): Promise<void> {
    await this.request("PUT", `/tenants/${encodeURIComponent(tenant.id)}`, tenant);
  }

  async listTenantsForUser(uid: string, email?: string): Promise<Tenant[]> {
    const params = new URLSearchParams({ uid });
    if (email) params.set("email", email);
    return this.request<Tenant[]>("GET", `/tenants?${params.toString()}`);
  }

  async listRoles(tenantId: string): Promise<RoleDefinition[]> {
    return this.request<RoleDefinition[]>("GET", `/tenants/${encodeURIComponent(tenantId)}/roles`);
  }

  async saveRole(tenantId: string, role: RoleDefinition): Promise<void> {
    await this.request(
      "PUT",
      `/tenants/${encodeURIComponent(tenantId)}/roles/${encodeURIComponent(role.id)}`,
      role
    );
  }

  async deleteRole(tenantId: string, roleId: string): Promise<void> {
    await this.request(
      "DELETE",
      `/tenants/${encodeURIComponent(tenantId)}/roles/${encodeURIComponent(roleId)}`
    );
  }

  async listMembers(tenantId: string): Promise<TenantMember[]> {
    return this.request<TenantMember[]>("GET", `/tenants/${encodeURIComponent(tenantId)}/members`);
  }

  async getMember(tenantId: string, uid: string): Promise<TenantMember | null> {
    return this.request<TenantMember | null>(
      "GET",
      `/tenants/${encodeURIComponent(tenantId)}/members/${encodeURIComponent(uid)}`,
      undefined,
      true
    );
  }

  async saveMember(tenantId: string, member: TenantMember): Promise<void> {
    await this.request(
      "PUT",
      `/tenants/${encodeURIComponent(tenantId)}/members/${encodeURIComponent(member.uid)}`,
      member
    );
  }

  async deleteMember(tenantId: string, uid: string): Promise<void> {
    await this.request(
      "DELETE",
      `/tenants/${encodeURIComponent(tenantId)}/members/${encodeURIComponent(uid)}`
    );
  }

  async listWorkflows(tenantId: string): Promise<WorkflowDefinition[]> {
    return this.request<WorkflowDefinition[]>(
      "GET",
      `/tenants/${encodeURIComponent(tenantId)}/workflows`
    );
  }

  async getWorkflow(tenantId: string, workflowId: string): Promise<WorkflowDefinition | null> {
    return this.request<WorkflowDefinition | null>(
      "GET",
      `/tenants/${encodeURIComponent(tenantId)}/workflows/${encodeURIComponent(workflowId)}`,
      undefined,
      true
    );
  }

  async saveWorkflow(tenantId: string, workflow: WorkflowDefinition): Promise<void> {
    await this.request(
      "PUT",
      `/tenants/${encodeURIComponent(tenantId)}/workflows/${encodeURIComponent(workflow.id)}`,
      workflow
    );
  }

  async deleteWorkflow(tenantId: string, workflowId: string): Promise<void> {
    await this.request(
      "DELETE",
      `/tenants/${encodeURIComponent(tenantId)}/workflows/${encodeURIComponent(workflowId)}`
    );
  }

  async listTemplates(tenantId: string): Promise<DocumentTemplate[]> {
    return this.request<DocumentTemplate[]>(
      "GET",
      `/tenants/${encodeURIComponent(tenantId)}/templates`
    );
  }

  async getTemplate(tenantId: string, templateId: string): Promise<DocumentTemplate | null> {
    return this.request<DocumentTemplate | null>(
      "GET",
      `/tenants/${encodeURIComponent(tenantId)}/templates/${encodeURIComponent(templateId)}`,
      undefined,
      true
    );
  }

  async saveTemplate(tenantId: string, template: DocumentTemplate): Promise<void> {
    await this.request(
      "PUT",
      `/tenants/${encodeURIComponent(tenantId)}/templates/${encodeURIComponent(template.id)}`,
      template
    );
  }

  async deleteTemplate(tenantId: string, templateId: string): Promise<void> {
    await this.request(
      "DELETE",
      `/tenants/${encodeURIComponent(tenantId)}/templates/${encodeURIComponent(templateId)}`
    );
  }

  async listDocuments(tenantId: string): Promise<WorkflowDocument[]> {
    return this.request<WorkflowDocument[]>(
      "GET",
      `/tenants/${encodeURIComponent(tenantId)}/documents`
    );
  }

  async getDocument(tenantId: string, documentId: string): Promise<WorkflowDocument | null> {
    return this.request<WorkflowDocument | null>(
      "GET",
      `/tenants/${encodeURIComponent(tenantId)}/documents/${encodeURIComponent(documentId)}`,
      undefined,
      true
    );
  }

  async saveDocument(tenantId: string, document: WorkflowDocument): Promise<void> {
    await this.request(
      "PUT",
      `/tenants/${encodeURIComponent(tenantId)}/documents/${encodeURIComponent(document.id)}`,
      document
    );
  }

  async deleteDocument(tenantId: string, documentId: string): Promise<void> {
    await this.request(
      "DELETE",
      `/tenants/${encodeURIComponent(tenantId)}/documents/${encodeURIComponent(documentId)}`
    );
  }

  async listRevisions(tenantId: string, documentId: string): Promise<DocumentRevision[]> {
    return this.request<DocumentRevision[]>(
      "GET",
      `/tenants/${encodeURIComponent(tenantId)}/documents/${encodeURIComponent(documentId)}/revisions`
    );
  }

  async appendRevision(tenantId: string, revision: DocumentRevision): Promise<void> {
    await this.request(
      "POST",
      `/tenants/${encodeURIComponent(tenantId)}/documents/${encodeURIComponent(revision.documentId)}/revisions`,
      revision
    );
  }

  async listPublicReleases(tenantId: string): Promise<PublicRelease[]> {
    return this.request<PublicRelease[]>(
      "GET",
      `/tenants/${encodeURIComponent(tenantId)}/public-releases`
    );
  }

  async getPublicRelease(tenantId: string, documentId: string): Promise<PublicRelease | null> {
    return this.request<PublicRelease | null>(
      "GET",
      `/tenants/${encodeURIComponent(tenantId)}/public-releases/${encodeURIComponent(documentId)}`,
      undefined,
      true
    );
  }

  async savePublicRelease(tenantId: string, release: PublicRelease): Promise<void> {
    await this.request(
      "PUT",
      `/tenants/${encodeURIComponent(tenantId)}/public-releases/${encodeURIComponent(release.documentId)}`,
      release
    );
  }

  async deletePublicRelease(tenantId: string, documentId: string): Promise<void> {
    await this.request(
      "DELETE",
      `/tenants/${encodeURIComponent(tenantId)}/public-releases/${encodeURIComponent(documentId)}`
    );
  }

  async listPlugins(tenantId: string): Promise<OpenWorkflowPluginManifest[]> {
    return this.request<OpenWorkflowPluginManifest[]>(
      "GET",
      `/tenants/${encodeURIComponent(tenantId)}/plugins`
    );
  }

  async savePlugin(tenantId: string, plugin: OpenWorkflowPluginManifest): Promise<void> {
    await this.request(
      "PUT",
      `/tenants/${encodeURIComponent(tenantId)}/plugins/${encodeURIComponent(plugin.id)}`,
      plugin
    );
  }

  async deletePlugin(tenantId: string, pluginId: string): Promise<void> {
    await this.request(
      "DELETE",
      `/tenants/${encodeURIComponent(tenantId)}/plugins/${encodeURIComponent(pluginId)}`
    );
  }

  async seedWorkspace(state: TenantWorkspaceState): Promise<void> {
    await this.request(
      "POST",
      `/tenants/${encodeURIComponent(state.tenant.id)}/seed`,
      state
    );
  }
}
