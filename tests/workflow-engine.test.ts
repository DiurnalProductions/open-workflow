import { describe, expect, it } from "vitest";
import { InMemoryWorkflowAdapter } from "../src/adapters/memory-adapter";
import { WorkflowEngine } from "../src/core/workflow-engine";
import { createCongressionalDemoSeed } from "../src/presets/congressional-demo";

function createTestEngine() {
  const adapter = new InMemoryWorkflowAdapter();
  const engine = new WorkflowEngine(adapter);
  return { adapter, engine };
}

describe("WorkflowEngine legislative & legal lifecycle", () => {
  it("routes lawyer disapproval back to drafting and routes high-fiscal-impact approval to Appropriations", async () => {
    const { engine } = createTestEngine();
    const seed = createCongressionalDemoSeed({
      tenantId: "demo-1",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    await engine.seedWorkspace(seed);

    const disapproved = await engine.recordDecision({
      tenantId: "demo-1",
      documentId: "doc-hr-4021",
      actorUid: "persona-counsel-thorne",
      decision: "rejected",
      note: "Fix Section 3 statutory reference",
    });
    expect(disapproved.currentStageId).toBe("drafting");

    const updated = await engine.updateDocument({
      tenantId: "demo-1",
      documentId: "doc-hr-4021",
      actorUid: "persona-sponsor-vance",
      sections: disapproved.sections.map((s, idx) =>
        idx === 0 ? { ...s, body: `${s.body} Amended by sponsor.` } : s
      ),
    });
    expect(updated.versionNumber).toBe(disapproved.versionNumber + 1);

    const submitted = await engine.submitDocument({
      tenantId: "demo-1",
      documentId: "doc-hr-4021",
      actorUid: "persona-sponsor-vance",
    });
    expect(submitted.currentStageId).toBe("legal_review");

    const legalApproved = await engine.recordDecision({
      tenantId: "demo-1",
      documentId: "doc-hr-4021",
      actorUid: "persona-counsel-thorne",
      decision: "approved",
      note: "Statute verified",
    });
    expect(legalApproved.currentStageId).toBe("committee_review");

    const committeeApproved = await engine.recordDecision({
      tenantId: "demo-1",
      documentId: "doc-hr-4021",
      actorUid: "persona-chair-nair",
      decision: "approved",
      note: "High fiscal impact requires Appropriations",
    });
    expect(committeeApproved.currentStageId).toBe("appropriations");
  });

  it("handles counsel redlines, roll-call vote auto-advancement, clerk override, and revision restore", async () => {
    const { engine } = createTestEngine();
    await engine.seedWorkspace(
      createCongressionalDemoSeed({
        tenantId: "demo-2",
        adminEmail: "kyle.szklenski@gmail.com",
      })
    );

    const accepted = await engine.resolveAmendment({
      tenantId: "demo-2",
      documentId: "doc-hr-4021",
      actorUid: "admin-chief-clerk",
      amendmentId: "amd-4021-1",
      decision: "accepted",
    });
    expect(accepted.amendments[0].status).toBe("accepted");
    expect(accepted.sections[2].body).toContain("privileged");

    const closed = await engine.closeVoteSession({
      tenantId: "demo-2",
      documentId: "doc-hr-4088",
      actorUid: "admin-chief-clerk",
      voteSessionId: "vote-4088-floor",
    });
    expect(closed.votes[0].status).toBe("passed");
    expect(closed.currentStageId).toBe("clerk_enrollment");

    const overridden = await engine.clerkOverrideStage({
      tenantId: "demo-2",
      documentId: "doc-hr-4088",
      actorUid: "admin-chief-clerk",
      targetStageId: "enacted",
      reason: "Enrolled by Chief Clerk",
    });
    expect(overridden.currentStageId).toBe("enacted");
    expect(overridden.status).toBe("completed");

    const restored = await engine.restoreRevision({
      tenantId: "demo-2",
      documentId: "doc-hr-4021",
      actorUid: "admin-chief-clerk",
      versionNumber: 1,
    });
    expect(restored.sections[2].body).not.toContain("privileged");
  });

  it("strictly excludes unpublished drafts, pending redlines, and internal comments from public portal", async () => {
    const { engine } = createTestEngine();
    await engine.seedWorkspace(
      createCongressionalDemoSeed({
        tenantId: "demo-3",
        adminEmail: "kyle.szklenski@gmail.com",
      })
    );

    const portal = await engine.getPublicPortalData("demo-3");
    const ids = portal.releases.map((r) => r.documentId);
    expect(ids).toContain("doc-hr-4021");
    expect(ids).toContain("doc-hr-4088");
    expect(ids).not.toContain("doc-hr-4105");

    const serialized = JSON.stringify(portal);
    expect(serialized).not.toContain("Private note: confirm whether rural towns");
    expect(serialized).not.toContain("Verify appropriations cross-reference");
    expect(serialized).not.toContain("privileged");
  });
});
