import type { DocumentRevision } from "./types";

export interface AuditSignature {
  signerUid: string;
  signerName: string;
  signerRole: string;
  statement: string;
  signedAt: string;
  digest: string;
}

export interface ChainVerificationResult {
  valid: boolean;
  checkedCount: number;
  headHash: string | null;
  brokenAtVersion?: number;
  reason?: string;
}

function stableSortValue(val: unknown): unknown {
  if (Array.isArray(val)) {
    return val.map(stableSortValue);
  }
  if (val && typeof val === "object") {
    const record = val as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      sorted[key] = stableSortValue(record[key]);
    }
    return sorted;
  }
  return val;
}

export function canonicalJson(val: unknown): string {
  return JSON.stringify(stableSortValue(val));
}

export async function sha256BytesHex(bytes: Uint8Array): Promise<string> {
  if (typeof globalThis !== "undefined" && globalThis.crypto?.subtle) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await globalThis.crypto.subtle.digest("SHA-256", copy.buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  const nodeCrypto = await import("node:crypto");
  return nodeCrypto.createHash("sha256").update(bytes).digest("hex");
}

export async function sha256Hex(input: string): Promise<string> {
  return sha256BytesHex(new TextEncoder().encode(input));
}

export async function computeRevisionHash(
  revision: Pick<
    DocumentRevision,
    | "documentId"
    | "versionNumber"
    | "stageId"
    | "actorUid"
    | "actionType"
    | "summary"
    | "timestamp"
    | "snapshot"
  >,
  prevHash: string
): Promise<string> {
  const payload = canonicalJson({
    prevHash,
    documentId: revision.documentId,
    versionNumber: revision.versionNumber,
    stageId: revision.stageId,
    actorUid: revision.actorUid,
    actionType: revision.actionType,
    summary: revision.summary,
    timestamp: revision.timestamp,
    snapshot: revision.snapshot,
  });
  return sha256Hex(payload);
}

export async function computeSignatureDigest(input: {
  documentId: string;
  versionNumber: number;
  stageId: string;
  signerUid: string;
  statement: string;
  signedAt: string;
  contentHash: string;
}): Promise<string> {
  return sha256Hex(canonicalJson(input));
}

export async function verifyRevisionChain(
  revisions: DocumentRevision[]
): Promise<ChainVerificationResult> {
  const sorted = [...revisions].sort((a, b) => a.versionNumber - b.versionNumber);
  if (sorted.length === 0) {
    return { valid: true, checkedCount: 0, headHash: null };
  }

  let expectedPrev = "GENESIS";
  let checkedCount = 0;
  let lastHash: string | null = null;

  for (const rev of sorted) {
    if (!rev.entryHash) {
      lastHash = rev.entryHash ?? null;
      expectedPrev = rev.entryHash ?? expectedPrev;
      checkedCount += 1;
      continue;
    }

    if ((rev.prevHash ?? "GENESIS") !== expectedPrev) {
      return {
        valid: false,
        checkedCount,
        headHash: lastHash,
        brokenAtVersion: rev.versionNumber,
        reason: `Version v${rev.versionNumber} prevHash mismatch (expected ${expectedPrev}, got ${rev.prevHash ?? "none"})`,
      };
    }

    const recomputed = await computeRevisionHash(rev, expectedPrev);
    if (recomputed !== rev.entryHash) {
      return {
        valid: false,
        checkedCount,
        headHash: lastHash,
        brokenAtVersion: rev.versionNumber,
        reason: `Version v${rev.versionNumber} entryHash mismatch (snapshot or metadata tampered)`,
      };
    }

    expectedPrev = rev.entryHash;
    lastHash = rev.entryHash;
    checkedCount += 1;
  }

  return {
    valid: true,
    checkedCount,
    headHash: lastHash,
  };
}
