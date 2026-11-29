import React, { useMemo, useState } from "react";
import type { WorkflowDefinition, WorkflowDocument, WorkflowStage } from "../core/types";
import {
  simulateWorkflowDryRun,
  type DocumentDiagnosticReport,
} from "../core/workflow-diagnostics";

export interface WorkflowGraphCanvasProps {
  workflow: WorkflowDefinition;
  document?: WorkflowDocument;
  diagnostic?: DocumentDiagnosticReport;
  onSelectStage?: (stage: WorkflowStage) => void;
}

interface PositionedNode {
  stage: WorkflowStage;
  x: number;
  y: number;
  width: number;
  height: number;
  isBranch: boolean;
}

export function WorkflowGraphCanvas({
  workflow,
  document,
  diagnostic,
  onSelectStage,
}: WorkflowGraphCanvasProps) {
  const [selectedStageId, setSelectedStageId] = useState<string | null>(null);
  const [showDryRun, setShowDryRun] = useState(false);

  const sortedStages = useMemo(
    () => [...workflow.stages].sort((a, b) => a.order - b.order),
    [workflow.stages]
  );

  const dryRun = useMemo(() => simulateWorkflowDryRun(workflow), [workflow]);

  const branchStageSet = useMemo(() => {
    const set = new Set<string>();
    for (const s of sortedStages) {
      for (const b of s.parallelBranchStageIds ?? []) set.add(b);
    }
    for (const t of workflow.transitions) {
      for (const b of t.fanOutStageIds ?? []) set.add(b);
    }
    return set;
  }, [sortedStages, workflow.transitions]);

  const { nodes, width, height } = useMemo(() => {
    const nodeW = 166;
    const nodeH = 62;
    const colGap = 54;
    const padX = 24;
    const padY = 44;

    const mainStages = sortedStages.filter((s) => !branchStageSet.has(s.id));
    const joinOrderMap = new Map<string, number>();
    mainStages.forEach((s, idx) => {
      joinOrderMap.set(s.id, idx);
    });

    const branchByParentCol = new Map<number, WorkflowStage[]>();
    for (const stage of sortedStages) {
      if (!branchStageSet.has(stage.id)) continue;
      const owningJoin = sortedStages.find((s) =>
        (s.parallelBranchStageIds ?? []).includes(stage.id)
      );
      const joinCol = owningJoin ? joinOrderMap.get(owningJoin.id) ?? 1 : 1;
      const colIdx = Math.max(0, joinCol);
      const list = branchByParentCol.get(colIdx) ?? [];
      list.push(stage);
      branchByParentCol.set(colIdx, list);
    }

    const positioned: PositionedNode[] = [];
    const colIndexForStage = new Map<string, number>();
    let currentCol = 0;

    for (const ms of mainStages) {
      const incomingBranches = branchByParentCol.get(joinOrderMap.get(ms.id) ?? -1) ?? [];
      if (incomingBranches.length > 0) {
        incomingBranches.forEach((bs, bIdx) => {
          colIndexForStage.set(bs.id, currentCol);
          positioned.push({
            stage: bs,
            x: padX + currentCol * (nodeW + colGap),
            y: padY + bIdx * (nodeH + 26),
            width: nodeW,
            height: nodeH,
            isBranch: true,
          });
        });
        currentCol += 1;
      }

      colIndexForStage.set(ms.id, currentCol);
      positioned.push({
        stage: ms,
        x: padX + currentCol * (nodeW + colGap),
        y: padY,
        width: nodeW,
        height: nodeH,
        isBranch: false,
      });
      currentCol += 1;
    }

    const maxBranches = Math.max(
      1,
      ...Array.from(branchByParentCol.values()).map((l) => l.length)
    );
    const totalW = Math.max(520, padX * 2 + Math.max(1, currentCol) * (nodeW + colGap) - colGap);
    const totalH = padY * 2 + maxBranches * (nodeH + 26) + 52;

    return { nodes: positioned, width: totalW, height: totalH };
  }, [sortedStages, branchStageSet]);

  const nodeById = useMemo(
    () => new Map(nodes.map((n) => [n.stage.id, n])),
    [nodes]
  );

  const inspectedStage =
    sortedStages.find((s) => s.id === selectedStageId) ??
    sortedStages.find((s) => s.id === document?.currentStageId) ??
    sortedStages[0];

  const activeBranches = new Set(document?.activeBranchStageIds ?? []);
  const completedBranches = new Set(document?.completedBranchStageIds ?? []);

  return (
    <div
      data-testid="workflow-graph-canvas"
      style={{
        border: "1px solid var(--ow-border, #cbd5e1)",
        borderRadius: 12,
        padding: 14,
        display: "flex",
        flexDirection: "column",
        gap: 12,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 14, fontWeight: 800 }}>
            Visual Directed Graph · {workflow.name}
          </div>
          <div style={{ fontSize: 12, opacity: 0.75 }}>
            Supports parallel fan-out branches, conditional gates, rejection loops, and SLA clocks.
          </div>
        </div>
        <button
          type="button"
          onClick={() => setShowDryRun((v) => !v)}
          style={{
            padding: "6px 12px",
            borderRadius: 8,
            border: "1px solid #0284c7",
            background: showDryRun ? "#0284c7" : "transparent",
            color: showDryRun ? "#ffffff" : "#0284c7",
            fontSize: 12,
            fontWeight: 700,
            cursor: "pointer",
          }}
        >
          {showDryRun ? "Hide Dry-Run Simulator" : "Run Dry-Run Simulation"}
        </button>
      </div>

      {diagnostic ? (
        <div
          style={{
            padding: 10,
            borderRadius: 8,
            border: "1px solid var(--ow-border, #e2e8f0)",
            background:
              diagnostic.slaStatus === "overdue"
                ? "rgba(220, 38, 38, 0.08)"
                : "rgba(2, 132, 199, 0.06)",
            fontSize: 12,
          }}
        >
          <strong>Live Blocker Inspector:</strong> {diagnostic.summary}
        </div>
      ) : null}

      <div style={{ overflowX: "auto" }}>
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`Workflow graph for ${workflow.name}`}
          style={{ maxWidth: "100%", height: "auto", display: "block" }}
        >
          <defs>
            <marker
              id="ow-arrow"
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="4"
              orient="auto"
            >
              <path d="M0,0 L8,4 L0,8 Z" fill="#64748b" />
            </marker>
            <marker
              id="ow-arrow-reject"
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="4"
              orient="auto"
            >
              <path d="M0,0 L8,4 L0,8 Z" fill="#dc2626" />
            </marker>
          </defs>

          {workflow.transitions.map((tr) => {
            const fromNode = nodeById.get(tr.fromStageId);
            const toNode = nodeById.get(tr.toStageId);
            if (!fromNode || !toNode) return null;

            const isReject = tr.trigger === "reject" || tr.trigger === "vote_fail";
            const x1 = fromNode.x + fromNode.width;
            const y1 = fromNode.y + fromNode.height / 2;
            const x2 = toNode.x;
            const y2 = toNode.y + toNode.height / 2;

            if (isReject || toNode.x <= fromNode.x) {
              const startX = fromNode.x + fromNode.width / 2;
              const startY = fromNode.y + fromNode.height;
              const endX = toNode.x + toNode.width / 2;
              const endY = toNode.y + toNode.height;
              const curveY = Math.max(startY, endY) + 38;
              const midX = (startX + endX) / 2;
              return (
                <g key={tr.id}>
                  <path
                    d={`M ${startX} ${startY} Q ${midX} ${curveY} ${endX} ${endY}`}
                    fill="none"
                    stroke={isReject ? "#dc2626" : "#64748b"}
                    strokeWidth={1.75}
                    strokeDasharray={isReject ? "5 4" : undefined}
                    markerEnd={isReject ? "url(#ow-arrow-reject)" : "url(#ow-arrow)"}
                  />
                  <text
                    x={midX}
                    y={curveY - 6}
                    textAnchor="middle"
                    fontSize={10}
                    fill={isReject ? "#dc2626" : "#475569"}
                    fontWeight={600}
                  >
                    {tr.trigger}
                  </text>
                </g>
              );
            }

            if (tr.fanOutStageIds && tr.fanOutStageIds.length > 0) {
              return (
                <g key={tr.id}>
                  {tr.fanOutStageIds.map((branchId) => {
                    const branchNode = nodeById.get(branchId);
                    if (!branchNode) return null;
                    return (
                      <g key={`${tr.id}-${branchId}`}>
                        <path
                          d={`M ${x1} ${y1} C ${x1 + 24} ${y1}, ${branchNode.x - 24} ${branchNode.y + branchNode.height / 2}, ${branchNode.x} ${branchNode.y + branchNode.height / 2}`}
                          fill="none"
                          stroke="#0284c7"
                          strokeWidth={1.75}
                          strokeDasharray="4 3"
                          markerEnd="url(#ow-arrow)"
                        />
                        <path
                          d={`M ${branchNode.x + branchNode.width} ${branchNode.y + branchNode.height / 2} C ${branchNode.x + branchNode.width + 24} ${branchNode.y + branchNode.height / 2}, ${x2 - 24} ${y2}, ${x2} ${y2}`}
                          fill="none"
                          stroke="#0284c7"
                          strokeWidth={1.75}
                          markerEnd="url(#ow-arrow)"
                        />
                      </g>
                    );
                  })}
                </g>
              );
            }

            const midX = (x1 + x2) / 2;
            return (
              <g key={tr.id}>
                <path
                  d={`M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`}
                  fill="none"
                  stroke={tr.condition ? "#d97706" : "#64748b"}
                  strokeWidth={1.75}
                  markerEnd="url(#ow-arrow)"
                />
                {tr.condition ? (
                  <text
                    x={midX}
                    y={Math.min(y1, y2) - 6}
                    textAnchor="middle"
                    fontSize={9.5}
                    fill="#b45309"
                    fontWeight={700}
                  >
                    if {tr.condition.field.split(".").pop()} {tr.condition.operator} {String(tr.condition.value ?? "")}
                  </text>
                ) : null}
              </g>
            );
          })}

          {nodes.map((node) => {
            const isCurrent = document?.currentStageId === node.stage.id;
            const isActiveBranch = activeBranches.has(node.stage.id);
            const isDoneBranch = completedBranches.has(node.stage.id);
            const stroke =
              isCurrent || isActiveBranch
                ? "#0284c7"
                : isDoneBranch
                  ? "#16a34a"
                  : selectedStageId === node.stage.id
                    ? "#0f172a"
                    : "#94a3b8";
            const fill =
              isCurrent || isActiveBranch
                ? "#e0f2fe"
                : isDoneBranch
                  ? "#dcfce7"
                  : node.stage.kind === "terminal"
                    ? "#f1f5f9"
                    : "#ffffff";

            return (
              <g
                key={node.stage.id}
                style={{ cursor: "pointer" }}
                onClick={() => {
                  setSelectedStageId(node.stage.id);
                  onSelectStage?.(node.stage);
                }}
              >
                <rect
                  x={node.x}
                  y={node.y}
                  width={node.width}
                  height={node.height}
                  rx={10}
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={isCurrent || isActiveBranch ? 2.5 : 1.5}
                />
                <text x={node.x + 10} y={node.y + 18} fontSize={9.5} fontWeight={700} fill="#0369a1">
                  {node.isBranch ? "PARALLEL" : `STEP ${node.stage.order}`} · {node.stage.kind.toUpperCase()}
                </text>
                <text x={node.x + 10} y={node.y + 37} fontSize={12} fontWeight={700} fill="#0f172a">
                  {node.stage.name.length > 21 ? `${node.stage.name.slice(0, 20)}…` : node.stage.name}
                </text>
                <text x={node.x + 10} y={node.y + 52} fontSize={10} fill="#475569">
                  {node.stage.slaConfig
                    ? `${node.stage.slaConfig.kind === "mandatory_layover" ? "Layover" : "SLA"}: ${node.stage.slaConfig.durationHours}h`
                    : `Approvals: ${node.stage.requiredApprovals}`}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {inspectedStage ? (
        <div style={{ padding: 10, borderRadius: 8, border: "1px solid var(--ow-border, #e2e8f0)", fontSize: 12 }}>
          <strong>{inspectedStage.name}</strong> ({inspectedStage.kind}): {inspectedStage.description} ·
          Editable by: <code>{inspectedStage.editableByRoles.join(", ") || "none"}</code> ·
          Approvers: <code>{inspectedStage.approverRoles.join(", ") || "none"}</code>
          {inspectedStage.joinPolicy ? ` · Join policy: ${inspectedStage.joinPolicy}` : ""}
        </div>
      ) : null}

      {showDryRun ? (
        <div
          data-testid="workflow-dry-run-panel"
          style={{
            padding: 12,
            borderRadius: 10,
            border: "1px solid var(--ow-border, #cbd5e1)",
            display: "flex",
            flexDirection: "column",
            gap: 8,
            fontSize: 12,
          }}
        >
          <div style={{ fontWeight: 800 }}>
            Dry-Run Simulation:{" "}
            <span style={{ color: dryRun.valid ? "#15803d" : "#b91c1c" }}>
              {dryRun.valid ? "Valid Routing Graph" : "Graph Has Structural Errors"}
            </span>
          </div>
          {dryRun.issues.map((issue, idx) => (
            <div key={idx} style={{ color: issue.severity === "error" ? "#b91c1c" : "#b45309" }}>
              [{issue.severity.toUpperCase()}] {issue.message}
            </div>
          ))}
          {dryRun.simulatedPaths.map((p, idx) => (
            <div key={idx} style={{ padding: 8, borderRadius: 8, border: "1px solid var(--ow-border, #e2e8f0)" }}>
              <strong>{p.name}:</strong> {p.visitedStageIds.join(" -> ")}
              {p.notes.length > 0 ? <div style={{ opacity: 0.78, marginTop: 3 }}>{p.notes.join(" ")}</div> : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
