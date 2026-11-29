import { unzipSync } from "fflate";
import type { DocumentSection } from "./types";

export interface ImportedTrackedAmendment {
  sectionId: string;
  authorName: string;
  createdAt?: string;
  rationale: string;
  originalBody: string;
  proposedBody: string;
}

export interface ImportedDocumentPayload {
  title: string;
  subtitle?: string;
  sections: DocumentSection[];
  trackedAmendments: ImportedTrackedAmendment[];
  warnings: string[];
}

export interface DocumentImporter {
  id: string;
  label: string;
  extensions: string[];
  mimeTypes: string[];
  import(bytes: Uint8Array, options?: { filename?: string }): Promise<ImportedDocumentPayload>;
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function getXmlAttribute(attrString: string, names: string[]): string | undefined {
  for (const name of names) {
    const regex = new RegExp(`${name}\\s*=\\s*["']([^"']*)["']`, "i");
    const match = attrString.match(regex);
    if (match?.[1] !== undefined) {
      return decodeXmlEntities(match[1]);
    }
  }
  return undefined;
}

function stripTagsCollectText(xml: string, includeDeleted: boolean, includeInserted: boolean): string {
  const tokenRegex = /<(\/?)([\w:]+)([^>]*)>|([^<]+)/g;
  let out = "";
  let skipDepth = 0;
  let insDepth = 0;
  let delDepth = 0;
  let inText = false;
  let inDelText = false;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(xml)) !== null) {
    const isClosing = match[1] === "/";
    const tagName = match[2] || "";
    const rawText = match[4];

    if (rawText !== undefined) {
      if (skipDepth > 0) continue;
      if (delDepth > 0 && !includeDeleted) continue;
      if (insDepth > 0 && !includeInserted) continue;
      if (inText || (inDelText && includeDeleted && delDepth > 0)) {
        out += decodeXmlEntities(rawText);
      }
      continue;
    }

    const selfClosing = match[3]?.trim().endsWith("/") ?? false;

    if (tagName === "w:pPr" || tagName === "w:rPr") {
      if (!selfClosing) {
        skipDepth += isClosing ? -1 : 1;
        if (skipDepth < 0) skipDepth = 0;
      }
      continue;
    }

    if (tagName === "w:ins") {
      if (!selfClosing) {
        insDepth += isClosing ? -1 : 1;
        if (insDepth < 0) insDepth = 0;
      }
      continue;
    }

    if (tagName === "w:del") {
      if (!selfClosing) {
        delDepth += isClosing ? -1 : 1;
        if (delDepth < 0) delDepth = 0;
      }
      continue;
    }

    if (tagName === "w:t") {
      inText = !selfClosing && !isClosing;
      continue;
    }

    if (tagName === "w:delText") {
      inDelText = !selfClosing && !isClosing;
      continue;
    }

    if (!isClosing && tagName === "w:tab") {
      if (skipDepth === 0 && (delDepth === 0 || includeDeleted) && (insDepth === 0 || includeInserted)) {
        out += "\t";
      }
      continue;
    }

    if (!isClosing && tagName === "w:br") {
      if (skipDepth === 0 && (delDepth === 0 || includeDeleted) && (insDepth === 0 || includeInserted)) {
        out += "\n";
      }
    }
  }

  return out;
}

interface ParsedParagraph {
  style: string;
  baseText: string;
  proposedText: string;
  hasTrackedChanges: boolean;
  authors: string[];
  dates: string[];
}

function parseDocxParagraph(paraXml: string): ParsedParagraph {
  const styleMatch = paraXml.match(/<w:pStyle\b[^>]*w:val\s*=\s*["']([^"']+)["']/i);
  const style = styleMatch?.[1] ?? "Normal";

  const authors: string[] = [];
  const dates: string[] = [];
  const revTagRegex = /<(?:w:ins|w:del)\b([^>]*)>/gi;
  let revMatch: RegExpExecArray | null;
  let hasTrackedChanges = false;
  while ((revMatch = revTagRegex.exec(paraXml)) !== null) {
    hasTrackedChanges = true;
    const attrs = revMatch[1] || "";
    const author = getXmlAttribute(attrs, ["w:author", "author"]);
    const date = getXmlAttribute(attrs, ["w:date", "date"]);
    if (author && !authors.includes(author)) authors.push(author);
    if (date && !dates.includes(date)) dates.push(date);
  }

  const baseText = stripTagsCollectText(paraXml, true, false);
  const proposedText = stripTagsCollectText(paraXml, false, true);

  return {
    style,
    baseText,
    proposedText,
    hasTrackedChanges,
    authors,
    dates,
  };
}

function isHeadingStyle(style: string): "title" | "section" | null {
  const lower = style.toLowerCase();
  if (lower === "title") return "title";
  if (
    lower === "heading1" ||
    lower === "heading2" ||
    lower === "heading3" ||
    lower === "heading 1" ||
    lower === "heading 2" ||
    lower === "heading 3" ||
    lower === "subtitle"
  ) {
    return lower === "subtitle" ? null : "section";
  }
  return null;
}

function titleFromFilename(filename?: string): string {
  if (!filename) return "Imported Document";
  const base = filename.replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "");
  return base.replace(/[-_]+/g, " ").trim() || "Imported Document";
}

function looksLikeSectionHeading(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 140) return false;
  return /^(?:Section|Article|Title|Chapter|Part|SEC\.?)\s+[A-Za-z0-9]+/i.test(trimmed);
}

export async function importDocxBytes(
  bytes: Uint8Array,
  options?: { filename?: string }
): Promise<ImportedDocumentPayload> {
  const files = unzipSync(bytes);
  const docEntry = files["word/document.xml"];
  if (!docEntry) {
    throw new Error("Invalid .docx archive: missing word/document.xml");
  }

  const xml = new TextDecoder().decode(docEntry);
  const paragraphMatches = xml.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>|<w:p\b[^>]*\/>/g) ?? [];
  const paragraphs = paragraphMatches.map(parseDocxParagraph);

  let title = titleFromFilename(options?.filename);
  let titleCaptured = false;
  let subtitle: string | undefined;
  const warnings: string[] = [];

  interface SectionAccumulator {
    id: string;
    heading: string;
    baseLines: string[];
    proposedLines: string[];
    hasTrackedChanges: boolean;
    authors: string[];
    dates: string[];
    order: number;
  }

  const accSections: SectionAccumulator[] = [];
  let current: SectionAccumulator | null = null;
  let skipMetadataBlock = false;

  const ensureCurrent = (heading = "Section 1. Main Provisions"): SectionAccumulator => {
    if (!current) {
      current = {
        id: `sec-imp-${accSections.length + 1}`,
        heading,
        baseLines: [],
        proposedLines: [],
        hasTrackedChanges: false,
        authors: [],
        dates: [],
        order: accSections.length + 1,
      };
      accSections.push(current);
    }
    return current;
  };

  for (const para of paragraphs) {
    const cleanLine = para.baseText.trim();
    const proposedLine = para.proposedText.trim();
    const styleKind = isHeadingStyle(para.style);

    if (para.style.toLowerCase() === "subtitle" && !subtitle && cleanLine) {
      subtitle = cleanLine;
      continue;
    }

    if (styleKind === "title" && !titleCaptured && cleanLine) {
      title = cleanLine.replace(/^[A-Z0-9.\s-]+:\s*/, (m) => {
        if (m.length <= 24) return "";
        return m;
      }) || cleanLine;
      titleCaptured = true;
      continue;
    }

    const treatAsHeading =
      styleKind === "section" ||
      (para.style === "Normal" && looksLikeSectionHeading(cleanLine) && accSections.length >= 0);

    if (treatAsHeading && cleanLine) {
      const lowerHeading = cleanLine.toLowerCase();
      if (
        lowerHeading === "document metadata" ||
        lowerHeading === "vote tallies" ||
        lowerHeading === "revision history"
      ) {
        skipMetadataBlock = true;
        current = null;
        continue;
      }
      skipMetadataBlock = false;
      current = {
        id: `sec-imp-${accSections.length + 1}`,
        heading: cleanLine,
        baseLines: [],
        proposedLines: [],
        hasTrackedChanges: false,
        authors: [],
        dates: [],
        order: accSections.length + 1,
      };
      accSections.push(current);
      continue;
    }

    if (skipMetadataBlock) {
      continue;
    }

    if (!cleanLine && !proposedLine) {
      continue;
    }

    if (!titleCaptured && accSections.length === 0 && cleanLine.startsWith("Document Type:")) {
      continue;
    }

    if (/^Counsel Redline\s*\(/i.test(cleanLine) && accSections.length > 0 && current?.hasTrackedChanges) {
      continue;
    }

    const target = ensureCurrent();
    if (cleanLine || para.hasTrackedChanges) {
      target.baseLines.push(para.baseText);
      target.proposedLines.push(para.proposedText);
    }
    if (para.hasTrackedChanges) {
      target.hasTrackedChanges = true;
      for (const a of para.authors) {
        if (!target.authors.includes(a)) target.authors.push(a);
      }
      for (const d of para.dates) {
        if (!target.dates.includes(d)) target.dates.push(d);
      }
    }
  }

  if (accSections.length === 0) {
    warnings.push("No structured headings detected; created a default body section.");
    accSections.push({
      id: "sec-imp-1",
      heading: "Section 1. Imported Text",
      baseLines: paragraphs.map((p) => p.baseText).filter((t) => t.trim().length > 0),
      proposedLines: paragraphs.map((p) => p.proposedText).filter((t) => t.trim().length > 0),
      hasTrackedChanges: paragraphs.some((p) => p.hasTrackedChanges),
      authors: Array.from(new Set(paragraphs.flatMap((p) => p.authors))),
      dates: Array.from(new Set(paragraphs.flatMap((p) => p.dates))),
      order: 1,
    });
  }

  const sections: DocumentSection[] = accSections.map((sec) => ({
    id: sec.id,
    heading: sec.heading,
    body: sec.baseLines.join("\n").trim(),
    order: sec.order,
    version: 1,
  }));

  const trackedAmendments: ImportedTrackedAmendment[] = [];
  for (const sec of accSections) {
    const originalBody = sec.baseLines.join("\n").trim();
    const proposedBody = sec.proposedLines.join("\n").trim();
    if (sec.hasTrackedChanges && originalBody !== proposedBody) {
      const authorName = sec.authors.join(", ") || "Word Reviewer";
      trackedAmendments.push({
        sectionId: sec.id,
        authorName,
        createdAt: sec.dates[0],
        rationale: `Imported Word Track Changes from ${authorName}`,
        originalBody,
        proposedBody,
      });
    }
  }

  return {
    title,
    subtitle,
    sections,
    trackedAmendments,
    warnings,
  };
}

export async function importMarkdownText(
  text: string,
  options?: { filename?: string }
): Promise<ImportedDocumentPayload> {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let title = titleFromFilename(options?.filename);
  let titleCaptured = false;
  const sections: DocumentSection[] = [];
  let currentHeading = "Section 1. Main Provisions";
  let buffer: string[] = [];

  const flush = () => {
    const body = buffer.join("\n").trim();
    if (body || sections.length === 0) {
      sections.push({
        id: `sec-imp-${sections.length + 1}`,
        heading: currentHeading,
        body,
        order: sections.length + 1,
        version: 1,
      });
    }
    buffer = [];
  };

  for (const line of lines) {
    const h1 = line.match(/^#\s+(.+)$/);
    if (h1 && !titleCaptured) {
      title = h1[1].trim();
      titleCaptured = true;
      continue;
    }
    const h2 = line.match(/^#{2,3}\s+(.+)$/);
    if (h2) {
      if (buffer.some((l) => l.trim().length > 0)) {
        flush();
      } else {
        buffer = [];
      }
      currentHeading = h2[1].trim();
      continue;
    }
    buffer.push(line);
  }
  flush();

  return {
    title,
    sections,
    trackedAmendments: [],
    warnings: [],
  };
}

export async function importPlainText(
  text: string,
  options?: { filename?: string }
): Promise<ImportedDocumentPayload> {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  const title = titleFromFilename(options?.filename);
  const paragraphs = normalized.split(/\n{2,}/);
  const sections: DocumentSection[] = [];
  let currentHeading = "Section 1. Imported Text";
  let currentChunks: string[] = [];

  for (const chunk of paragraphs) {
    const firstLine = chunk.split("\n")[0]?.trim() ?? "";
    if (looksLikeSectionHeading(firstLine) && chunk.split("\n").length <= 2 && firstLine.length < 90) {
      if (currentChunks.length > 0) {
        sections.push({
          id: `sec-imp-${sections.length + 1}`,
          heading: currentHeading,
          body: currentChunks.join("\n\n").trim(),
          order: sections.length + 1,
          version: 1,
        });
        currentChunks = [];
      }
      currentHeading = firstLine;
    } else {
      currentChunks.push(chunk);
    }
  }

  if (currentChunks.length > 0 || sections.length === 0) {
    sections.push({
      id: `sec-imp-${sections.length + 1}`,
      heading: currentHeading,
      body: currentChunks.join("\n\n").trim(),
      order: sections.length + 1,
      version: 1,
    });
  }

  return {
    title,
    sections,
    trackedAmendments: [],
    warnings: [],
  };
}

export class DocumentImporterRegistry {
  private readonly importers = new Map<string, DocumentImporter>();

  constructor(extraImporters?: DocumentImporter[]) {
    this.register({
      id: "docx",
      label: "Microsoft Word (.docx) with Track Changes",
      extensions: ["docx"],
      mimeTypes: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
      import: importDocxBytes,
    });
    this.register({
      id: "markdown",
      label: "Markdown (.md)",
      extensions: ["md", "markdown"],
      mimeTypes: ["text/markdown", "text/plain"],
      import: async (bytes, options) => importMarkdownText(new TextDecoder().decode(bytes), options),
    });
    this.register({
      id: "txt",
      label: "Plain Text (.txt)",
      extensions: ["txt"],
      mimeTypes: ["text/plain"],
      import: async (bytes, options) => importPlainText(new TextDecoder().decode(bytes), options),
    });
    for (const imp of extraImporters ?? []) {
      this.register(imp);
    }
  }

  register(importer: DocumentImporter): void {
    this.importers.set(importer.id, importer);
  }

  list(): DocumentImporter[] {
    return Array.from(this.importers.values());
  }

  getByExtension(extension: string): DocumentImporter | undefined {
    const norm = extension.replace(/^\./, "").toLowerCase();
    return this.list().find((imp) => imp.extensions.includes(norm));
  }

  async importFile(bytes: Uint8Array, filename: string): Promise<ImportedDocumentPayload> {
    const extMatch = filename.match(/\.([^.]+)$/);
    const ext = extMatch?.[1]?.toLowerCase() ?? "txt";
    const importer = this.getByExtension(ext);
    if (!importer) {
      throw new Error(`No registered importer for ".${ext}" files`);
    }
    return importer.import(bytes, { filename });
  }
}
