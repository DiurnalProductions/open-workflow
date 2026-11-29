import { z } from "zod";
import type { FulfillmentAdapter } from "../adapters/types";
import type { ArtifactValidator } from "../core/artifacts";
import type {
  ArtifactValidationIssue,
  DocumentTemplate,
  OpenWorkflowPluginManifest,
  RoleDefinition,
  SubmissionFulfillmentRecord,
  WorkflowDefinition,
} from "../core/types";
import type { OpenWorkflowCodePlugin } from "./registry";

export const MurderMysteryManifestSchema = z.object({
  title: z.string().min(1),
  synopsis: z.string().min(1),
  version: z.string().optional(),
  author: z.string().optional(),
  playerCount: z
    .object({
      min: z.number().int().min(1),
      max: z.number().int().min(1),
    })
    .optional(),
  estimatedMinutes: z.number().int().positive().optional(),
  difficulty: z.enum(["casual", "standard", "hard", "expert"]).optional(),
  entryAsset: z.string().optional(),
  suspects: z
    .array(
      z.object({
        id: z.string().min(1),
        name: z.string().min(1),
        role: z.string().min(1),
        bio: z.string().optional(),
      })
    )
    .min(2),
  clues: z
    .array(
      z.object({
        id: z.string().min(1),
        title: z.string().min(1),
        file: z.string().optional(),
        description: z.string().optional(),
      })
    )
    .min(1),
  solution: z.object({
    culpritId: z.string().min(1),
    explanation: z.string().min(1),
  }),
  tags: z.array(z.string()).optional(),
});

export type MurderMysteryManifest = z.infer<typeof MurderMysteryManifestSchema>;

export interface MurderMysteryValidatorOptions {
  manifestFilename?: string;
  strictManifest?: boolean;
  maxArchiveBytes?: number;
}

export function createMurderMysteryBoxValidator(
  options?: MurderMysteryValidatorOptions
): ArtifactValidator {
  const manifestFilename = (options?.manifestFilename || "manifest.json").toLowerCase();
  const maxArchiveBytes = options?.maxArchiveBytes ?? 150 * 1024 * 1024;

  return {
    id: "murder-mystery-box-validator",
    name: "Murder Mystery Box Bundle Validator",
    supportedSubmissionKinds: ["archive", "file_bundle", "hybrid"],
    validate(ctx) {
      const checkedAt = new Date().toISOString();
      const issues: ArtifactValidationIssue[] = [];

      const docText = `${ctx.document.documentType} ${ctx.document.templateId ?? ""} ${ctx.document.title}`.toLowerCase();
      const isMysteryContext =
        Boolean(options?.strictManifest) ||
        docText.includes("murder") ||
        docText.includes("mystery") ||
        docText.includes("game box") ||
        (ctx.artifact.tags ?? []).some((t) => /mystery|game-box|marketplace/i.test(t));

      const jsonFiles = ctx.extractedJsonFiles ?? {};
      const manifestKey = Object.keys(jsonFiles).find(
        (key) => key.toLowerCase() === manifestFilename || key.toLowerCase().endsWith(`/${manifestFilename}`)
      );

      if (!isMysteryContext && !manifestKey) {
        return {
          validatorId: "murder-mystery-box-validator",
          valid: true,
          issues: [],
          checkedAt,
        };
      }

      if (ctx.artifact.sizeBytes > maxArchiveBytes) {
        issues.push({
          severity: "error",
          code: "BOX_ARCHIVE_TOO_LARGE",
          path: ctx.artifact.path,
          message: `Bundle size (${ctx.artifact.sizeBytes} bytes) exceeds maximum allowed (${maxArchiveBytes} bytes).`,
        });
      }

      if (!manifestKey) {
        issues.push({
          severity: "error",
          code: "MISSING_MANIFEST_JSON",
          path: manifestFilename,
          message: `Required "${manifestFilename}" was not found inside the uploaded archive.`,
        });
        return {
          validatorId: "murder-mystery-box-validator",
          valid: false,
          issues,
          checkedAt,
        };
      }

      const rawManifest = jsonFiles[manifestKey];
      const parsed = MurderMysteryManifestSchema.safeParse(rawManifest);
      if (!parsed.success) {
        for (const zodIssue of parsed.error.issues) {
          issues.push({
            severity: "error",
            code: "INVALID_MANIFEST_SCHEMA",
            path: `${manifestKey}#${zodIssue.path.join(".")}`,
            message: `${zodIssue.path.join(".") || "manifest"}: ${zodIssue.message}`,
          });
        }
        return {
          validatorId: "murder-mystery-box-validator",
          valid: false,
          issues,
          checkedAt,
        };
      }

      const manifest = parsed.data;
      const suspectIds = new Set(manifest.suspects.map((s) => s.id));
      if (!suspectIds.has(manifest.solution.culpritId)) {
        issues.push({
          severity: "error",
          code: "INVALID_CULPRIT_REF",
          path: `${manifestKey}#solution.culpritId`,
          message: `Solution culpritId "${manifest.solution.culpritId}" does not match any suspect id.`,
        });
      }

      const entryPaths = new Set((ctx.archiveEntries ?? []).map((e) => e.path.toLowerCase()));
      const manifestPrefix = manifestKey.includes("/")
        ? `${manifestKey.slice(0, manifestKey.lastIndexOf("/") + 1).toLowerCase()}`
        : "";

      const hasAsset = (ref: string): boolean => {
        const cleaned = ref.replace(/^\.?\//, "").toLowerCase();
        return entryPaths.has(cleaned) || entryPaths.has(`${manifestPrefix}${cleaned}`);
      };

      if (manifest.entryAsset && !hasAsset(manifest.entryAsset)) {
        issues.push({
          severity: "error",
          code: "MISSING_ENTRY_ASSET",
          path: manifest.entryAsset,
          message: `Manifest entryAsset "${manifest.entryAsset}" is missing from the zip bundle.`,
        });
      }

      for (const clue of manifest.clues) {
        if (clue.file && !hasAsset(clue.file)) {
          issues.push({
            severity: "error",
            code: "MISSING_CLUE_FILE",
            path: clue.file,
            message: `Clue "${clue.title}" references missing file "${clue.file}".`,
          });
        }
      }

      const hasVisualMedia = (ctx.archiveEntries ?? []).some((e) =>
        /\.(png|jpe?g|webp|svg)$/i.test(e.path)
      );
      if (!hasVisualMedia) {
        issues.push({
          severity: "warning",
          code: "NO_COVER_OR_IMAGE_ASSET",
          message: "No image assets (.png/.jpg/.webp/.svg) detected; adding cover art improves storefront conversion.",
        });
      }

      return {
        validatorId: "murder-mystery-box-validator",
        valid: !issues.some((i) => i.severity === "error"),
        issues,
        checkedAt,
        extractedManifest: manifest as unknown as Record<string, unknown>,
      };
    },
  };
}

export interface GameHarnessFulfillmentOptions {
  harnessName?: string;
  baseEmbedUrl?: string;
}

export function createGameHarnessFulfillmentAdapter(
  options?: GameHarnessFulfillmentOptions
): FulfillmentAdapter {
  const targetName = options?.harnessName || "Game Harness Catalog";
  const baseEmbedUrl = (options?.baseEmbedUrl || "/api/open-workflow/harness").replace(/\/+$/, "");

  return {
    id: "game-harness-embed",
    name: targetName,
    async fulfillRelease({ tenant, document, artifacts }): Promise<SubmissionFulfillmentRecord> {
      const fulfilledAt = new Date().toISOString();
      const primaryArtifact =
        artifacts.find((a) => a.kind === "archive" && a.validation?.valid !== false) ??
        artifacts.find((a) => a.validation?.valid !== false) ??
        artifacts[0];

      if (!primaryArtifact) {
        return {
          adapterId: "game-harness-embed",
          targetName,
          status: "failed",
          fulfilledAt,
          error: "No valid artifact bundle attached to embed into the game harness.",
        };
      }

      if (primaryArtifact.validation && !primaryArtifact.validation.valid) {
        return {
          adapterId: "game-harness-embed",
          targetName,
          status: "failed",
          fulfilledAt,
          error: "Primary artifact bundle failed validation and cannot be embedded.",
        };
      }

      const externalId = `harness-${tenant.id}-${document.id}-v${document.versionNumber}`;
      const embedUrl = `${baseEmbedUrl}/${encodeURIComponent(tenant.id)}/${encodeURIComponent(document.id)}`;
      const manifestUrl = `${embedUrl}?format=manifest`;

      return {
        adapterId: "game-harness-embed",
        targetName,
        status: "embedded",
        externalId,
        embedUrl,
        manifestUrl,
        fulfilledAt,
        payload: {
          submissionId: document.id,
          identifier: document.identifier,
          title: document.title,
          versionNumber: document.versionNumber,
          primaryArtifactId: primaryArtifact.id,
          primaryFilename: primaryArtifact.filename,
          bundleSha256: primaryArtifact.sha256,
          archiveEntryCount: primaryArtifact.archiveEntries?.length ?? 0,
          extractedManifest: primaryArtifact.validation?.extractedManifest ?? null,
          commerce: document.commerce ?? null,
        },
      };
    },
    async revokeRelease(): Promise<void> {
      return;
    },
  };
}

export const CREATOR_MARKETPLACE_ROLES: RoleDefinition[] = [
  {
    id: "creator_submitter",
    name: "Creator Submitter",
    description: "Uploads zip bundles or file collections, configures pricing, and responds to revision requests.",
    uiProfile: "basic",
    permissions: [
      "document:create",
      "document:read",
      "document:edit",
      "document:comment",
      "document:export",
      "workflow:transition",
    ],
  },
  {
    id: "marketplace_curator",
    name: "Marketplace Curator",
    description: "Playtests creator submissions, sends boxes back for revisions, or approves and embeds them into the game harness.",
    uiProfile: "admin",
    permissions: [
      "document:create",
      "document:read",
      "document:edit",
      "document:redline",
      "document:comment",
      "document:export",
      "workflow:design",
      "workflow:transition",
      "workflow:approve",
      "workflow:reject",
      "workflow:override",
      "public:publish",
      "public:unpublish",
      "template:manage",
      "users:manage",
      "tenant:manage",
    ],
  },
];

export const CREATOR_MARKETPLACE_WORKFLOW: WorkflowDefinition = {
  id: "wf-creator-marketplace-box",
  name: "Creator Bundle & Game Box Approval",
  description:
    "Creator uploads a zip or file collection, passes automated manifest validation, undergoes curator playtesting (with send-back loop), and embeds directly into the game harness storefront.",
  domain: "marketplace",
  version: 1,
  isTemplate: true,
  createdBy: "plugin:creator-marketplace",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  stages: [
    {
      id: "creator_submission",
      name: "Creator Draft & Bundle Upload",
      description: "Upload your .zip package or multi-file collection, inspect validation checks, and set storefront pricing.",
      order: 1,
      kind: "draft",
      editableByRoles: ["creator_submitter", "marketplace_curator", "chief_clerk_admin"],
      redlineByRoles: ["marketplace_curator", "chief_clerk_admin"],
      approverRoles: ["marketplace_curator", "chief_clerk_admin"],
      voterRoles: [],
      requiredApprovals: 1,
    },
    {
      id: "automated_validation",
      name: "Automated Bundle & Safety Scan",
      description: "Verifies archive integrity, blocks unsafe executables, and checks manifest.json structure.",
      order: 2,
      kind: "review",
      editableByRoles: ["marketplace_curator", "chief_clerk_admin"],
      redlineByRoles: ["marketplace_curator", "chief_clerk_admin"],
      approverRoles: ["marketplace_curator", "chief_clerk_admin"],
      voterRoles: [],
      requiredApprovals: 1,
    },
    {
      id: "curator_playtest",
      name: "Curator Playtest & Quality Gate",
      description: "Curator playtests the mystery box and either approves for game harness embedding or sends it back to the creator with notes.",
      order: 3,
      kind: "approval",
      editableByRoles: ["marketplace_curator", "chief_clerk_admin"],
      redlineByRoles: ["marketplace_curator", "chief_clerk_admin"],
      approverRoles: ["marketplace_curator", "chief_clerk_admin"],
      voterRoles: [],
      requiredApprovals: 1,
    },
    {
      id: "harness_embedded",
      name: "Approved & Embedded in Game Harness",
      description: "Ready for live game harness embed and storefront purchases with automated creator revenue splits.",
      order: 4,
      kind: "publish",
      editableByRoles: ["marketplace_curator", "chief_clerk_admin"],
      redlineByRoles: [],
      approverRoles: ["marketplace_curator", "chief_clerk_admin"],
      voterRoles: [],
      requiredApprovals: 1,
    },
    {
      id: "archived_rejected",
      name: "Archived / Declined",
      description: "Closed submission not published to the storefront.",
      order: 5,
      kind: "terminal",
      editableByRoles: [],
      redlineByRoles: [],
      approverRoles: [],
      voterRoles: [],
      requiredApprovals: 0,
    },
  ],
  transitions: [
    {
      id: "tr-mkt-submit",
      label: "Submit Bundle for Validation",
      fromStageId: "creator_submission",
      toStageId: "automated_validation",
      trigger: "submit",
      allowedRoles: ["*"],
      autoExecute: true,
    },
    {
      id: "tr-mkt-val-pass",
      label: "Advance to Curator Playtest",
      fromStageId: "automated_validation",
      toStageId: "curator_playtest",
      trigger: "approve",
      allowedRoles: ["*"],
      autoExecute: true,
    },
    {
      id: "tr-mkt-val-back",
      label: "Send Back for Bundle Fixes",
      fromStageId: "automated_validation",
      toStageId: "creator_submission",
      trigger: "reject",
      allowedRoles: ["*"],
      autoExecute: true,
    },
    {
      id: "tr-mkt-approve",
      label: "Approve & Embed into Game Harness",
      fromStageId: "curator_playtest",
      toStageId: "harness_embedded",
      trigger: "approve",
      allowedRoles: ["*"],
      autoExecute: true,
    },
    {
      id: "tr-mkt-send-back",
      label: "Send Back for Revisions",
      fromStageId: "curator_playtest",
      toStageId: "creator_submission",
      trigger: "reject",
      allowedRoles: ["*"],
      autoExecute: true,
    },
  ],
};

export const MURDER_MYSTERY_BOX_TEMPLATE: DocumentTemplate = {
  id: "tpl-murder-mystery-box",
  name: "Murder Mystery Box Submission",
  description:
    "Creator-submitted zip archive or file collection containing manifest.json, suspect dossiers, clues, and media assets for the game harness.",
  domain: "marketplace",
  documentType: "Murder Mystery Box",
  submissionKind: "archive",
  acceptedExtensions: [".zip", ".json", ".png", ".jpg", ".jpeg", ".webp", ".mp3", ".pdf", ".md"],
  defaultCommerce: {
    enabled: true,
    priceCents: 1499,
    currency: "usd",
    platformFeeBps: 1000,
    licenseType: "single-group-digital",
  },
  defaultWorkflowId: CREATOR_MARKETPLACE_WORKFLOW.id,
  identifierPrefix: "BOX",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  fields: [
    { key: "playerRange", label: "Player Count (e.g. 4-8)", type: "text", defaultValue: "4-8" },
    { key: "estimatedMinutes", label: "Estimated Playtime (Minutes)", type: "number", defaultValue: 90 },
    {
      key: "difficulty",
      label: "Difficulty",
      type: "select",
      options: ["casual", "standard", "hard", "expert"],
      defaultValue: "standard",
    },
    { key: "contentRating", label: "Content Rating", type: "text", defaultValue: "PG-13" },
  ],
  defaultSections: [
    {
      id: "sec-box-overview",
      heading: "1. Storefront Synopsis & Premise",
      body: "Describe the setting, victim, and mystery hook shown to buyers before purchasing.",
      order: 1,
    },
    {
      id: "sec-box-playtest",
      heading: "2. Playtest & Hosting Notes",
      body: "Include host setup instructions, spoiler-free guidance, and any special audio/image assets bundled in the zip.",
      order: 2,
    },
  ],
};

export const CREATOR_MARKETPLACE_PLUGIN: OpenWorkflowPluginManifest = {
  id: "diurnal.creator-marketplace",
  name: "Creator Marketplace & Game Box Studio",
  version: "1.0.0",
  description:
    "Adds zip/file-bundle approval workflows with send-back loops, Murder Mystery manifest validation, game harness embedding, and creator revenue-share cards.",
  author: "Diurnal Productions",
  domain: "marketplace",
  enabled: true,
  source: "builtin",
  roles: CREATOR_MARKETPLACE_ROLES,
  workflows: [CREATOR_MARKETPLACE_WORKFLOW],
  documentTemplates: [MURDER_MYSTERY_BOX_TEMPLATE],
  widgets: [
    {
      id: "w-marketplace-submission-checklist",
      title: "Creator Box Readiness Checklist",
      slot: "document_footer",
      kind: "checklist",
      visibleToProfiles: ["admin", "basic"],
      config: {
        items: [
          "Upload .zip or file collection containing manifest.json",
          "Confirm all suspect IDs, clues, and referenced assets pass validation",
          "Set storefront price and verify Stripe Connect payout onboarding",
        ],
      },
    },
  ],
  genuiIntents: [
    {
      id: "intent-mystery-review",
      keywords: ["mystery", "box", "zip", "bundle", "playtest", "harness", "payout"],
      summary: "Creator Marketplace Playtest & Bundle Verification Checklist",
      checklistItems: [
        "Verify manifest.json schema and culprit reference",
        "Playtest clue progression for dead ends",
        "Confirm storefront price and creator payout split",
        "Approve to embed in Game Harness or Send Back with revision notes",
      ],
    },
  ],
};

export function createCreatorMarketplaceCodePlugin(options?: {
  validator?: MurderMysteryValidatorOptions;
  fulfillment?: GameHarnessFulfillmentOptions;
}): OpenWorkflowCodePlugin {
  return {
    ...CREATOR_MARKETPLACE_PLUGIN,
    validators: [createMurderMysteryBoxValidator(options?.validator)],
    fulfillmentAdapters: [createGameHarnessFulfillmentAdapter(options?.fulfillment)],
  };
}
