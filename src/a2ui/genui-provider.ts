import { MessageProcessor, type ProcessableMessage } from "@a2ui/web_core";
import type {
  DocumentRevision,
  OpenWorkflowPluginManifest,
  RoleDefinition,
  TenantMember,
  WorkflowDefinition,
  WorkflowDocument,
} from "../core/types";
import { OPEN_WORKFLOW_CATALOG_ID, openWorkflowSchemaCatalog } from "./schemas";
import { buildRoleAdaptiveSurfaceMessages } from "./surface-composer";
import {
  generateWorkflowFromNaturalLanguage,
  summarizeAmendmentConflictsPlainEnglish,
  summarizeRevisionDiffPlainEnglish,
} from "./workflow-generator";

export interface GenUIContext {
  document: WorkflowDocument;
  workflow: WorkflowDefinition;
  member: TenantMember;
  role: RoleDefinition;
  plugins?: OpenWorkflowPluginManifest[];
  revisions?: DocumentRevision[];
}

export interface GenUIResponse {
  summary: string;
  messages: ProcessableMessage[];
  suggestedDraft?: {
    sectionHeading: string;
    body: string;
  };
  generatedWorkflow?: WorkflowDefinition;
}

export interface GenUIProvider {
  generateSurface(prompt: string, context: GenUIContext): Promise<GenUIResponse>;
}

export class LocalRuleGenUIProvider implements GenUIProvider {
  async generateSurface(prompt: string, context: GenUIContext): Promise<GenUIResponse> {
    const q = prompt.trim().toLowerCase();
    const surfaceId = `genui_prompt_${context.document.id.replace(/[^a-zA-Z0-9_]/g, "_")}`;

    const pluginIntents = (context.plugins ?? [])
      .filter((p) => p.enabled)
      .flatMap((p) => p.genuiIntents ?? []);

    const matchedIntent = pluginIntents.find((intent) =>
      intent.keywords.some((kw) => q.includes(kw.toLowerCase()))
    );

    if (matchedIntent) {
      const checklistItems = (matchedIntent.checklistItems ?? []).map((label, idx) => ({
        id: `plug_chk_${idx}`,
        label,
        done: false,
      }));
      return {
        summary: matchedIntent.summary,
        suggestedDraft: matchedIntent.draftSnippet
          ? { sectionHeading: "Plugin Suggested Clause", body: matchedIntent.draftSnippet }
          : undefined,
        messages: [
          {
            version: "1.0",
            createSurface: { surfaceId, catalogId: OPEN_WORKFLOW_CATALOG_ID },
          },
          {
            version: "1.0",
            updateComponents: {
              surfaceId,
              components: [
                {
                  id: "root",
                  component: "Column",
                  gap: 10,
                  children: checklistItems.length > 0 ? ["hdr", "chk"] : ["hdr"],
                },
                { id: "hdr", component: "Text", text: matchedIntent.summary, variant: "h2" },
                ...(checklistItems.length > 0
                  ? [
                      {
                        id: "chk",
                        component: "GuidedChecklistCard",
                        title: "Plugin Action Plan",
                        subtitle: `Matched plugin intent: ${matchedIntent.id}`,
                        items: checklistItems,
                      },
                    ]
                  : []),
              ] as never,
            },
          },
        ],
      };
    }

    if (
      q.includes("build a") ||
      q.includes("create a workflow") ||
      q.includes("workflow where") ||
      q.includes("send bills") ||
      q.includes("dual-refer") ||
      q.includes("parallel review")
    ) {
      const { workflow: generated, explanation } = generateWorkflowFromNaturalLanguage(prompt, {
        createdBy: context.member.uid,
      });
      return {
        summary: `Synthesized verified workflow "${generated.name}" with ${generated.stages.length} stages and ${generated.transitions.length} transitions.`,
        generatedWorkflow: generated,
        messages: [
          {
            version: "1.0",
            createSurface: { surfaceId, catalogId: OPEN_WORKFLOW_CATALOG_ID },
          },
          {
            version: "1.0",
            updateComponents: {
              surfaceId,
              components: [
                { id: "root", component: "Column", gap: 10, children: ["hdr", "wf_preview"] },
                { id: "hdr", component: "Text", text: "GenUI Plain-English Workflow Synthesizer", variant: "h2" },
                {
                  id: "wf_preview",
                  component: "WorkflowDraftPreviewCard",
                  workflowName: generated.name,
                  description: generated.description,
                  stageCount: generated.stages.length,
                  transitionCount: generated.transitions.length,
                  stageNames: generated.stages.map((s) => s.name),
                  explanation,
                  workflowJson: JSON.stringify(generated),
                  documentId: context.document.id,
                  documentIdentifier: context.document.identifier,
                  canInstall:
                    context.role.uiProfile === "admin" ||
                    context.role.permissions.includes("workflow:design"),
                },
              ] as never,
            },
          },
        ],
      };
    }

    if (
      q.includes("conflict") ||
      q.includes("summarize diff") ||
      q.includes("changelog") ||
      q.includes("plain english")
    ) {
      const conflictReport = summarizeAmendmentConflictsPlainEnglish(context.document);
      const revs = [...(context.revisions ?? [])].sort(
        (a, b) => a.versionNumber - b.versionNumber
      );
      const latestDiffText =
        revs.length >= 2
          ? summarizeRevisionDiffPlainEnglish(revs[revs.length - 2], revs[revs.length - 1])
          : `Document is currently at v${context.document.versionNumber} with no prior diff pair available.`;

      return {
        summary: `${conflictReport.summary} ${latestDiffText}`,
        messages: [
          {
            version: "1.0",
            createSurface: { surfaceId, catalogId: OPEN_WORKFLOW_CATALOG_ID },
          },
          {
            version: "1.0",
            updateComponents: {
              surfaceId,
              components: [
                { id: "root", component: "Column", gap: 10, children: ["hdr", "conflict_txt", "diff_txt"] },
                { id: "hdr", component: "Text", text: "Plain-English Conflict & Changelog Summary", variant: "h2" },
                { id: "conflict_txt", component: "Text", text: conflictReport.summary, variant: "body" },
                { id: "diff_txt", component: "Text", text: latestDiffText, variant: "caption" },
              ] as never,
            },
          },
        ],
      };
    }

    if (q.includes("amend") || q.includes("draft") || q.includes("redline") || q.includes("clause")) {
      const targetSection = context.document.sections[0];
      const suggestedText = targetSection
        ? `${targetSection.body}\n\nProvided further, that all electronic records generated under this section shall maintain an immutable audit trail and remain publicly accessible upon clerk certification.`
        : "Section 1. All records generated under this measure shall preserve an immutable audit history.";

      return {
        summary: `Prepared an A2UI amendment workbench and draft legislative clause for ${context.document.identifier}.`,
        suggestedDraft: {
          sectionHeading: targetSection?.heading || "New Section",
          body: suggestedText,
        },
        messages: [
          {
            version: "1.0",
            createSurface: { surfaceId, catalogId: OPEN_WORKFLOW_CATALOG_ID },
          },
          {
            version: "1.0",
            updateComponents: {
              surfaceId,
              components: [
                { id: "root", component: "Column", gap: 10, children: ["hdr", "desc", "redline"] },
                { id: "hdr", component: "Text", text: "GenUI Amendment Assistant", variant: "h2" },
                {
                  id: "desc",
                  component: "Text",
                  text: "Review the proposed audit-trail clause below or submit a direct redline to the active section.",
                  variant: "body",
                },
                {
                  id: "redline",
                  component: "RedlineComposerCard",
                  documentId: context.document.id,
                  pendingCount: context.document.amendments.filter((a) => a.status === "pending").length,
                  canPropose: true,
                  canResolve: context.role.uiProfile === "admin",
                  sections: context.document.sections.map((s) => ({
                    id: s.id,
                    heading: s.heading,
                    body: s.body,
                  })),
                  pendingAmendments: context.document.amendments
                    .filter((a) => a.status === "pending")
                    .map((a) => ({
                      id: a.id,
                      sectionId: a.sectionId,
                      authorName: a.authorName,
                      rationale: a.rationale,
                    })),
                },
              ] as never,
            },
          },
        ],
      };
    }

    if (q.includes("export") || q.includes("pdf") || q.includes("word") || q.includes("docx")) {
      return {
        summary: `Generated direct export controls for ${context.document.identifier}.`,
        messages: [
          {
            version: "1.0",
            createSurface: { surfaceId, catalogId: OPEN_WORKFLOW_CATALOG_ID },
          },
          {
            version: "1.0",
            updateComponents: {
              surfaceId,
              components: [
                { id: "root", component: "Column", gap: 10, children: ["hdr", "exp"] },
                { id: "hdr", component: "Text", text: "GenUI Export Bar", variant: "h2" },
                {
                  id: "exp",
                  component: "ExportPanelCard",
                  documentId: context.document.id,
                  allowRedlined: context.role.uiProfile !== "public",
                },
              ] as never,
            },
          },
        ],
      };
    }

    if (q.includes("checklist") || q.includes("next") || q.includes("help") || q.includes("what")) {
      const stage = context.workflow.stages.find((s) => s.id === context.document.currentStageId);
      return {
        summary: `Generated guided next steps for ${context.member.displayName} at stage "${stage?.name ?? context.document.currentStageId}".`,
        messages: [
          {
            version: "1.0",
            createSurface: { surfaceId, catalogId: OPEN_WORKFLOW_CATALOG_ID },
          },
          {
            version: "1.0",
            updateComponents: {
              surfaceId,
              components: [
                {
                  id: "root",
                  component: "GuidedChecklistCard",
                  title: `Guided Actions for ${context.role.name}`,
                  subtitle: `Current stage: ${stage?.name ?? context.document.currentStageId}`,
                  items: [
                    {
                      id: "step-1",
                      label: "Inspect active stage requirements and approvals",
                      done: context.document.approvals.some((a) => a.stageId === context.document.currentStageId),
                    },
                    {
                      id: "step-2",
                      label: "Resolve pending counsel redlines",
                      done: context.document.amendments.every((a) => a.status !== "pending"),
                    },
                    {
                      id: "step-3",
                      label: "Export clean PDF briefing",
                      done: false,
                      actionName: "export_document",
                      actionContext: { documentId: context.document.id, format: "pdf", mode: "clean" },
                    },
                  ],
                },
              ] as never,
            },
          },
        ],
      };
    }

    return {
      summary: `Generated adaptive A2UI controls for ${context.document.identifier} (${context.role.name}).`,
      messages: buildRoleAdaptiveSurfaceMessages({
        surfaceId,
        document: context.document,
        workflow: context.workflow,
        member: context.member,
        role: context.role,
      }),
    };
  }
}

export class RemoteGenUIProvider implements GenUIProvider {
  private readonly endpoint: string;
  private readonly fallback = new LocalRuleGenUIProvider();

  constructor(endpoint: string) {
    this.endpoint = endpoint;
  }

  async generateSurface(prompt: string, context: GenUIContext): Promise<GenUIResponse> {
    try {
      const response = await fetch(this.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt, context }),
      });
      if (!response.ok) {
        return this.fallback.generateSurface(prompt, context);
      }
      const data = (await response.json()) as GenUIResponse;
      if (!data || !Array.isArray(data.messages) || data.messages.length === 0) {
        return this.fallback.generateSurface(prompt, context);
      }
      return data;
    } catch {
      return this.fallback.generateSurface(prompt, context);
    }
  }
}

export interface GeminiGenUIProviderOptions {
  apiKey?: string;
  model?: string;
  fetchImpl?: typeof fetch;
  fallback?: GenUIProvider;
}

export class GeminiGenUIProvider implements GenUIProvider {
  private readonly apiKey?: string;
  private readonly model: string;
  private readonly fetchImpl: typeof fetch;
  private readonly fallback: GenUIProvider;

  constructor(options?: GeminiGenUIProviderOptions) {
    this.apiKey = options?.apiKey;
    this.model = options?.model || "gemini-2.5-flash";
    this.fetchImpl = options?.fetchImpl ?? fetch;
    this.fallback = options?.fallback ?? new LocalRuleGenUIProvider();
  }

  async generateSurface(prompt: string, context: GenUIContext): Promise<GenUIResponse> {
    if (!this.apiKey) {
      return this.fallback.generateSurface(prompt, context);
    }

    const surfaceId = `genui_ai_${context.document.id.replace(/[^a-zA-Z0-9_]/g, "_")}`;
    const instruction = [
      "You are an A2UI v1.0 UI generator for Open Workflow.",
      `Output valid JSON with keys { "summary": string, "messages": ProcessableMessage[] }.`,
      `Use catalogId "${OPEN_WORKFLOW_CATALOG_ID}" and surfaceId "${surfaceId}".`,
      "Only use component names: Column, Row, Card, Text, Button, GuidedChecklistCard, ExportPanelCard, DecisionActionCard, WorkflowDiagnosticsCard, WorkflowDraftPreviewCard.",
      "All component ids MUST be valid UAX #31 identifiers using letters, digits, and underscores only (never hyphens).",
      "Use root component id 'root'.",
    ].join(" ");

    const userContext = JSON.stringify({
      prompt,
      document: {
        id: context.document.id,
        identifier: context.document.identifier,
        title: context.document.title,
        submissionKind: context.document.submissionKind ?? "document",
        stageId: context.document.currentStageId,
        versionNumber: context.document.versionNumber,
        artifactCount: context.document.artifacts?.length ?? 0,
      },
      role: context.role.name,
      uiProfile: context.role.uiProfile,
      plugins: (context.plugins ?? [])
        .filter((p) => p.enabled)
        .map((p) => ({
          id: p.id,
          name: p.name,
          genuiIntents: p.genuiIntents ?? [],
        })),
    });

    try {
      const resp = await this.fetchImpl(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: instruction }] },
            contents: [{ role: "user", parts: [{ text: userContext }] }],
            generationConfig: { responseMimeType: "application/json" },
          }),
        }
      );

      if (!resp.ok) {
        return this.fallback.generateSurface(prompt, context);
      }

      const json = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) {
        return this.fallback.generateSurface(prompt, context);
      }

      const candidate = JSON.parse(rawText) as GenUIResponse;
      if (!candidate || !Array.isArray(candidate.messages) || candidate.messages.length === 0) {
        return this.fallback.generateSurface(prompt, context);
      }

      const processor = new MessageProcessor([openWorkflowSchemaCatalog as never]);
      const errors = processor.processMessagesWithErrors(candidate.messages);
      processor.dispose();

      if (errors.length > 0) {
        return this.fallback.generateSurface(prompt, context);
      }

      return candidate;
    } catch {
      return this.fallback.generateSurface(prompt, context);
    }
  }
}
