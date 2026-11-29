import type { ArtifactValidator } from "../core/artifacts";
import type { DocumentExporter } from "../core/exporters";
import type { DocumentImporter } from "../core/importers";
import { hasPermission } from "../core/permissions";
import type { FulfillmentAdapter } from "../adapters/types";
import {
  PluginManifestSchema,
  type DeclarativeExporterDefinition,
  type DeclarativeWidgetDefinition,
  type OpenWorkflowPluginManifest,
  type PluginGenUIIntent,
  type RoleDefinition,
  type TenantMember,
  type UiProfile,
  type WidgetSlot,
} from "../core/types";
import type { WorkflowEngineHook } from "../core/workflow-engine";

export interface OpenWorkflowCodePlugin extends OpenWorkflowPluginManifest {
  exporters?: DocumentExporter[];
  importers?: DocumentImporter[];
  hooks?: WorkflowEngineHook[];
  validators?: ArtifactValidator[];
  fulfillmentAdapters?: FulfillmentAdapter[];
}

export class PluginRegistry {
  private readonly plugins = new Map<string, OpenWorkflowCodePlugin>();

  constructor(initialPlugins?: OpenWorkflowCodePlugin[]) {
    for (const p of initialPlugins ?? []) {
      this.register(p);
    }
  }

  register(plugin: OpenWorkflowCodePlugin): void {
    PluginManifestSchema.parse(plugin);
    this.plugins.set(plugin.id, plugin);
  }

  unregister(pluginId: string): void {
    this.plugins.delete(pluginId);
  }

  list(): OpenWorkflowCodePlugin[] {
    return Array.from(this.plugins.values());
  }

  getEnabled(): OpenWorkflowCodePlugin[] {
    return this.list().filter((p) => p.enabled);
  }

  getWidgetsForSlot(
    slot: WidgetSlot,
    uiProfile: UiProfile,
    member?: TenantMember,
    role?: RoleDefinition
  ): DeclarativeWidgetDefinition[] {
    const out: DeclarativeWidgetDefinition[] = [];
    for (const plugin of this.getEnabled()) {
      for (const widget of plugin.widgets ?? []) {
        if (widget.slot !== slot) continue;
        if (
          widget.visibleToProfiles &&
          widget.visibleToProfiles.length > 0 &&
          !widget.visibleToProfiles.includes(uiProfile)
        ) {
          continue;
        }
        if (
          widget.requiredPermissions &&
          widget.requiredPermissions.length > 0 &&
          !widget.requiredPermissions.every((perm) => hasPermission(member, role, perm))
        ) {
          continue;
        }
        out.push(widget);
      }
    }
    return out;
  }

  getDeclarativeExporters(): DeclarativeExporterDefinition[] {
    return this.getEnabled().flatMap((p) => p.exportFormats ?? []);
  }

  getCodeExporters(): DocumentExporter[] {
    return this.getEnabled().flatMap((p) => p.exporters ?? []);
  }

  getImporters(): DocumentImporter[] {
    return this.getEnabled().flatMap((p) => p.importers ?? []);
  }

  getGenUIIntents(): PluginGenUIIntent[] {
    return this.getEnabled().flatMap((p) => p.genuiIntents ?? []);
  }

  getHooks(): WorkflowEngineHook[] {
    return this.getEnabled().flatMap((p) => p.hooks ?? []);
  }

  getValidators(): ArtifactValidator[] {
    return this.getEnabled().flatMap((p) => p.validators ?? []);
  }

  getFulfillmentAdapters(): FulfillmentAdapter[] {
    return this.getEnabled().flatMap((p) => p.fulfillmentAdapters ?? []);
  }

  static validateManifest(raw: unknown): OpenWorkflowPluginManifest {
    return PluginManifestSchema.parse(raw) as OpenWorkflowPluginManifest;
  }

  static async loadManifestFromUrl(
    url: string,
    fetchImpl: typeof fetch = fetch
  ): Promise<OpenWorkflowPluginManifest> {
    const resp = await fetchImpl(url, {
      headers: { Accept: "application/json" },
    });
    if (!resp.ok) {
      throw new Error(`Failed to fetch plugin manifest (${resp.status}) from ${url}`);
    }
    const raw = (await resp.json()) as Record<string, unknown>;
    const validated = PluginRegistry.validateManifest({
      ...raw,
      source: "url",
      enabled: raw.enabled ?? true,
    });
    return validated;
  }
}
