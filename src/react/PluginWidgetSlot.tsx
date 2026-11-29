import React, { useState } from "react";
import type { ActionPayload, ProcessableMessage } from "@a2ui/web_core";
import { Catalog } from "@a2ui/web_core";
import type { ReactCatalogComponent } from "@a2ui/react";
import { OPEN_WORKFLOW_COMPONENTS, OPEN_WORKFLOW_CATALOG_ID } from "../a2ui/catalog";
import { hasPermission } from "../core/permissions";
import type {
  DeclarativeWidgetDefinition,
  DocumentRevision,
  OpenWorkflowPluginManifest,
  RoleDefinition,
  TenantMember,
  UiProfile,
  WidgetSlot,
  WorkflowDefinition,
  WorkflowDocument,
} from "../core/types";
import type { OpenWorkflowCodePlugin } from "../plugins/registry";
import { A2uiSurfaceView } from "./A2uiSurfaceView";

export interface ReactPluginWidget {
  id: string;
  slot: WidgetSlot;
  title: string;
  visibleToProfiles?: UiProfile[];
  render: (context: {
    document?: WorkflowDocument;
    workflow?: WorkflowDefinition;
    revisions?: DocumentRevision[];
    member?: TenantMember;
    role?: RoleDefinition;
  }) => React.ReactNode;
}

export interface ReactCodePlugin extends OpenWorkflowCodePlugin {
  reactWidgets?: ReactPluginWidget[];
  a2uiComponents?: ReactCatalogComponent[];
}

export function buildCatalogWithPlugins(
  plugins: ReactCodePlugin[] = []
): Catalog<ReactCatalogComponent> {
  const extraComponents = plugins
    .filter((p) => p.enabled)
    .flatMap((p) => p.a2uiComponents ?? []);
  return new Catalog(
    OPEN_WORKFLOW_CATALOG_ID,
    "1.0",
    [...OPEN_WORKFLOW_COMPONENTS, ...extraComponents],
    []
  );
}

export interface PluginWidgetSlotProps {
  slot: WidgetSlot;
  installedPlugins: OpenWorkflowPluginManifest[];
  codePlugins?: ReactCodePlugin[];
  uiProfile: UiProfile;
  member?: TenantMember;
  role?: RoleDefinition;
  document?: WorkflowDocument;
  workflow?: WorkflowDefinition;
  revisions?: DocumentRevision[];
  onA2uiAction?: (action: ActionPayload) => void | Promise<void>;
}

function ChecklistWidget({ widget }: { widget: DeclarativeWidgetDefinition }) {
  const items = Array.isArray(widget.config.items)
    ? (widget.config.items as string[])
    : [];
  const [checked, setChecked] = useState<Record<number, boolean>>({});

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {items.map((item, idx) => (
        <label key={`${widget.id}-${idx}`} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={Boolean(checked[idx])}
            onChange={(e) => setChecked((prev) => ({ ...prev, [idx]: e.target.checked }))}
          />
          <span style={{ textDecoration: checked[idx] ? "line-through" : "none", opacity: checked[idx] ? 0.65 : 1 }}>
            {item}
          </span>
        </label>
      ))}
    </div>
  );
}

export function PluginWidgetSlot({
  slot,
  installedPlugins,
  codePlugins = [],
  uiProfile,
  member,
  role,
  document,
  workflow,
  revisions,
  onA2uiAction,
}: PluginWidgetSlotProps) {
  const declarativeWidgets = installedPlugins
    .filter((p) => p.enabled)
    .flatMap((p) => p.widgets ?? [])
    .filter((w) => {
      if (w.slot !== slot) return false;
      if (w.visibleToProfiles && w.visibleToProfiles.length > 0 && !w.visibleToProfiles.includes(uiProfile)) {
        return false;
      }
      if (
        w.requiredPermissions &&
        w.requiredPermissions.length > 0 &&
        !w.requiredPermissions.every((perm) => hasPermission(member, role, perm))
      ) {
        return false;
      }
      return true;
    });

  const programmaticWidgets = codePlugins
    .filter((p) => p.enabled)
    .flatMap((p) => p.reactWidgets ?? [])
    .filter((w) => {
      if (w.slot !== slot) return false;
      if (w.visibleToProfiles && w.visibleToProfiles.length > 0 && !w.visibleToProfiles.includes(uiProfile)) {
        return false;
      }
      return true;
    });

  if (declarativeWidgets.length === 0 && programmaticWidgets.length === 0) {
    return null;
  }

  return (
    <div data-testid={`plugin-slot-${slot}`} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {declarativeWidgets.map((w) => (
        <div
          key={w.id}
          style={{
            border: "1px solid var(--ow-border, #cbd5e1)",
            borderRadius: 12,
            padding: 14,
            background: w.kind === "callout" ? "rgba(2, 132, 199, 0.08)" : "var(--ow-card-bg, transparent)",
          }}
        >
          <div style={{ fontWeight: 700, fontSize: 13 }}>{w.title}</div>
          {w.description ? (
            <div style={{ fontSize: 12, opacity: 0.75, marginTop: 2, marginBottom: 8 }}>{w.description}</div>
          ) : null}

          {w.kind === "metric_formula" && document ? (
            (() => {
              const key = String(w.config.metadataKey || "fiscalImpactUsd");
              const threshold = Number(w.config.threshold ?? 0);
              const val = Number(document.metadata[key] ?? 0);
              const triggered = val > threshold;
              return (
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginTop: 6, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 16, fontWeight: 800 }}>
                    {key}: {Number.isFinite(val) ? val.toLocaleString() : String(document.metadata[key] ?? "N/A")}
                  </span>
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      padding: "3px 10px",
                      borderRadius: 999,
                      background: triggered ? "#fef3c7" : "#dcfce7",
                      color: triggered ? "#92400e" : "#166534",
                    }}
                  >
                    {String(triggered ? w.config.aboveLabel || "Threshold Triggered" : w.config.belowLabel || "Below Threshold")}
                  </span>
                </div>
              );
            })()
          ) : null}

          {w.kind === "metadata_inspector" && document ? (
            (() => {
              const allText = document.sections.map((s) => `${s.heading} ${s.body}`).join(" ").trim();
              const words = allText ? allText.split(/\s+/).length : 0;
              const minutes = Math.max(1, Math.ceil(words / 200));
              return (
                <div style={{ display: "flex", gap: 14, fontSize: 13, marginTop: 6, flexWrap: "wrap" }}>
                  <span>
                    Sections: <strong>{document.sections.length}</strong>
                  </span>
                  <span>
                    Words: <strong>{words}</strong>
                  </span>
                  <span>
                    Estimated Read Time: <strong>{minutes} min</strong>
                  </span>
                </div>
              );
            })()
          ) : null}

          {w.kind === "checklist" ? <ChecklistWidget widget={w} /> : null}

          {w.kind === "callout" ? (
            <div style={{ fontSize: 13, marginTop: 4 }}>
              {String(w.config.message || "")}
            </div>
          ) : null}

          {w.kind === "a2ui_surface" && Array.isArray(w.config.messages) ? (
            <A2uiSurfaceView
              messages={w.config.messages as ProcessableMessage[]}
              onAction={onA2uiAction}
            />
          ) : null}
        </div>
      ))}

      {programmaticWidgets.map((pw) => (
        <div
          key={pw.id}
          style={{
            border: "1px solid var(--ow-border, #cbd5e1)",
            borderRadius: 12,
            padding: 14,
          }}
        >
          <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>{pw.title}</div>
          {pw.render({ document, workflow, revisions, member, role })}
        </div>
      ))}
    </div>
  );
}
