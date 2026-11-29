import { describe, expect, it } from "vitest";
import { InMemoryWorkflowAdapter } from "../src/adapters/memory-adapter";
import {
  buildApprovalCardPayloads,
  createSignedActionToken,
  verifySignedActionToken,
} from "../src/core/action-tokens";
import { resolveRoleFromIdentityGroups } from "../src/core/identity-sync";
import { WorkflowEngine } from "../src/core/workflow-engine";
import { createCongressionalDemoSeed } from "../src/presets/congressional-demo";

describe("Enterprise OIDC/Entra ID group-to-role sync & signed off-app approval cards", () => {
  it("maps Entra ID / Okta groups by priority and updates existing or new members", async () => {
    const engine = new WorkflowEngine(new InMemoryWorkflowAdapter());
    const seed = createCongressionalDemoSeed({
      tenantId: "sso-test",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    await engine.seedWorkspace(seed);

    const mappings = [
      {
        id: "map-staff",
        provider: "entra_id" as const,
        externalGroupId: "grp-staff",
        externalGroupName: "SG-Legislative-Staff",
        targetRoleId: "basic_viewer",
        priority: 10,
      },
      {
        id: "map-counsel",
        provider: "entra_id" as const,
        externalGroupId: "grp-counsel",
        externalGroupName: "SG-Office-Of-Counsel",
        targetRoleId: "legislative_counsel",
        priority: 80,
      },
    ];

    await engine.updateTenantSettings({
      tenantId: "sso-test",
      actorUid: "admin-chief-clerk",
      patch: { identityGroupMappings: mappings },
    });

    const directResolution = resolveRoleFromIdentityGroups(
      ["SG-Legislative-Staff", "SG-Office-Of-Counsel"],
      "entra_id",
      mappings,
      "basic_viewer"
    );
    expect(directResolution.roleId).toBe("legislative_counsel");

    const syncedNew = await engine.syncExternalIdentityMember({
      tenantId: "sso-test",
      actorUid: "admin-chief-clerk",
      claims: {
        provider: "entra_id",
        uid: "oidc-user-42",
        email: "counsel.new@senate.gov",
        displayName: "Pat Rivera, Esq.",
        groups: ["grp-staff", "grp-counsel"],
      },
    });
    expect(syncedNew.action).toBe("created");
    expect(syncedNew.member.roleId).toBe("legislative_counsel");

    const unchanged = await engine.syncExternalIdentityMember({
      tenantId: "sso-test",
      actorUid: "admin-chief-clerk",
      claims: {
        provider: "entra_id",
        uid: "oidc-user-42",
        email: "counsel.new@senate.gov",
        displayName: "Pat Rivera, Esq.",
        groups: ["grp-counsel"],
      },
    });
    expect(unchanged.action).toBe("unchanged");
  });

  it("issues HMAC-signed single-use approval tokens, rejects tampering/expiry/replay, and builds Teams/Slack/Email cards", async () => {
    const engine = new WorkflowEngine(new InMemoryWorkflowAdapter());
    const seed = createCongressionalDemoSeed({
      tenantId: "tok-test",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    await engine.seedWorkspace(seed);

    const doc = seed.documents[0];
    const secret = "super-secret-gov-hmac-key-2026";
    const nowMs = Date.UTC(2026, 4, 1, 12, 0, 0);

    const token = await createSignedActionToken(
      {
        tenantId: "tok-test",
        documentId: doc.id,
        actorUid: "persona-counsel-thorne",
        stageId: doc.currentStageId,
        allowedDecisions: ["approved", "rejected"],
        exp: nowMs + 3600_000,
        nonce: "nonce-unique-001",
      },
      secret
    );

    const verified = await verifySignedActionToken(token, secret, nowMs + 1000);
    expect(verified.actorUid).toBe("persona-counsel-thorne");

    const tampered = `${token.slice(0, -2)}zz`;
    await expect(verifySignedActionToken(tampered, secret, nowMs)).rejects.toThrow(/signature/i);
    await expect(verifySignedActionToken(token, secret, nowMs + 7200_000)).rejects.toThrow(/expired/i);

    const stage = seed.workflows[0].stages.find((s) => s.id === doc.currentStageId)!;
    const cards = buildApprovalCardPayloads({
      doc,
      stage,
      approveUrl: `https://example.gov/api/action-tokens/execute?token=${token}&decision=approved`,
      rejectUrl: `https://example.gov/api/action-tokens/execute?token=${token}&decision=rejected`,
      viewUrl: "https://example.gov/open-workflow/app",
    });
    expect(cards.emailHtml).toContain("Approve &amp; Advance");
    expect(cards.teamsAdaptiveCard.type).toBe("AdaptiveCard");
    expect(Array.isArray(cards.slackBlocks.blocks)).toBe(true);

    const afterApprove = await engine.executeSignedDecisionToken({
      token,
      secret,
      decision: "approved",
      note: "Signed off via Outlook adaptive card",
      attestationStatement: "Confirmed via executive Outlook approval action.",
      nowMs: nowMs + 5000,
    });

    expect(afterApprove.currentStageId).not.toBe(doc.currentStageId);
    expect(afterApprove.approvals.some((a) => a.actionTokenNonce === "nonce-unique-001")).toBe(true);

    await expect(
      engine.executeSignedDecisionToken({
        token,
        secret,
        decision: "approved",
        note: "Replay attempt",
        nowMs: nowMs + 6000,
      })
    ).rejects.toThrow(/already|moved past/i);
  });
});
