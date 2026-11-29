import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LocalRuleGenUIProvider } from "../src/a2ui/genui-provider";
import { InMemoryWorkflowAdapter } from "../src/adapters/memory-adapter";
import {
  DocumentExporterRegistry,
  createDeclarativeExporter,
} from "../src/core/exporters";
import { WorkflowEngine } from "../src/core/workflow-engine";
import {
  CIVIC_ENGAGEMENT_PLUGIN,
  LEGISLATIVE_FISCAL_PLUGIN,
} from "../src/plugins/builtin";
import { PluginRegistry } from "../src/plugins/registry";
import { createCongressionalDemoSeed } from "../src/presets/congressional-demo";
import { OpenWorkflowStudio } from "../src/react/OpenWorkflowStudio";
import type { ReactCodePlugin } from "../src/react/PluginWidgetSlot";
import { PublicPortalView } from "../src/react/PublicPortalView";

describe("OpenWorkflow Plugin System", () => {
  it("installs plugins into a tenant, registers workflows/templates, exports custom formats, and extends GenUI", async () => {
    const engine = new WorkflowEngine(new InMemoryWorkflowAdapter());
    const seed = createCongressionalDemoSeed({
      tenantId: "plugin-tenant",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    await engine.seedWorkspace(seed);

    await engine.installPlugin({
      tenantId: "plugin-tenant",
      actorUid: "admin-chief-clerk",
      manifest: LEGISLATIVE_FISCAL_PLUGIN,
    });
    await engine.installPlugin({
      tenantId: "plugin-tenant",
      actorUid: "admin-chief-clerk",
      manifest: CIVIC_ENGAGEMENT_PLUGIN,
    });

    const ws = await engine.getTenantWorkspace("plugin-tenant");
    expect(ws.installedPlugins.map((p) => p.id)).toEqual([
      "legislative-fiscal-scoring",
      "civic-engagement-widgets",
    ]);
    expect(ws.workflows.some((w) => w.id === "wf-continuing-resolution")).toBe(true);
    expect(ws.templates.some((t) => t.id === "tpl-cbo-fiscal-note")).toBe(true);

    const registry = new DocumentExporterRegistry();
    for (const fmt of LEGISLATIVE_FISCAL_PLUGIN.exportFormats ?? []) {
      registry.register(createDeclarativeExporter(fmt));
    }
    const xml = await registry.exportDocument(
      "uslm_xml",
      ws.documents[0],
      ws.revisionsByDocument[ws.documents[0].id],
      { mode: "clean", includeHistory: false, includeVotes: false, includeMetadata: false }
    );
    expect(xml.filename).toMatch(/\.xml$/);
    expect(xml.text).toContain("<bill");
    expect(xml.text).toContain(ws.documents[0].identifier);

    const genui = new LocalRuleGenUIProvider();
    const admin = ws.members.find((m) => m.uid === "admin-chief-clerk")!;
    const adminRole = ws.roles.find((r) => r.id === admin.roleId)!;
    const res = await genui.generateSurface("Check CBO fiscal score", {
      document: ws.documents[0],
      workflow: ws.workflows[0],
      member: admin,
      role: adminRole,
      plugins: ws.installedPlugins,
    });
    expect(res.summary).toContain("Fiscal Impact");

    const portal = await engine.getPublicPortalData("plugin-tenant");
    expect(portal.publicWidgets?.some((w) => w.id === "w-public-transparency-banner")).toBe(true);

    const toggled = await engine.togglePlugin({
      tenantId: "plugin-tenant",
      actorUid: "admin-chief-clerk",
      pluginId: "civic-engagement-widgets",
      enabled: false,
    });
    expect(toggled.enabled).toBe(false);
    const portalAfterToggle = await engine.getPublicPortalData("plugin-tenant");
    expect(portalAfterToggle.publicWidgets).toEqual([]);
  });

  it("renders plugin widget slots, Plugins tab, and Public Portal banners in React", async () => {
    const engine = new WorkflowEngine(new InMemoryWorkflowAdapter());
    const seed = createCongressionalDemoSeed({
      tenantId: "plugin-ui-tenant",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    await engine.seedWorkspace(seed);
    await engine.installPlugin({
      tenantId: "plugin-ui-tenant",
      actorUid: "admin-chief-clerk",
      manifest: LEGISLATIVE_FISCAL_PLUGIN,
    });
    await engine.installPlugin({
      tenantId: "plugin-ui-tenant",
      actorUid: "admin-chief-clerk",
      manifest: CIVIC_ENGAGEMENT_PLUGIN,
    });

    const codePlugin: ReactCodePlugin = {
      id: "custom-react-plugin",
      name: "Custom React Widget Plugin",
      version: "1.0.0",
      description: "Programmatic React widget test",
      enabled: true,
      reactWidgets: [
        {
          id: "rw-1",
          slot: "document_footer",
          title: "Custom Programmatic React Widget",
          render: ({ document }) => <div>Live Doc ID: {document?.identifier}</div>,
        },
      ],
    };

    const ws = await engine.getTenantWorkspace("plugin-ui-tenant");
    render(
      <OpenWorkflowStudio
        workspace={ws}
        currentUserUid="admin-chief-clerk"
        engine={engine}
        codePlugins={[codePlugin]}
      />
    );

    expect(screen.getByText("Appropriations Fiscal Scoring")).toBeInTheDocument();
    expect(screen.getByText("Custom Programmatic React Widget")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Plugins \(2\)/i }));
    expect(screen.getByText("Plugin System & Custom Extensions")).toBeInTheDocument();
    expect(screen.getByText("Built-in Plugin Catalog")).toBeInTheDocument();

    const portal = await engine.getPublicPortalData("plugin-ui-tenant");
    render(<PublicPortalView data={portal} />);
    await waitFor(() => {
      expect(screen.getByText("Verified Public Record Notice")).toBeInTheDocument();
    });
  });

  it("validates custom plugin manifests from URL", async () => {
    const manifest = await PluginRegistry.loadManifestFromUrl(
      "https://plugins.example.org/pack.json",
      async () =>
        new Response(
          JSON.stringify({
            id: "url-test-pack",
            name: "URL Test Pack",
            version: "0.2.0",
            description: "Loaded remotely",
            widgets: [
              {
                id: "w-url",
                title: "Remote Banner",
                slot: "document_header",
                kind: "callout",
                config: { message: "Hello from URL plugin" },
              },
            ],
          }),
          { status: 200 }
        )
    );
    expect(manifest.id).toBe("url-test-pack");
    expect(manifest.source).toBe("url");
    expect(manifest.widgets?.length).toBe(1);
  });
});
