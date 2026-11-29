import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { InMemoryWorkflowAdapter } from "../src/adapters/memory-adapter";
import { WorkflowEngine } from "../src/core/workflow-engine";
import {
  GOVERNMENT_LEGISLATIVE_PLUGIN,
  buildAmendmentTreeWithConflicts,
  exportFoiaPacketZip,
  extractAndValidateCitations,
  formatNumberedStatutoryLines,
} from "../src/plugins/government-legislative";
import { createCongressionalDemoSeed } from "../src/presets/congressional-demo";
import { PluginWidgetSlot } from "../src/react/PluginWidgetSlot";
import { BUILTIN_REACT_CODE_PLUGINS } from "../src/react/government-plugin";

describe("Government Legislative Plugin Suite", () => {
  it("runs the plugin dual-referral bill workflow from introduction through parallel committees, 72h layover, and floor vote", async () => {
    const engine = new WorkflowEngine(new InMemoryWorkflowAdapter());
    const seed = createCongressionalDemoSeed({
      tenantId: "gov-plug",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    await engine.seedWorkspace(seed);
    await engine.installPlugin({
      tenantId: "gov-plug",
      actorUid: "admin-chief-clerk",
      manifest: GOVERNMENT_LEGISLATIVE_PLUGIN,
    });

    const bill = await engine.createDocument({
      tenantId: "gov-plug",
      actorUid: "persona-sponsor-vance",
      title: "Public Integrity & FOIA Reform Act",
      templateId: "tpl-dual-referral-bill",
      identifier: "S. 412",
      nowIso: undefined,
    } as never);

    expect(bill.workflowId).toBe("wf-dual-referral-bill");

    await engine.submitDocument({
      tenantId: "gov-plug",
      documentId: bill.id,
      actorUid: "persona-sponsor-vance",
      nowIso: "2026-04-01T09:00:00.000Z",
    });

    const afterCounsel = await engine.recordDecision({
      tenantId: "gov-plug",
      documentId: bill.id,
      actorUid: "persona-counsel-thorne",
      decision: "approved",
      note: "Statutory citations verified",
      nowIso: "2026-04-01T10:00:00.000Z",
    });
    expect(afterCounsel.currentStageId).toBe("dual_referral_join");
    expect(afterCounsel.activeBranchStageIds).toEqual([
      "judiciary_committee",
      "appropriations_committee",
    ]);

    await engine.recordDecision({
      tenantId: "gov-plug",
      documentId: bill.id,
      actorUid: "persona-counsel-thorne",
      decision: "approved",
      note: "Judiciary passed",
      branchStageId: "judiciary_committee",
      nowIso: "2026-04-01T12:00:00.000Z",
    });

    const inLayover = await engine.recordDecision({
      tenantId: "gov-plug",
      documentId: bill.id,
      actorUid: "persona-chair-nair",
      decision: "approved",
      note: "Appropriations cleared",
      branchStageId: "appropriations_committee",
      nowIso: "2026-04-01T14:00:00.000Z",
    });
    expect(inLayover.currentStageId).toBe("public_layover");

    const readyForVote = await engine.recordDecision({
      tenantId: "gov-plug",
      documentId: bill.id,
      actorUid: "persona-chair-nair",
      decision: "approved",
      note: "72h sunshine period completed",
      nowIso: "2026-04-05T15:00:00.000Z",
    });
    expect(readyForVote.currentStageId).toBe("floor_vote");
  });

  it("extracts statutory line numbers, validates citations, builds secondary amendment trees, and exports FOIA packets", async () => {
    const engine = new WorkflowEngine(new InMemoryWorkflowAdapter());
    const seed = createCongressionalDemoSeed({
      tenantId: "gov-tools",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    await engine.seedWorkspace(seed);

    const doc = await engine.createDocument({
      tenantId: "gov-tools",
      actorUid: "persona-sponsor-vance",
      title: "Statutory Cross Reference Act",
      workflowId: seed.workflows[0].id,
      sections: [
        {
          id: "s1",
          heading: "Section 1. Purpose",
          body: "Implemented under 5 U.S.C. § 552 and Pub. L. 117-263.\nSee Section 2 and Section 99.",
          order: 1,
        },
        {
          id: "s2",
          heading: "Section 2. Transparency",
          body: "Conforms with 17 C.F.R. 240.10.",
          order: 2,
        },
      ],
    });

    const numbered = formatNumberedStatutoryLines(doc.sections);
    expect(numbered[0].lines.map((l) => l.lineNumber)).toEqual([1, 2]);
    expect(numbered[1].lines[0].lineNumber).toBe(3);

    const citations = extractAndValidateCitations(doc.sections);
    expect(citations.some((c) => c.kind === "usc" && c.valid)).toBe(true);
    expect(citations.some((c) => c.raw.includes("Section 2") && c.valid)).toBe(true);
    expect(citations.some((c) => c.raw.includes("Section 99") && !c.valid)).toBe(true);

    await engine.addComment({
      tenantId: "gov-tools",
      documentId: doc.id,
      actorUid: "persona-counsel-thorne",
      body: "SECRET_DELIBERATIVE_ATTORNEY_WORK_PRODUCT",
      visibility: "internal",
    });

    const afterA1 = await engine.proposeAmendment({
      tenantId: "gov-tools",
      documentId: doc.id,
      actorUid: "persona-counsel-thorne",
      sectionId: "s1",
      proposedBody: "Primary amendment text",
      rationale: "Primary counsel revision",
    });
    const parentId = afterA1.amendments[0].id;

    await engine.proposeAmendment({
      tenantId: "gov-tools",
      documentId: doc.id,
      actorUid: "persona-counsel-thorne",
      sectionId: "s1",
      proposedBody: "Secondary refinement text",
      rationale: "Amendment to primary amendment",
      parentAmendmentId: parentId,
    });

    const afterConflict = await engine.proposeAmendment({
      tenantId: "gov-tools",
      documentId: doc.id,
      actorUid: "admin-chief-clerk",
      sectionId: "s1",
      proposedBody: "Competing floor revision",
      rationale: "Alternative substitute amendment",
    });

    const tree = buildAmendmentTreeWithConflicts(afterConflict);
    expect(tree).toHaveLength(2);
    expect(tree[0].children).toHaveLength(1);
    expect(tree[0].conflictsWithIds).toContain(tree[1].amendment.id);

    const ws = await engine.getTenantWorkspace("gov-tools");
    const foiaZip = await exportFoiaPacketZip(afterConflict, ws.revisionsByDocument[doc.id]);
    const entries = unzipSync(foiaZip.bytes);
    expect(Object.keys(entries)).toContain("foia-exemption-log.json");
    expect(Object.keys(entries)).toContain("clerk-certification.txt");

    const ledgerStr = new TextDecoder().decode(entries["audit-ledger.json"]);
    expect(ledgerStr).not.toContain("SECRET_DELIBERATIVE_ATTORNEY_WORK_PRODUCT");
  });

  it("renders Government plugin React widgets in document_editor_toolbar and document_footer slots", () => {
    const seed = createCongressionalDemoSeed({
      tenantId: "gov-ui",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    const doc = seed.documents[0];
    const role = seed.roles.find((r) => r.id === "chief_clerk_admin")!;
    const member = seed.members[0];

    render(
      <div>
        <PluginWidgetSlot
          slot="document_editor_toolbar"
          installedPlugins={[GOVERNMENT_LEGISLATIVE_PLUGIN]}
          codePlugins={BUILTIN_REACT_CODE_PLUGINS}
          uiProfile={role.uiProfile}
          member={member}
          role={role}
          document={doc}
          workflow={seed.workflows[0]}
        />
        <PluginWidgetSlot
          slot="document_footer"
          installedPlugins={[GOVERNMENT_LEGISLATIVE_PLUGIN]}
          codePlugins={BUILTIN_REACT_CODE_PLUGINS}
          uiProfile={role.uiProfile}
          member={member}
          role={role}
          document={doc}
          workflow={seed.workflows[0]}
        />
      </div>
    );

    fireEvent.click(screen.getByRole("button", { name: /Show Line-Numbered Bill View/i }));
    expect(screen.getByTestId("gov-line-numbered-view")).toBeInTheDocument();
    expect(screen.getByTestId("gov-amendment-tree")).toBeInTheDocument();
  });
});
