import { describe, expect, it } from "vitest";
import { InMemoryWorkflowAdapter } from "../src/adapters/memory-adapter";
import {
  PermissionDeniedError,
  hasPermission,
  resolveEffectivePermissions,
} from "../src/core/permissions";
import { WorkflowEngine } from "../src/core/workflow-engine";
import { createCongressionalDemoSeed } from "../src/presets/congressional-demo";

describe("Permissions & Multi-Tenancy", () => {
  it("resolves role permissions with per-user grant and revoke overrides", () => {
    const seed = createCongressionalDemoSeed({
      tenantId: "t1",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    const viewer = seed.members.find((m) => m.uid === "persona-staff-morgan")!;
    const viewerRole = seed.roles.find((r) => r.id === viewer.roleId)!;

    expect(hasPermission(viewer, viewerRole, "document:create")).toBe(false);

    const customized = {
      ...viewer,
      permissionOverrides: {
        grant: ["document:create" as const],
        revoke: ["document:export" as const],
      },
    };
    const eff = resolveEffectivePermissions(customized, viewerRole);
    expect(eff.has("document:create")).toBe(true);
    expect(eff.has("document:export")).toBe(false);
  });

  it("blocks unauthorized users from admin actions and isolates tenants", async () => {
    const adapter = new InMemoryWorkflowAdapter();
    const engine = new WorkflowEngine(adapter);

    await engine.seedWorkspace(
      createCongressionalDemoSeed({
        tenantId: "tenant-alpha",
        adminEmail: "alice@example.com",
        adminUid: "alice-uid",
      })
    );
    await engine.seedWorkspace(
      createCongressionalDemoSeed({
        tenantId: "tenant-beta",
        adminEmail: "bob@example.com",
        adminUid: "bob-uid",
      })
    );

    await expect(
      engine.clerkOverrideStage({
        tenantId: "tenant-alpha",
        documentId: "doc-hr-4021",
        actorUid: "persona-staff-morgan",
        targetStageId: "enacted",
        reason: "Unauthorized jump",
      })
    ).rejects.toBeInstanceOf(PermissionDeniedError);

    await expect(engine.resolveActor("tenant-alpha", "bob-uid")).rejects.toThrow(
      /not a member of tenant/
    );

    const aliceTenants = await adapter.listTenantsForUser("alice-uid");
    expect(aliceTenants.map((t) => t.id)).toEqual(["tenant-alpha"]);
  });
});
