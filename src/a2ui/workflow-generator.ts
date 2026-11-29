import type {
  DocumentRevision,
  TenantDomain,
  WorkflowDefinition,
  WorkflowDocument,
  WorkflowStage,
  WorkflowTransition,
} from "../core/types";
import { simulateWorkflowDryRun } from "../core/workflow-diagnostics";

function parseCurrencyThreshold(prompt: string): number | undefined {
  const match = prompt.match(/(?:over|above|exceeding|>)\s*\$?\s*([\d,.]+)\s*(k|m|million|thousand)?/i);
  if (!match) return undefined;
  const rawNum = Number(match[1].replace(/,/g, ""));
  if (!Number.isFinite(rawNum)) return undefined;
  const suffix = (match[2] || "").toLowerCase();
  if (suffix === "k" || suffix === "thousand") return rawNum * 1_000;
  if (suffix === "m" || suffix === "million") return rawNum * 1_000_000;
  return rawNum;
}

function parseNoticeHours(prompt: string): number | undefined {
  const hrMatch = prompt.match(/(\d+)\s*[- ]?(?:hour|hours|hr|h)\b/i);
  if (hrMatch) return Number(hrMatch[1]);
  const dayMatch = prompt.match(/(\d+)\s*[- ]?(?:day|days)\b/i);
  if (dayMatch) return Number(dayMatch[1]) * 24;
  return undefined;
}

function extractParallelBranchNames(prompt: string): [string, string] | null {
  const bothMatch = prompt.match(
    /(?:both|between|split(?:\s+between|\s+to|\s+into)?|fan[- ]?out(?:\s+to)?)\s+([A-Za-z][A-Za-z\s]{1,28}?)\s+and\s+([A-Za-z][A-Za-z\s]{1,28}?)(?:\s+in\s+parallel|[,.]|$)/i
  );
  if (bothMatch) {
    return [bothMatch[1].trim(), bothMatch[2].trim()];
  }
  const inParallelMatch = prompt.match(
    /([A-Za-z][A-Za-z\s]{1,28}?)\s+and\s+([A-Za-z][A-Za-z\s]{1,28}?)\s+in\s+parallel/i
  );
  if (inParallelMatch) {
    return [inParallelMatch[1].trim(), inParallelMatch[2].trim()];
  }
  if (/parallel|dual[- ]?refer/i.test(prompt)) {
    return ["Judiciary Committee", "Appropriations Committee"];
  }
  return null;
}

function slugStageId(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32) || "stage";
}

export function generateWorkflowFromNaturalLanguage(
  prompt: string,
  options?: { domain?: TenantDomain; createdBy?: string }
): { workflow: WorkflowDefinition; explanation: string[] } {
  const now = new Date().toISOString();
  const domain: TenantDomain =
    options?.domain ??
    (/bill|floor vote|committee|ordinance|judiciary|appropriations/i.test(prompt)
      ? "government"
      : /zip|bundle|game|murder mystery|marketplace|creator|submission/i.test(prompt)
        ? "marketplace"
        : /contract|procurement|cfo|vendor|legal/i.test(prompt)
          ? "corporate"
          : "custom");

  const thresholdUsd = parseCurrencyThreshold(prompt);
  const layoverHours = parseNoticeHours(prompt);
  const parallelPair = extractParallelBranchNames(prompt);
  const hasVote = /floor vote|roll[- ]?call|board vote|vote/i.test(prompt);
  const hasLegalRejectLoop = /legal|counsel|reject|loop back|return to drafting|send back|revise|playtest/i.test(prompt);

  const stages: WorkflowStage[] = [
    {
      id: "drafting",
      name: "Drafting & Intake",
      description: "Sponsor or author prepares initial sections and structured metadata.",
      order: 1,
      kind: "draft",
      editableByRoles: ["chief_clerk_admin", "bill_sponsor"],
      redlineByRoles: ["chief_clerk_admin", "legislative_counsel"],
      approverRoles: ["chief_clerk_admin"],
      voterRoles: [],
      requiredApprovals: 1,
    },
  ];

  const transitions: WorkflowTransition[] = [];
  const explanation: string[] = [];
  let orderCounter = 2;
  let lastStageId = "drafting";

  if (hasLegalRejectLoop && !parallelPair?.some((n) => /legal/i.test(n))) {
    const legalId = "legal_review";
    stages.push({
      id: legalId,
      name: "Legal Counsel Review",
      description: "Legal counsel checks compliance and may disapprove back to Drafting.",
      order: orderCounter++,
      kind: "review",
      editableByRoles: ["chief_clerk_admin"],
      redlineByRoles: ["chief_clerk_admin", "legislative_counsel"],
      approverRoles: ["chief_clerk_admin", "legislative_counsel"],
      voterRoles: [],
      requiredApprovals: 1,
    });
    transitions.push({
      id: "tr_submit_legal",
      label: "Submit for Legal Review",
      fromStageId: lastStageId,
      toStageId: legalId,
      trigger: "submit",
      allowedRoles: ["*"],
      autoExecute: true,
    });
    transitions.push({
      id: "tr_legal_reject_loop",
      label: "Legal Disapproval -> Return to Drafting",
      fromStageId: legalId,
      toStageId: "drafting",
      trigger: "reject",
      allowedRoles: ["*"],
      autoExecute: true,
    });
    lastStageId = legalId;
    explanation.push("Added Legal Counsel gate with automatic rejection return loop to Drafting.");
  }

  if (parallelPair) {
    const branch1Id = `branch_${slugStageId(parallelPair[0])}`;
    const branch2Id = `branch_${slugStageId(parallelPair[1])}`;
    const joinId = "parallel_join_gate";

    stages.push(
      {
        id: branch1Id,
        name: parallelPair[0],
        description: `Parallel review branch: ${parallelPair[0]}.`,
        order: orderCounter,
        kind: "approval",
        editableByRoles: ["chief_clerk_admin"],
        redlineByRoles: ["chief_clerk_admin", "legislative_counsel"],
        approverRoles: ["chief_clerk_admin", "committee_chair", "legislative_counsel"],
        voterRoles: [],
        requiredApprovals: 1,
      },
      {
        id: branch2Id,
        name: parallelPair[1],
        description: `Parallel review branch: ${parallelPair[1]}.`,
        order: orderCounter,
        kind: "approval",
        editableByRoles: ["chief_clerk_admin"],
        redlineByRoles: ["chief_clerk_admin", "legislative_counsel"],
        approverRoles: ["chief_clerk_admin", "legislative_counsel", "committee_chair"],
        voterRoles: [],
        requiredApprovals: 1,
      }
    );
    orderCounter += 1;

    stages.push({
      id: joinId,
      name: "Parallel Review Join Gate",
      description: `Waits for both ${parallelPair[0]} and ${parallelPair[1]} approvals.`,
      order: orderCounter++,
      kind: "parallel_join",
      parallelBranchStageIds: [branch1Id, branch2Id],
      joinPolicy: "all",
      editableByRoles: [],
      redlineByRoles: [],
      approverRoles: [],
      voterRoles: [],
      requiredApprovals: 1,
    });

    const trigger = lastStageId === "drafting" ? "submit" : "approve";
    transitions.push({
      id: "tr_fanout_parallel",
      label: `Fan-Out Parallel Review (${parallelPair[0]} & ${parallelPair[1]})`,
      fromStageId: lastStageId,
      toStageId: joinId,
      trigger,
      allowedRoles: ["*"],
      autoExecute: true,
      fanOutStageIds: [branch1Id, branch2Id],
      ...(thresholdUsd !== undefined
        ? {
            condition: {
              field: "metadata.fiscalImpactUsd",
              operator: "gt" as const,
              value: thresholdUsd,
            },
          }
        : {}),
    });

    transitions.push({
      id: "tr_parallel_reject",
      label: "Parallel Branch Rejection -> Return to Drafting",
      fromStageId: joinId,
      toStageId: "drafting",
      trigger: "reject",
      allowedRoles: ["*"],
      autoExecute: true,
    });

    explanation.push(
      `Configured parallel fan-out across "${parallelPair[0]}" and "${parallelPair[1]}" synchronizing at a mandatory "all" join gate${thresholdUsd !== undefined ? ` when metadata.fiscalImpactUsd > $${thresholdUsd.toLocaleString()}` : ""}.`
    );

    if (thresholdUsd !== undefined) {
      explanation.push(
        `Attached conditional routing guard (fiscalImpactUsd > $${thresholdUsd.toLocaleString()}) with fallback standard advance.`
      );
    }

    lastStageId = joinId;
  }

  if (layoverHours !== undefined && layoverHours > 0) {
    const layoverId = "public_notice_layover";
    stages.push({
      id: layoverId,
      name: `${layoverHours}h Public Notice Layover`,
      description: `Mandatory ${layoverHours}-hour waiting window prior to advancement.`,
      order: orderCounter++,
      kind: "approval",
      editableByRoles: ["chief_clerk_admin"],
      redlineByRoles: [],
      approverRoles: ["chief_clerk_admin", "committee_chair"],
      voterRoles: [],
      requiredApprovals: 1,
      slaConfig: {
        durationHours: layoverHours,
        businessDaysOnly: false,
        kind: "mandatory_layover",
      },
    });
    const trig = lastStageId === "drafting" ? "submit" : "approve";
    transitions.push({
      id: "tr_enter_layover",
      label: `Enter ${layoverHours}h Layover`,
      fromStageId: lastStageId,
      toStageId: layoverId,
      trigger: trig,
      allowedRoles: ["*"],
      autoExecute: true,
    });
    if (thresholdUsd !== undefined && parallelPair) {
      transitions.push({
        id: "tr_fastpath_below_threshold",
        label: `Standard Path ($${thresholdUsd.toLocaleString()} or under) -> Layover`,
        fromStageId: stages[1]?.id === "legal_review" ? "legal_review" : "drafting",
        toStageId: layoverId,
        trigger: stages[1]?.id === "legal_review" ? "approve" : "submit",
        allowedRoles: ["*"],
        autoExecute: true,
      });
    }
    lastStageId = layoverId;
    explanation.push(`Added mandatory ${layoverHours}-hour layover clock gate.`);
  }

  const voteId = "floor_vote";
  const enactedId = "enacted";
  const rejectedId = "rejected";

  if (hasVote) {
    stages.push({
      id: voteId,
      name: "Recorded Floor Vote",
      description: "Chamber or board roll-call vote with quorum & majority threshold.",
      order: orderCounter++,
      kind: "vote",
      editableByRoles: ["chief_clerk_admin"],
      redlineByRoles: [],
      approverRoles: ["chief_clerk_admin"],
      voterRoles: ["chief_clerk_admin", "committee_chair", "bill_sponsor", "floor_member"],
      requiredApprovals: 1,
      voteConfig: {
        quorumPercent: 50,
        passThresholdPercent: 50,
        allowAbstain: true,
        publicLiveTally: true,
      },
    });
    transitions.push({
      id: "tr_to_vote",
      label: "Advance to Recorded Vote",
      fromStageId: lastStageId,
      toStageId: voteId,
      trigger: lastStageId === "drafting" ? "submit" : "approve",
      allowedRoles: ["*"],
      autoExecute: true,
    });
    if (thresholdUsd !== undefined && parallelPair && layoverHours === undefined) {
      transitions.push({
        id: "tr_fastpath_vote",
        label: `Standard Path -> Floor Vote`,
        fromStageId: stages[1]?.id === "legal_review" ? "legal_review" : "drafting",
        toStageId: voteId,
        trigger: stages[1]?.id === "legal_review" ? "approve" : "submit",
        allowedRoles: ["*"],
        autoExecute: true,
      });
    }
    transitions.push(
      {
        id: "tr_vote_pass",
        label: "Vote Passed -> Enacted",
        fromStageId: voteId,
        toStageId: enactedId,
        trigger: "vote_pass",
        allowedRoles: ["*"],
        autoExecute: true,
      },
      {
        id: "tr_vote_fail",
        label: "Vote Failed -> Rejected",
        fromStageId: voteId,
        toStageId: rejectedId,
        trigger: "vote_fail",
        allowedRoles: ["*"],
        autoExecute: true,
      }
    );
    explanation.push("Added Recorded Floor Vote gate with pass/fail branching.");
  } else {
    transitions.push({
      id: "tr_complete",
      label: "Finalize & Enact",
      fromStageId: lastStageId,
      toStageId: enactedId,
      trigger: lastStageId === "drafting" ? "submit" : "approve",
      allowedRoles: ["*"],
      autoExecute: true,
    });
  }

  stages.push(
    {
      id: enactedId,
      name: "Enacted / Approved",
      description: "Completed institutional workflow.",
      order: orderCounter++,
      kind: "terminal",
      editableByRoles: [],
      redlineByRoles: [],
      approverRoles: [],
      voterRoles: [],
      requiredApprovals: 0,
    },
    {
      id: rejectedId,
      name: "Rejected / Archived",
      description: "Closed without adoption.",
      order: orderCounter++,
      kind: "terminal",
      editableByRoles: [],
      redlineByRoles: [],
      approverRoles: [],
      voterRoles: [],
      requiredApprovals: 0,
    }
  );

  const workflow: WorkflowDefinition = {
    id: `wf-gen-${Date.now().toString(36)}`,
    name: `GenUI Flow (${prompt.trim().slice(0, 46)}${prompt.trim().length > 46 ? "..." : ""})`,
    description: `Synthesized from natural language: "${prompt.trim()}"`,
    domain,
    version: 1,
    isTemplate: false,
    stages,
    transitions,
    createdBy: options?.createdBy || "genui:workflow-generator",
    createdAt: now,
    updatedAt: now,
  };

  const dryRun = simulateWorkflowDryRun(workflow);
  if (!dryRun.valid) {
    explanation.push(
      `Dry-run reported ${dryRun.issues.filter((i) => i.severity === "error").length} structural warning(s).`
    );
  } else {
    explanation.push("Verified routing graph with dry-run simulator (0 structural errors).");
  }

  return { workflow, explanation };
}

function insertStageBefore(
  stages: WorkflowStage[],
  transitions: WorkflowTransition[],
  anchorStageId: string,
  newStage: WorkflowStage,
  edgeLabel: string
): void {
  const anchorIndex = stages.findIndex((s) => s.id === anchorStageId);
  const insertAt = anchorIndex >= 0 ? anchorIndex : stages.length;
  stages.splice(insertAt, 0, newStage);

  const rewired = transitions.some((t) => {
    if (t.toStageId === anchorStageId && t.trigger !== "reject" && t.trigger !== "vote_fail") {
      t.toStageId = newStage.id;
      return true;
    }
    return false;
  });

  if (!rewired && insertAt > 0) {
    const prevStage = stages[insertAt - 1];
    transitions.push({
      id: `tr_to_${newStage.id}_${Date.now().toString(36)}`,
      label: edgeLabel,
      fromStageId: prevStage.id,
      toStageId: newStage.id,
      trigger: prevStage.kind === "draft" ? "submit" : "approve",
      allowedRoles: ["*"],
      autoExecute: true,
    });
  }

  transitions.push({
    id: `tr_from_${newStage.id}_${Date.now().toString(36)}`,
    label: `Advance -> ${stages.find((s) => s.id === anchorStageId)?.name ?? anchorStageId}`,
    fromStageId: newStage.id,
    toStageId: anchorStageId,
    trigger: newStage.kind === "draft" ? "submit" : "approve",
    allowedRoles: ["*"],
    autoExecute: true,
  });
}

function renumberStageOrders(stages: WorkflowStage[]): WorkflowStage[] {
  const branchIds = new Set<string>();
  for (const s of stages) {
    for (const bid of s.parallelBranchStageIds ?? []) {
      branchIds.add(bid);
    }
  }
  let order = 1;
  return stages.map((s) => {
    if (branchIds.has(s.id)) {
      return { ...s };
    }
    const assigned = order++;
    return { ...s, order: assigned };
  });
}

export function refineWorkflowFromNaturalLanguage(
  existing: WorkflowDefinition,
  prompt: string
): { workflow: WorkflowDefinition; explanation: string[] } {
  const now = new Date().toISOString();
  const stages: WorkflowStage[] = existing.stages
    .map((s) => ({
      ...s,
      editableByRoles: [...s.editableByRoles],
      redlineByRoles: [...s.redlineByRoles],
      approverRoles: [...s.approverRoles],
      voterRoles: [...s.voterRoles],
      parallelBranchStageIds: s.parallelBranchStageIds ? [...s.parallelBranchStageIds] : undefined,
      slaConfig: s.slaConfig ? { ...s.slaConfig } : undefined,
      voteConfig: s.voteConfig ? { ...s.voteConfig } : undefined,
    }))
    .sort((a, b) => a.order - b.order);

  const transitions: WorkflowTransition[] = existing.transitions.map((t) => ({
    ...t,
    allowedRoles: [...t.allowedRoles],
    fanOutStageIds: t.fanOutStageIds ? [...t.fanOutStageIds] : undefined,
    condition: t.condition ? { ...t.condition } : undefined,
  }));

  const explanation: string[] = [];
  const lower = prompt.toLowerCase();

  const findAnchorId = (): string | undefined =>
    stages.find((s) => s.kind === "vote")?.id ??
    stages.find((s) => s.kind === "terminal" && !s.id.includes("reject"))?.id ??
    stages[stages.length - 1]?.id;

  const layoverHours = parseNoticeHours(prompt);
  if (layoverHours !== undefined && layoverHours > 0) {
    const existingLayover = stages.find((s) => s.slaConfig?.kind === "mandatory_layover");
    if (existingLayover && existingLayover.slaConfig) {
      existingLayover.slaConfig.durationHours = layoverHours;
      existingLayover.name = `${layoverHours}h Public Notice Layover`;
      explanation.push(`Updated layover clock to ${layoverHours} hours on "${existingLayover.name}".`);
    } else {
      const anchorId = findAnchorId();
      if (anchorId) {
        const layoverStage: WorkflowStage = {
          id: `layover_${Date.now().toString(36)}`,
          name: `${layoverHours}h Mandatory Layover`,
          description: `Added mandatory ${layoverHours}-hour notice period.`,
          order: stages.length,
          kind: "approval",
          editableByRoles: ["chief_clerk_admin"],
          redlineByRoles: [],
          approverRoles: ["chief_clerk_admin", "committee_chair"],
          voterRoles: [],
          requiredApprovals: 1,
          slaConfig: {
            durationHours: layoverHours,
            businessDaysOnly: /business/i.test(prompt),
            kind: "mandatory_layover",
          },
        };
        insertStageBefore(stages, transitions, anchorId, layoverStage, `Enter ${layoverHours}h Layover`);
        explanation.push(`Inserted mandatory ${layoverHours}-hour layover stage before "${anchorId}".`);
      }
    }
  }

  const parallelPair = extractParallelBranchNames(prompt);
  if (parallelPair) {
    const anchorId = findAnchorId();
    if (anchorId) {
      const suffix = Date.now().toString(36).slice(-4);
      const b1Id = `branch_${slugStageId(parallelPair[0])}_${suffix}`;
      const b2Id = `branch_${slugStageId(parallelPair[1])}_${suffix}`;
      const joinId = `join_${suffix}`;

      const branch1: WorkflowStage = {
        id: b1Id,
        name: parallelPair[0],
        description: `Parallel branch: ${parallelPair[0]}.`,
        order: stages.length,
        kind: "approval",
        editableByRoles: ["chief_clerk_admin"],
        redlineByRoles: ["chief_clerk_admin", "legislative_counsel"],
        approverRoles: ["chief_clerk_admin", "committee_chair", "legislative_counsel"],
        voterRoles: [],
        requiredApprovals: 1,
      };
      const branch2: WorkflowStage = {
        id: b2Id,
        name: parallelPair[1],
        description: `Parallel branch: ${parallelPair[1]}.`,
        order: stages.length,
        kind: "approval",
        editableByRoles: ["chief_clerk_admin"],
        redlineByRoles: ["chief_clerk_admin", "legislative_counsel"],
        approverRoles: ["chief_clerk_admin", "committee_chair", "legislative_counsel"],
        voterRoles: [],
        requiredApprovals: 1,
      };
      const joinStage: WorkflowStage = {
        id: joinId,
        name: "Parallel Review Join Gate",
        description: `Synchronizes ${parallelPair[0]} and ${parallelPair[1]} sign-offs.`,
        order: stages.length,
        kind: "parallel_join",
        parallelBranchStageIds: [b1Id, b2Id],
        joinPolicy: "all",
        editableByRoles: [],
        redlineByRoles: [],
        approverRoles: [],
        voterRoles: [],
        requiredApprovals: 1,
      };

      const incoming = transitions.filter(
        (t) => t.toStageId === anchorId && t.trigger !== "reject" && t.trigger !== "vote_fail"
      );
      const anchorIdx = stages.findIndex((s) => s.id === anchorId);
      stages.splice(anchorIdx >= 0 ? anchorIdx : stages.length, 0, branch1, branch2, joinStage);
      for (const tr of incoming) {
        tr.toStageId = joinId;
        tr.fanOutStageIds = [b1Id, b2Id];
      }
      transitions.push(
        {
          id: `tr_join_ok_${suffix}`,
          label: "Parallel Join Complete",
          fromStageId: joinId,
          toStageId: anchorId,
          trigger: "approve",
          allowedRoles: ["*"],
          autoExecute: true,
        },
        {
          id: `tr_join_rej_${suffix}`,
          label: "Parallel Branch Disapproved -> Return to Start",
          fromStageId: joinId,
          toStageId: stages[0].id,
          trigger: "reject",
          allowedRoles: ["*"],
          autoExecute: true,
        }
      );
      explanation.push(
        `Added parallel branches "${parallelPair[0]}" & "${parallelPair[1]}" synchronized by "${joinStage.name}".`
      );
    }
  }

  const reqMatch = prompt.match(/(?:require|need)\s+(\d+)\s+(?:approval|approvals|sign-offs|signoffs)/i);
  if (reqMatch) {
    const count = Math.max(1, Number(reqMatch[1]));
    for (const s of stages) {
      if (s.kind === "approval" || s.kind === "review") {
        s.requiredApprovals = count;
      }
    }
    explanation.push(`Updated required approvals to ${count} across review & approval stages.`);
  }

  const addStageMatch = prompt.match(
    /add\s+(?:a\s+|an\s+)?([A-Za-z][A-Za-z\s]{2,32}?)\s+(?:stage|gate|step|review|approval)\b/i
  );
  if (addStageMatch && !parallelPair && layoverHours === undefined) {
    const rawName = addStageMatch[1].trim();
    if (!/parallel|layover|notice|vote/i.test(rawName)) {
      const anchorId = findAnchorId();
      if (anchorId) {
        const suffix = Date.now().toString(36).slice(-4);
        const stageKind: WorkflowStage["kind"] = /review/i.test(prompt) ? "review" : "approval";
        const customStage: WorkflowStage = {
          id: `${slugStageId(rawName)}_${suffix}`,
          name: rawName,
          description: `Added via prompt refinement: ${rawName}.`,
          order: stages.length,
          kind: stageKind,
          editableByRoles: ["chief_clerk_admin"],
          redlineByRoles: ["chief_clerk_admin", "legislative_counsel"],
          approverRoles: ["chief_clerk_admin", "legislative_counsel", "committee_chair"],
          voterRoles: [],
          requiredApprovals: 1,
        };
        insertStageBefore(stages, transitions, anchorId, customStage, `Route to ${rawName}`);
        transitions.push({
          id: `tr_rej_${customStage.id}`,
          label: `Return from ${rawName} to Start`,
          fromStageId: customStage.id,
          toStageId: stages[0].id,
          trigger: "reject",
          allowedRoles: ["*"],
          autoExecute: true,
        });
        explanation.push(`Inserted stage "${customStage.name}" (${customStage.kind}).`);
      }
    }
  }

  if (/add.*(?:floor vote|roll[- ]?call|board vote|vote)/i.test(prompt) && !stages.some((s) => s.kind === "vote")) {
    const terminalEnacted =
      stages.find((s) => s.kind === "terminal" && !s.id.includes("reject")) ??
      stages[stages.length - 1];
    const terminalRejected = stages.find((s) => s.kind === "terminal" && s.id.includes("reject"));
    if (terminalEnacted) {
      const voteId = `vote_${Date.now().toString(36).slice(-4)}`;
      const voteStage: WorkflowStage = {
        id: voteId,
        name: "Recorded Vote",
        description: "Recorded quorum roll-call vote.",
        order: stages.length,
        kind: "vote",
        editableByRoles: ["chief_clerk_admin"],
        redlineByRoles: [],
        approverRoles: ["chief_clerk_admin"],
        voterRoles: ["chief_clerk_admin", "committee_chair", "bill_sponsor", "floor_member"],
        requiredApprovals: 1,
        voteConfig: {
          quorumPercent: 50,
          passThresholdPercent: 50,
          allowAbstain: true,
          publicLiveTally: true,
        },
      };
      const anchorIdx = stages.findIndex((s) => s.id === terminalEnacted.id);
      stages.splice(anchorIdx >= 0 ? anchorIdx : stages.length, 0, voteStage);
      for (const tr of transitions) {
        if (tr.toStageId === terminalEnacted.id) {
          tr.toStageId = voteId;
        }
      }
      transitions.push({
        id: `tr_vote_pass_${voteId}`,
        label: "Vote Passed -> Complete",
        fromStageId: voteId,
        toStageId: terminalEnacted.id,
        trigger: "vote_pass",
        allowedRoles: ["*"],
        autoExecute: true,
      });
      if (terminalRejected) {
        transitions.push({
          id: `tr_vote_fail_${voteId}`,
          label: "Vote Failed -> Rejected",
          fromStageId: voteId,
          toStageId: terminalRejected.id,
          trigger: "vote_fail",
          allowedRoles: ["*"],
          autoExecute: true,
        });
      }
      explanation.push("Inserted Recorded Vote gate prior to final enactment.");
    }
  }

  if (
    lower.includes("reject") ||
    lower.includes("loop back") ||
    lower.includes("return to draft")
  ) {
    const firstStageId = stages[0]?.id;
    if (firstStageId) {
      let addedCount = 0;
      for (const s of stages) {
        if (
          (s.kind === "review" || s.kind === "approval" || s.kind === "parallel_join") &&
          !transitions.some((t) => t.fromStageId === s.id && t.trigger === "reject")
        ) {
          transitions.push({
            id: `tr_rej_${s.id}_${Date.now().toString(36).slice(-4)}`,
            label: `Disapprove in ${s.name} -> Return`,
            fromStageId: s.id,
            toStageId: firstStageId,
            trigger: "reject",
            allowedRoles: ["*"],
            autoExecute: true,
          });
          addedCount += 1;
        }
      }
      if (addedCount > 0) {
        explanation.push(`Added ${addedCount} automatic disapproval return loop(s) to "${stages[0].name}".`);
      }
    }
  }

  const orderedStages = renumberStageOrders(stages);
  const refined: WorkflowDefinition = {
    ...existing,
    version: existing.version + 1,
    stages: orderedStages,
    transitions,
    updatedAt: now,
  };

  const dryRun = simulateWorkflowDryRun(refined);
  explanation.push(
    dryRun.valid
      ? "Dry-run verified: 0 structural graph errors."
      : `Dry-run noted ${dryRun.issues.filter((i) => i.severity === "error").length} structural error(s).`
  );

  return { workflow: refined, explanation };
}

export function summarizeRevisionDiffPlainEnglish(
  fromRev: DocumentRevision,
  toRev: DocumentRevision
): string {
  const modified = toRev.diffs.filter((d) => d.status === "modified");
  const added = toRev.diffs.filter((d) => d.status === "added");
  const removed = toRev.diffs.filter((d) => d.status === "removed");

  const parts: string[] = [
    `Between v${fromRev.versionNumber} and v${toRev.versionNumber} (${toRev.actorName}, ${toRev.stageName}):`,
  ];
  if (modified.length > 0) {
    parts.push(`edited ${modified.map((m) => `"${m.heading}"`).join(", ")}`);
  }
  if (added.length > 0) {
    parts.push(`added ${added.map((a) => `"${a.heading}"`).join(", ")}`);
  }
  if (removed.length > 0) {
    parts.push(`removed ${removed.map((r) => `"${r.heading}"`).join(", ")}`);
  }
  if (modified.length === 0 && added.length === 0 && removed.length === 0) {
    parts.push(`updated workflow state or metadata (${toRev.summary}).`);
  }
  return parts.join(" ");
}

export function summarizeAmendmentConflictsPlainEnglish(doc: WorkflowDocument): {
  hasConflicts: boolean;
  summary: string;
  conflictCount: number;
} {
  const pending = doc.amendments.filter((a) => a.status === "pending");
  const bySection = new Map<string, typeof pending>();
  for (const amd of pending) {
    const list = bySection.get(amd.sectionId) ?? [];
    list.push(amd);
    bySection.set(amd.sectionId, list);
  }

  const overlappingSections: string[] = [];
  let conflictCount = 0;
  for (const [secId, list] of bySection.entries()) {
    const independentCount = list.filter((a) => !a.parentAmendmentId).length;
    if (independentCount > 1) {
      conflictCount += independentCount - 1;
      const heading = doc.sections.find((s) => s.id === secId)?.heading ?? secId;
      overlappingSections.push(
        `"${heading}" (${list.map((a) => a.authorName).join(" vs. ")})`
      );
    }
  }

  if (conflictCount === 0) {
    return {
      hasConflicts: false,
      conflictCount: 0,
      summary: `No conflicting pending amendments detected across ${doc.sections.length} section(s).`,
    };
  }

  return {
    hasConflicts: true,
    conflictCount,
    summary: `Detected ${conflictCount} competing redline conflict(s) in ${overlappingSections.join("; ")}. Clerk or sponsor resolution required.`,
  };
}
