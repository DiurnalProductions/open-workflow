import type { ProcessableMessage } from "@a2ui/web_core";
import {
  canApproveAtStage,
  canEditAtStage,
  canRedlineAtStage,
  canVoteAtStage,
  hasPermission,
} from "../core/permissions";
import type {
  RoleDefinition,
  TenantMember,
  WorkflowDefinition,
  WorkflowDocument,
} from "../core/types";
import { inspectDocumentBlockers } from "../core/workflow-diagnostics";
import { OPEN_WORKFLOW_CATALOG_ID } from "./schemas";

export interface SurfaceComposerInput {
  surfaceId?: string;
  document: WorkflowDocument;
  workflow: WorkflowDefinition;
  member: TenantMember;
  role: RoleDefinition;
  members?: TenantMember[];
  roles?: RoleDefinition[];
}

export function buildRoleAdaptiveSurfaceMessages(
  input: SurfaceComposerInput
): ProcessableMessage[] {
  const surfaceId = input.surfaceId || `doc-controls-${input.document.id}`;
  const { document: doc, workflow, member, role } = input;
  const sortedStages = [...workflow.stages].sort((a, b) => a.order - b.order);
  const currentStage =
    sortedStages.find((s) => s.id === doc.currentStageId) ?? sortedStages[0];
  const currentIndex = sortedStages.findIndex((s) => s.id === currentStage.id);

  const pendingAmendments = doc.amendments.filter((a) => a.status === "pending");
  const openVote = doc.votes.find((v) => v.status === "open" && v.stageId === currentStage.id);
  const activeBranches = doc.activeBranchStageIds ?? [];
  const canApproveActiveBranch = activeBranches.some((bid) => {
    const branchStage = workflow.stages.find((s) => s.id === bid);
    return branchStage ? canApproveAtStage(member, role, branchStage) : false;
  });

  const canApprove =
    (canApproveAtStage(member, role, currentStage) || canApproveActiveBranch) &&
    hasPermission(member, role, "workflow:approve");
  const canReject =
    (canApproveAtStage(member, role, currentStage) || canApproveActiveBranch) &&
    hasPermission(member, role, "workflow:reject");
  const canSubmit = hasPermission(member, role, "workflow:transition") && currentStage.kind === "draft";
  const canProposeRedline = canRedlineAtStage(member, role, currentStage);
  const canResolveRedline = canEditAtStage(member, role, currentStage) || hasPermission(member, role, "workflow:override");
  const canVote = openVote ? canVoteAtStage(member, role, currentStage) : false;
  const canOverride = hasPermission(member, role, "workflow:override");
  const canPublish = hasPermission(member, role, "public:publish");

  const diagnostics = inspectDocumentBlockers(
    doc,
    workflow,
    input.members ?? [member],
    input.roles ?? [role]
  );

  let guidance = `Signed in as ${member.displayName} (${role.name}).`;
  if (role.uiProfile === "admin") {
    guidance =
      "Clerk Administration mode: full workflow routing, direct edits, redline oversight, roll-call management, and clean public publishing.";
  } else if (role.uiProfile === "counsel") {
    guidance =
      "Legislative Counsel workbench: propose section redlines, review legal sufficiency, and approve or return drafts automatically.";
  } else if (role.uiProfile === "legislator") {
    guidance = openVote
      ? "Roll-call vote is open on this bill. Cast your recorded vote below."
      : "Legislator & Committee console: review clean text, sponsor revisions, or advance committee review.";
  } else if (role.uiProfile === "basic") {
    guidance =
      "Guided Workspace: follow the checklist below to review progress, leave feedback, or export clean documents.";
  }

  const rootChildren: string[] = ["status_card", "metrics_strip"];
  const components: Array<Record<string, unknown>> = [
    {
      id: "status_card",
      component: "WorkflowStatusCard",
      identifier: { "@path": "/doc/identifier" },
      title: { "@path": "/doc/title" },
      stageName: { "@path": "/stage/name" },
      statusLabel: { "@path": "/doc/status" },
      versionNumber: { "@path": "/doc/versionNumber" },
      published: { "@path": "/doc/published" },
      guidance: { "@path": "/guidance" },
      stagesSummary: sortedStages.map((s, idx) => ({
        id: s.id,
        name: s.name,
        active: s.id === currentStage.id,
        completed: idx < currentIndex || doc.status === "completed",
      })),
    },
    {
      id: "metrics_strip",
      component: "MetricStripCard",
      metrics: [
        { label: "Pending Redlines", value: String(pendingAmendments.length) },
        { label: "Approvals Logged", value: String(doc.approvals.length) },
        { label: "Comments", value: String(doc.comments.length) },
        {
          label: "Fiscal Impact",
          value:
            typeof doc.metadata.fiscalImpactUsd === "number"
              ? `$${doc.metadata.fiscalImpactUsd.toLocaleString()}`
              : "None",
        },
      ],
    },
  ];

  if (
    diagnostics.blockers.length > 0 ||
    diagnostics.activeBranchStages.length > 0 ||
    diagnostics.slaStatus !== "none"
  ) {
    rootChildren.push("diagnostics_card");
    components.push({
      id: "diagnostics_card",
      component: "WorkflowDiagnosticsCard",
      documentId: doc.id,
      slaStatus: diagnostics.slaStatus,
      summary: diagnostics.summary,
      blockers: diagnostics.blockers.map((b) => ({
        code: b.code,
        severity: b.severity,
        stageName: b.stageName,
        message: b.message,
        dueAt: b.dueAt,
      })),
      activeBranches: diagnostics.activeBranchStages.map((br) => {
        const st = workflow.stages.find((s) => s.id === br.id);
        return {
          ...br,
          canAct: Boolean(st && canApproveAtStage(member, role, st)),
        };
      }),
      nextEligibleRoles: diagnostics.nextEligibleRoles,
      canEvaluateSla:
        hasPermission(member, role, "workflow:transition") ||
        hasPermission(member, role, "workflow:override"),
    });
  }

  if (openVote) {
    rootChildren.push("vote_card");
    const yea = openVote.ballots.filter((b) => b.choice === "yea").length;
    const nay = openVote.ballots.filter((b) => b.choice === "nay").length;
    const abstain = openVote.ballots.filter((b) => b.choice === "abstain").length;
    components.push({
      id: "vote_card",
      component: "VoteCastCard",
      documentId: doc.id,
      voteSessionId: openVote.id,
      question: openVote.question,
      yeaCount: yea,
      nayCount: nay,
      abstainCount: abstain,
      quorumPercent: openVote.quorumPercent,
      eligibleVoterCount: openVote.eligibleVoterCount,
      canVote,
      canCloseVote: canOverride || hasPermission(member, role, "workflow:transition"),
    });
  } else if (
    currentStage.kind === "vote" &&
    (canOverride || hasPermission(member, role, "workflow:transition"))
  ) {
    rootChildren.push("open_vote_btn");
    components.push({
      id: "open_vote_btn",
      component: "Button",
      label: `Open Roll-Call Vote in ${currentStage.name}`,
      tone: "secondary",
      onPress: {
        event: {
          name: "open_vote",
          context: {
            documentId: doc.id,
            question: `Shall ${doc.identifier} pass ${currentStage.name}?`,
          },
        },
      },
    });
  }

  if (canApprove || canReject || canSubmit) {
    rootChildren.push("decision_card");
    components.push({
      id: "decision_card",
      component: "DecisionActionCard",
      documentId: doc.id,
      stageName: currentStage.name,
      canApprove,
      canReject,
      canSubmit,
      approveLabel:
        role.uiProfile === "counsel"
          ? "Certify Legal Sufficiency & Advance"
          : "Approve & Advance",
      rejectLabel:
        role.uiProfile === "counsel"
          ? "Disapprove & Return to Drafting"
          : "Reject & Return",
      submitLabel: "Submit to Next Stage",
      helperText:
        role.uiProfile === "counsel"
          ? "Disapproval automatically returns the draft to the Sponsor/Drafting stage; approval advances automatically."
          : "Decisions are recorded permanently in the document audit trail and trigger automatic routing.",
    });
  }

  if (canProposeRedline || (canResolveRedline && pendingAmendments.length > 0)) {
    rootChildren.push("redline_card");
    components.push({
      id: "redline_card",
      component: "RedlineComposerCard",
      documentId: doc.id,
      pendingCount: pendingAmendments.length,
      canPropose: canProposeRedline,
      canResolve: canResolveRedline,
      sections: doc.sections.map((s) => ({ id: s.id, heading: s.heading, body: s.body })),
      pendingAmendments: pendingAmendments.map((a) => ({
        id: a.id,
        sectionId: a.sectionId,
        authorName: a.authorName,
        rationale: a.rationale,
      })),
    });
  }

  if (canOverride && canPublish) {
    rootChildren.push("clerk_override_card");
    components.push({
      id: "clerk_override_card",
      component: "ClerkOverrideCard",
      documentId: doc.id,
      currentStageId: currentStage.id,
      published: doc.publicRelease.published,
      stages: sortedStages.map((s) => ({ id: s.id, name: s.name })),
    });
  }

  if (role.uiProfile === "basic" || role.uiProfile === "legislator") {
    rootChildren.push("guided_checklist");
    components.push({
      id: "guided_checklist",
      component: "GuidedChecklistCard",
      title: "Smart Next-Step Checklist",
      subtitle: "Generated from your role permissions and the document's current workflow stage.",
      items: [
        {
          id: "chk-read",
          label: `Review ${doc.sections.length} structured document sections`,
          done: true,
        },
        {
          id: "chk-redline",
          label:
            pendingAmendments.length > 0
              ? `${pendingAmendments.length} counsel redline(s) awaiting resolution`
              : "No unresolved redlines blocking advancement",
          done: pendingAmendments.length === 0,
        },
        {
          id: "chk-export",
          label: "Download clean copy as PDF or Word (.docx)",
          done: false,
          actionName: "export_document",
          actionContext: { documentId: doc.id, format: "pdf", mode: "clean" },
        },
      ],
    });
  }

  if (hasPermission(member, role, "document:export")) {
    rootChildren.push("export_card");
    components.push({
      id: "export_card",
      component: "ExportPanelCard",
      documentId: doc.id,
      allowRedlined: role.uiProfile !== "public",
    });
  }

  const rootComponent = {
    id: "root",
    component: "Column",
    gap: 12,
    children: rootChildren,
  };

  return [
    {
      version: "1.0",
      createSurface: {
        surfaceId,
        catalogId: OPEN_WORKFLOW_CATALOG_ID,
      },
    },
    {
      version: "1.0",
      updateComponents: {
        surfaceId,
        components: [rootComponent, ...components] as never,
      },
    },
    {
      version: "1.0",
      updateDataModel: {
        surfaceId,
        path: "/",
        value: {
          guidance,
          doc: {
            id: doc.id,
            identifier: doc.identifier,
            title: doc.title,
            status: doc.status,
            versionNumber: doc.versionNumber,
            published: doc.publicRelease.published,
          },
          stage: {
            id: currentStage.id,
            name: currentStage.name,
          },
        },
      },
    },
  ];
}
