import React, { useMemo, useState } from "react";
import type {
  TenantWorkspaceState,
  WorkflowDefinition,
  WorkflowDocument,
  WorkflowStage,
} from "../core/types";

export interface WorkspaceBoardViewProps {
  workspace: TenantWorkspaceState;
  activeWorkflow?: WorkflowDefinition;
  canBulkOperate: boolean;
  onSelectDocument: (documentId: string) => void;
  onBulkAction: (input: {
    documentIds: string[];
    action: "assign_workflow" | "archive";
    workflowId?: string;
  }) => Promise<void>;
  onRunMaintenance?: () => Promise<void>;
  onExportSiem?: (format: "jsonl" | "csv") => void;
}

type BoardMode = "kanban" | "table" | "calendar";

export function WorkspaceBoardView({
  workspace,
  activeWorkflow,
  canBulkOperate,
  onSelectDocument,
  onBulkAction,
  onRunMaintenance,
  onExportSiem,
}: WorkspaceBoardViewProps) {
  const [mode, setMode] = useState<BoardMode>("kanban");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkWorkflowId, setBulkWorkflowId] = useState<string>(
    activeWorkflow?.id ?? workspace.workflows[0]?.id ?? ""
  );

  const stageColumns = useMemo<WorkflowStage[]>(() => {
    const wf = activeWorkflow ?? workspace.workflows[0];
    if (!wf) return [];
    return [...wf.stages].sort((a, b) => a.order - b.order);
  }, [activeWorkflow, workspace.workflows]);

  const calendarItems = useMemo(() => {
    const rows: Array<{
      document: WorkflowDocument;
      kind: "SLA Deadline" | "Mandatory Layover" | "Open Vote";
      dueIso: string;
      stageName: string;
    }> = [];

    for (const doc of workspace.documents) {
      const wf = workspace.workflows.find((w) => w.id === doc.workflowId);
      const stage = wf?.stages.find((s) => s.id === doc.currentStageId);
      if (stage?.slaConfig && doc.stageEnteredAt) {
        const enteredMs = Date.parse(doc.stageEnteredAt);
        const dueIso = new Date(enteredMs + stage.slaConfig.durationHours * 3_600_000).toISOString();
        rows.push({
          document: doc,
          kind: stage.slaConfig.kind === "mandatory_layover" ? "Mandatory Layover" : "SLA Deadline",
          dueIso,
          stageName: stage.name,
        });
      }
      for (const vote of doc.votes) {
        if (vote.status === "open") {
          rows.push({
            document: doc,
            kind: "Open Vote",
            dueIso: vote.openedAt,
            stageName: vote.stageName,
          });
        }
      }
    }

    return rows.sort((a, b) => a.dueIso.localeCompare(b.dueIso));
  }, [workspace.documents, workspace.workflows]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const tabBtn = (active: boolean): React.CSSProperties => ({
    padding: "6px 12px",
    borderRadius: 8,
    border: active ? "none" : "1px solid var(--ow-border, #cbd5e1)",
    background: active ? "#0369a1" : "transparent",
    color: active ? "#ffffff" : "inherit",
    fontSize: 12,
    fontWeight: 700,
    cursor: "pointer",
  });

  return (
    <section
      data-testid="workspace-board-view"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 14,
        padding: 16,
        borderRadius: 12,
        border: "1px solid var(--ow-border, #cbd5e1)",
        background: "var(--ow-card-bg, #ffffff)",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>
            Operations Board &amp; Multi-View Registry ({workspace.documents.length} items)
          </h2>
          <div style={{ fontSize: 12, opacity: 0.78 }}>
            Switch between stage Kanban lanes, bulk-selectable Table view, and SLA/Vote Calendar.
          </div>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            data-testid="board-view-kanban"
            style={tabBtn(mode === "kanban")}
            onClick={() => setMode("kanban")}
          >
            Kanban Board
          </button>
          <button
            type="button"
            data-testid="board-view-table"
            style={tabBtn(mode === "table")}
            onClick={() => setMode("table")}
          >
            Table &amp; Bulk Actions
          </button>
          <button
            type="button"
            data-testid="board-view-calendar"
            style={tabBtn(mode === "calendar")}
            onClick={() => setMode("calendar")}
          >
            SLA &amp; Vote Calendar
          </button>
          {onRunMaintenance ? (
            <button
              type="button"
              data-testid="run-maintenance-btn"
              onClick={() => onRunMaintenance()}
              style={tabBtn(false)}
            >
              Run SLA &amp; Retention Tick
            </button>
          ) : null}
          {onExportSiem ? (
            <button
              type="button"
              data-testid="export-siem-btn"
              onClick={() => onExportSiem("jsonl")}
              style={tabBtn(false)}
            >
              Export SIEM JSONL
            </button>
          ) : null}
        </div>
      </div>

      {mode === "kanban" ? (
        <div
          data-testid="kanban-columns"
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
            gap: 12,
            alignItems: "start",
          }}
        >
          {stageColumns.map((stage) => {
            const laneDocs = workspace.documents.filter((d) => d.currentStageId === stage.id);
            return (
              <div
                key={stage.id}
                style={{
                  padding: 10,
                  borderRadius: 10,
                  border: "1px solid var(--ow-border, #e2e8f0)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, fontWeight: 800 }}>
                  <span>{stage.name}</span>
                  <span>{laneDocs.length}</span>
                </div>
                {laneDocs.length === 0 ? (
                  <div style={{ fontSize: 11, opacity: 0.6 }}>Empty lane</div>
                ) : (
                  laneDocs.map((doc) => (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => onSelectDocument(doc.id)}
                      style={{
                        textAlign: "left",
                        padding: 8,
                        borderRadius: 8,
                        border: "1px solid var(--ow-border, #cbd5e1)",
                        background: "transparent",
                        color: "inherit",
                        cursor: "pointer",
                      }}
                    >
                      <div style={{ fontSize: 11, fontWeight: 700, color: "#0284c7" }}>
                        {doc.identifier} · v{doc.versionNumber}
                      </div>
                      <div style={{ fontSize: 13, fontWeight: 700 }}>{doc.title}</div>
                      <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 4, fontSize: 10 }}>
                        <span>{doc.submissionKind ?? "document"}</span>
                        {(doc.artifacts?.length ?? 0) > 0 ? (
                          <span>· {doc.artifacts?.length} files</span>
                        ) : null}
                        {doc.legalHold?.active ? (
                          <span style={{ color: "#b91c1c", fontWeight: 700 }}>· HOLD</span>
                        ) : null}
                      </div>
                    </button>
                  ))
                )}
              </div>
            );
          })}
        </div>
      ) : null}

      {mode === "table" ? (
        <div data-testid="table-view-container" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {canBulkOperate && selectedIds.length > 0 ? (
            <div
              data-testid="bulk-action-bar"
              style={{
                padding: 10,
                borderRadius: 8,
                background: "rgba(2, 132, 199, 0.08)",
                border: "1px solid #0284c7",
                display: "flex",
                gap: 8,
                flexWrap: "wrap",
                alignItems: "center",
                fontSize: 12,
              }}
            >
              <strong>{selectedIds.length} selected</strong>
              <select
                aria-label="Bulk target workflow"
                value={bulkWorkflowId}
                onChange={(e) => setBulkWorkflowId(e.target.value)}
                style={{
                  padding: "4px 8px",
                  borderRadius: 6,
                  border: "1px solid var(--ow-border, #cbd5e1)",
                  background: "transparent",
                  color: "inherit",
                }}
              >
                {workspace.workflows.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                data-testid="bulk-assign-btn"
                onClick={async () => {
                  await onBulkAction({
                    documentIds: selectedIds,
                    action: "assign_workflow",
                    workflowId: bulkWorkflowId,
                  });
                  setSelectedIds([]);
                }}
                style={tabBtn(true)}
              >
                Bulk Assign Workflow
              </button>
              <button
                type="button"
                data-testid="bulk-archive-btn"
                onClick={async () => {
                  await onBulkAction({
                    documentIds: selectedIds,
                    action: "archive",
                  });
                  setSelectedIds([]);
                }}
                style={tabBtn(false)}
              >
                Bulk Archive
              </button>
            </div>
          ) : null}

          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid var(--ow-border, #e2e8f0)" }}>
                  <th style={{ padding: 6 }}>Select</th>
                  <th style={{ padding: 6 }}>ID</th>
                  <th style={{ padding: 6 }}>Title</th>
                  <th style={{ padding: 6 }}>Kind</th>
                  <th style={{ padding: 6 }}>Stage</th>
                  <th style={{ padding: 6 }}>Status</th>
                  <th style={{ padding: 6 }}>Links</th>
                  <th style={{ padding: 6 }}>Updated</th>
                </tr>
              </thead>
              <tbody>
                {workspace.documents.map((doc) => (
                  <tr key={doc.id} style={{ borderBottom: "1px solid var(--ow-border, #e2e8f0)" }}>
                    <td style={{ padding: 6 }}>
                      <input
                        type="checkbox"
                        aria-label={`Select ${doc.identifier}`}
                        checked={selectedIds.includes(doc.id)}
                        onChange={() => toggleSelect(doc.id)}
                      />
                    </td>
                    <td style={{ padding: 6 }}>
                      <button
                        type="button"
                        onClick={() => onSelectDocument(doc.id)}
                        style={{
                          background: "none",
                          border: "none",
                          padding: 0,
                          color: "#0284c7",
                          fontWeight: 700,
                          cursor: "pointer",
                        }}
                      >
                        {doc.identifier}
                      </button>
                    </td>
                    <td style={{ padding: 6 }}>{doc.title}</td>
                    <td style={{ padding: 6 }}>{doc.submissionKind ?? "document"}</td>
                    <td style={{ padding: 6 }}>{doc.currentStageId}</td>
                    <td style={{ padding: 6 }}>{doc.status}</td>
                    <td style={{ padding: 6 }}>{doc.links?.length ?? 0}</td>
                    <td style={{ padding: 6 }}>{doc.updatedAt.slice(0, 10)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {mode === "calendar" ? (
        <div data-testid="calendar-view-container" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {calendarItems.length === 0 ? (
            <div style={{ fontSize: 12, opacity: 0.72 }}>
              No scheduled SLA deadlines, mandatory layovers, or open votes across the workspace.
            </div>
          ) : (
            calendarItems.map((item, idx) => (
              <div
                key={`${item.document.id}-${idx}`}
                style={{
                  padding: 10,
                  borderRadius: 8,
                  border: "1px solid var(--ow-border, #e2e8f0)",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 8,
                  fontSize: 12,
                }}
              >
                <div>
                  <strong>{item.kind}</strong> · {item.document.identifier}: {item.document.title} (Stage: {item.stageName})
                </div>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <code>{item.dueIso.slice(0, 16).replace("T", " ")} UTC</code>
                  <button
                    type="button"
                    onClick={() => onSelectDocument(item.document.id)}
                    style={tabBtn(false)}
                  >
                    Open
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      ) : null}
    </section>
  );
}
