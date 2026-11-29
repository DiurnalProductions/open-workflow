import { strToU8, unzipSync, zipSync } from "fflate";
import { exportCompliancePacketZip, type CompliancePacketOptions } from "../core/exporters";
import type {
  DocumentRevision,
  DocumentSection,
  ExportResult,
  OpenWorkflowPluginManifest,
  ProposedAmendment,
  WorkflowDocument,
} from "../core/types";
import type { OpenWorkflowCodePlugin } from "./registry";

export interface NumberedStatutoryLine {
  lineNumber: number;
  text: string;
}

export interface NumberedStatutorySection {
  sectionId: string;
  heading: string;
  lines: NumberedStatutoryLine[];
}

export interface StatutoryCitation {
  raw: string;
  kind: "usc" | "cfr" | "public_law" | "internal_section";
  sectionId: string;
  valid: boolean;
  note?: string;
}

export interface AmendmentTreeNode {
  amendment: ProposedAmendment;
  children: AmendmentTreeNode[];
  conflictsWithIds: string[];
}

export function formatNumberedStatutoryLines(
  sections: DocumentSection[]
): NumberedStatutorySection[] {
  const sorted = [...sections].sort((a, b) => a.order - b.order);
  let lineNumber = 1;
  return sorted.map((sec) => {
    const rawLines = sec.body.split("\n");
    const lines: NumberedStatutoryLine[] = rawLines.map((text) => ({
      lineNumber: lineNumber++,
      text,
    }));
    return {
      sectionId: sec.id,
      heading: sec.heading,
      lines,
    };
  });
}

export function extractAndValidateCitations(sections: DocumentSection[]): StatutoryCitation[] {
  const results: StatutoryCitation[] = [];
  const availableSectionNums = new Set<string>();
  for (const sec of sections) {
    const numMatch = sec.heading.match(/(?:Section|Sec\.?)\s+(\d+)/i);
    if (numMatch?.[1]) {
      availableSectionNums.add(numMatch[1]);
    }
  }

  for (const sec of sections) {
    const body = sec.body;

    for (const m of body.matchAll(/\b\d+\s+U\.S\.C\.?\s+§+\s*[A-Za-z0-9().-]+/g)) {
      results.push({
        raw: m[0],
        kind: "usc",
        sectionId: sec.id,
        valid: true,
        note: "Federal U.S. Code citation",
      });
    }

    for (const m of body.matchAll(/\b\d+\s+C\.F\.R\.?\s+(?:Part\s+)?\d+(?:\.\d+)?/g)) {
      results.push({
        raw: m[0],
        kind: "cfr",
        sectionId: sec.id,
        valid: true,
        note: "Code of Federal Regulations citation",
      });
    }

    for (const m of body.matchAll(/\bPub\.?\s*L\.?\s*\d+[-–]\d+/g)) {
      results.push({
        raw: m[0],
        kind: "public_law",
        sectionId: sec.id,
        valid: true,
        note: "Public Law citation",
      });
    }

    for (const m of body.matchAll(/\b(?:Section|Sec\.?)\s+(\d+)/gi)) {
      const targetNum = m[1];
      const valid = availableSectionNums.has(targetNum);
      results.push({
        raw: m[0],
        kind: "internal_section",
        sectionId: sec.id,
        valid,
        note: valid
          ? `Resolves to bill Section ${targetNum}`
          : `Unresolved cross-reference: Section ${targetNum} not present in bill`,
      });
    }
  }

  return results;
}

export function buildAmendmentTreeWithConflicts(doc: WorkflowDocument): AmendmentTreeNode[] {
  const pendingBySection = new Map<string, ProposedAmendment[]>();
  for (const amd of doc.amendments) {
    if (amd.status !== "pending") continue;
    const list = pendingBySection.get(amd.sectionId) ?? [];
    list.push(amd);
    pendingBySection.set(amd.sectionId, list);
  }

  const nodeMap = new Map<string, AmendmentTreeNode>();
  for (const amd of doc.amendments) {
    const siblingPending =
      amd.status === "pending"
        ? (pendingBySection.get(amd.sectionId) ?? []).filter(
            (other) => other.id !== amd.id && other.parentAmendmentId !== amd.id && amd.parentAmendmentId !== other.id
          )
        : [];
    nodeMap.set(amd.id, {
      amendment: amd,
      children: [],
      conflictsWithIds: siblingPending.map((s) => s.id),
    });
  }

  const roots: AmendmentTreeNode[] = [];
  for (const amd of doc.amendments) {
    const node = nodeMap.get(amd.id)!;
    if (amd.parentAmendmentId && nodeMap.has(amd.parentAmendmentId)) {
      nodeMap.get(amd.parentAmendmentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  return roots;
}

export async function exportFoiaPacketZip(
  doc: WorkflowDocument,
  revisions: DocumentRevision[],
  options: CompliancePacketOptions = {}
): Promise<ExportResult> {
  const basePacket = await exportCompliancePacketZip(doc, revisions, {
    ...options,
    stripPrivileged: true,
    packetTitle: options.packetTitle || `${doc.identifier} FOIA / Sunshine Act Public Record Packet`,
    certificationNotice:
      "Certified FOIA / Open Records release packet. Privileged deliberative comments and working drafts excluded under Exemption 5 metadata log.",
  });

  const existingEntries = unzipSync(basePacket.bytes);
  const withheldComments = doc.comments.filter((c) => c.visibility !== "public");
  const withheldRevisions = revisions.filter((r) => !r.publicVisible);

  const exemptionLog = {
    identifier: doc.identifier,
    title: doc.title,
    exportedAt: new Date().toISOString(),
    foiaStandard: "5 U.S.C. § 552 Exemption 5 / State Sunshine Act",
    withheldItems: [
      ...withheldComments.map((c) => ({
        itemType: "internal_comment",
        id: c.id,
        authorRole: c.authorRole,
        createdAt: c.createdAt,
        exemptionCode: "Exemption 5 (Deliberative Process / Attorney-Client)",
      })),
      ...withheldRevisions.map((r) => ({
        itemType: "internal_draft_revision",
        versionNumber: r.versionNumber,
        actionType: r.actionType,
        stageName: r.stageName,
        timestamp: r.timestamp,
        exemptionCode: "Exemption 5 (Pre-decisional Draft / Redline)",
      })),
    ],
  };

  const certificationTxt = [
    `FOIA & SUNSHINE ACT CERTIFIED RELEASE PACKET`,
    `Measure: ${doc.identifier} — ${doc.title}`,
    `Current Version: v${doc.versionNumber}`,
    `Public Records Included: ${revisions.filter((r) => r.publicVisible).length} revisions`,
    `Privileged Entries Logged & Withheld: ${exemptionLog.withheldItems.length}`,
    `Legal Hold Active: ${doc.legalHold?.active ? `YES (${doc.legalHold.reason})` : "No"}`,
  ].join("\n");

  const foiaBytes = zipSync({
    ...existingEntries,
    "foia-exemption-log.json": strToU8(JSON.stringify(exemptionLog, null, 2)),
    "clerk-certification.txt": strToU8(certificationTxt),
  });

  return {
    filename: basePacket.filename.replace("compliance-packet", "foia-packet"),
    mimeType: "application/zip",
    bytes: foiaBytes,
  };
}

export const GOVERNMENT_LEGISLATIVE_PLUGIN: OpenWorkflowPluginManifest = {
  id: "government-legislative-suite",
  name: "Government Legislative Operations & FOIA Suite",
  version: "1.0.0",
  description:
    "Full legislative plugin with dual-referral parallel committee flows, municipal ordinance readings, statutory line numbering, U.S.C./internal citation checking, secondary amendment trees, mandatory notice layovers, and 1-click FOIA packets.",
  author: "Diurnal Productions",
  domain: "government",
  enabled: true,
  source: "builtin",
  workflows: [
    {
      id: "wf-dual-referral-bill",
      name: "Dual-Referral Chamber Bill (Parallel Judiciary + Appropriations)",
      description:
        "Sponsor Drafting -> Legislative Counsel -> Parallel Dual Referral (Judiciary & Appropriations) -> 72h Public Notice Layover -> Chamber Floor Vote -> Enacted.",
      domain: "government",
      version: 1,
      isTemplate: true,
      createdBy: "plugin:government-legislative-suite",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      stages: [
        {
          id: "drafting",
          name: "Sponsor Introduction & Drafting",
          description: "Bill sponsor composes initial statutory sections and metadata.",
          order: 1,
          kind: "draft",
          editableByRoles: ["chief_clerk_admin", "bill_sponsor"],
          redlineByRoles: ["chief_clerk_admin", "legislative_counsel"],
          approverRoles: ["chief_clerk_admin", "bill_sponsor"],
          voterRoles: [],
          requiredApprovals: 1,
        },
        {
          id: "counsel_review",
          name: "Office of Legislative Counsel",
          description: "Statutory form check, redlining, and automatic disapproval return to drafting.",
          order: 2,
          kind: "review",
          editableByRoles: ["chief_clerk_admin"],
          redlineByRoles: ["chief_clerk_admin", "legislative_counsel"],
          approverRoles: ["chief_clerk_admin", "legislative_counsel"],
          voterRoles: [],
          requiredApprovals: 1,
          slaConfig: {
            durationHours: 72,
            businessDaysOnly: true,
            kind: "sla_deadline",
            escalateToRoleId: "chief_clerk_admin",
          },
        },
        {
          id: "judiciary_committee",
          name: "Judiciary Committee Branch",
          description: "Parallel constitutional & civil-rights committee review.",
          order: 3,
          kind: "approval",
          editableByRoles: ["chief_clerk_admin"],
          redlineByRoles: ["chief_clerk_admin", "legislative_counsel"],
          approverRoles: ["chief_clerk_admin", "legislative_counsel"],
          voterRoles: [],
          requiredApprovals: 1,
        },
        {
          id: "appropriations_committee",
          name: "Appropriations Committee Branch",
          description: "Parallel fiscal & PAYGO review.",
          order: 3,
          kind: "approval",
          editableByRoles: ["chief_clerk_admin"],
          redlineByRoles: ["chief_clerk_admin", "committee_chair"],
          approverRoles: ["chief_clerk_admin", "committee_chair"],
          voterRoles: [],
          requiredApprovals: 1,
        },
        {
          id: "dual_referral_join",
          name: "Dual Referral Join Gate",
          description: "Synchronizes Judiciary and Appropriations clearances before scheduling.",
          order: 4,
          kind: "parallel_join",
          parallelBranchStageIds: ["judiciary_committee", "appropriations_committee"],
          joinPolicy: "all",
          editableByRoles: ["chief_clerk_admin"],
          redlineByRoles: [],
          approverRoles: [],
          voterRoles: [],
          requiredApprovals: 1,
        },
        {
          id: "public_layover",
          name: "72-Hour Public Notice Layover",
          description: "Mandatory sunshine reading period prior to Floor Vote.",
          order: 5,
          kind: "approval",
          editableByRoles: ["chief_clerk_admin"],
          redlineByRoles: [],
          approverRoles: ["chief_clerk_admin", "committee_chair"],
          voterRoles: [],
          requiredApprovals: 1,
          slaConfig: {
            durationHours: 72,
            businessDaysOnly: false,
            kind: "mandatory_layover",
          },
        },
        {
          id: "floor_vote",
          name: "Recorded Chamber Roll-Call Vote",
          description: "Public recorded yea/nay/abstain floor vote.",
          order: 6,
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
        },
        {
          id: "enacted",
          name: "Enrolled & Enacted",
          description: "Certified by the Chief Clerk and archived.",
          order: 7,
          kind: "terminal",
          editableByRoles: [],
          redlineByRoles: [],
          approverRoles: [],
          voterRoles: [],
          requiredApprovals: 0,
        },
        {
          id: "rejected",
          name: "Indefinitely Postponed",
          description: "Defeated or returned without passage.",
          order: 8,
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
          id: "tr-dual-sub",
          label: "Submit to Legislative Counsel",
          fromStageId: "drafting",
          toStageId: "counsel_review",
          trigger: "submit",
          allowedRoles: ["*"],
          autoExecute: true,
        },
        {
          id: "tr-dual-fanout",
          label: "Certify Counsel Form -> Fan-Out Dual Referral",
          fromStageId: "counsel_review",
          toStageId: "dual_referral_join",
          trigger: "approve",
          allowedRoles: ["*"],
          autoExecute: true,
          fanOutStageIds: ["judiciary_committee", "appropriations_committee"],
        },
        {
          id: "tr-dual-counsel-rej",
          label: "Disapprove Counsel Form -> Return to Drafting",
          fromStageId: "counsel_review",
          toStageId: "drafting",
          trigger: "reject",
          allowedRoles: ["*"],
          autoExecute: true,
        },
        {
          id: "tr-dual-join-pass",
          label: "All Committees Cleared -> 72h Public Layover",
          fromStageId: "dual_referral_join",
          toStageId: "public_layover",
          trigger: "approve",
          allowedRoles: ["*"],
          autoExecute: true,
        },
        {
          id: "tr-dual-join-rej",
          label: "Committee Disapproval -> Return to Drafting",
          fromStageId: "dual_referral_join",
          toStageId: "drafting",
          trigger: "reject",
          allowedRoles: ["*"],
          autoExecute: true,
        },
        {
          id: "tr-dual-layover-done",
          label: "Schedule for Recorded Floor Vote",
          fromStageId: "public_layover",
          toStageId: "floor_vote",
          trigger: "approve",
          allowedRoles: ["*"],
          autoExecute: true,
        },
        {
          id: "tr-dual-vote-pass",
          label: "Vote Passed -> Enrolled",
          fromStageId: "floor_vote",
          toStageId: "enacted",
          trigger: "vote_pass",
          allowedRoles: ["*"],
          autoExecute: true,
        },
        {
          id: "tr-dual-vote-fail",
          label: "Vote Failed -> Indefinitely Postponed",
          fromStageId: "floor_vote",
          toStageId: "rejected",
          trigger: "vote_fail",
          allowedRoles: ["*"],
          autoExecute: true,
        },
      ],
    },
    {
      id: "wf-municipal-ordinance-readings",
      name: "Municipal Council Two-Reading Ordinance",
      description: "First Reading -> 48h Sunshine Public Notice -> Second Reading Vote -> Enacted Ordinance.",
      domain: "government",
      version: 1,
      isTemplate: true,
      createdBy: "plugin:government-legislative-suite",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      stages: [
        {
          id: "first_reading",
          name: "First Reading Draft",
          description: "Ordinance introduced on council docket.",
          order: 1,
          kind: "draft",
          editableByRoles: ["chief_clerk_admin", "bill_sponsor"],
          redlineByRoles: ["chief_clerk_admin", "legislative_counsel"],
          approverRoles: ["chief_clerk_admin"],
          voterRoles: [],
          requiredApprovals: 1,
        },
        {
          id: "sunshine_notice",
          name: "48h Sunshine Notice",
          description: "Mandatory public notice period.",
          order: 2,
          kind: "approval",
          editableByRoles: ["chief_clerk_admin"],
          redlineByRoles: [],
          approverRoles: ["chief_clerk_admin", "committee_chair"],
          voterRoles: [],
          requiredApprovals: 1,
          slaConfig: {
            durationHours: 48,
            kind: "mandatory_layover",
          },
        },
        {
          id: "second_reading_vote",
          name: "Second Reading & Final Vote",
          description: "Public hearing and council roll-call vote.",
          order: 3,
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
        },
        {
          id: "enacted",
          name: "Adopted Ordinance",
          description: "Codified in municipal register.",
          order: 4,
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
          id: "tr-muni-1",
          label: "Post for 48h Sunshine Notice",
          fromStageId: "first_reading",
          toStageId: "sunshine_notice",
          trigger: "submit",
          allowedRoles: ["*"],
          autoExecute: true,
        },
        {
          id: "tr-muni-2",
          label: "Advance to Second Reading Vote",
          fromStageId: "sunshine_notice",
          toStageId: "second_reading_vote",
          trigger: "approve",
          allowedRoles: ["*"],
          autoExecute: true,
        },
        {
          id: "tr-muni-pass",
          label: "Adopt Ordinance",
          fromStageId: "second_reading_vote",
          toStageId: "enacted",
          trigger: "vote_pass",
          allowedRoles: ["*"],
          autoExecute: true,
        },
      ],
    },
  ],
  documentTemplates: [
    {
      id: "tpl-dual-referral-bill",
      name: "Statutory Bill (Section-Locked Fiscal Note)",
      description: "Bill template with parallel dual referral and independent counsel-locked Fiscal Impact section.",
      domain: "government",
      documentType: "Dual-Referral Bill",
      defaultWorkflowId: "wf-dual-referral-bill",
      identifierPrefix: "S.",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      fields: [
        { key: "fiscalImpactUsd", label: "5-Year Net Outlay (USD)", type: "number", defaultValue: 750000 },
        { key: "sponsorCommittee", label: "Lead Committee", type: "text", defaultValue: "Judiciary" },
      ],
      defaultSections: [
        {
          id: "sec-stat-1",
          heading: "Section 1. Short Title & Statutory Authority",
          body: "Be it enacted pursuant to 5 U.S.C. § 552 and the digital modernization mandate in Section 2.",
          order: 1,
          editableByRoles: ["chief_clerk_admin", "bill_sponsor"],
        },
        {
          id: "sec-stat-2",
          heading: "Section 2. Public Records Modernization",
          body: "All enrolled measures shall preserve an immutable SHA-256 revision ledger.",
          order: 2,
          editableByRoles: ["chief_clerk_admin", "bill_sponsor"],
        },
        {
          id: "sec-stat-fiscal",
          heading: "Section 3. Counsel & Fiscal Office Certification",
          body: "Authorized pursuant to Pub. L. 117-263 subject to annual appropriations review.",
          order: 3,
          editableByRoles: ["chief_clerk_admin", "legislative_counsel", "committee_chair"],
        },
      ],
    },
  ],
  widgets: [
    {
      id: "w-gov-sunshine-banner",
      title: "Sunshine Act & FOIA Portal Integrity Notice",
      slot: "public_banner",
      kind: "callout",
      config: {
        tone: "info",
        message:
          "Government Legislative Plugin active: all published bills undergo Clerk certification, statutory layover timers, and Exemption 5 FOIA filtering.",
      },
    },
  ],
  genuiIntents: [
    {
      id: "gov-foia-citation-intent",
      keywords: ["foia", "sunshine", "citation", "line number", "dual referral", "amendment tree"],
      summary: "Government Legislative Operations & FOIA Checklist",
      checklistItems: [
        "Verify U.S.C. / C.F.R. / internal Section cross-references",
        "Confirm dual-referral Judiciary and Appropriations clearances",
        "Check mandatory 72h Sunshine layover before Floor Vote",
        "Export Certified FOIA / Sunshine Packet (.zip)",
      ],
    },
  ],
};

export function createGovernmentLegislativeCodePlugin(): OpenWorkflowCodePlugin {
  return {
    ...GOVERNMENT_LEGISLATIVE_PLUGIN,
    exporters: [
      {
        format: "foia_packet_zip",
        label: "FOIA / Sunshine Packet (.zip)",
        mimeType: "application/zip",
        extension: "zip",
        export: (doc, revisions, options) =>
          exportFoiaPacketZip(doc, revisions, {
            includeVotes: options.includeVotes,
            stripPrivileged: true,
          }),
      },
    ],
  };
}
