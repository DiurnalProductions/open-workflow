import { strToU8, zipSync } from "fflate";
import {
  DeletedTextRun,
  Document,
  HeadingLevel,
  InsertedTextRun,
  Packer,
  Paragraph,
  TextRun,
  type ParagraphChild,
} from "docx";
import { PDFDocument, StandardFonts, degrees, rgb } from "pdf-lib";
import { verifyRevisionChain } from "./audit-ledger";
import { computeWordDiff } from "./diff";
import type {
  DeclarativeExporterDefinition,
  DocumentRevision,
  ExportFormat,
  ExportOptions,
  ExportResult,
  ProposedAmendment,
  PublicRelease,
  VoteSession,
  WorkflowDocument,
} from "./types";

export interface DocumentExporter {
  format: ExportFormat;
  label: string;
  mimeType: string;
  extension: string;
  export(
    doc: WorkflowDocument,
    revisions: DocumentRevision[],
    options: ExportOptions
  ): Promise<ExportResult>;
}

function sanitizeFilename(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "document";
}

function formatVoteSummary(vote: VoteSession): string {
  const yea = vote.ballots.filter((b) => b.choice === "yea").length;
  const nay = vote.ballots.filter((b) => b.choice === "nay").length;
  const abstain = vote.ballots.filter((b) => b.choice === "abstain").length;
  return `${vote.stageName} — "${vote.question}" [${vote.status.toUpperCase()}]: ${yea} Yea, ${nay} Nay, ${abstain} Abstain`;
}

function getPendingAmendmentsForSection(
  doc: WorkflowDocument,
  sectionId: string
): ProposedAmendment[] {
  return doc.amendments.filter((a) => a.sectionId === sectionId && a.status === "pending");
}

function renderRedlinedPlainText(original: string, proposed: string): string {
  const chunks = computeWordDiff(original, proposed);
  return chunks
    .map((c) => {
      if (c.op === "equal") return c.text;
      if (c.op === "remove") return `[-${c.text.trim()}-] `;
      return `{+${c.text.trim()}+} `;
    })
    .join("");
}

function wrapLines(text: string, maxChars: number): string[] {
  const paragraphs = text.split("\n");
  const lines: string[] = [];
  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push("");
      continue;
    }
    const words = para.split(/\s+/);
    let current = "";
    for (const word of words) {
      if (!current) {
        current = word;
      } else if (current.length + 1 + word.length <= maxChars) {
        current += " " + word;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function sanitizePdfText(value: string): string {
  return value.replace(/[^\x20-\x7E\n]/g, " ");
}

export async function exportToPdf(
  doc: WorkflowDocument,
  revisions: DocumentRevision[],
  options: ExportOptions
): Promise<ExportResult> {
  const pdf = await PDFDocument.create();
  const fontRegular = await pdf.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);

  let page = pdf.addPage([612, 792]);
  let y = 744;
  const margin = 52;
  const lineHeight = 15;

  const ensureSpace = (needed: number) => {
    if (y - needed < 56) {
      page = pdf.addPage([612, 792]);
      y = 744;
    }
  };

  const drawHeading = (text: string, size: number) => {
    const wrapped = wrapLines(sanitizePdfText(text), size >= 16 ? 56 : 74);
    for (const line of wrapped) {
      ensureSpace(size + 8);
      page.drawText(line, {
        x: margin,
        y,
        size,
        font: fontBold,
        color: rgb(0.08, 0.14, 0.24),
      });
      y -= size + 6;
    }
  };

  const drawBody = (text: string, size = 10.5, color = rgb(0.15, 0.18, 0.22)) => {
    const wrapped = wrapLines(sanitizePdfText(text), 86);
    for (const line of wrapped) {
      ensureSpace(lineHeight);
      if (line) {
        page.drawText(line, { x: margin, y, size, font: fontRegular, color });
      }
      y -= lineHeight;
    }
  };

  drawHeading(`${doc.identifier}: ${doc.title}`, 17);
  if (doc.subtitle) {
    drawBody(doc.subtitle, 11, rgb(0.32, 0.36, 0.42));
  }
  drawBody(
    `Type: ${doc.documentType} | Version: v${doc.versionNumber} | Status: ${doc.status.toUpperCase()} | Mode: ${options.mode.toUpperCase()}`,
    9.5,
    rgb(0.35, 0.4, 0.48)
  );
  y -= 8;

  if (options.includeMetadata && Object.keys(doc.metadata).length > 0) {
    drawHeading("Metadata", 12);
    for (const [key, val] of Object.entries(doc.metadata)) {
      drawBody(`${key}: ${String(val)}`);
    }
    y -= 6;
  }

  for (const section of [...doc.sections].sort((a, b) => a.order - b.order)) {
    drawHeading(section.heading, 12.5);
    const pending = options.mode === "redlined" ? getPendingAmendmentsForSection(doc, section.id) : [];
    if (pending.length > 0) {
      drawBody(renderRedlinedPlainText(section.body, pending[pending.length - 1].proposedBody));
      for (const amd of pending) {
        drawBody(
          `[Pending Redline by ${amd.authorName}: ${amd.rationale}]`,
          9.5,
          rgb(0.65, 0.2, 0.15)
        );
      }
    } else {
      drawBody(section.body);
    }
    y -= 6;
  }

  if (options.includeVotes && doc.votes.length > 0) {
    drawHeading("Vote Records", 12.5);
    for (const vote of doc.votes) {
      drawBody(formatVoteSummary(vote));
    }
    y -= 6;
  }

  if (options.includeHistory && revisions.length > 0) {
    drawHeading("Revision History", 12.5);
    for (const rev of revisions) {
      drawBody(
        `v${rev.versionNumber} | ${rev.timestamp.slice(0, 10)} | ${rev.stageName} | ${rev.actorName} (${rev.actorRole}): ${rev.summary}`,
        9.5
      );
    }
  }

  if (options.watermarkText && options.watermarkText.trim()) {
    const wmText = sanitizePdfText(options.watermarkText.trim()).slice(0, 72);
    for (const p of pdf.getPages()) {
      const dims = p.getSize();
      p.drawText(wmText, {
        x: Math.max(40, dims.width * 0.14),
        y: dims.height * 0.42,
        size: 28,
        font: fontBold,
        color: rgb(0.55, 0.58, 0.65),
        opacity: 0.14,
        rotate: degrees(35),
      });
    }
  }

  const bytes = await pdf.save();
  return {
    filename: `${sanitizeFilename(doc.identifier)}-${options.mode}-v${doc.versionNumber}.pdf`,
    mimeType: "application/pdf",
    bytes,
  };
}

export async function exportToDocx(
  doc: WorkflowDocument,
  revisions: DocumentRevision[],
  options: ExportOptions
): Promise<ExportResult> {
  const children: Paragraph[] = [
    new Paragraph({
      text: `${doc.identifier}: ${doc.title}`,
      heading: HeadingLevel.TITLE,
    }),
  ];

  if (doc.subtitle) {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: doc.subtitle, italics: true })],
      })
    );
  }

  children.push(
    new Paragraph({
      children: [
        new TextRun({
          text: `Document Type: ${doc.documentType} | Version: v${doc.versionNumber} | Status: ${doc.status.toUpperCase()}`,
          size: 20,
          color: "475569",
        }),
      ],
    })
  );

  if (options.includeMetadata && Object.keys(doc.metadata).length > 0) {
    children.push(new Paragraph({ text: "Document Metadata", heading: HeadingLevel.HEADING_2 }));
    for (const [k, v] of Object.entries(doc.metadata)) {
      children.push(
        new Paragraph({
          children: [
            new TextRun({ text: `${k}: `, bold: true }),
            new TextRun({ text: String(v) }),
          ],
        })
      );
    }
  }

  let nextRevisionId = 1;

  for (const section of [...doc.sections].sort((a, b) => a.order - b.order)) {
    children.push(new Paragraph({ text: section.heading, heading: HeadingLevel.HEADING_2 }));
    const pending = options.mode === "redlined" ? getPendingAmendmentsForSection(doc, section.id) : [];

    if (pending.length > 0) {
      const latest = pending[pending.length - 1];
      const chunks = computeWordDiff(section.body, latest.proposedBody);
      const runs: ParagraphChild[] = chunks.map((chunk) => {
        if (chunk.op === "remove") {
          const revId = nextRevisionId++;
          return new DeletedTextRun({
            id: revId,
            author: latest.authorName,
            date: latest.createdAt,
            text: chunk.text,
            strike: true,
            color: "B91C1C",
          });
        }
        if (chunk.op === "add") {
          const revId = nextRevisionId++;
          return new InsertedTextRun({
            id: revId,
            author: latest.authorName,
            date: latest.createdAt,
            text: chunk.text,
            underline: {},
            bold: true,
            color: "15803D",
          });
        }
        return new TextRun({ text: chunk.text });
      });
      children.push(new Paragraph({ children: runs }));
      for (const amd of pending) {
        children.push(
          new Paragraph({
            children: [
              new TextRun({
                text: `Counsel Redline (${amd.authorName}): ${amd.rationale}`,
                italics: true,
                size: 18,
                color: "991B1B",
              }),
            ],
          })
        );
      }
    } else {
      for (const line of section.body.split("\n")) {
        children.push(new Paragraph({ text: line }));
      }
    }
  }

  if (options.includeVotes && doc.votes.length > 0) {
    children.push(new Paragraph({ text: "Vote Tallies", heading: HeadingLevel.HEADING_2 }));
    for (const vote of doc.votes) {
      children.push(new Paragraph({ text: formatVoteSummary(vote) }));
    }
  }

  if (options.includeHistory && revisions.length > 0) {
    children.push(new Paragraph({ text: "Revision History", heading: HeadingLevel.HEADING_2 }));
    for (const rev of revisions) {
      children.push(
        new Paragraph({
          text: `v${rev.versionNumber} (${rev.timestamp}) — ${rev.stageName} — ${rev.actorName} (${rev.actorRole}): ${rev.summary}`,
        })
      );
    }
  }

  const wordDoc = new Document({
    sections: [{ children }],
  });

  const buffer = await Packer.toBuffer(wordDoc);
  return {
    filename: `${sanitizeFilename(doc.identifier)}-${options.mode}-v${doc.versionNumber}.docx`,
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    bytes: new Uint8Array(buffer),
  };
}

export async function exportToMarkdown(
  doc: WorkflowDocument,
  revisions: DocumentRevision[],
  options: ExportOptions
): Promise<ExportResult> {
  const lines: string[] = [
    `# ${doc.identifier}: ${doc.title}`,
    "",
  ];
  if (doc.subtitle) {
    lines.push(`_${doc.subtitle}_`, "");
  }
  lines.push(
    `- **Type:** ${doc.documentType}`,
    `- **Version:** v${doc.versionNumber}`,
    `- **Status:** ${doc.status}`,
    ""
  );

  if (options.includeMetadata && Object.keys(doc.metadata).length > 0) {
    lines.push("## Metadata", "");
    for (const [k, v] of Object.entries(doc.metadata)) {
      lines.push(`- **${k}:** ${String(v)}`);
    }
    lines.push("");
  }

  for (const section of [...doc.sections].sort((a, b) => a.order - b.order)) {
    lines.push(`## ${section.heading}`, "");
    const pending = options.mode === "redlined" ? getPendingAmendmentsForSection(doc, section.id) : [];
    if (pending.length > 0) {
      const latest = pending[pending.length - 1];
      const chunks = computeWordDiff(section.body, latest.proposedBody);
      lines.push(
        chunks
          .map((c) => {
            if (c.op === "remove") return `~~${c.text.trim()}~~ `;
            if (c.op === "add") return `<ins>${c.text.trim()}</ins> `;
            return c.text;
          })
          .join(""),
        ""
      );
    } else {
      lines.push(section.body, "");
    }
  }

  if (options.includeVotes && doc.votes.length > 0) {
    lines.push("## Vote Records", "");
    for (const vote of doc.votes) {
      lines.push(`- ${formatVoteSummary(vote)}`);
    }
    lines.push("");
  }

  if (options.includeHistory && revisions.length > 0) {
    lines.push("## History", "");
    for (const rev of revisions) {
      lines.push(
        `- **v${rev.versionNumber}** (${rev.timestamp}) · ${rev.stageName} · ${rev.actorName} (${rev.actorRole}): ${rev.summary}`
      );
    }
    lines.push("");
  }

  const text = lines.join("\n");
  return {
    filename: `${sanitizeFilename(doc.identifier)}-${options.mode}-v${doc.versionNumber}.md`,
    mimeType: "text/markdown; charset=utf-8",
    bytes: new TextEncoder().encode(text),
    text,
  };
}

export async function exportToPlainText(
  doc: WorkflowDocument,
  revisions: DocumentRevision[],
  options: ExportOptions
): Promise<ExportResult> {
  const lines: string[] = [
    `${doc.identifier}: ${doc.title}`,
    "=".repeat(64),
  ];
  if (doc.subtitle) lines.push(doc.subtitle);
  lines.push(`Type: ${doc.documentType} | Version: v${doc.versionNumber} | Status: ${doc.status}`, "");

  if (options.includeMetadata && Object.keys(doc.metadata).length > 0) {
    lines.push("METADATA", "--------");
    for (const [k, v] of Object.entries(doc.metadata)) {
      lines.push(`${k}: ${String(v)}`);
    }
    lines.push("");
  }

  for (const section of [...doc.sections].sort((a, b) => a.order - b.order)) {
    lines.push(section.heading, "-".repeat(section.heading.length));
    const pending = options.mode === "redlined" ? getPendingAmendmentsForSection(doc, section.id) : [];
    if (pending.length > 0) {
      lines.push(renderRedlinedPlainText(section.body, pending[pending.length - 1].proposedBody), "");
    } else {
      lines.push(section.body, "");
    }
  }

  if (options.includeVotes && doc.votes.length > 0) {
    lines.push("VOTE RECORDS", "------------");
    for (const vote of doc.votes) {
      lines.push(formatVoteSummary(vote));
    }
    lines.push("");
  }

  if (options.includeHistory && revisions.length > 0) {
    lines.push("REVISION HISTORY", "----------------");
    for (const rev of revisions) {
      lines.push(
        `v${rev.versionNumber} | ${rev.timestamp} | ${rev.stageName} | ${rev.actorName} (${rev.actorRole}): ${rev.summary}`
      );
    }
    lines.push("");
  }

  const text = lines.join("\n");
  return {
    filename: `${sanitizeFilename(doc.identifier)}-${options.mode}-v${doc.versionNumber}.txt`,
    mimeType: "text/plain; charset=utf-8",
    bytes: new TextEncoder().encode(text),
    text,
  };
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function exportToHtml(
  doc: WorkflowDocument,
  revisions: DocumentRevision[],
  options: ExportOptions
): Promise<ExportResult> {
  const sectionHtml = [...doc.sections]
    .sort((a, b) => a.order - b.order)
    .map((section) => {
      const pending = options.mode === "redlined" ? getPendingAmendmentsForSection(doc, section.id) : [];
      const bodyHtml =
        pending.length > 0
          ? computeWordDiff(section.body, pending[pending.length - 1].proposedBody)
              .map((c) => {
                if (c.op === "remove") return `<del style="color:#b91c1c;background:#fee2e2;">${escapeHtml(c.text)}</del>`;
                if (c.op === "add") return `<ins style="color:#15803d;background:#dcfce7;text-decoration:underline;">${escapeHtml(c.text)}</ins>`;
                return escapeHtml(c.text);
              })
              .join("")
          : escapeHtml(section.body).replace(/\n/g, "<br/>");
      return `<section><h2>${escapeHtml(section.heading)}</h2><p>${bodyHtml}</p></section>`;
    })
    .join("\n");

  const historyHtml =
    options.includeHistory && revisions.length > 0
      ? `<section><h2>Revision History</h2><ul>${revisions
          .map(
            (r) =>
              `<li><strong>v${r.versionNumber}</strong> (${escapeHtml(r.timestamp)}) &mdash; ${escapeHtml(r.stageName)} &mdash; ${escapeHtml(r.actorName)}: ${escapeHtml(r.summary)}</li>`
          )
          .join("")}</ul></section>`
      : "";

  const votesHtml =
    options.includeVotes && doc.votes.length > 0
      ? `<section><h2>Vote Records</h2><ul>${doc.votes
          .map((v) => `<li>${escapeHtml(formatVoteSummary(v))}</li>`)
          .join("")}</ul></section>`
      : "";

  const text = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(doc.identifier)}: ${escapeHtml(doc.title)}</title>
<style>body{font-family:Georgia,serif;max-width:820px;margin:40px auto;padding:0 20px;line-height:1.6;color:#0f172a}h1{margin-bottom:4px}h2{margin-top:28px;border-bottom:1px solid #cbd5e1;padding-bottom:4px}</style>
</head>
<body>
<h1>${escapeHtml(doc.identifier)}: ${escapeHtml(doc.title)}</h1>
${doc.subtitle ? `<p><em>${escapeHtml(doc.subtitle)}</em></p>` : ""}
<p><small>Type: ${escapeHtml(doc.documentType)} | Version: v${doc.versionNumber} | Status: ${escapeHtml(doc.status)}</small></p>
${sectionHtml}
${votesHtml}
${historyHtml}
</body>
</html>`;

  return {
    filename: `${sanitizeFilename(doc.identifier)}-${options.mode}-v${doc.versionNumber}.html`,
    mimeType: "text/html; charset=utf-8",
    bytes: new TextEncoder().encode(text),
    text,
  };
}

export async function exportToJson(
  doc: WorkflowDocument,
  revisions: DocumentRevision[],
  options: ExportOptions
): Promise<ExportResult> {
  const payload = {
    document:
      options.mode === "clean"
        ? { ...doc, amendments: [], comments: doc.comments.filter((c) => c.visibility === "public") }
        : doc,
    revisions: options.includeHistory ? revisions : [],
    exportedAt: new Date().toISOString(),
  };
  const text = JSON.stringify(payload, null, 2);
  return {
    filename: `${sanitizeFilename(doc.identifier)}-${options.mode}-v${doc.versionNumber}.json`,
    mimeType: "application/json; charset=utf-8",
    bytes: new TextEncoder().encode(text),
    text,
  };
}

export async function exportWithDeclarativeTemplate(
  def: DeclarativeExporterDefinition,
  doc: WorkflowDocument,
  revisions: DocumentRevision[],
  options: ExportOptions
): Promise<ExportResult> {
  const sortedSections = [...doc.sections].sort((a, b) => a.order - b.order);
  const sectionsText = sortedSections
    .map((s) => `${s.heading}\n${s.body}`)
    .join("\n\n");
  const sectionsXml = sortedSections
    .map(
      (s, idx) =>
        `<section id="${escapeHtml(s.id)}"><num>${idx + 1}</num><heading>${escapeHtml(s.heading)}</heading><content><p>${escapeHtml(s.body)}</p></content></section>`
    )
    .join("\n");
  const historyText = options.includeHistory
    ? revisions
        .map(
          (r) =>
            `v${r.versionNumber} (${r.timestamp}) ${r.stageName} - ${r.actorName}: ${r.summary}`
        )
        .join("\n")
    : "";
  const votesText = options.includeVotes
    ? doc.votes.map((v) => formatVoteSummary(v)).join("\n")
    : "";

  const text = def.template
    .replaceAll("{{identifier}}", doc.identifier)
    .replaceAll("{{title}}", doc.title)
    .replaceAll("{{subtitle}}", doc.subtitle ?? "")
    .replaceAll("{{documentType}}", doc.documentType)
    .replaceAll("{{status}}", doc.status)
    .replaceAll("{{version}}", String(doc.versionNumber))
    .replaceAll("{{sections}}", sectionsText)
    .replaceAll("{{sectionsXml}}", sectionsXml)
    .replaceAll("{{history}}", historyText)
    .replaceAll("{{votes}}", votesText)
    .replaceAll("{{metadataJson}}", JSON.stringify(doc.metadata, null, 2));

  const cleanExt = def.extension.replace(/^\.+/, "");
  return {
    filename: `${sanitizeFilename(doc.identifier)}-${options.mode}-v${doc.versionNumber}.${cleanExt}`,
    mimeType: def.mimeType,
    bytes: new TextEncoder().encode(text),
    text,
  };
}

export interface CompliancePacketOptions {
  stripPrivileged?: boolean;
  includeVotes?: boolean;
  packetTitle?: string;
  certificationNotice?: string;
}

export async function exportCompliancePacketZip(
  doc: WorkflowDocument,
  revisions: DocumentRevision[],
  options: CompliancePacketOptions = {}
): Promise<ExportResult> {
  const stripPrivileged = options.stripPrivileged !== false;
  const includeVotes = options.includeVotes !== false;
  const sortedRevisions = [...revisions].sort((a, b) => a.versionNumber - b.versionNumber);

  const visibleRevisions = stripPrivileged
    ? sortedRevisions.filter((r) => r.publicVisible)
    : sortedRevisions;

  const visibleComments = stripPrivileged
    ? doc.comments.filter((c) => c.visibility === "public")
    : doc.comments;

  const excludedPrivilegedRevisions = sortedRevisions.filter((r) => !r.publicVisible);
  const excludedPrivilegedComments = doc.comments.filter((c) => c.visibility !== "public");

  const [pdfResult, mdResult, chainReport] = await Promise.all([
    exportToPdf(doc, visibleRevisions, {
      mode: "clean",
      includeHistory: true,
      includeVotes,
      includeMetadata: true,
    }),
    exportToMarkdown(doc, visibleRevisions, {
      mode: "clean",
      includeHistory: true,
      includeVotes,
      includeMetadata: true,
    }),
    verifyRevisionChain(sortedRevisions),
  ]);

  const files: Record<string, Uint8Array> = {
    "clean-document.pdf": pdfResult.bytes,
    "clean-document.md": mdResult.bytes,
    "audit-ledger.json": strToU8(
      JSON.stringify(
        {
          packetTitle: options.packetTitle || `${doc.identifier} Certified Compliance Packet`,
          generatedAt: new Date().toISOString(),
          documentId: doc.id,
          identifier: doc.identifier,
          title: doc.title,
          versionNumber: doc.versionNumber,
          status: doc.status,
          legalHold: doc.legalHold ?? null,
          stripPrivileged,
          excludedPrivilegedCount: {
            revisions: excludedPrivilegedRevisions.length,
            comments: excludedPrivilegedComments.length,
          },
          comments: visibleComments,
          revisions: visibleRevisions.map((r) => ({
            versionNumber: r.versionNumber,
            stageName: r.stageName,
            actionType: r.actionType,
            summary: r.summary,
            actorName: r.actorName,
            actorRole: r.actorRole,
            timestamp: r.timestamp,
            prevHash: r.prevHash ?? null,
            entryHash: r.entryHash ?? null,
            signature: r.signature ?? null,
          })),
        },
        null,
        2
      )
    ),
    "chain-verification.json": strToU8(
      JSON.stringify(
        {
          ...chainReport,
          certificationNotice:
            options.certificationNotice ||
            "SHA-256 tamper-evident ledger verified by Open Workflow.",
        },
        null,
        2
      )
    ),
  };

  if (includeVotes) {
    files["votes.json"] = strToU8(
      JSON.stringify(
        doc.votes.filter((v) => !stripPrivileged || v.publicVisible),
        null,
        2
      )
    );
  }

  const zipBytes = zipSync(files);
  return {
    filename: `${sanitizeFilename(doc.identifier)}-compliance-packet-v${doc.versionNumber}.zip`,
    mimeType: "application/zip",
    bytes: zipBytes,
  };
}

export function createDeclarativeExporter(def: DeclarativeExporterDefinition): DocumentExporter {
  return {
    format: def.formatId,
    label: def.label,
    mimeType: def.mimeType,
    extension: def.extension,
    export: (doc, revisions, options) => exportWithDeclarativeTemplate(def, doc, revisions, options),
  };
}

export class DocumentExporterRegistry {
  private readonly exporters = new Map<ExportFormat, DocumentExporter>();

  constructor() {
    this.register({
      format: "pdf",
      label: "PDF Document (.pdf)",
      mimeType: "application/pdf",
      extension: "pdf",
      export: exportToPdf,
    });
    this.register({
      format: "docx",
      label: "Word Document (.docx)",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      extension: "docx",
      export: exportToDocx,
    });
    this.register({
      format: "md",
      label: "Markdown (.md)",
      mimeType: "text/markdown",
      extension: "md",
      export: exportToMarkdown,
    });
    this.register({
      format: "txt",
      label: "Plain Text (.txt)",
      mimeType: "text/plain",
      extension: "txt",
      export: exportToPlainText,
    });
    this.register({
      format: "html",
      label: "Printable HTML (.html)",
      mimeType: "text/html",
      extension: "html",
      export: exportToHtml,
    });
    this.register({
      format: "json",
      label: "Portable Archive (.json)",
      mimeType: "application/json",
      extension: "json",
      export: exportToJson,
    });
    this.register({
      format: "compliance_packet_zip",
      label: "Compliance Packet (.zip)",
      mimeType: "application/zip",
      extension: "zip",
      export: (doc, revisions, options) =>
        exportCompliancePacketZip(doc, revisions, {
          stripPrivileged: options.mode === "clean",
          includeVotes: options.includeVotes,
        }),
    });
  }

  register(exporter: DocumentExporter): void {
    this.exporters.set(exporter.format, exporter);
  }

  listFormats(): DocumentExporter[] {
    return Array.from(this.exporters.values());
  }

  async exportDocument(
    format: ExportFormat,
    doc: WorkflowDocument,
    revisions: DocumentRevision[],
    options: ExportOptions
  ): Promise<ExportResult> {
    const exporter = this.exporters.get(format);
    if (!exporter) {
      throw new Error(`Unsupported export format: "${format}"`);
    }
    return exporter.export(doc, revisions, options);
  }

  async exportPublicRelease(
    format: ExportFormat,
    release: PublicRelease,
    options: Omit<ExportOptions, "mode"> = {
      includeHistory: true,
      includeVotes: true,
      includeMetadata: true,
    }
  ): Promise<ExportResult> {
    const syntheticDoc: WorkflowDocument = {
      id: release.documentId,
      tenantId: release.tenantId,
      identifier: release.identifier,
      title: release.title,
      subtitle: release.subtitle,
      documentType: release.documentType,
      workflowId: "public",
      currentStageId: release.stageName,
      status: "completed",
      versionNumber: release.publishedVersion,
      sections: release.cleanSections,
      metadata: release.metadata,
      amendments: [],
      comments: [],
      approvals: [],
      votes: [
        ...(release.activeVote ? [release.activeVote] : []),
        ...release.closedVotes,
      ],
      publicRelease: {
        published: true,
        publishedVersion: release.publishedVersion,
        publishedAt: release.publishedAt,
        publishedByUid: release.publishedByUid,
        publishedByName: release.publishedByName,
      },
      createdByUid: release.publishedByUid,
      createdByName: release.publishedByName,
      createdAt: release.publishedAt,
      updatedAt: release.publishedAt,
    };

    const syntheticRevisions: DocumentRevision[] = release.publicHistory.map((h, i) => ({
      id: `pub-rev-${i}`,
      documentId: release.documentId,
      versionNumber: h.versionNumber,
      stageId: h.stageName,
      stageName: h.stageName,
      actorUid: "public",
      actorName: h.actorName,
      actorRole: h.actorRole,
      actionType: h.actionType,
      summary: h.summary,
      publicVisible: true,
      timestamp: h.timestamp,
      snapshot: {
        title: release.title,
        subtitle: release.subtitle,
        sections: release.cleanSections,
        metadata: release.metadata,
      },
      diffs: [],
    }));

    return this.exportDocument(format, syntheticDoc, syntheticRevisions, {
      ...options,
      mode: "clean",
    });
  }
}

export const defaultExporterRegistry = new DocumentExporterRegistry();
