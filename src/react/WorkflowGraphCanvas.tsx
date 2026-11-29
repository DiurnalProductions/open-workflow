import React, { useMemo, useState } from "react";
import type {
  RoleDefinition,
  WorkflowDefinition,
  WorkflowDocument,
  WorkflowStage,
  WorkflowTransition,
} from "../core/types";
import {
  simulateWorkflowDryRun,
  type DocumentDiagnosticReport,
} from "../core/workflow-diagnostics";

export interface WorkflowGraphCanvasProps {
  workflow: WorkflowDefinition;
  document?: WorkflowDocument;
  diagnostic?: DocumentDiagnosticReport;
  onSelectStage?: (stage: WorkflowStage) => void;
  editable?: boolean;
  roles?: RoleDefinition[];
  onChangeWorkflow?: (next: WorkflowDefinition) => void;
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
  editable = false,
  roles = [],
  onChangeWorkflow,
}: WorkflowGraphCanvasProps) {
  const [selectedStageId, setSelectedStageId] = useState<string | null>(null);
  const [showDryRun, setShowDryRun] = useState(false);

  const patchStage = (stageId: string, updater: (prev: WorkflowStage) => WorkflowStage) => {
    if (!onChangeWorkflow) return;
    onChangeWorkflow({
      ...workflow,
      version: workflow.version + 1,
      stages: workflow.stages.map((s) => (s.id === stageId ? updater(s) : s)),
      updatedAt: new Date().toISOString(),
    });
  };

  const patchTransition = (
    transitionId: string,
    updater: (prev: WorkflowTransition) => WorkflowTransition
  ) => {
    if (!onChangeWorkflow) return;
    onChangeWorkflow({
      ...workflow,
      version: workflow.version + 1,
      transitions: workflow.transitions.map((t) => (t.id === transitionId ? updater(t) : t)),
      updatedAt: new Date().toISOString(),
    });
  };

  const removeTransition = (transitionId: string) => {
    if (!onChangeWorkflow) return;
    onChangeWorkflow({
      ...workflow,
      version: workflow.version + 1,
      transitions: workflow.transitions.filter((t) => t.id !== transitionId),
      updatedAt: new Date().toISOString(),
    });
  };

  const addTransitionFromStage = (fromStageId: string) => {
    if (!onChangeWorkflow || sortedStages.length === 0) return;
    const fallbackTarget =
      sortedStages.find((s) => s.id !== fromStageId)?.id ?? sortedStages[0].id;
    const nextEdge: WorkflowTransition = {
      id: `tr-${Date.now().toString(36)}`,
      label: "Route Forward",
      fromStageId,
      toStageId: fallbackTarget,
      trigger: "approve",
      allowedRoles: ["*"],
      autoExecute: true,
    };
    onChangeWorkflow({
      ...workflow,
      version: workflow.version + 1,
      transitions: [...workflow.transitions, nextEdge],
      updatedAt: new Date().toISOString(),
    });
  };

  const removeStage = (stageId: string) => {
    if (!onChangeWorkflow || workflow.stages.length <= 1) return;
    const remainingStages = workflow.stages.filter((s) => s.id !== stageId);
    const remainingTransitions = workflow.transitions
      .filter((t) => t.fromStageId !== stageId && t.toStageId !== stageId)
      .map((t) =>
        t.fanOutStageIds
          ? { ...t, fanOutStageIds: t.fanOutStageIds.filter((id) => id !== stageId) }
          : t
      );
    onChangeWorkflow({
      ...workflow,
      version: workflow.version + 1,
      stages: remainingStages.map((s) =>
        s.parallelBranchStageIds
          ? { ...s, parallelBranchStageIds: s.parallelBranchStageIds.filter((id) => id !== stageId) }
          : s
      ),
      transitions: remainingTransitions,
      updatedAt: new Date().toISOString(),
    });
    setSelectedStageId(remainingStages[0]?.id ?? null);
  };

  const toggleStageRole = (
    stage: WorkflowStage,
    field: "editableByRoles" | "redlineByRoles" | "approverRoles",
    roleId: string
  ) => {
    const current = stage[field];
    const next = current.includes(roleId)
      ? current.filter((r) => r !== roleId)
      : [...current, roleId];
    patchStage(stage.id, (prev) => ({ ...prev, [field]: next }));
  };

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
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {editable && onChangeWorkflow ? (
            <button
              type="button"
              onClick={() => {
                const newId = `stage-${Date.now().toString(36)}`;
                const nextOrder = workflow.stages.length + 1;
                const newStage: WorkflowStage = {
                  id: newId,
                  name: `Stage ${nextOrder}`,
                  description: "Added visually on workflow canvas",
                  order: nextOrder,
                  kind: "review",
                  editableByRoles: ["chief_clerk_admin"],
                  redlineByRoles: ["chief_clerk_admin", "legislative_counsel"],
                  approverRoles: ["chief_clerk_admin", "committee_chair"],
                  voterRoles: [],
                  requiredApprovals: 1,
                };
                onChangeWorkflow({
                  ...workflow,
                  version: workflow.version + 1,
                  stages: [...workflow.stages, newStage],
                  updatedAt: new Date().toISOString(),
                });
                setSelectedStageId(newId);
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
              + Add Stage Node
            </button>
          ) : null}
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
                data-testid={`workflow-node-${node.stage.id}`}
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
        editable && onChangeWorkflow ? (
          <div
            data-testid="workflow-node-editor"
            style={{
              padding: 12,
              borderRadius: 10,
              border: "1px solid #0284c7",
              display: "flex",
              flexDirection: "column",
              gap: 10,
              fontSize: 12,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <strong>
                Visual Stage Editor: {inspectedStage.name} (<code>{inspectedStage.id}</code>)
              </strong>
              <button
                type="button"
                disabled={workflow.stages.length <= 1}
                onClick={() => removeStage(inspectedStage.id)}
                style={{
                  padding: "4px 10px",
                  borderRadius: 6,
                  border: "1px solid #b91c1c",
                  background: "transparent",
                  color: "#b91c1c",
                  fontSize: 11,
                  fontWeight: 600,
                  cursor: workflow.stages.length <= 1 ? "not-allowed" : "pointer",
                  opacity: workflow.stages.length <= 1 ? 0.45 : 1,
                }}
              >
                Remove Stage
              </button>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 8 }}>
              <label style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                <span style={{ fontWeight: 600 }}>Stage Name</span>
                <input
                  type="text"
                  aria-label="Stage name"
                  value={inspectedStage.name}
                  onChange={(e) =>
                    patchStage(inspectedStage.id, (prev) => ({ ...prev, name: e.target.value }))
                  }
                  style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid var(--ow-border, #cbd5e1)", background: "transparent", color: "inherit" }}
                />
              </label>

              <label style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                <span style={{ fontWeight: 600 }}>Stage Kind</span>
                <select
                  aria-label="Stage kind"
                  value={inspectedStage.kind}
                  onChange={(e) =>
                    patchStage(inspectedStage.id, (prev) => ({
                      ...prev,
                      kind: e.target.value as WorkflowStage["kind"],
                    }))
                  }
                  style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid var(--ow-border, #cbd5e1)", background: "transparent", color: "inherit" }}
                >
                  <option value="draft">Draft</option>
                  <option value="review">Review / Redline</option>
                  <option value="approval">Approval Gate</option>
                  <option value="parallel_join">Parallel Join Gate</option>
                  <option value="vote">Vote</option>
                  <option value="publish">Publish</option>
                  <option value="terminal">Terminal</option>
                </select>
              </label>

              <label style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                <span style={{ fontWeight: 600 }}>Required Approvals</span>
                <input
                  type="number"
                  min={0}
                  max={50}
                  aria-label="Required approvals"
                  value={inspectedStage.requiredApprovals}
                  onChange={(e) =>
                    patchStage(inspectedStage.id, (prev) => ({
                      ...prev,
                      requiredApprovals: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid var(--ow-border, #cbd5e1)", background: "transparent", color: "inherit" }}
                />
              </label>

              <label style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                <span style={{ fontWeight: 600 }}>SLA / Layover Mode</span>
                <select
                  aria-label="SLA clock mode"
                  value={inspectedStage.slaConfig?.kind ?? "none"}
                  onChange={(e) => {
                    const mode = e.target.value;
                    patchStage(inspectedStage.id, (prev) => ({
                      ...prev,
                      slaConfig:
                        mode === "none"
                          ? undefined
                          : {
                              durationHours: prev.slaConfig?.durationHours ?? 48,
                              businessDaysOnly: prev.slaConfig?.businessDaysOnly ?? false,
                              kind: mode as "sla_deadline" | "mandatory_layover",
                            },
                    }));
                  }}
                  style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid var(--ow-border, #cbd5e1)", background: "transparent", color: "inherit" }}
                >
                  <option value="none">No Clock</option>
                  <option value="mandatory_layover">Mandatory Public Layover</option>
                  <option value="sla_deadline">SLA Deadline</option>
                </select>
              </label>

              {inspectedStage.slaConfig ? (
                <label style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <span style={{ fontWeight: 600 }}>Clock Hours</span>
                  <input
                    type="number"
                    min={1}
                    max={720}
                    aria-label="Clock duration hours"
                    value={inspectedStage.slaConfig.durationHours}
                    onChange={(e) =>
                      patchStage(inspectedStage.id, (prev) => ({
                        ...prev,
                        slaConfig: prev.slaConfig
                          ? {
                              ...prev.slaConfig,
                              durationHours: Math.max(1, Number(e.target.value) || 1),
                            }
                          : undefined,
                      }))
                    }
                    style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid var(--ow-border, #cbd5e1)", background: "transparent", color: "inherit" }}
                  />
                </label>
              ) : null}

              {inspectedStage.kind === "parallel_join" ? (
                <label style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <span style={{ fontWeight: 600 }}>Parallel Join Policy</span>
                  <select
                    aria-label="Parallel join policy"
                    value={inspectedStage.joinPolicy ?? "all"}
                    onChange={(e) =>
                      patchStage(inspectedStage.id, (prev) => ({
                        ...prev,
                        joinPolicy: e.target.value as "all" | "any" | "quorum",
                      }))
                    }
                    style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid var(--ow-border, #cbd5e1)", background: "transparent", color: "inherit" }}
                  >
                    <option value="all">All Parallel Branches</option>
                    <option value="any">Any Single Branch</option>
                    <option value="quorum">Quorum of Branches</option>
                  </select>
                </label>
              ) : null}
            </div>

            {roles.length > 0 ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ fontWeight: 700 }}>Role Permissions on this Stage</div>
                {(["approverRoles", "editableByRoles", "redlineByRoles"] as const).map((field) => (
                  <div key={field} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    <span style={{ minWidth: 110, fontWeight: 600, opacity: 0.8 }}>{field}:</span>
                    {roles.map((r) => {
                      const active = inspectedStage[field].includes(r.id);
                      return (
                        <label key={r.id} style={{ display: "flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
                          <input
                            type="checkbox"
                            checked={active}
                            onChange={() => toggleStageRole(inspectedStage, field, r.id)}
                          />
                          <span>{r.name}</span>
                        </label>
                      );
                    })}
                  </div>
                ))}
              </div>
            ) : null}

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontWeight: 700 }}>Outgoing Transitions from {inspectedStage.name}</span>
                <button
                  type="button"
                  onClick={() => addTransitionFromStage(inspectedStage.id)}
                  style={{
                    padding: "3px 8px",
                    borderRadius: 6,
                    border: "1px solid var(--ow-border, #cbd5e1)",
                    background: "transparent",
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  + Add Outgoing Edge
                </button>
              </div>
              {workflow.transitions
                .filter((t) => t.fromStageId === inspectedStage.id)
                .map((tr) => (
                  <div
                    key={tr.id}
                    style={{
                      display: "flex",
                      gap: 6,
                      flexWrap: "wrap",
                      alignItems: "center",
                      padding: 6,
                      borderRadius: 8,
                      border: "1px solid var(--ow-border, #e2e8f0)",
                    }}
                  >
                    <input
                      type="text"
                      aria-label={`Edge label ${tr.id}`}
                      value={tr.label}
                      onChange={(e) =>
                        patchTransition(tr.id, (prev) => ({ ...prev, label: e.target.value }))
                      }
                      style={{ flex: "1 1 150px", padding: "4px 6px", borderRadius: 6, border: "1px solid var(--ow-border, #cbd5e1)", background: "transparent", color: "inherit", fontSize: 12 }}
                    />
                    <select
                      aria-label={`Edge trigger ${tr.id}`}
                      value={tr.trigger}
                      onChange={(e) =>
                        patchTransition(tr.id, (prev) => ({
                          ...prev,
                          trigger: e.target.value as WorkflowTransition["trigger"],
                        }))
                      }
                      style={{ padding: "4px 6px", borderRadius: 6, border: "1px solid var(--ow-border, #cbd5e1)", background: "transparent", color: "inherit", fontSize: 12 }}
                    >
                      <option value="submit">submit</option>
                      <option value="approve">approve</option>
                      <option value="reject">reject</option>
                      <option value="vote_pass">vote_pass</option>
                      <option value="vote_fail">vote_fail</option>
                      <option value="manual">manual</option>
                    </select>
                    <span>&rarr;</span>
                    <select
                      aria-label={`Edge target ${tr.id}`}
                      value={tr.toStageId}
                      onChange={(e) =>
                        patchTransition(tr.id, (prev) => ({ ...prev, toStageId: e.target.value }))
                      }
                      style={{ padding: "4px 6px", borderRadius: 6, border: "1px solid var(--ow-border, #cbd5e1)", background: "transparent", color: "inherit", fontSize: 12 }}
                    >
                      {sortedStages.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => removeTransition(tr.id)}
                      style={{
                        padding: "3px 8px",
                        borderRadius: 6,
                        border: "1px solid #b91c1c",
                        background: "transparent",
                        color: "#b91c1c",
                        fontSize: 11,
                        cursor: "pointer",
                      }}
                    >
                      Remove
                    </button>
                  </div>
                ))}
            </div>
          </div>
        ) : (
          <div style={{ padding: 10, borderRadius: 8, border: "1px solid var(--ow-border, #e2e8f0)", fontSize: 12 }}>
            <strong>{inspectedStage.name}</strong> ({inspectedStage.kind}): {inspectedStage.description} ·
            Editable by: <code>{inspectedStage.editableByRoles.join(", ") || "none"}</code> ·
            Approvers: <code>{inspectedStage.approverRoles.join(", ") || "none"}</code>
            {inspectedStage.joinPolicy ? ` · Join policy: ${inspectedStage.joinPolicy}` : ""}
          </div>
        )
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
