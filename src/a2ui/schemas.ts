import { Catalog, createFunctionImplementation } from "@a2ui/web_core";
import { CommonSchemas } from "@a2ui/web_core/v1_0";
import { z } from "zod";

export const OPEN_WORKFLOW_CATALOG_ID = "https://diurnalproductions.com/a2ui/open-workflow/v1";

export const ColumnApi = {
  name: "Column",
  schema: z.object({
    children: CommonSchemas.ChildList,
    gap: z.number().optional(),
  }),
};

export const RowApi = {
  name: "Row",
  schema: z.object({
    children: CommonSchemas.ChildList,
    gap: z.number().optional(),
  }),
};

export const CardApi = {
  name: "Card",
  schema: z.object({
    title: CommonSchemas.DynamicString.optional(),
    children: CommonSchemas.ChildList,
  }),
};

export const TextApi = {
  name: "Text",
  schema: z.object({
    text: CommonSchemas.DynamicString,
    variant: z.enum(["h1", "h2", "h3", "body", "caption", "badge"]).optional(),
  }),
};

export const ButtonApi = {
  name: "Button",
  schema: z.object({
    label: CommonSchemas.DynamicString,
    tone: z.enum(["primary", "secondary", "danger", "outline"]).optional(),
    disabled: CommonSchemas.DynamicBoolean.optional(),
    onPress: CommonSchemas.Action,
  }),
};

export const WorkflowStatusCardApi = {
  name: "WorkflowStatusCard",
  schema: z.object({
    identifier: CommonSchemas.DynamicString,
    title: CommonSchemas.DynamicString,
    stageName: CommonSchemas.DynamicString,
    statusLabel: CommonSchemas.DynamicString,
    versionNumber: CommonSchemas.DynamicNumber,
    published: CommonSchemas.DynamicBoolean,
    guidance: CommonSchemas.DynamicString,
    stagesSummary: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        active: z.boolean(),
        completed: z.boolean(),
      })
    ),
  }),
};

export const MetricStripCardApi = {
  name: "MetricStripCard",
  schema: z.object({
    metrics: z.array(
      z.object({
        label: z.string(),
        value: z.string(),
        tone: z.enum(["neutral", "info", "warn", "success"]).optional(),
      })
    ),
  }),
};

export const DecisionActionCardApi = {
  name: "DecisionActionCard",
  schema: z.object({
    documentId: CommonSchemas.DynamicString,
    stageName: CommonSchemas.DynamicString,
    canApprove: CommonSchemas.DynamicBoolean,
    canReject: CommonSchemas.DynamicBoolean,
    canSubmit: CommonSchemas.DynamicBoolean,
    approveLabel: CommonSchemas.DynamicString.optional(),
    rejectLabel: CommonSchemas.DynamicString.optional(),
    submitLabel: CommonSchemas.DynamicString.optional(),
    helperText: CommonSchemas.DynamicString,
  }),
};

export const RedlineComposerCardApi = {
  name: "RedlineComposerCard",
  schema: z.object({
    documentId: CommonSchemas.DynamicString,
    pendingCount: CommonSchemas.DynamicNumber,
    canPropose: CommonSchemas.DynamicBoolean,
    canResolve: CommonSchemas.DynamicBoolean,
    sections: z.array(
      z.object({
        id: z.string(),
        heading: z.string(),
        body: z.string(),
      })
    ),
    pendingAmendments: z.array(
      z.object({
        id: z.string(),
        sectionId: z.string(),
        authorName: z.string(),
        rationale: z.string(),
      })
    ),
  }),
};

export const VoteCastCardApi = {
  name: "VoteCastCard",
  schema: z.object({
    documentId: CommonSchemas.DynamicString,
    voteSessionId: CommonSchemas.DynamicString,
    question: CommonSchemas.DynamicString,
    yeaCount: CommonSchemas.DynamicNumber,
    nayCount: CommonSchemas.DynamicNumber,
    abstainCount: CommonSchemas.DynamicNumber,
    quorumPercent: CommonSchemas.DynamicNumber,
    eligibleVoterCount: CommonSchemas.DynamicNumber,
    canVote: CommonSchemas.DynamicBoolean,
    canCloseVote: CommonSchemas.DynamicBoolean,
  }),
};

export const ClerkOverrideCardApi = {
  name: "ClerkOverrideCard",
  schema: z.object({
    documentId: CommonSchemas.DynamicString,
    currentStageId: CommonSchemas.DynamicString,
    published: CommonSchemas.DynamicBoolean,
    stages: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
      })
    ),
  }),
};

export const GuidedChecklistCardApi = {
  name: "GuidedChecklistCard",
  schema: z.object({
    title: CommonSchemas.DynamicString,
    subtitle: CommonSchemas.DynamicString,
    items: z.array(
      z.object({
        id: z.string(),
        label: z.string(),
        done: z.boolean(),
        actionName: z.string().optional(),
        actionContext: z.record(z.unknown()).optional(),
      })
    ),
  }),
};

export const ExportPanelCardApi = {
  name: "ExportPanelCard",
  schema: z.object({
    documentId: CommonSchemas.DynamicString,
    allowRedlined: CommonSchemas.DynamicBoolean,
  }),
};

export const WorkflowDiagnosticsCardApi = {
  name: "WorkflowDiagnosticsCard",
  schema: z.object({
    documentId: CommonSchemas.DynamicString,
    slaStatus: z.string(),
    summary: CommonSchemas.DynamicString,
    blockers: z.array(
      z.object({
        code: z.string(),
        severity: z.enum(["info", "warning", "blocking"]),
        stageName: z.string(),
        message: z.string(),
        dueAt: z.string().optional(),
      })
    ),
    activeBranches: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        completed: z.boolean(),
        approvalsCount: z.number(),
        requiredApprovals: z.number(),
        canAct: z.boolean(),
      })
    ),
    nextEligibleRoles: z.array(z.string()),
    canEvaluateSla: CommonSchemas.DynamicBoolean,
  }),
};

export const WorkflowDraftPreviewCardApi = {
  name: "WorkflowDraftPreviewCard",
  schema: z.object({
    workflowName: CommonSchemas.DynamicString,
    description: CommonSchemas.DynamicString,
    stageCount: CommonSchemas.DynamicNumber,
    transitionCount: CommonSchemas.DynamicNumber,
    stageNames: z.array(z.string()),
    explanation: z.array(z.string()),
    workflowJson: CommonSchemas.DynamicString,
    canInstall: CommonSchemas.DynamicBoolean,
    documentId: CommonSchemas.DynamicString.optional(),
    documentIdentifier: CommonSchemas.DynamicString.optional(),
  }),
};

export const hasItemsFunction = createFunctionImplementation(
  {
    name: "has_items",
    returnType: "boolean",
    schema: z.object({ count: z.number() }),
  },
  (args) => args.count > 0
);

export const OPEN_WORKFLOW_COMPONENT_APIS = [
  ColumnApi,
  RowApi,
  CardApi,
  TextApi,
  ButtonApi,
  WorkflowStatusCardApi,
  MetricStripCardApi,
  DecisionActionCardApi,
  RedlineComposerCardApi,
  VoteCastCardApi,
  ClerkOverrideCardApi,
  GuidedChecklistCardApi,
  ExportPanelCardApi,
  WorkflowDiagnosticsCardApi,
  WorkflowDraftPreviewCardApi,
];

export const openWorkflowSchemaCatalog = new Catalog(
  OPEN_WORKFLOW_CATALOG_ID,
  "1.0",
  OPEN_WORKFLOW_COMPONENT_APIS,
  [hasItemsFunction]
);
