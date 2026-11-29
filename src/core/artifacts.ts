import { strFromU8, unzipSync, zipSync } from "fflate";
import { sha256BytesHex } from "./audit-ledger";
import type {
  ArchiveEntrySummary,
  ArtifactDiffEntry,
  ArtifactValidationIssue,
  ArtifactValidationReport,
  SubmissionKind,
  WorkflowArtifact,
  WorkflowDocument,
} from "./types";

export const DISALLOWED_EXECUTABLE_EXTENSIONS = [
  ".exe",
  ".dll",
  ".bat",
  ".cmd",
  ".sh",
  ".msi",
  ".app",
  ".dmg",
  ".scr",
  ".vbs",
  ".ps1",
  ".com",
] as const;

const MIME_BY_EXTENSION: Record<string, string> = {
  ".zip": "application/zip",
  ".json": "application/json",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".html": "text/html",
  ".css": "text/css",
  ".js": "application/javascript",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".mp4": "video/mp4",
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

export function inferMimeType(filename: string): string {
  const lower = filename.toLowerCase();
  const dot = lower.lastIndexOf(".");
  if (dot < 0) return "application/octet-stream";
  const ext = lower.slice(dot);
  return MIME_BY_EXTENSION[ext] ?? "application/octet-stream";
}

export function sanitizeArchivePath(rawPath: string): { safe: boolean; normalized: string } {
  if (!rawPath || rawPath.includes("\0")) {
    return { safe: false, normalized: "" };
  }
  const replaced = rawPath.replace(/\\/g, "/").trim();
  if (!replaced || replaced.startsWith("/") || /^[A-Za-z]:/.test(replaced)) {
    return { safe: false, normalized: replaced };
  }
  const segments = replaced.split("/").filter((s) => s.length > 0 && s !== ".");
  if (segments.length === 0) {
    return { safe: false, normalized: "" };
  }
  if (segments.some((s) => s === "..")) {
    return { safe: false, normalized: replaced };
  }
  return { safe: true, normalized: segments.join("/") };
}

export interface InspectZipOptions {
  maxEntries?: number;
  maxTotalUncompressedBytes?: number;
  maxPreviewBytes?: number;
}

export interface InspectZipResult {
  entries: ArchiveEntrySummary[];
  issues: ArtifactValidationIssue[];
  extractedJsonFiles: Record<string, unknown>;
}

export async function inspectZipArchive(
  bytes: Uint8Array,
  options?: InspectZipOptions
): Promise<InspectZipResult> {
  const maxEntries = options?.maxEntries ?? 500;
  const maxTotalBytes = options?.maxTotalUncompressedBytes ?? 100 * 1024 * 1024;
  const maxPreviewBytes = options?.maxPreviewBytes ?? 16384;

  const issues: ArtifactValidationIssue[] = [];
  const entries: ArchiveEntrySummary[] = [];
  const extractedJsonFiles: Record<string, unknown> = {};

  let unzipped: Record<string, Uint8Array>;
  try {
    unzipped = unzipSync(bytes);
  } catch (err) {
    issues.push({
      severity: "error",
      code: "ZIP_CORRUPT",
      message: `Unable to unpack zip archive: ${err instanceof Error ? err.message : "invalid zip data"}`,
    });
    return { entries, issues, extractedJsonFiles };
  }

  const rawPaths = Object.keys(unzipped).sort();
  if (rawPaths.length > maxEntries) {
    issues.push({
      severity: "error",
      code: "ZIP_TOO_MANY_ENTRIES",
      message: `Archive contains ${rawPaths.length} entries, exceeding limit of ${maxEntries}.`,
    });
  }

  let totalBytes = 0;
  for (const rawPath of rawPaths) {
    if (rawPath.endsWith("/")) {
      continue;
    }
    const check = sanitizeArchivePath(rawPath);
    if (!check.safe) {
      issues.push({
        severity: "error",
        code: "ZIP_SLIP_PATH",
        path: rawPath,
        message: `Unsafe archive entry path "${rawPath}" blocked.`,
      });
      continue;
    }
    const content = unzipped[rawPath];
    totalBytes += content.byteLength;
    const mimeType = inferMimeType(check.normalized);
    const sha256 = await sha256BytesHex(content);
    let previewText: string | undefined;

    const lower = check.normalized.toLowerCase();
    const isTextLike =
      lower.endsWith(".json") ||
      lower.endsWith(".txt") ||
      lower.endsWith(".md") ||
      lower.endsWith(".csv") ||
      lower.endsWith(".xml");

    if (isTextLike && content.byteLength <= maxPreviewBytes) {
      previewText = strFromU8(content);
      if (lower.endsWith(".json")) {
        try {
          extractedJsonFiles[check.normalized] = JSON.parse(previewText);
        } catch {
          issues.push({
            severity: "warning",
            code: "INVALID_JSON_ENTRY",
            path: check.normalized,
            message: `JSON file "${check.normalized}" could not be parsed.`,
          });
        }
      }
    }

    entries.push({
      path: check.normalized,
      sizeBytes: content.byteLength,
      mimeType,
      sha256,
      previewText,
    });
  }

  if (totalBytes > maxTotalBytes) {
    issues.push({
      severity: "error",
      code: "ZIP_UNCOMPRESSED_LIMIT",
      message: `Archive uncompressed size (${totalBytes} bytes) exceeds limit of ${maxTotalBytes} bytes.`,
    });
  }

  return { entries, issues, extractedJsonFiles };
}

export function packFilesIntoZip(files: Array<{ path: string; bytes: Uint8Array }>): Uint8Array {
  const archiveMap: Record<string, Uint8Array> = {};
  for (const file of files) {
    const check = sanitizeArchivePath(file.path);
    if (!check.safe) {
      throw new Error(`Unsafe file path "${file.path}" cannot be packed into zip archive`);
    }
    archiveMap[check.normalized] = file.bytes;
  }
  return zipSync(archiveMap, { level: 6 });
}

export function computeArtifactDiffs(
  previous: WorkflowArtifact[],
  next: WorkflowArtifact[]
): ArtifactDiffEntry[] {
  const prevMap = new Map<string, { sha256: string; sizeBytes: number }>();
  const nextMap = new Map<string, { sha256: string; sizeBytes: number }>();

  for (const art of previous) {
    prevMap.set(art.path, { sha256: art.sha256, sizeBytes: art.sizeBytes });
    for (const entry of art.archiveEntries ?? []) {
      prevMap.set(`${art.path}::${entry.path}`, {
        sha256: entry.sha256,
        sizeBytes: entry.sizeBytes,
      });
    }
  }

  for (const art of next) {
    nextMap.set(art.path, { sha256: art.sha256, sizeBytes: art.sizeBytes });
    for (const entry of art.archiveEntries ?? []) {
      nextMap.set(`${art.path}::${entry.path}`, {
        sha256: entry.sha256,
        sizeBytes: entry.sizeBytes,
      });
    }
  }

  const allPaths = Array.from(new Set([...prevMap.keys(), ...nextMap.keys()])).sort();
  const diffs: ArtifactDiffEntry[] = [];

  for (const p of allPaths) {
    const before = prevMap.get(p);
    const after = nextMap.get(p);
    if (!before && after) {
      diffs.push({
        path: p,
        status: "added",
        nextSha256: after.sha256,
        nextSizeBytes: after.sizeBytes,
      });
    } else if (before && !after) {
      diffs.push({
        path: p,
        status: "removed",
        previousSha256: before.sha256,
        previousSizeBytes: before.sizeBytes,
      });
    } else if (before && after) {
      if (before.sha256 !== after.sha256) {
        diffs.push({
          path: p,
          status: "modified",
          previousSha256: before.sha256,
          nextSha256: after.sha256,
          previousSizeBytes: before.sizeBytes,
          nextSizeBytes: after.sizeBytes,
        });
      } else {
        diffs.push({
          path: p,
          status: "unchanged",
          previousSha256: before.sha256,
          nextSha256: after.sha256,
          previousSizeBytes: before.sizeBytes,
          nextSizeBytes: after.sizeBytes,
        });
      }
    }
  }

  return diffs;
}

export interface RevenueSplitResult {
  grossCents: number;
  platformFeeCents: number;
  creatorNetCents: number;
  platformFeePercent: number;
  creatorPercent: number;
}

export function calculateRevenueSplit(
  priceCents: number,
  platformFeeBps: number
): RevenueSplitResult {
  const grossCents = Math.max(0, Math.round(Number.isFinite(priceCents) ? priceCents : 0));
  const clampedBps = Math.min(10000, Math.max(0, Math.round(Number.isFinite(platformFeeBps) ? platformFeeBps : 0)));
  const platformFeeCents = Math.round((grossCents * clampedBps) / 10000);
  const creatorNetCents = Math.max(0, grossCents - platformFeeCents);
  const platformFeePercent = Number((clampedBps / 100).toFixed(2));
  const creatorPercent = Number(((10000 - clampedBps) / 100).toFixed(2));
  return {
    grossCents,
    platformFeeCents,
    creatorNetCents,
    platformFeePercent,
    creatorPercent,
  };
}

export interface ArtifactValidationContext {
  document: WorkflowDocument;
  artifact: WorkflowArtifact;
  artifacts: WorkflowArtifact[];
  bytes?: Uint8Array;
  archiveEntries?: ArchiveEntrySummary[];
  extractedJsonFiles?: Record<string, unknown>;
}

export interface ArtifactValidator {
  id: string;
  name: string;
  supportedSubmissionKinds?: SubmissionKind[];
  validate(
    ctx: ArtifactValidationContext
  ): Promise<ArtifactValidationReport> | ArtifactValidationReport;
}

function hasDisallowedExecutableExtension(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return DISALLOWED_EXECUTABLE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export const DEFAULT_SAFE_BUNDLE_VALIDATOR: ArtifactValidator = {
  id: "core-safe-bundle-validator",
  name: "Core Safe Bundle Scanner",
  validate(ctx) {
    const issues: ArtifactValidationIssue[] = [];
    const checkedAt = new Date().toISOString();

    const topCheck = sanitizeArchivePath(ctx.artifact.path);
    if (!topCheck.safe) {
      issues.push({
        severity: "error",
        code: "UNSAFE_ARTIFACT_PATH",
        path: ctx.artifact.path,
        message: `Artifact path "${ctx.artifact.path}" is not allowed.`,
      });
    }
    if (hasDisallowedExecutableExtension(ctx.artifact.filename)) {
      issues.push({
        severity: "error",
        code: "DISALLOWED_EXECUTABLE",
        path: ctx.artifact.filename,
        message: `Executable file "${ctx.artifact.filename}" is blocked for security.`,
      });
    }

    for (const entry of ctx.archiveEntries ?? []) {
      const entryCheck = sanitizeArchivePath(entry.path);
      if (!entryCheck.safe) {
        issues.push({
          severity: "error",
          code: "ZIP_SLIP_PATH",
          path: entry.path,
          message: `Archive entry "${entry.path}" uses an unsafe path.`,
        });
      }
      if (hasDisallowedExecutableExtension(entry.path)) {
        issues.push({
          severity: "error",
          code: "DISALLOWED_EXECUTABLE",
          path: entry.path,
          message: `Executable archive entry "${entry.path}" is blocked for security.`,
        });
      }
    }

    return {
      validatorId: "core-safe-bundle-validator",
      valid: !issues.some((i) => i.severity === "error"),
      issues,
      checkedAt,
    };
  },
};

export function mergeValidationReports(
  reports: ArtifactValidationReport[]
): ArtifactValidationReport {
  const issues: ArtifactValidationIssue[] = [];
  let extractedManifest: Record<string, unknown> | undefined;
  let checkedAt = new Date().toISOString();

  for (const report of reports) {
    issues.push(...report.issues);
    checkedAt = report.checkedAt || checkedAt;
    if (!extractedManifest && report.extractedManifest) {
      extractedManifest = report.extractedManifest;
    }
  }

  return {
    validatorId: reports.map((r) => r.validatorId).join("+") || "none",
    valid: reports.every((r) => r.valid) && !issues.some((i) => i.severity === "error"),
    issues,
    checkedAt,
    extractedManifest,
  };
}
