import type { DiffChunk, DocumentSection, SectionDiff } from "./types";

function tokenizeWords(input: string): string[] {
  if (!input) return [];
  return input.match(/\S+\s*/g) ?? [];
}

export function computeWordDiff(beforeText: string, afterText: string): DiffChunk[] {
  const a = tokenizeWords(beforeText);
  const b = tokenizeWords(afterText);
  const m = a.length;
  const n = b.length;

  if (m === 0 && n === 0) return [];
  if (m === 0) return [{ op: "add", text: b.join("") }];
  if (n === 0) return [{ op: "remove", text: a.join("") }];

  if (m * n > 250000) {
    return [
      { op: "remove", text: beforeText },
      { op: "add", text: afterText },
    ];
  }

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const raw: DiffChunk[] = [];
  let i = 0;
  let j = 0;

  while (i < m && j < n) {
    if (a[i] === b[j]) {
      raw.push({ op: "equal", text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      raw.push({ op: "remove", text: a[i] });
      i++;
    } else {
      raw.push({ op: "add", text: b[j] });
      j++;
    }
  }

  while (i < m) {
    raw.push({ op: "remove", text: a[i] });
    i++;
  }
  while (j < n) {
    raw.push({ op: "add", text: b[j] });
    j++;
  }

  const merged: DiffChunk[] = [];
  for (const chunk of raw) {
    const prev = merged[merged.length - 1];
    if (prev && prev.op === chunk.op) {
      prev.text += chunk.text;
    } else {
      merged.push({ ...chunk });
    }
  }
  return merged;
}

export function computeDocumentDiff(
  beforeSections: DocumentSection[],
  afterSections: DocumentSection[]
): SectionDiff[] {
  const beforeMap = new Map(beforeSections.map((s) => [s.id, s]));
  const afterMap = new Map(afterSections.map((s) => [s.id, s]));
  const diffs: SectionDiff[] = [];

  for (const afterSec of afterSections) {
    const beforeSec = beforeMap.get(afterSec.id);
    if (!beforeSec) {
      diffs.push({
        sectionId: afterSec.id,
        heading: afterSec.heading,
        status: "added",
        chunks: [{ op: "add", text: afterSec.body }],
      });
      continue;
    }
    if (beforeSec.heading === afterSec.heading && beforeSec.body === afterSec.body) {
      diffs.push({
        sectionId: afterSec.id,
        heading: afterSec.heading,
        status: "unchanged",
        chunks: [{ op: "equal", text: afterSec.body }],
      });
      continue;
    }
    diffs.push({
      sectionId: afterSec.id,
      heading: afterSec.heading,
      status: "modified",
      chunks: computeWordDiff(beforeSec.body, afterSec.body),
    });
  }

  for (const beforeSec of beforeSections) {
    if (!afterMap.has(beforeSec.id)) {
      diffs.push({
        sectionId: beforeSec.id,
        heading: beforeSec.heading,
        status: "removed",
        chunks: [{ op: "remove", text: beforeSec.body }],
      });
    }
  }

  return diffs;
}
