import type {
  RoleDefinition,
  TenantMember,
  WorkflowDefinition,
  WorkflowDocument,
  WorkflowStage,
} from "./types";

export interface DocumentBlocker {
  code:
    | "awaiting_approvals"
    | "parallel_branches_pending"
    | "mandatory_layover"
    | "sla_overdue"
    | "open_vote"
    | "legal_hold"
    | "pending_redlines";
  severity: "info" | "warning" | "blocking";
  stageId: string;
  stageName: string;
  message: string;
  dueAt?: string;
  remainingHours?: number;
}

export interface ActiveBranchStatus {
  id: string;
  name: string;
  completed: boolean;
  approvalsCount: number;
  requiredApprovals: number;
}

export interface DocumentDiagnosticReport {
  documentId: string;
  currentStageId: string;
  currentStageName: string;
  activeBranchStages: ActiveBranchStatus[];
  slaStatus: "none" | "ok" | "warning" | "overdue" | "layover_active";
  blockers: DocumentBlocker[];
  nextEligibleRoles: string[];
  summary: string;
}

export interface WorkflowDryRunIssue {
  severity: "error" | "warning";
  message: string;
  stageId?: string;
}

export interface WorkflowSimulatedPath {
  name: string;
  visitedStageIds: string[];
  outcomeStageId: string;
  notes: string[];
}

export interface WorkflowDryRunReport {
  valid: boolean;
  issues: WorkflowDryRunIssue[];
  simulatedPaths: WorkflowSimulatedPath[];
}

export function addBusinessHours(
  startIso: string,
  hours: number,
  businessDaysOnly = false
): string {
  const startMs = Date.parse(startIso);
  if (Number.isNaN(startMs)) return startIso;
  if (!businessDaysOnly) {
    return new Date(startMs + hours * 3600_000).toISOString();
  }
  let remainingMinutes = Math.max(0, Math.round(hours * 60));
  const cursor = new Date(startMs);
  while (remainingMinutes > 0) {
    cursor.setUTCMinutes(cursor.getUTCMinutes() + 30);
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) {
      remainingMinutes -= 30;
    }
  }
  return cursor.toISOString();
}

export function inspectDocumentBlockers(
  doc: WorkflowDocument,
  workflow: WorkflowDefinition,
  members: TenantMember[],
  roles: RoleDefinition[],
  nowIso: string = new Date().toISOString()
): DocumentDiagnosticReport {
  const currentStage =
    workflow.stages.find((s) => s.id === doc.currentStageId) ?? workflow.stages[0];

  if (!currentStage) {
    return {
      documentId: doc.id,
      currentStageId: doc.currentStageId,
      currentStageName: doc.currentStageId,
      activeBranchStages: [],
      slaStatus: "none",
      blockers: [],
      nextEligibleRoles: [],
      summary: "No matching workflow stage found.",
    };
  }

  const blockers: DocumentBlocker[] = [];
  const nextEligibleRolesSet = new Set<string>();
  const nowMs = Date.parse(nowIso);

  if (doc.legalHold?.active) {
    blockers.push({
      code: "legal_hold",
      severity: "blocking",
      stageId: currentStage.id,
      stageName: currentStage.name,
      message: `Legal Hold active (${doc.legalHold.reason}) set by ${doc.legalHold.setByName}. Direct edits and unpublishing are locked.`,
    });
  }

  const pendingAmendments = doc.amendments.filter((a) => a.status === "pending");
  if (pendingAmendments.length > 0) {
    blockers.push({
      code: "pending_redlines",
      severity: "warning",
      stageId: currentStage.id,
      stageName: currentStage.name,
      message: `${pendingAmendments.length} pending redline amendment(s) await resolution.`,
    });
  }

  const openVotes = doc.votes.filter((v) => v.status === "open" && v.stageId === currentStage.id);
  for (const vote of openVotes) {
    blockers.push({
      code: "open_vote",
      severity: "blocking",
      stageId: currentStage.id,
      stageName: currentStage.name,
      message: `Roll-call vote is open ("${vote.question}") with ${vote.ballots.length}/${vote.eligibleVoterCount} ballots cast.`,
    });
    for (const r of currentStage.voterRoles) nextEligibleRolesSet.add(r);
  }

  const branchStatuses: ActiveBranchStatus[] = [];
  const trackedBranchIds = Array.from(
    new Set([...(doc.activeBranchStageIds ?? []), ...(doc.completedBranchStageIds ?? [])])
  );

  for (const branchId of trackedBranchIds) {
    const branchStage = workflow.stages.find((s) => s.id === branchId);
    if (!branchStage) continue;
    const completed = (doc.completedBranchStageIds ?? []).includes(branchId);
    const branchApprovals = doc.approvals.filter(
      (a) => a.stageId === branchId && a.decision === "approved"
    ).length;
    const required = Math.max(1, branchStage.requiredApprovals);
    branchStatuses.push({
      id: branchStage.id,
      name: branchStage.name,
      completed,
      approvalsCount: branchApprovals,
      requiredApprovals: required,
    });
    if (!completed) {
      for (const r of branchStage.approverRoles) nextEligibleRolesSet.add(r);
      blockers.push({
        code: "parallel_branches_pending",
        severity: "blocking",
        stageId: branchStage.id,
        stageName: branchStage.name,
        message: `Parallel review branch "${branchStage.name}" requires ${branchApprovals}/${required} approval(s).`,
      });
    }
  }

  let slaStatus: DocumentDiagnosticReport["slaStatus"] = "none";

  const evaluateStageClock = (stage: WorkflowStage, enteredIso: string | undefined) => {
    if (!stage.slaConfig || !enteredIso) return;
    const dueIso = addBusinessHours(
      enteredIso,
      stage.slaConfig.durationHours,
      Boolean(stage.slaConfig.businessDaysOnly)
    );
    const dueMs = Date.parse(dueIso);
    const remainingHours = Math.round(((dueMs - nowMs) / 3600_000) * 10) / 10;

    if (stage.slaConfig.kind === "mandatory_layover") {
      if (remainingHours > 0) {
        slaStatus = "layover_active";
        blockers.push({
          code: "mandatory_layover",
          severity: "blocking",
          stageId: stage.id,
          stageName: stage.name,
          message: `Mandatory public notice / layover in "${stage.name}": ${remainingHours}h remaining until ${dueIso}.`,
          dueAt: dueIso,
          remainingHours,
        });
      } else if (slaStatus === "none") {
        slaStatus = "ok";
      }
      return;
    }

    if (remainingHours <= 0) {
      slaStatus = "overdue";
      blockers.push({
        code: "sla_overdue",
        severity: "warning",
        stageId: stage.id,
        stageName: stage.name,
        message: `SLA deadline overdue by ${Math.abs(remainingHours)}h in "${stage.name}" (due ${dueIso}).`,
        dueAt: dueIso,
        remainingHours,
      });
    } else if (remainingHours <= 12) {
      if (slaStatus === "none" || slaStatus === "ok") slaStatus = "warning";
    } else if (slaStatus === "none") {
      slaStatus = "ok";
    }
  };

  evaluateStageClock(currentStage, doc.stageEnteredAt || doc.updatedAt);

  for (const branchId of doc.activeBranchStageIds ?? []) {
    const branchStage = workflow.stages.find((s) => s.id === branchId);
    if (branchStage) {
      evaluateStageClock(branchStage, doc.branchEnteredAt?.[branchId] ?? doc.stageEnteredAt);
    }
  }

  if (
    doc.status === "active" &&
    currentStage.kind !== "terminal" &&
    currentStage.kind !== "parallel_join" &&
    currentStage.approverRoles.length > 0 &&
    currentStage.requiredApprovals > 0
  ) {
    const stageApprovals = doc.approvals.filter(
      (a) => a.stageId === currentStage.id && a.decision === "approved"
    ).length;
    if (stageApprovals < currentStage.requiredApprovals) {
      blockers.push({
        code: "awaiting_approvals",
        severity: currentStage.kind === "draft" ? "info" : "blocking",
        stageId: currentStage.id,
        stageName: currentStage.name,
        message: `Awaiting ${stageApprovals}/${currentStage.requiredApprovals} sign-off(s) in "${currentStage.name}".`,
      });
      for (const r of currentStage.approverRoles) nextEligibleRolesSet.add(r);
    }
  }

  const resolvedRoleNames = Array.from(nextEligibleRolesSet).map((roleId) => {
    const r = roles.find((item) => item.id === roleId);
    const holders = members.filter((m) => m.roleId === roleId).map((m) => m.displayName);
    if (!r) return roleId;
    return holders.length > 0 ? `${r.name} (${holders.join(", ")})` : r.name;
  });

  const blockingMessages = blockers.filter((b) => b.severity === "blocking").map((b) => b.message);
  const summary =
    blockingMessages.length > 0
      ? blockingMessages.join(" ")
      : `Ready at "${currentStage.name}"${resolvedRoleNames.length > 0 ? ` — next action by ${resolvedRoleNames.join(", ")}` : ""}.`;

  return {
    documentId: doc.id,
    currentStageId: currentStage.id,
    currentStageName: currentStage.name,
    activeBranchStages: branchStatuses,
    slaStatus,
    blockers,
    nextEligibleRoles: resolvedRoleNames,
    summary,
  };
}

export function simulateWorkflowDryRun(workflow: WorkflowDefinition): WorkflowDryRunReport {
  const issues: WorkflowDryRunIssue[] = [];
  const sortedStages = [...workflow.stages].sort((a, b) => a.order - b.order);
  const stageMap = new Map(sortedStages.map((s) => [s.id, s]));

  if (sortedStages.length === 0) {
    return {
      valid: false,
      issues: [{ severity: "error", message: "Workflow defines zero stages." }],
      simulatedPaths: [],
    };
  }

  const initialStage = sortedStages[0];
  const reachable = new Set<string>([initialStage.id]);
  const queue: string[] = [initialStage.id];

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    const outgoing = workflow.transitions.filter((t) => t.fromStageId === currentId);
    for (const tr of outgoing) {
      if (!stageMap.has(tr.toStageId)) {
        issues.push({
          severity: "error",
          stageId: currentId,
          message: `Transition "${tr.label}" points to unknown target stage "${tr.toStageId}".`,
        });
        continue;
      }
      if (!reachable.has(tr.toStageId)) {
        reachable.add(tr.toStageId);
        queue.push(tr.toStageId);
      }
      for (const branchId of tr.fanOutStageIds ?? []) {
        if (!stageMap.has(branchId)) {
          issues.push({
            severity: "error",
            stageId: currentId,
            message: `Transition "${tr.label}" references missing parallel branch stage "${branchId}".`,
          });
        } else if (!reachable.has(branchId)) {
          reachable.add(branchId);
          queue.push(branchId);
        }
      }
    }
  }

  const branchTargets = new Set<string>();
  for (const s of sortedStages) {
    for (const b of s.parallelBranchStageIds ?? []) branchTargets.add(b);
  }
  for (const t of workflow.transitions) {
    for (const b of t.fanOutStageIds ?? []) branchTargets.add(b);
  }

  for (const stage of sortedStages) {
    if (!reachable.has(stage.id) && !branchTargets.has(stage.id)) {
      issues.push({
        severity: "warning",
        stageId: stage.id,
        message: `Stage "${stage.name}" is not reachable from "${initialStage.name}".`,
      });
    }
    const outgoing = workflow.transitions.filter((t) => t.fromStageId === stage.id);
    if (stage.kind !== "terminal" && !branchTargets.has(stage.id) && outgoing.length === 0) {
      issues.push({
        severity: "error",
        stageId: stage.id,
        message: `Non-terminal stage "${stage.name}" has no outgoing transitions (dead end).`,
      });
    }
    if (stage.kind === "parallel_join" && (!stage.parallelBranchStageIds || stage.parallelBranchStageIds.length === 0)) {
      issues.push({
        severity: "warning",
        stageId: stage.id,
        message: `Parallel join gate "${stage.name}" does not list parallelBranchStageIds.`,
      });
    }
  }

  const tracePath = (
    name: string,
    preferTriggers: string[]
  ): WorkflowSimulatedPath => {
    const visited: string[] = [initialStage.id];
    const notes: string[] = [];
    let cursor = initialStage.id;

    for (let step = 0; step < 25; step++) {
      const stage = stageMap.get(cursor);
      if (!stage || stage.kind === "terminal") break;
      const candidates = workflow.transitions.filter((t) => t.fromStageId === cursor);
      if (candidates.length === 0) break;

      let chosen = candidates.find((t) => preferTriggers.includes(t.trigger) && !t.condition);
      if (!chosen) {
        chosen = candidates.find((t) => preferTriggers.includes(t.trigger));
      }
      if (!chosen) {
        chosen = candidates[0];
      }

      if (chosen.fanOutStageIds && chosen.fanOutStageIds.length > 0) {
        notes.push(`Fan-out from "${stage.name}" across [${chosen.fanOutStageIds.join(", ")}] -> join "${chosen.toStageId}".`);
      } else if (chosen.condition) {
        notes.push(`Evaluated condition ${chosen.condition.field} ${chosen.condition.operator} ${String(chosen.condition.value ?? "")}.`);
      }

      if (visited.includes(chosen.toStageId)) {
        notes.push(`Looped back to "${chosen.toStageId}" via "${chosen.label}".`);
        visited.push(chosen.toStageId);
        cursor = chosen.toStageId;
        break;
      }

      visited.push(chosen.toStageId);
      cursor = chosen.toStageId;
    }

    return {
      name,
      visitedStageIds: visited,
      outcomeStageId: cursor,
      notes,
    };
  };

  const simulatedPaths: WorkflowSimulatedPath[] = [
    tracePath("Happy Path (Submit -> Approve -> Pass)", ["submit", "approve", "vote_pass"]),
    tracePath("Rejection / Revision Loop", ["submit", "reject", "vote_fail"]),
  ];

  const conditionalTransition = workflow.transitions.find((t) => t.condition);
  if (conditionalTransition) {
    const condPath = tracePath(
      `Conditional Routing (${conditionalTransition.label})`,
      [conditionalTransition.trigger, "submit", "approve", "vote_pass"]
    );
    simulatedPaths.push(condPath);
  }

  return {
    valid: issues.every((i) => i.severity !== "error"),
    issues,
    simulatedPaths,
  };
}
