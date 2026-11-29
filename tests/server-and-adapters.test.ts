import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { JsonFileWorkflowAdapter, loadPluginsFromDirectory } from "../src/adapters/file-adapter";
import { HttpWorkflowAdapter } from "../src/adapters/http-adapter";
import { WorkflowEngine } from "../src/core/workflow-engine";
import { createCongressionalDemoSeed } from "../src/presets/congressional-demo";
import { startOpenWorkflowServer } from "../src/server/index";

describe("Self-Hosted JSON File, HTTP Backend, and Standalone Server", () => {
  const cleanupDirs: string[] = [];
  const cleanupServers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanupServers.length > 0) {
      const close = cleanupServers.pop()!;
      await close();
    }
    while (cleanupDirs.length > 0) {
      rmSync(cleanupDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("persists tenants, documents, and plugins across JsonFileWorkflowAdapter restarts", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ow-file-"));
    cleanupDirs.push(dir);
    const dataFile = path.join(dir, "state.json");

    const adapter1 = new JsonFileWorkflowAdapter(dataFile);
    const engine1 = new WorkflowEngine(adapter1);
    await engine1.seedWorkspace(
      createCongressionalDemoSeed({
        tenantId: "file-tenant",
        adminEmail: "clerk@city.gov",
      })
    );
    await engine1.createDocument({
      tenantId: "file-tenant",
      actorUid: "admin-chief-clerk",
      title: "Disk Persisted Resolution",
      identifier: "RES-900",
      workflowId: "wf-congressional-bill",
    });

    const adapter2 = new JsonFileWorkflowAdapter(dataFile);
    const engine2 = new WorkflowEngine(adapter2);
    const ws = await engine2.getTenantWorkspace("file-tenant");
    expect(ws.documents.some((d) => d.identifier === "RES-900")).toBe(true);
  });

  it("serves studio APIs, auto-loads plugins directory, and backs HttpWorkflowAdapter over REST", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ow-srv-"));
    cleanupDirs.push(dir);
    const dataFile = path.join(dir, "server-data.json");
    const pluginsDir = path.resolve(process.cwd(), "plugins");

    const diskPlugins = loadPluginsFromDirectory(pluginsDir);
    expect(diskPlugins.some((p) => p.id === "municipal-ordinance-pack")).toBe(true);

    const serverInstance = await startOpenWorkflowServer({
      port: 0,
      host: "127.0.0.1",
      backend: new JsonFileWorkflowAdapter(dataFile),
      defaultTenantId: "docker-chamber",
      adminEmail: "clerk@docker.local",
      pluginsDir,
    });
    cleanupServers.push(serverInstance.close);

    const healthResp = await fetch(`${serverInstance.url}/health`);
    expect(healthResp.status).toBe(200);
    expect((await healthResp.json()).ok).toBe(true);

    const clientResp = await fetch(`${serverInstance.url}/assets/client.js`);
    expect(clientResp.status).toBe(200);
    const clientJs = await clientResp.text();
    expect(clientJs.length).toBeGreaterThan(1000);

    const pubResp = await fetch(`${serverInstance.url}/api/public?tenant=docker-chamber`);
    expect(pubResp.status).toBe(200);
    const pubJson = await pubResp.json();
    expect(pubJson.releases.length).toBeGreaterThan(0);

    const httpAdapter = new HttpWorkflowAdapter({
      baseUrl: `${serverInstance.url}/api/storage`,
    });
    const remoteEngine = new WorkflowEngine(httpAdapter);
    const remoteWs = await remoteEngine.getTenantWorkspace("docker-chamber");
    expect(
      remoteWs.installedPlugins.some((p) => p.id === "municipal-ordinance-pack")
    ).toBe(true);

    const createdDoc = await remoteEngine.createDocument({
      tenantId: "docker-chamber",
      actorUid: "admin-chief-clerk",
      title: "Ordinance Created via HttpWorkflowAdapter",
      identifier: "ORD-2026-1",
      templateId: "tpl-municipal-ordinance",
    });
    expect(createdDoc.workflowId).toBe("wf-municipal-ordinance");
  });
});
