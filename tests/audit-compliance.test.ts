import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { InMemoryWorkflowAdapter } from "../src/adapters/memory-adapter";
import { verifyRevisionChain } from "../src/core/audit-ledger";
import { defaultExporterRegistry } from "../src/core/exporters";
import { WorkflowEngine } from "../src/core/workflow-engine";
import { createCongressionalDemoSeed } from "../src/presets/congressional-demo";

describe("SHA-256 hash-chained audit ledger, e-signatures, legal holds, section permissions, & compliance ZIP", () => {
  it("chains every revision with SHA-256 hashes, records e-signatures, and detects tampering", async () => {
    const engine = new WorkflowEngine(new InMemoryWorkflowAdapter());
    const seed = createCongressionalDemoSeed({
      tenantId: "audit-test",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    await engine.seedWorkspace(seed);

    const doc = await engine.createDocument({
      tenantId: "audit-test",
      actorUid: "persona-sponsor-vance",
      title: "Verified Ledger Act",
      identifier: "H.R. 8100",
      workflowId: seed.workflows[0].id,
      sections: [
        {
          id: "sec-main",
          heading: "Section 1. Main Text",
          body: "Initial statutory text.",
          order: 1,
          editableByRoles: ["bill_sponsor", "chief_clerk_admin"],
        },
        {
          id: "sec-fiscal",
          heading: "Section 2. Fiscal Note",
          body: "Estimated zero net outlay.",
          order: 2,
          editableByRoles: ["legislative_counsel"],
        },
      ],
    });

    await engine.updateSection({
      tenantId: "audit-test",
      documentId: doc.id,
      actorUid: "persona-sponsor-vance",
      sectionId: "sec-main",
      body: "Original statutory text.",
    });

    await expect(
      engine.updateSection({
        tenantId: "audit-test",
        documentId: doc.id,
        actorUid: "persona-sponsor-vance",
        sectionId: "sec-fiscal",
        body: "Unauthorized overwrite of fiscal section",
      })
    ).rejects.toThrow(/restricted|permission/i);

    await engine.addComment({
      tenantId: "audit-test",
      documentId: doc.id,
      actorUid: "persona-counsel-thorne",
      body: "Internal attorney-client privilege note: verify subsection parity.",
      visibility: "internal",
    });

    await engine.submitDocument({
      tenantId: "audit-test",
      documentId: doc.id,
      actorUid: "persona-sponsor-vance",
    });

    const afterCounsel = await engine.recordDecision({
      tenantId: "audit-test",
      documentId: doc.id,
      actorUid: "persona-counsel-thorne",
      decision: "approved",
      note: "Legal sufficiency verified",
      attestationStatement: "I attest under institutional record that this bill meets constitutional standards.",
    });

    const signedApproval = afterCounsel.approvals.find((a) => Boolean(a.signature));
    expect(signedApproval?.signature?.digest).toMatch(/^[a-f0-9]{64}$/);

    const chainCheck = await engine.verifyDocumentAuditChain("audit-test", doc.id);
    expect(chainCheck.valid).toBe(true);
    expect(chainCheck.checkedCount).toBe(5);
    expect(chainCheck.headHash).toMatch(/^[a-f0-9]{64}$/);

    const ws = await engine.getTenantWorkspace("audit-test");
    const revs = ws.revisionsByDocument[doc.id].map((r) => ({ ...r }));
    revs[1] = {
      ...revs[1],
      snapshot: { ...revs[1].snapshot, title: "Tampered Title" },
    };
    const tamperedResult = await verifyRevisionChain(revs);
    expect(tamperedResult.valid).toBe(false);
    expect(tamperedResult.brokenAtVersion).toBe(revs[1].versionNumber);

    const zipRes = await defaultExporterRegistry.exportDocument(
      "compliance_packet_zip",
      afterCounsel,
      ws.revisionsByDocument[doc.id],
      { mode: "clean", includeHistory: true, includeVotes: true, includeMetadata: true }
    );
    const unzipped = unzipSync(zipRes.bytes);
    expect(Object.keys(unzipped)).toContain("clean-document.pdf");
    expect(Object.keys(unzipped)).toContain("clean-document.md");
    expect(Object.keys(unzipped)).toContain("audit-ledger.json");
    expect(Object.keys(unzipped)).toContain("chain-verification.json");

    const ledgerJson = JSON.parse(new TextDecoder().decode(unzipped["audit-ledger.json"]));
    expect(ledgerJson.excludedPrivilegedCount.comments).toBe(1);
    expect(ledgerJson.comments).toHaveLength(0);
  });

  it("blocks document edits and unpublishing while Legal Hold is active", async () => {
    const engine = new WorkflowEngine(new InMemoryWorkflowAdapter());
    const seed = createCongressionalDemoSeed({
      tenantId: "hold-test",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    await engine.seedWorkspace(seed);
    const doc = seed.documents[0];

    await engine.setLegalHold({
      tenantId: "hold-test",
      documentId: doc.id,
      actorUid: "admin-chief-clerk",
      active: true,
      reason: "Pending FOIA discovery preservation",
    });

    await expect(
      engine.updateDocument({
        tenantId: "hold-test",
        documentId: doc.id,
        actorUid: "admin-chief-clerk",
        title: "Attempted Edit Under Hold",
      })
    ).rejects.toThrow(/Legal Hold/i);

    await engine.setLegalHold({
      tenantId: "hold-test",
      documentId: doc.id,
      actorUid: "admin-chief-clerk",
      active: false,
      reason: "Preservation complete",
    });

    const updated = await engine.updateDocument({
      tenantId: "hold-test",
      documentId: doc.id,
      actorUid: "admin-chief-clerk",
      title: "Updated After Hold Released",
    });
    expect(updated.title).toBe("Updated After Hold Released");
  });
});
