import type { TenantWorkspaceState, WorkflowDocument } from "./types";

export interface WorkspaceSearchQuery {
  text?: string;
  status?: WorkflowDocument["status"];
  stageId?: string;
  documentType?: string;
  voterUid?: string;
  onlyPublished?: boolean;
  includeRevisionHistory?: boolean;
}

export interface SearchMatchLocation {
  source: "section" | "revision" | "amendment" | "metadata" | "vote";
  versionNumber?: number;
  snippet: string;
}

export interface SearchMatchHit {
  documentId: string;
  identifier: string;
  title: string;
  stageId: string;
  status: WorkflowDocument["status"];
  score: number;
  matches: SearchMatchLocation[];
}

function makeSnippet(text: string, term: string): string {
  const lower = text.toLowerCase();
  const idx = lower.indexOf(term);
  if (idx < 0) return text.slice(0, 120);
  const start = Math.max(0, idx - 32);
  const end = Math.min(text.length, idx + term.length + 68);
  const prefix = start > 0 ? "..." : "";
  const suffix = end < text.length ? "..." : "";
  return `${prefix}${text.slice(start, end).trim()}${suffix}`;
}

export function searchWorkspaceDocuments(
  workspace: TenantWorkspaceState,
  query: WorkspaceSearchQuery
): SearchMatchHit[] {
  const q = query.text?.trim().toLowerCase() ?? "";
  const includeRevs = query.includeRevisionHistory !== false;
  const hits: SearchMatchHit[] = [];

  for (const doc of workspace.documents) {
    if (query.status && doc.status !== query.status) continue;
    if (query.stageId && doc.currentStageId !== query.stageId) continue;
    if (query.documentType && doc.documentType !== query.documentType) continue;
    if (query.onlyPublished && !doc.publicRelease.published) continue;
    if (
      query.voterUid &&
      !doc.votes.some((v) => v.ballots.some((b) => b.voterUid === query.voterUid))
    ) {
      continue;
    }

    if (!q) {
      hits.push({
        documentId: doc.id,
        identifier: doc.identifier,
        title: doc.title,
        stageId: doc.currentStageId,
        status: doc.status,
        score: 1,
        matches: [],
      });
      continue;
    }

    let score = 0;
    const matches: SearchMatchLocation[] = [];

    if (doc.identifier.toLowerCase().includes(q)) {
      score += 10;
    }
    if (doc.title.toLowerCase().includes(q) || (doc.subtitle?.toLowerCase().includes(q) ?? false)) {
      score += 8;
    }

    for (const sec of doc.sections) {
      const combined = `${sec.heading}: ${sec.body}`;
      if (combined.toLowerCase().includes(q)) {
        score += 5;
        matches.push({
          source: "section",
          versionNumber: doc.versionNumber,
          snippet: makeSnippet(combined, q),
        });
      }
    }

    for (const [k, v] of Object.entries(doc.metadata)) {
      const entry = `${k}: ${String(v)}`;
      if (entry.toLowerCase().includes(q)) {
        score += 3;
        matches.push({
          source: "metadata",
          snippet: makeSnippet(entry, q),
        });
      }
    }

    for (const amd of doc.amendments) {
      const amdText = `${amd.rationale} ${amd.proposedBody}`;
      if (amdText.toLowerCase().includes(q)) {
        score += 3;
        matches.push({
          source: "amendment",
          snippet: makeSnippet(amdText, q),
        });
      }
    }

    for (const vote of doc.votes) {
      const voteText = `${vote.stageName} ${vote.question} ${vote.ballots.map((b) => `${b.voterName} ${b.choice}`).join(" ")}`;
      if (voteText.toLowerCase().includes(q)) {
        score += 3;
        matches.push({
          source: "vote",
          snippet: makeSnippet(voteText, q),
        });
      }
    }

    if (includeRevs) {
      const revs = workspace.revisionsByDocument[doc.id] ?? [];
      for (const rev of revs) {
        const revText = `${rev.summary} ${rev.snapshot.title} ${rev.snapshot.sections.map((s) => `${s.heading} ${s.body}`).join(" ")}`;
        if (revText.toLowerCase().includes(q)) {
          score += 2;
          matches.push({
            source: "revision",
            versionNumber: rev.versionNumber,
            snippet: makeSnippet(revText, q),
          });
        }
      }
    }

    if (score > 0) {
      hits.push({
        documentId: doc.id,
        identifier: doc.identifier,
        title: doc.title,
        stageId: doc.currentStageId,
        status: doc.status,
        score,
        matches: matches.slice(0, 5),
      });
    }
  }

  return hits.sort((a, b) => b.score - a.score);
}
