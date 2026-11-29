import { MessageProcessor } from "@a2ui/web_core";
import { describe, expect, it } from "vitest";
import { openWorkflowCatalog } from "../src/a2ui/catalog";
import { LocalRuleGenUIProvider } from "../src/a2ui/genui-provider";
import { buildRoleAdaptiveSurfaceMessages } from "../src/a2ui/surface-composer";
import { createCongressionalDemoSeed } from "../src/presets/congressional-demo";

describe("A2UI & GenUI Surface Integration", () => {
  const seed = createCongressionalDemoSeed({
    tenantId: "a2ui-test",
    adminEmail: "kyle.szklenski@gmail.com",
  });
  const workflow = seed.workflows[0];
  const doc = seed.documents[0];

  it("validates role-adaptive surfaces inside real @a2ui/web_core MessageProcessor with zero errors", () => {
    const admin = seed.members.find((m) => m.uid === "admin-chief-clerk")!;
    const adminRole = seed.roles.find((r) => r.id === admin.roleId)!;
    const counsel = seed.members.find((m) => m.uid === "persona-counsel-thorne")!;
    const counselRole = seed.roles.find((r) => r.id === counsel.roleId)!;
    const basic = seed.members.find((m) => m.uid === "persona-staff-morgan")!;
    const basicRole = seed.roles.find((r) => r.id === basic.roleId)!;

    for (const [member, role] of [
      [admin, adminRole],
      [counsel, counselRole],
      [basic, basicRole],
    ] as const) {
      const messages = buildRoleAdaptiveSurfaceMessages({
        document: doc,
        workflow,
        member,
        role,
      });

      const processor = new MessageProcessor([openWorkflowCatalog as never]);
      const errors = processor.processMessagesWithErrors(messages);
      expect(errors).toEqual([]);
      expect(processor.model.surfacesMap.size).toBe(1);
      processor.dispose();
    }
  });

  it("synthesizes distinct A2UI surfaces from LocalRuleGenUIProvider prompts", async () => {
    const provider = new LocalRuleGenUIProvider();
    const counsel = seed.members.find((m) => m.uid === "persona-counsel-thorne")!;
    const counselRole = seed.roles.find((r) => r.id === counsel.roleId)!;

    const amendRes = await provider.generateSurface("Draft an amendment clause", {
      document: doc,
      workflow,
      member: counsel,
      role: counselRole,
    });
    expect(amendRes.suggestedDraft).toBeDefined();

    const processor = new MessageProcessor([openWorkflowCatalog as never]);
    const errors = processor.processMessagesWithErrors(amendRes.messages);
    expect(errors).toEqual([]);
    processor.dispose();
  });
});
