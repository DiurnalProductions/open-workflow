import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import {
  PluginManifestSchema,
  type DocumentRevision,
  type DocumentTemplate,
  type OpenWorkflowPluginManifest,
  type PublicRelease,
  type RoleDefinition,
  type Tenant,
  type TenantMember,
  type TenantWorkspaceState,
  type WorkflowDefinition,
  type WorkflowDocument,
} from "../core/types";
import { InMemoryWorkflowAdapter } from "./memory-adapter";
import type { ArtifactStorageAdapter, WorkflowBackendAdapter } from "./types";

export class JsonFileWorkflowAdapter implements WorkflowBackendAdapter {
  private readonly filePath: string;
  private readonly memory = new InMemoryWorkflowAdapter();

  constructor(filePath: string) {
    this.filePath = path.resolve(filePath);
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    if (!existsSync(this.filePath)) return;
    const raw = readFileSync(this.filePath, "utf8");
    if (!raw.trim()) return;
    const parsed = JSON.parse(raw) as Parameters<InMemoryWorkflowAdapter["importSnapshot"]>[0];
    this.memory.importSnapshot(parsed);
  }

  private flushToDisk(): void {
    const dir = path.dirname(this.filePath);
    mkdirSync(dir, { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.memory.exportSnapshot(), null, 2), "utf8");
    renameSync(tmp, this.filePath);
  }

  async getTenant(tenantId: string): Promise<Tenant | null> {
    return this.memory.getTenant(tenantId);
  }

  async saveTenant(tenant: Tenant): Promise<void> {
    await this.memory.saveTenant(tenant);
    this.flushToDisk();
  }

  async listTenantsForUser(uid: string, email?: string): Promise<Tenant[]> {
    return this.memory.listTenantsForUser(uid, email);
  }

  async listRoles(tenantId: string): Promise<RoleDefinition[]> {
    return this.memory.listRoles(tenantId);
  }

  async saveRole(tenantId: string, role: RoleDefinition): Promise<void> {
    await this.memory.saveRole(tenantId, role);
    this.flushToDisk();
  }

  async deleteRole(tenantId: string, roleId: string): Promise<void> {
    await this.memory.deleteRole(tenantId, roleId);
    this.flushToDisk();
  }

  async listMembers(tenantId: string): Promise<TenantMember[]> {
    return this.memory.listMembers(tenantId);
  }

  async getMember(tenantId: string, uid: string): Promise<TenantMember | null> {
    return this.memory.getMember(tenantId, uid);
  }

  async saveMember(tenantId: string, member: TenantMember): Promise<void> {
    await this.memory.saveMember(tenantId, member);
    this.flushToDisk();
  }

  async deleteMember(tenantId: string, uid: string): Promise<void> {
    await this.memory.deleteMember(tenantId, uid);
    this.flushToDisk();
  }

  async listWorkflows(tenantId: string): Promise<WorkflowDefinition[]> {
    return this.memory.listWorkflows(tenantId);
  }

  async getWorkflow(tenantId: string, workflowId: string): Promise<WorkflowDefinition | null> {
    return this.memory.getWorkflow(tenantId, workflowId);
  }

  async saveWorkflow(tenantId: string, workflow: WorkflowDefinition): Promise<void> {
    await this.memory.saveWorkflow(tenantId, workflow);
    this.flushToDisk();
  }

  async deleteWorkflow(tenantId: string, workflowId: string): Promise<void> {
    await this.memory.deleteWorkflow(tenantId, workflowId);
    this.flushToDisk();
  }

  async listTemplates(tenantId: string): Promise<DocumentTemplate[]> {
    return this.memory.listTemplates(tenantId);
  }

  async getTemplate(tenantId: string, templateId: string): Promise<DocumentTemplate | null> {
    return this.memory.getTemplate(tenantId, templateId);
  }

  async saveTemplate(tenantId: string, template: DocumentTemplate): Promise<void> {
    await this.memory.saveTemplate(tenantId, template);
    this.flushToDisk();
  }

  async deleteTemplate(tenantId: string, templateId: string): Promise<void> {
    await this.memory.deleteTemplate(tenantId, templateId);
    this.flushToDisk();
  }

  async listDocuments(tenantId: string): Promise<WorkflowDocument[]> {
    return this.memory.listDocuments(tenantId);
  }

  async getDocument(tenantId: string, documentId: string): Promise<WorkflowDocument | null> {
    return this.memory.getDocument(tenantId, documentId);
  }

  async saveDocument(tenantId: string, document: WorkflowDocument): Promise<void> {
    await this.memory.saveDocument(tenantId, document);
    this.flushToDisk();
  }

  async deleteDocument(tenantId: string, documentId: string): Promise<void> {
    await this.memory.deleteDocument(tenantId, documentId);
    this.flushToDisk();
  }

  async listRevisions(tenantId: string, documentId: string): Promise<DocumentRevision[]> {
    return this.memory.listRevisions(tenantId, documentId);
  }

  async appendRevision(tenantId: string, revision: DocumentRevision): Promise<void> {
    await this.memory.appendRevision(tenantId, revision);
    this.flushToDisk();
  }

  async listPublicReleases(tenantId: string): Promise<PublicRelease[]> {
    return this.memory.listPublicReleases(tenantId);
  }

  async getPublicRelease(tenantId: string, documentId: string): Promise<PublicRelease | null> {
    return this.memory.getPublicRelease(tenantId, documentId);
  }

  async savePublicRelease(tenantId: string, release: PublicRelease): Promise<void> {
    await this.memory.savePublicRelease(tenantId, release);
    this.flushToDisk();
  }

  async deletePublicRelease(tenantId: string, documentId: string): Promise<void> {
    await this.memory.deletePublicRelease(tenantId, documentId);
    this.flushToDisk();
  }

  async listPlugins(tenantId: string): Promise<OpenWorkflowPluginManifest[]> {
    return this.memory.listPlugins(tenantId);
  }

  async savePlugin(tenantId: string, plugin: OpenWorkflowPluginManifest): Promise<void> {
    await this.memory.savePlugin(tenantId, plugin);
    this.flushToDisk();
  }

  async deletePlugin(tenantId: string, pluginId: string): Promise<void> {
    await this.memory.deletePlugin(tenantId, pluginId);
    this.flushToDisk();
  }

  async seedWorkspace(state: TenantWorkspaceState): Promise<void> {
    await this.memory.seedWorkspace(state);
    this.flushToDisk();
  }
}

export function loadPluginsFromDirectory(dirPath: string): OpenWorkflowPluginManifest[] {
  const resolved = path.resolve(dirPath);
  if (!existsSync(resolved)) return [];
  const entries = readdirSync(resolved).filter((name) => name.endsWith(".json"));
  const manifests: OpenWorkflowPluginManifest[] = [];
  for (const filename of entries) {
    const raw = readFileSync(path.join(resolved, filename), "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const manifest = PluginManifestSchema.parse({
      ...parsed,
      source: "filesystem",
      enabled: parsed.enabled ?? true,
    }) as OpenWorkflowPluginManifest;
    manifests.push(manifest);
  }
  return manifests;
}

export class LocalFileArtifactStorageAdapter implements ArtifactStorageAdapter {
  private readonly rootDir: string;

  constructor(baseDir: string) {
    this.rootDir = path.resolve(baseDir, "artifacts");
  }

  private resolveSafe(storageKey: string): string {
    const cleaned = storageKey.replace(/\\/g, "/").replace(/^\/+/, "");
    const target = path.resolve(this.rootDir, cleaned);
    if (!target.startsWith(this.rootDir + path.sep) && target !== this.rootDir) {
      throw new Error(`Unsafe storage key "${storageKey}"`);
    }
    return target;
  }

  async putBlob(input: {
    tenantId: string;
    documentId: string;
    artifactId: string;
    filename: string;
    mimeType: string;
    bytes: Uint8Array;
  }): Promise<{ storageKey: string; downloadUrl?: string }> {
    const safeName = path.basename(input.filename).replace(/[^a-zA-Z0-9._-]/g, "_");
    const storageKey = `${input.tenantId}/${input.documentId}/${input.artifactId}/${safeName}`;
    const fullPath = this.resolveSafe(storageKey);
    mkdirSync(path.dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, input.bytes);
    writeFileSync(`${fullPath}.meta.json`, JSON.stringify({ mimeType: input.mimeType }), "utf8");
    return { storageKey };
  }

  async getBlob(storageKey: string): Promise<{ bytes: Uint8Array; mimeType?: string } | null> {
    const fullPath = this.resolveSafe(storageKey);
    if (!existsSync(fullPath)) return null;
    const raw = readFileSync(fullPath);
    let mimeType: string | undefined;
    if (existsSync(`${fullPath}.meta.json`)) {
      try {
        const meta = JSON.parse(readFileSync(`${fullPath}.meta.json`, "utf8")) as {
          mimeType?: string;
        };
        mimeType = meta.mimeType;
      } catch {
        mimeType = undefined;
      }
    }
    return { bytes: new Uint8Array(raw), mimeType };
  }

  async deleteBlob(storageKey: string): Promise<void> {
    const fullPath = this.resolveSafe(storageKey);
    if (existsSync(fullPath)) {
      unlinkSync(fullPath);
    }
    if (existsSync(`${fullPath}.meta.json`)) {
      unlinkSync(`${fullPath}.meta.json`);
    }
  }
}
