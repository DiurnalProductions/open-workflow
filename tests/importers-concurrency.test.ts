import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { InMemoryWorkflowAdapter } from "../src/adapters/memory-adapter";
import { defaultExporterRegistry } from "../src/core/exporters";
import { importDocxBytes, importMarkdownText } from "../src/core/importers";
import { ConcurrencyConflictError, WorkflowEngine } from "../src/core/workflow-engine";
import { createCongressionalDemoSeed } from "../src/presets/congressional-demo";

describe("DOCX round-trip import, Track Changes, & section concurrency", () => {
  it("exports native OOXML Track Changes (<w:ins>/<w:del>) and round-trips them back as pending amendments", async () => {
    const seed = createCongressionalDemoSeed({
      tenantId: "docx-rt",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    const doc = seed.documents[0];
    const revs = seed.revisionsByDocument[doc.id];

    const redlined = await defaultExporterRegistry.exportDocument("docx", doc, revs, {
      mode: "redlined",
      includeHistory: true,
      includeVotes: false,
      includeMetadata: true,
    });

    const entries = unzipSync(redlined.bytes);
    const wordXml = new TextDecoder().decode(entries["word/document.xml"]);
    expect(wordXml).toContain("w:ins");
    expect(wordXml).toContain("w:del");

    const parsed = await importDocxBytes(redlined.bytes, { filename: redlined.filename });
    expect(parsed.sections.length).toBeGreaterThanOrEqual(doc.sections.length);
    expect(parsed.trackedAmendments.length).toBeGreaterThan(0);
    expect(parsed.trackedAmendments[0].proposedBody).not.toEqual(parsed.trackedAmendments[0].originalBody);
  });

  it("imports markdown and .docx files into WorkflowEngine with pending redlines", async () => {
    const engine = new WorkflowEngine(new InMemoryWorkflowAdapter());
    const seed = createCongressionalDemoSeed({
      tenantId: "imp-eng",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    await engine.seedWorkspace(seed);

    const mdParsed = await importMarkdownText(
      "# Digital Procurement Act\n\n## Section 1. Scope\nApplies to all agencies.\n\n## Section 2. Funding\nAppropriates $250,000.",
      { filename: "procurement.md" }
    );
    expect(mdParsed.title).toBe("Digital Procurement Act");
    expect(mdParsed.sections).toHaveLength(2);

    const sourceDoc = seed.documents[0];
    const redlined = await defaultExporterRegistry.exportDocument(
      "docx",
      sourceDoc,
      seed.revisionsByDocument[sourceDoc.id],
      { mode: "redlined", includeHistory: false, includeVotes: false, includeMetadata: false }
    );

    const imported = await engine.importDocument({
      tenantId: "imp-eng",
      actorUid: "admin-chief-clerk",
      bytes: redlined.bytes,
      filename: "incoming-amendment.docx",
      workflowId: seed.workflows[0].id,
      identifier: "H.R. 9001",
    });

    expect(imported.identifier).toBe("H.R. 9001");
    expect(imported.sections.length).toBeGreaterThanOrEqual(2);
    expect(imported.amendments.length).toBeGreaterThan(0);
  });

  it("enforces section and document optimistic concurrency without file locks", async () => {
    const engine = new WorkflowEngine(new InMemoryWorkflowAdapter());
    const seed = createCongressionalDemoSeed({
      tenantId: "conc-test",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    await engine.seedWorkspace(seed);

    const doc = seed.documents[0];
    const sec0 = doc.sections[0];
    const sec1 = doc.sections[1];

    const afterSec0 = await engine.updateSection({
      tenantId: "conc-test",
      documentId: doc.id,
      actorUid: "admin-chief-clerk",
      sectionId: sec0.id,
      body: `${sec0.body} Updated clause A.`,
      expectedSectionVersion: sec0.version ?? 1,
    });
    expect(afterSec0.sections[0].version).toBe(2);

    const afterSec1 = await engine.updateSection({
      tenantId: "conc-test",
      documentId: doc.id,
      actorUid: "admin-chief-clerk",
      sectionId: sec1.id,
      body: `${sec1.body} Updated clause B.`,
      expectedSectionVersion: sec1.version ?? 1,
    });
    expect(afterSec1.sections[1].version).toBe(2);

    await expect(
      engine.updateSection({
        tenantId: "conc-test",
        documentId: doc.id,
        actorUid: "admin-chief-clerk",
        sectionId: sec0.id,
        body: "Stale overwrite attempt",
        expectedSectionVersion: 1,
      })
    ).rejects.toThrowError(ConcurrencyConflictError);

    await expect(
      engine.updateDocument({
        tenantId: "conc-test",
        documentId: doc.id,
        actorUid: "admin-chief-clerk",
        title: "Stale Doc Save",
        expectedVersion: doc.versionNumber,
      })
    ).rejects.toThrowError(ConcurrencyConflictError);
  });
});
