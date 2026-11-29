import { describe, expect, it } from "vitest";
import { InMemoryWorkflowAdapter } from "../src/adapters/memory-adapter";
import { LocalRuleGenUIProvider } from "../src/a2ui/genui-provider";
import {
  generateWorkflowFromNaturalLanguage,
  summarizeAmendmentConflictsPlainEnglish,
  summarizeRevisionDiffPlainEnglish,
} from "../src/a2ui/workflow-generator";
import { searchWorkspaceDocuments } from "../src/core/search";
import { simulateWorkflowDryRun } from "../src/core/workflow-diagnostics";
import { WorkflowEngine } from "../src/core/workflow-engine";
import { createCongressionalDemoSeed } from "../src/presets/congressional-demo";

describe("GenUI plain-English workflow generator, diff/conflict summarizer, & cross-revision search", () => {
  it("synthesizes a valid parallel dual-referral, layover, conditional, floor-vote workflow from plain English", () => {
    const prompt =
      "Send bills over $500k to both Appropriations and Judiciary in parallel, enforce a 48-hour public notice before Floor Vote, and loop Legal rejections back to Drafting";
    const { workflow, explanation } = generateWorkflowFromNaturalLanguage(prompt);

    expect(workflow.domain).toBe("government");
    expect(explanation.length).toBeGreaterThanOrEqual(4);

    const fanOut = workflow.transitions.find((t) => (t.fanOutStageIds?.length ?? 0) === 2);
    expect(fanOut).toBeDefined();
    expect(fanOut?.condition).toEqual({
      field: "metadata.fiscalImpactUsd",
      operator: "gt",
      value: 500000,
    });

    const layoverStage = workflow.stages.find((s) => s.slaConfig?.kind === "mandatory_layover");
    expect(layoverStage?.slaConfig?.durationHours).toBe(48);

    const voteStage = workflow.stages.find((s) => s.kind === "vote");
    expect(voteStage).toBeDefined();

    const dry = simulateWorkflowDryRun(workflow);
    expect(dry.valid).toBe(true);
  });

  it("generates workflow draft surfaces and plain-English conflict/diff summaries via LocalRuleGenUIProvider", async () => {
    const engine = new WorkflowEngine(new InMemoryWorkflowAdapter());
    const seed = createCongressionalDemoSeed({
      tenantId: "genui-v2",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    await engine.seedWorkspace(seed);

    const doc = seed.documents[0];
    await engine.proposeAmendment({
      tenantId: "genui-v2",
      documentId: doc.id,
      actorUid: "persona-counsel-thorne",
      sectionId: doc.sections[0].id,
      proposedBody: "First competing counsel amendment",
      rationale: "Counsel substitute A",
    });
    await engine.proposeAmendment({
      tenantId: "genui-v2",
      documentId: doc.id,
      actorUid: "admin-chief-clerk",
      sectionId: doc.sections[0].id,
      proposedBody: "Competing clerk draft text",
      rationale: "Alternative substitute wording",
    });

    const ws = await engine.getTenantWorkspace("genui-v2");
    const updatedDoc = ws.documents.find((d) => d.id === doc.id)!;
    const revs = ws.revisionsByDocument[doc.id];

    const conflicts = summarizeAmendmentConflictsPlainEnglish(updatedDoc);
    expect(conflicts.hasConflicts).toBe(true);
    expect(conflicts.conflictCount).toBeGreaterThanOrEqual(1);

    if (revs.length >= 2) {
      const diffSummary = summarizeRevisionDiffPlainEnglish(revs[revs.length - 2], revs[revs.length - 1]);
      expect(diffSummary).toContain("v");
    }

    const provider = new LocalRuleGenUIProvider();
    const adminMember = ws.members[0];
    const adminRole = ws.roles.find((r) => r.id === adminMember.roleId)!;

    const wfRes = await provider.generateSurface(
      "Build a workflow where bills over $500k go to both Legal and Finance in parallel before Floor Vote",
      {
        document: updatedDoc,
        workflow: ws.workflows[0],
        member: adminMember,
        role: adminRole,
        revisions: revs,
      }
    );
    expect(wfRes.generatedWorkflow).toBeDefined();
    expect(JSON.stringify(wfRes.messages)).toContain("WorkflowDraftPreviewCard");

    const conflictRes = await provider.generateSurface("Summarize conflicts and changelog in plain english", {
      document: updatedDoc,
      workflow: ws.workflows[0],
      member: adminMember,
      role: adminRole,
      revisions: revs,
    });
    expect(conflictRes.summary).toContain("conflict");
  });

  it("searches across current sections, metadata, amendments, votes, and historical revisions", async () => {
    const engine = new WorkflowEngine(new InMemoryWorkflowAdapter());
    const seed = createCongressionalDemoSeed({
      tenantId: "search-test",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    await engine.seedWorkspace(seed);

    const doc = seed.documents[0];
    await engine.updateSection({
      tenantId: "search-test",
      documentId: doc.id,
      actorUid: "admin-chief-clerk",
      sectionId: doc.sections[0].id,
      body: "Historical token PHOENIX_OBSOLETE_CLAUSE preserved in audit ledger.",
    });

    await engine.updateSection({
      tenantId: "search-test",
      documentId: doc.id,
      actorUid: "admin-chief-clerk",
      sectionId: doc.sections[0].id,
      body: "Replacement modern operative clause without old phrasing.",
    });

    const ws = await engine.getTenantWorkspace("search-test");
    const hits = searchWorkspaceDocuments(ws, {
      text: "PHOENIX_OBSOLETE_CLAUSE",
      includeRevisionHistory: true,
    });

    expect(hits).toHaveLength(1);
    expect(hits[0].documentId).toBe(doc.id);
    expect(hits[0].matches.some((m) => m.source === "revision")).toBe(true);

    const excludedRevHits = searchWorkspaceDocuments(ws, {
      text: "PHOENIX_OBSOLETE_CLAUSE",
      includeRevisionHistory: false,
    });
    expect(excludedRevHits).toHaveLength(0);
  });
});
