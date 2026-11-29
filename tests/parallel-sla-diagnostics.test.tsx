import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { InMemoryWorkflowAdapter } from "../src/adapters/memory-adapter";
import type { WorkflowDefinition } from "../src/core/types";
import { inspectDocumentBlockers, simulateWorkflowDryRun } from "../src/core/workflow-diagnostics";
import { WorkflowEngine } from "../src/core/workflow-engine";
import { createCongressionalDemoSeed } from "../src/presets/congressional-demo";
import { WorkflowGraphCanvas } from "../src/react/WorkflowGraphCanvas";

function makeDualReferralWorkflow(): WorkflowDefinition {
  const now = "2026-01-01T00:00:00.000Z";
  return {
    id: "wf-dual-test",
    name: "Dual Referral & SLA Workflow",
    description: "Draft -> Parallel (Judiciary + Appropriations) -> 48h Layover -> Enacted",
    domain: "government",
    version: 1,
    isTemplate: false,
    createdBy: "admin-chief-clerk",
    createdAt: now,
    updatedAt: now,
    stages: [
      {
        id: "drafting",
        name: "Sponsor Drafting",
        description: "Initial drafting",
        order: 1,
        kind: "draft",
        editableByRoles: ["chief_clerk_admin", "bill_sponsor"],
        redlineByRoles: ["chief_clerk_admin", "legislative_counsel"],
        approverRoles: ["chief_clerk_admin"],
        voterRoles: [],
        requiredApprovals: 1,
      },
      {
        id: "judiciary_branch",
        name: "Judiciary Branch",
        description: "Constitutional review",
        order: 2,
        kind: "approval",
        editableByRoles: [],
        redlineByRoles: ["legislative_counsel"],
        approverRoles: ["legislative_counsel", "chief_clerk_admin"],
        voterRoles: [],
        requiredApprovals: 1,
      },
      {
        id: "approp_branch",
        name: "Appropriations Branch",
        description: "Fiscal clearance",
        order: 2,
        kind: "approval",
        editableByRoles: [],
        redlineByRoles: [],
        approverRoles: ["committee_chair", "chief_clerk_admin"],
        voterRoles: [],
        requiredApprovals: 1,
        slaConfig: {
          durationHours: 24,
          kind: "sla_deadline",
          escalateToStageId: "layover",
        },
      },
      {
        id: "dual_join",
        name: "Committee Join Gate",
        description: "Awaits parallel committees",
        order: 3,
        kind: "parallel_join",
        parallelBranchStageIds: ["judiciary_branch", "approp_branch"],
        joinPolicy: "all",
        editableByRoles: [],
        redlineByRoles: [],
        approverRoles: [],
        voterRoles: [],
        requiredApprovals: 1,
      },
      {
        id: "layover",
        name: "48h Public Notice Layover",
        description: "Mandatory sunshine wait before final certification",
        order: 4,
        kind: "approval",
        editableByRoles: [],
        redlineByRoles: [],
        approverRoles: ["committee_chair", "chief_clerk_admin"],
        voterRoles: [],
        requiredApprovals: 1,
        slaConfig: {
          durationHours: 48,
          kind: "mandatory_layover",
        },
      },
      {
        id: "enacted",
        name: "Enacted",
        description: "Complete",
        order: 5,
        kind: "terminal",
        editableByRoles: [],
        redlineByRoles: [],
        approverRoles: [],
        voterRoles: [],
        requiredApprovals: 0,
      },
    ],
    transitions: [
      {
        id: "tr-fanout",
        label: "Refer to Dual Committees",
        fromStageId: "drafting",
        toStageId: "dual_join",
        trigger: "submit",
        allowedRoles: ["*"],
        autoExecute: true,
        fanOutStageIds: ["judiciary_branch", "approp_branch"],
      },
      {
        id: "tr-join-ok",
        label: "Advance to Mandatory Layover",
        fromStageId: "dual_join",
        toStageId: "layover",
        trigger: "approve",
        allowedRoles: ["*"],
        autoExecute: true,
      },
      {
        id: "tr-join-rej",
        label: "Return to Drafting",
        fromStageId: "dual_join",
        toStageId: "drafting",
        trigger: "reject",
        allowedRoles: ["*"],
        autoExecute: true,
      },
      {
        id: "tr-layover-ok",
        label: "Certify Enactment",
        fromStageId: "layover",
        toStageId: "enacted",
        trigger: "approve",
        allowedRoles: ["*"],
        autoExecute: true,
      },
    ],
  };
}

describe("Parallel branches, SLA clocks, dry-run diagnostics, & graph canvas", () => {
  it("supports parallel fan-out/fan-in with all-branches join and branch disapproval rollback", async () => {
    const engine = new WorkflowEngine(new InMemoryWorkflowAdapter());
    const seed = createCongressionalDemoSeed({
      tenantId: "par-test",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    const dualWf = makeDualReferralWorkflow();
    seed.workflows.push(dualWf);
    await engine.seedWorkspace(seed);

    const created = await engine.createDocument({
      tenantId: "par-test",
      actorUid: "persona-sponsor-vance",
      title: "Parallel Referral Test Act",
      workflowId: dualWf.id,
      identifier: "H.R. 7701",
    });

    const submitted = await engine.submitDocument({
      tenantId: "par-test",
      documentId: created.id,
      actorUid: "persona-sponsor-vance",
      nowIso: "2026-02-01T10:00:00.000Z",
    });

    expect(submitted.currentStageId).toBe("dual_join");
    expect(submitted.activeBranchStageIds).toEqual(["judiciary_branch", "approp_branch"]);

    const afterBranch1 = await engine.recordDecision({
      tenantId: "par-test",
      documentId: created.id,
      actorUid: "persona-counsel-thorne",
      decision: "approved",
      note: "Judiciary cleared",
      branchStageId: "judiciary_branch",
      nowIso: "2026-02-01T12:00:00.000Z",
    });

    expect(afterBranch1.currentStageId).toBe("dual_join");
    expect(afterBranch1.completedBranchStageIds).toEqual(["judiciary_branch"]);
    expect(afterBranch1.activeBranchStageIds).toEqual(["approp_branch"]);

    const diagPending = inspectDocumentBlockers(
      afterBranch1,
      dualWf,
      seed.members,
      seed.roles,
      "2026-02-01T12:00:00.000Z"
    );
    expect(diagPending.blockers.some((b) => b.code === "parallel_branches_pending")).toBe(true);

    const afterBranch2 = await engine.recordDecision({
      tenantId: "par-test",
      documentId: created.id,
      actorUid: "persona-chair-nair",
      decision: "approved",
      note: "Appropriations cleared",
      branchStageId: "approp_branch",
      nowIso: "2026-02-01T14:00:00.000Z",
    });

    expect(afterBranch2.currentStageId).toBe("layover");
    expect(afterBranch2.activeBranchStageIds).toEqual([]);

    await expect(
      engine.recordDecision({
        tenantId: "par-test",
        documentId: created.id,
        actorUid: "persona-chair-nair",
        decision: "approved",
        note: "Try skipping 48h layover",
        nowIso: "2026-02-01T20:00:00.000Z",
      })
    ).rejects.toThrow(/layover/i);

    const enacted = await engine.recordDecision({
      tenantId: "par-test",
      documentId: created.id,
      actorUid: "persona-chair-nair",
      decision: "approved",
      note: "48h layover elapsed",
      nowIso: "2026-02-04T15:00:00.000Z",
    });
    expect(enacted.status).toBe("completed");
    expect(enacted.currentStageId).toBe("enacted");

    const rollbackDoc = await engine.createDocument({
      tenantId: "par-test",
      actorUid: "persona-sponsor-vance",
      title: "Branch Rejection Loop Act",
      workflowId: dualWf.id,
      identifier: "H.R. 7702",
    });
    await engine.submitDocument({
      tenantId: "par-test",
      documentId: rollbackDoc.id,
      actorUid: "persona-sponsor-vance",
    });
    const bounced = await engine.recordDecision({
      tenantId: "par-test",
      documentId: rollbackDoc.id,
      actorUid: "persona-chair-nair",
      decision: "rejected",
      note: "Needs paygo revision",
      branchStageId: "approp_branch",
    });
    expect(bounced.currentStageId).toBe("drafting");
    expect(bounced.activeBranchStageIds).toEqual([]);
  });

  it("escalates overdue SLA deadlines and detects invalid workflow graphs on dry-run", async () => {
    const engine = new WorkflowEngine(new InMemoryWorkflowAdapter());
    const seed = createCongressionalDemoSeed({
      tenantId: "sla-test",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    const dualWf = makeDualReferralWorkflow();
    seed.workflows.push(dualWf);
    await engine.seedWorkspace(seed);

    const doc = await engine.createDocument({
      tenantId: "sla-test",
      actorUid: "persona-sponsor-vance",
      title: "SLA Escalation Act",
      workflowId: dualWf.id,
    });
    await engine.submitDocument({
      tenantId: "sla-test",
      documentId: doc.id,
      actorUid: "persona-sponsor-vance",
      nowIso: "2026-03-01T00:00:00.000Z",
    });

    const esc = await engine.evaluateSlaEscalations({
      tenantId: "sla-test",
      documentId: doc.id,
      actorUid: "admin-chief-clerk",
      nowIso: "2026-03-03T12:00:00.000Z",
    });
    expect(esc.escalated).toBe(true);
    expect(esc.document.currentStageId).toBe("layover");

    const dry = simulateWorkflowDryRun(dualWf);
    expect(dry.valid).toBe(true);
    expect(dry.simulatedPaths.length).toBeGreaterThanOrEqual(2);

    const brokenWf: WorkflowDefinition = {
      ...dualWf,
      stages: [
        ...dualWf.stages,
        {
          id: "orphan",
          name: "Orphan Dead End",
          description: "Unreachable dead end",
          order: 9,
          kind: "review",
          editableByRoles: [],
          redlineByRoles: [],
          approverRoles: [],
          voterRoles: [],
          requiredApprovals: 1,
        },
      ],
    };
    const brokenDry = simulateWorkflowDryRun(brokenWf);
    expect(brokenDry.valid).toBe(false);
    expect(brokenDry.issues.some((i) => i.stageId === "orphan")).toBe(true);
  });

  it("renders WorkflowGraphCanvas and toggles dry-run simulator UI", () => {
    const dualWf = makeDualReferralWorkflow();
    render(<WorkflowGraphCanvas workflow={dualWf} />);
    expect(screen.getByTestId("workflow-graph-canvas")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Run Dry-Run Simulation/i }));
    expect(screen.getByTestId("workflow-dry-run-panel")).toHaveTextContent("Valid Routing Graph");
  });
});
