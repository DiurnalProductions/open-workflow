import { describe, expect, it } from "vitest";
import { defaultExporterRegistry } from "../src/core/exporters";
import { createCongressionalDemoSeed } from "../src/presets/congressional-demo";

describe("DocumentExporterRegistry", () => {
  const seed = createCongressionalDemoSeed({
    tenantId: "exp-test",
    adminEmail: "kyle.szklenski@gmail.com",
  });
  const doc = seed.documents[0];
  const revs = seed.revisionsByDocument[doc.id];

  it("exports valid PDF binary bytes", async () => {
    const res = await defaultExporterRegistry.exportDocument("pdf", doc, revs, {
      mode: "clean",
      includeHistory: true,
      includeVotes: true,
      includeMetadata: true,
    });
    expect(res.filename).toMatch(/\.pdf$/);
    expect(new TextDecoder().decode(res.bytes.slice(0, 5))).toBe("%PDF-");
    expect(res.bytes.byteLength).toBeGreaterThan(500);
  });

  it("exports valid Word .docx ZIP archive bytes in both clean and redlined modes", async () => {
    const clean = await defaultExporterRegistry.exportDocument("docx", doc, revs, {
      mode: "clean",
      includeHistory: true,
      includeVotes: true,
      includeMetadata: true,
    });
    const redlined = await defaultExporterRegistry.exportDocument("docx", doc, revs, {
      mode: "redlined",
      includeHistory: true,
      includeVotes: true,
      includeMetadata: true,
    });
    expect(clean.bytes[0]).toBe(0x50);
    expect(clean.bytes[1]).toBe(0x4b);
    expect(redlined.bytes[0]).toBe(0x50);
    expect(redlined.bytes[1]).toBe(0x4b);
    expect(redlined.filename).toContain("redlined");
  });

  it("exports Markdown, Plain Text, HTML, and JSON with redline diffs when requested", async () => {
    const md = await defaultExporterRegistry.exportDocument("md", doc, revs, {
      mode: "redlined",
      includeHistory: true,
      includeVotes: false,
      includeMetadata: true,
    });
    const txt = await defaultExporterRegistry.exportDocument("txt", doc, revs, {
      mode: "clean",
      includeHistory: true,
      includeVotes: false,
      includeMetadata: false,
    });
    const html = await defaultExporterRegistry.exportDocument("html", doc, revs, {
      mode: "redlined",
      includeHistory: true,
      includeVotes: true,
      includeMetadata: true,
    });
    const json = await defaultExporterRegistry.exportDocument("json", doc, revs, {
      mode: "clean",
      includeHistory: true,
      includeVotes: true,
      includeMetadata: true,
    });

    expect(md.text).toContain("<ins>");
    expect(txt.text).toContain("H.R. 4021");
    expect(html.text).toContain("<ins");
    expect(JSON.parse(json.text!).document.amendments).toEqual([]);
  });
});
