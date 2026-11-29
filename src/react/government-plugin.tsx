import React, { useState } from "react";
import { addBusinessHours } from "../core/workflow-diagnostics";
import {
  buildAmendmentTreeWithConflicts,
  createGovernmentLegislativeCodePlugin,
  exportFoiaPacketZip,
  extractAndValidateCitations,
  formatNumberedStatutoryLines,
  type AmendmentTreeNode,
} from "../plugins/government-legislative";
import { createCreatorMarketplaceReactPlugin } from "./marketplace-plugin";
import type { ReactCodePlugin } from "./PluginWidgetSlot";

function downloadZip(filename: string, mimeType: string, bytes: Uint8Array) {
  const blob = new Blob([new Uint8Array(bytes)], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function StatutoryLinesAndCitationsControl({
  sections,
}: {
  sections: Parameters<typeof formatNumberedStatutoryLines>[0];
}) {
  const [expanded, setExpanded] = useState(false);
  const numbered = formatNumberedStatutoryLines(sections);
  const citations = extractAndValidateCitations(sections);
  const brokenCount = citations.filter((c) => !c.valid).length;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div>
          <strong>Citations Detected:</strong> {citations.length} ·{" "}
          <span style={{ color: brokenCount > 0 ? "#b91c1c" : "#15803d", fontWeight: 700 }}>
            {brokenCount > 0 ? `${brokenCount} Unresolved Section Ref(s)` : "All Section References Valid"}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          style={{
            padding: "5px 10px",
            borderRadius: 6,
            border: "1px solid var(--ow-border, #cbd5e1)",
            background: "transparent",
            fontSize: 12,
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          {expanded ? "Hide Line-Numbered Bill View" : "Show Line-Numbered Bill View"}
        </button>
      </div>

      {citations.length > 0 ? (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {citations.map((c, idx) => (
            <span
              key={`${c.raw}-${idx}`}
              title={c.note}
              style={{
                padding: "2px 8px",
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 600,
                background: c.valid ? "#dcfce7" : "#fee2e2",
                color: c.valid ? "#166534" : "#991b1b",
              }}
            >
              {c.raw} ({c.kind})
            </span>
          ))}
        </div>
      ) : null}

      {expanded ? (
        <div
          data-testid="gov-line-numbered-view"
          style={{
            padding: 10,
            borderRadius: 8,
            border: "1px solid var(--ow-border, #e2e8f0)",
            fontFamily: "monospace",
            fontSize: 12,
            display: "flex",
            flexDirection: "column",
            gap: 8,
            maxHeight: 280,
            overflowY: "auto",
          }}
        >
          {numbered.map((sec) => (
            <div key={sec.sectionId}>
              <div style={{ fontWeight: 700, marginBottom: 4 }}>{sec.heading}</div>
              {sec.lines.map((line) => (
                <div key={line.lineNumber} style={{ display: "flex", gap: 12 }}>
                  <span style={{ minWidth: 32, opacity: 0.55, textAlign: "right" }}>
                    {line.lineNumber}
                  </span>
                  <span>{line.text}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function AmendmentNodeView({ node, depth = 0 }: { node: AmendmentTreeNode; depth?: number }) {
  return (
    <div style={{ marginLeft: depth * 16, padding: "6px 10px", borderLeft: "2px solid #0284c7", marginTop: 4 }}>
      <div style={{ fontSize: 12, fontWeight: 700 }}>
        {node.amendment.authorName} · {node.amendment.status.toUpperCase()}
        {node.conflictsWithIds.length > 0 ? (
          <span style={{ marginLeft: 8, color: "#b91c1c" }}>
            [CONFLICTS WITH {node.conflictsWithIds.length} SIBLING AMENDMENT]
          </span>
        ) : null}
      </div>
      <div style={{ fontSize: 12, opacity: 0.85 }}>{node.amendment.rationale}</div>
      {node.children.map((child) => (
        <AmendmentNodeView key={child.amendment.id} node={child} depth={depth + 1} />
      ))}
    </div>
  );
}

export function createGovernmentLegislativeReactPlugin(): ReactCodePlugin {
  const baseCode = createGovernmentLegislativeCodePlugin();
  return {
    ...baseCode,
    reactWidgets: [
      {
        id: "gov-layover-clock",
        slot: "document_header",
        title: "Statutory Sunshine & Layover Clock",
        render: ({ document, workflow }) => {
          if (!document || !workflow) {
            return <div style={{ fontSize: 12, opacity: 0.75 }}>Select a bill to inspect statutory clocks.</div>;
          }
          const stage = workflow.stages.find((s) => s.id === document.currentStageId);
          if (!stage?.slaConfig) {
            return (
              <div style={{ fontSize: 12, opacity: 0.8 }}>
                Stage <strong>{stage?.name ?? document.currentStageId}</strong> has no active layover timer.
              </div>
            );
          }
          const entered = document.stageEnteredAt || document.updatedAt;
          const dueIso = addBusinessHours(
            entered,
            stage.slaConfig.durationHours,
            Boolean(stage.slaConfig.businessDaysOnly)
          );
          return (
            <div style={{ fontSize: 12 }}>
              <strong>{stage.slaConfig.kind === "mandatory_layover" ? "Mandatory Public Layover" : "Statutory SLA"}:</strong>{" "}
              {stage.slaConfig.durationHours}h ({stage.slaConfig.businessDaysOnly ? "business hours" : "wall-clock"}) · Eligible at <code>{dueIso}</code>
            </div>
          );
        },
      },
      {
        id: "gov-line-citations",
        slot: "document_editor_toolbar",
        title: "Legislative Line Numbering & Statutory Citation Validator",
        render: ({ document }) => {
          if (!document) return null;
          return <StatutoryLinesAndCitationsControl sections={document.sections} />;
        },
      },
      {
        id: "gov-amendment-tree",
        slot: "document_footer",
        title: "Amendment Tree & Conflict Matrix",
        render: ({ document }) => {
          if (!document) return null;
          const tree = buildAmendmentTreeWithConflicts(document);
          if (tree.length === 0) {
            return <div style={{ fontSize: 12, opacity: 0.75 }}>No amendments or secondary amendments filed yet.</div>;
          }
          return (
            <div data-testid="gov-amendment-tree">
              {tree.map((node) => (
                <AmendmentNodeView key={node.amendment.id} node={node} />
              ))}
            </div>
          );
        },
      },
      {
        id: "gov-foia-panel",
        slot: "compliance_panel",
        title: "FOIA & Sunshine Act Open Records Packet",
        visibleToProfiles: ["admin", "counsel", "legislator", "basic"],
        render: ({ document, revisions }) => {
          if (!document) return null;
          return (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 12 }}>
              <span>
                Exports clean PDF/Markdown, SHA-256 chain proof, and an Exemption 5 privilege log without deliberative notes.
              </span>
              <button
                type="button"
                onClick={async () => {
                  const res = await exportFoiaPacketZip(document, revisions ?? [], {
                    includeVotes: true,
                    stripPrivileged: true,
                  });
                  downloadZip(res.filename, res.mimeType, res.bytes);
                }}
                style={{
                  padding: "6px 12px",
                  borderRadius: 8,
                  border: "none",
                  background: "#0369a1",
                  color: "#ffffff",
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Download FOIA Packet (.zip)
              </button>
            </div>
          );
        },
      },
    ],
  };
}

export const BUILTIN_REACT_CODE_PLUGINS: ReactCodePlugin[] = [
  createGovernmentLegislativeReactPlugin(),
  createCreatorMarketplaceReactPlugin(),
];
