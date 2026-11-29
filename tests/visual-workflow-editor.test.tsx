import React, { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { InMemoryWorkflowAdapter } from "../src/adapters/memory-adapter";
import {
  generateWorkflowFromNaturalLanguage,
  refineWorkflowFromNaturalLanguage,
} from "../src/a2ui/workflow-generator";
import { simulateWorkflowDryRun } from "../src/core/workflow-diagnostics";
import { WorkflowEngine } from "../src/core/workflow-engine";
import type { TenantWorkspaceState } from "../src/core/types";
import { createCongressionalDemoSeed } from "../src/presets/congressional-demo";
import { OpenWorkflowStudio } from "../src/react/OpenWorkflowStudio";

describe("Visual workflow editing, refinement, and instant assignment", () => {
  it("assigns a workflow to a document, resets active branches, appends an audit revision, and blocks under legal hold", async () => {
    const adapter = new InMemoryWorkflowAdapter();
    const engine = new WorkflowEngine(adapter);
    const seed = createCongressionalDemoSeed({
      tenantId: "assign-test",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    await engine.seedWorkspace(seed);

    const { workflow: customWf } = generateWorkflowFromNaturalLanguage(
      "Build a 3-stage contract approval with 48h layover",
      {
        domain: "corporate",
        createdBy: "admin-chief-clerk",
      }
    );
    await engine.saveWorkflow({
      tenantId: "assign-test",
      actorUid: "admin-chief-clerk",
      workflow: customWf,
    });

    const doc = seed.documents[0];
    const updatedDoc = await engine.assignDocumentWorkflow({
      tenantId: "assign-test",
      documentId: doc.id,
      actorUid: "admin-chief-clerk",
      workflowId: customWf.id,
      reason: "Switch bill to expedited custom flow",
    });

    expect(updatedDoc.workflowId).toBe(customWf.id);
    expect(updatedDoc.currentStageId).toBe(customWf.stages[0].id);
    expect(updatedDoc.activeBranchStageIds).toEqual([]);
    expect(updatedDoc.completedBranchStageIds).toEqual([]);

    const revisions = await adapter.listRevisions("assign-test", doc.id);
    const latest = revisions[revisions.length - 1];
    expect(latest.actionType).toBe("transition");
    expect(latest.summary).toContain(customWf.name);

    await engine.setLegalHold({
      tenantId: "assign-test",
      documentId: doc.id,
      actorUid: "admin-chief-clerk",
      active: true,
      reason: "Subpoena freeze",
    });

    await expect(
      engine.assignDocumentWorkflow({
        tenantId: "assign-test",
        documentId: doc.id,
        actorUid: "admin-chief-clerk",
        workflowId: seed.workflows[0].id,
      })
    ).rejects.toThrow(/legal hold/i);
  });

  it("refines a natural-language workflow draft with layover clocks, parallel branches, and approval counts", () => {
    const base = generateWorkflowFromNaturalLanguage("Standard contract review workflow", {
      domain: "corporate",
      createdBy: "admin-chief-clerk",
    });

    const step1 = refineWorkflowFromNaturalLanguage(
      base.workflow,
      "Add 72h layover before final stage and require 2 approvals"
    );
    const layoverStage = step1.workflow.stages.find((s) => s.slaConfig?.kind === "mandatory_layover");
    expect(layoverStage?.slaConfig?.durationHours).toBe(72);
    expect(step1.workflow.stages.some((s) => s.requiredApprovals >= 2)).toBe(true);

    const step2 = refineWorkflowFromNaturalLanguage(
      step1.workflow,
      "Split Finance and Security in parallel"
    );
    expect(step2.workflow.stages.some((s) => s.kind === "parallel_join")).toBe(true);
    expect(step2.workflow.stages.some((s) => s.name.includes("Finance"))).toBe(true);
    expect(step2.workflow.stages.some((s) => s.name.includes("Security"))).toBe(true);

    const dryRun = simulateWorkflowDryRun(step2.workflow);
    expect(dryRun.valid).toBe(true);
    expect(dryRun.issues.filter((i) => i.severity === "error")).toEqual([]);
  });

  it("prompts to generate a visual draft, edits a node on the canvas, refines it, and saves + assigns to the active document", async () => {
    const adapter = new InMemoryWorkflowAdapter();
    const engine = new WorkflowEngine(adapter);
    const seed = createCongressionalDemoSeed({
      tenantId: "visual-ui-test",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    await engine.seedWorkspace(seed);

    function Harness() {
      const [ws, setWs] = useState<TenantWorkspaceState>(seed);
      return (
        <OpenWorkflowStudio
          workspace={ws}
          currentUserUid="admin-chief-clerk"
          engine={engine}
          onWorkspaceChange={setWs}
        />
      );
    }

    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "Workflow Designer" }));

    const promptInput = screen.getByLabelText("Plain-English workflow prompt");
    fireEvent.change(promptInput, {
      target: { value: "Build a 3-stage contract approval with 48h layover" },
    });
    fireEvent.click(screen.getByTestId("synthesize-visual-draft-btn"));

    expect(screen.getByTestId("workflow-draft-banner")).toBeInTheDocument();

    const firstNode = document.querySelector('[data-testid^="workflow-node-"]');
    expect(firstNode).not.toBeNull();
    fireEvent.click(firstNode as Element);

    expect(screen.getByTestId("workflow-node-editor")).toBeInTheDocument();
    const stageNameInput = screen.getByLabelText("Stage name");
    fireEvent.change(stageNameInput, { target: { value: "Intake & Compliance Screen" } });

    const refineInput = screen.getByLabelText("Refine draft workflow prompt");
    fireEvent.change(refineInput, { target: { value: "Require 2 approvals" } });
    fireEvent.click(screen.getByTestId("refine-draft-btn"));

    fireEvent.click(screen.getByTestId("save-and-assign-workflow-btn"));

    await waitFor(async () => {
      const updatedWs = await engine.getTenantWorkspace("visual-ui-test");
      const assignedDoc = updatedWs.documents[0];
      const assignedWf = updatedWs.workflows.find((w) => w.id === assignedDoc.workflowId);
      expect(assignedWf).toBeDefined();
      expect(assignedWf?.stages.some((s) => s.name === "Intake & Compliance Screen")).toBe(true);
      expect(assignedWf?.stages.some((s) => s.requiredApprovals >= 2)).toBe(true);
    });
  });
});
