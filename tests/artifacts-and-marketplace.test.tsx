import React, { useState } from "react";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  InMemoryArtifactStorageAdapter,
  InMemoryWorkflowAdapter,
} from "../src/adapters/memory-adapter";
import { LocalFileArtifactStorageAdapter } from "../src/adapters/file-adapter";
import {
  calculateRevenueSplit,
  computeArtifactDiffs,
  inspectZipArchive,
  packFilesIntoZip,
} from "../src/core/artifacts";
import type { TenantWorkspaceState } from "../src/core/types";
import { WorkflowEngine } from "../src/core/workflow-engine";
import {
  CREATOR_MARKETPLACE_PLUGIN,
  CREATOR_MARKETPLACE_WORKFLOW,
  MURDER_MYSTERY_BOX_TEMPLATE,
  createCreatorMarketplaceCodePlugin,
} from "../src/plugins/creator-marketplace";
import { createCongressionalDemoSeed } from "../src/presets/congressional-demo";
import { BUILTIN_REACT_CODE_PLUGINS } from "../src/react/government-plugin";
import { OpenWorkflowStudio } from "../src/react/OpenWorkflowStudio";

function buildValidMysteryZip(): Uint8Array {
  const manifest = {
    title: "Midnight at Blackwood Manor",
    synopsis: "A locked-room manor mystery for 6 players.",
    difficulty: "standard",
    estimatedMinutes: 90,
    entryAsset: "clues/letter.md",
    suspects: [
      { id: "butler", name: "Arthur Vance", role: "Butler" },
      { id: "heiress", name: "Clara Blackwood", role: "Heiress" },
    ],
    clues: [
      { id: "clue-1", title: "Torn Letter", file: "clues/letter.md" },
    ],
    solution: {
      culpritId: "butler",
      explanation: "The butler forged the codicil before midnight.",
    },
  };
  return zipSync({
    "manifest.json": strToU8(JSON.stringify(manifest, null, 2)),
    "clues/letter.md": strToU8("Meet me in the conservatory at 11:45 PM."),
    "assets/cover.png": new Uint8Array([137, 80, 78, 71]),
  });
}

describe("Artifacts, zip bundles, and Creator Marketplace plugin", () => {
  it("inspects zips safely, rejects zip-slip paths, packs collections, diffs artifacts, and calculates revenue splits", async () => {
    const validZip = buildValidMysteryZip();
    const inspected = await inspectZipArchive(validZip);
    expect(inspected.issues).toEqual([]);
    expect(inspected.entries.map((e) => e.path)).toEqual([
      "assets/cover.png",
      "clues/letter.md",
      "manifest.json",
    ]);
    expect(inspected.extractedJsonFiles["manifest.json"]).toBeDefined();

    const slipZip = zipSync({
      "../escape.txt": strToU8("bad"),
      "safe.txt": strToU8("ok"),
    });
    const slipRes = await inspectZipArchive(slipZip);
    expect(slipRes.issues.some((i) => i.code === "ZIP_SLIP_PATH")).toBe(true);

    const packed = packFilesIntoZip([
      { path: "notes.txt", bytes: strToU8("hello") },
      { path: "data/config.json", bytes: strToU8('{"ok":true}') },
    ]);
    const packedInspect = await inspectZipArchive(packed);
    expect(packedInspect.entries).toHaveLength(2);

    const split = calculateRevenueSplit(1499, 1000);
    expect(split.grossCents).toBe(1499);
    expect(split.platformFeeCents).toBe(150);
    expect(split.creatorNetCents).toBe(1349);
    expect(split.platformFeePercent).toBe(10);
    expect(split.creatorPercent).toBe(90);

    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "ow-art-"));
    try {
      const localStore = new LocalFileArtifactStorageAdapter(tmpDir);
      const put = await localStore.putBlob({
        tenantId: "t1",
        documentId: "d1",
        artifactId: "a1",
        filename: "box.zip",
        mimeType: "application/zip",
        bytes: validZip,
      });
      const got = await localStore.getBlob(put.storageKey);
      expect(got?.bytes.byteLength).toBe(validZip.byteLength);
      await localStore.deleteBlob(put.storageKey);
      expect(await localStore.getBlob(put.storageKey)).toBeNull();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("runs the full Murder Mystery Box submission -> send-back -> fix -> approve -> Game Harness embed lifecycle", async () => {
    const backend = new InMemoryWorkflowAdapter();
    const artifactStorage = new InMemoryArtifactStorageAdapter();
    const codePlugin = createCreatorMarketplaceCodePlugin({
      fulfillment: {
        harnessName: "Diurnal Mystery Harness",
        baseEmbedUrl: "/api/open-workflow/harness",
      },
    });
    const engine = new WorkflowEngine(backend, undefined, {
      artifactStorage,
      validators: codePlugin.validators,
      fulfillmentAdapters: codePlugin.fulfillmentAdapters,
    });

    const seed = createCongressionalDemoSeed({
      tenantId: "mkt-tenant",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    await engine.seedWorkspace(seed);
    await engine.installPlugin({
      tenantId: "mkt-tenant",
      actorUid: "admin-chief-clerk",
      manifest: CREATOR_MARKETPLACE_PLUGIN,
    });
    await engine.upsertMember({
      tenantId: "mkt-tenant",
      actorUid: "admin-chief-clerk",
      member: {
        uid: "creator-alex",
        email: "alex@indie.games",
        displayName: "Alex Creator",
        roleId: "creator_submitter",
      },
    });

    const boxDoc = await engine.createDocument({
      tenantId: "mkt-tenant",
      actorUid: "creator-alex",
      title: "Midnight at Blackwood Manor",
      identifier: "BOX-101",
      templateId: MURDER_MYSTERY_BOX_TEMPLATE.id,
      workflowId: CREATOR_MARKETPLACE_WORKFLOW.id,
    });
    expect(boxDoc.submissionKind).toBe("archive");
    expect(boxDoc.commerce?.priceCents).toBe(1499);

    const brokenZip = zipSync({
      "readme.txt": strToU8("Forgot manifest.json!"),
      "payload.exe": new Uint8Array([77, 90]),
    });
    const badUpload = await engine.uploadArtifact({
      tenantId: "mkt-tenant",
      documentId: boxDoc.id,
      actorUid: "creator-alex",
      filename: "blackwood-manor.zip",
      bytes: brokenZip,
    });
    expect(badUpload.validation.valid).toBe(false);
    expect(badUpload.validation.issues.some((i) => i.code === "DISALLOWED_EXECUTABLE")).toBe(true);
    expect(badUpload.validation.issues.some((i) => i.code === "MISSING_MANIFEST_JSON")).toBe(true);

    await engine.submitDocument({
      tenantId: "mkt-tenant",
      documentId: boxDoc.id,
      actorUid: "creator-alex",
      note: "Initial upload",
    });

    const sentBack = await engine.recordDecision({
      tenantId: "mkt-tenant",
      documentId: boxDoc.id,
      actorUid: "admin-chief-clerk",
      decision: "rejected",
      note: "Please remove payload.exe and include manifest.json",
    });
    expect(sentBack.currentStageId).toBe("creator_submission");

    const goodZip = buildValidMysteryZip();
    const goodUpload = await engine.uploadArtifact({
      tenantId: "mkt-tenant",
      documentId: boxDoc.id,
      actorUid: "creator-alex",
      filename: "blackwood-manor.zip",
      bytes: goodZip,
    });
    expect(goodUpload.validation.valid).toBe(true);
    expect(goodUpload.validation.extractedManifest?.title).toBe("Midnight at Blackwood Manor");

    const diffs = computeArtifactDiffs(badUpload.document.artifacts ?? [], goodUpload.document.artifacts ?? []);
    expect(diffs.some((d) => d.path === "blackwood-manor.zip" && d.status === "modified")).toBe(true);

    const storedBytes = await engine.getArtifactBytes({
      tenantId: "mkt-tenant",
      documentId: boxDoc.id,
      artifactId: goodUpload.artifact.id,
    });
    expect(storedBytes?.bytes.byteLength).toBe(goodZip.byteLength);

    await engine.submitDocument({
      tenantId: "mkt-tenant",
      documentId: boxDoc.id,
      actorUid: "creator-alex",
      note: "Fixed manifest and removed executable",
    });
    await engine.recordDecision({
      tenantId: "mkt-tenant",
      documentId: boxDoc.id,
      actorUid: "admin-chief-clerk",
      decision: "approved",
      note: "Automated checks clean",
    });
    const approvedDoc = await engine.recordDecision({
      tenantId: "mkt-tenant",
      documentId: boxDoc.id,
      actorUid: "admin-chief-clerk",
      decision: "approved",
      note: "Playtest passed — great pacing!",
    });
    expect(approvedDoc.currentStageId).toBe("harness_embedded");

    const published = await engine.publishCleanDocument({
      tenantId: "mkt-tenant",
      documentId: boxDoc.id,
      actorUid: "admin-chief-clerk",
    });
    expect(published.document.fulfillment?.status).toBe("embedded");
    expect(published.release.fulfillment?.embedUrl).toContain("/api/open-workflow/harness/mkt-tenant/");
    expect(published.release.commerce?.platformFeeBps).toBe(1000);
  });

  it("renders ArtifactBundlePanel in OpenWorkflowStudio, uploads a .zip, and shows Creator Marketplace plugin widgets", async () => {
    const backend = new InMemoryWorkflowAdapter();
    const codePlugin = createCreatorMarketplaceCodePlugin();
    const engine = new WorkflowEngine(backend, undefined, {
      validators: codePlugin.validators,
      fulfillmentAdapters: codePlugin.fulfillmentAdapters,
    });
    const seed = createCongressionalDemoSeed({
      tenantId: "ui-mkt-test",
      adminEmail: "kyle.szklenski@gmail.com",
    });
    await engine.seedWorkspace(seed);
    await engine.installPlugin({
      tenantId: "ui-mkt-test",
      actorUid: "admin-chief-clerk",
      manifest: CREATOR_MARKETPLACE_PLUGIN,
    });
    const initialWs = await engine.getTenantWorkspace("ui-mkt-test");

    function Harness() {
      const [ws, setWs] = useState<TenantWorkspaceState>(initialWs);
      return (
        <OpenWorkflowStudio
          workspace={ws}
          currentUserUid="admin-chief-clerk"
          engine={engine}
          onWorkspaceChange={setWs}
          codePlugins={BUILTIN_REACT_CODE_PLUGINS}
        />
      );
    }

    render(<Harness />);

    expect(screen.getByTestId("artifact-bundle-panel")).toBeInTheDocument();
    expect(screen.getByTestId("creator-revenue-split-card")).toBeInTheDocument();

    const zipBytes = buildValidMysteryZip();
    const file = new File([new Uint8Array(zipBytes)], "mystery-box.zip", { type: "application/zip" });
    const fileInput = screen.getByTestId("artifact-file-input");
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText("mystery-box.zip")).toBeInTheDocument();
      expect(screen.getByText(/Inspect Zip \(3 files\)/)).toBeInTheDocument();
    });
  });
});
