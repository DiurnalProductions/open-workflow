import { computeDocumentDiff } from "../core/diff";
import type {
  DocumentRevision,
  PublicRelease,
  TenantMember,
  TenantWorkspaceState,
  WorkflowDocument,
} from "../core/types";
import type { WorkflowEngine } from "../core/workflow-engine";
import { CORPORATE_CONTRACT_WORKFLOW_TEMPLATE, CORPORATE_MSA_DOCUMENT_TEMPLATE } from "./corporate";
import {
  COMMITTEE_RESOLUTION_TEMPLATE,
  CONGRESSIONAL_BILL_DOCUMENT_TEMPLATE,
  CONGRESSIONAL_BILL_WORKFLOW_TEMPLATE,
  GOVERNMENT_ROLES,
} from "./government";
import { HOUSEHOLD_PLAN_DOCUMENT_TEMPLATE, HOUSEHOLD_PROJECT_WORKFLOW_TEMPLATE } from "./household";

export interface CongressionalSeedOptions {
  tenantId: string;
  tenantName?: string;
  tenantSlug?: string;
  adminEmail: string;
  adminUid?: string;
  adminName?: string;
}

export function createCongressionalDemoSeed(
  options: CongressionalSeedOptions
): TenantWorkspaceState {
  const adminUid = options.adminUid || "admin-chief-clerk";
  const adminName = options.adminName || "Kyle Szklenski (Chief Clerk)";

  const members: TenantMember[] = [
    {
      uid: adminUid,
      email: options.adminEmail,
      displayName: adminName,
      title: "Chief Clerk of the Chamber",
      roleId: "chief_clerk_admin",
      isSimulatedPersona: false,
      joinedAt: "2026-01-05T09:00:00.000Z",
    },
    {
      uid: "persona-sponsor-vance",
      email: "elena.vance@demo.congress.gov",
      displayName: "Rep. Elena Vance",
      title: "Sponsor, District 7",
      roleId: "bill_sponsor",
      isSimulatedPersona: true,
      joinedAt: "2026-01-05T09:05:00.000Z",
    },
    {
      uid: "persona-counsel-thorne",
      email: "marcus.thorne@demo.congress.gov",
      displayName: "Marcus Thorne, Esq.",
      title: "Senior Legislative Counsel",
      roleId: "legislative_counsel",
      isSimulatedPersona: true,
      joinedAt: "2026-01-05T09:10:00.000Z",
    },
    {
      uid: "persona-chair-nair",
      email: "priya.nair@demo.congress.gov",
      displayName: "Sen. Priya Nair",
      title: "Chair, Committee on Modernization",
      roleId: "committee_chair",
      isSimulatedPersona: true,
      joinedAt: "2026-01-05T09:15:00.000Z",
    },
    {
      uid: "persona-floor-okafor",
      email: "david.okafor@demo.congress.gov",
      displayName: "Rep. David Okafor",
      title: "Floor Member, District 14",
      roleId: "floor_member",
      isSimulatedPersona: true,
      joinedAt: "2026-01-05T09:20:00.000Z",
    },
    {
      uid: "persona-staff-morgan",
      email: "alex.morgan@demo.congress.gov",
      displayName: "Alex Morgan",
      title: "Policy Aide",
      roleId: "basic_viewer",
      isSimulatedPersona: true,
      joinedAt: "2026-01-05T09:25:00.000Z",
    },
  ];

  const hr4021Sec1 = {
    id: "sec-4021-1",
    heading: "Section 1. Short Title",
    body: 'This Act may be cited as the "Open Civic Records & Digital Modernization Act of 2026".',
    order: 1,
  };
  const hr4021Sec2V1 = {
    id: "sec-4021-2",
    heading: "Section 2. Replacement of Legacy OCaml Registries",
    body: "The Clerk shall migrate legacy OCaml legislative drafting stores to a verifiable cloud document workflow supporting immutable revision logs.",
    order: 2,
  };
  const hr4021Sec2V2 = {
    id: "sec-4021-2",
    heading: "Section 2. Replacement of Legacy OCaml Registries",
    body: "The Office of the Clerk shall migrate legacy OCaml legislative drafting stores to an auditable, role-governed document workflow preserving immutable revision logs and cryptographic timestamps.",
    order: 2,
  };
  const hr4021Sec3 = {
    id: "sec-4021-3",
    heading: "Section 3. Public Clean-Bill Portal",
    body: "Clean bill text, official legislative history, and live chamber roll-call votes shall be published exclusively upon certification by the Clerk.",
    order: 3,
  };

  const docHr4021: WorkflowDocument = {
    id: "doc-hr-4021",
    tenantId: options.tenantId,
    identifier: "H.R. 4021",
    title: "Open Civic Records & Digital Modernization Act",
    subtitle: "To modernize legislative drafting, counsel review, and public bill transparency.",
    documentType: "Bill",
    templateId: "tpl-congressional-bill",
    workflowId: "wf-congressional-bill",
    currentStageId: "legal_review",
    status: "active",
    versionNumber: 4,
    sections: [hr4021Sec1, hr4021Sec2V2, hr4021Sec3],
    metadata: {
      session: "119th Congress",
      committee: "House Oversight & Modernization",
      fiscalImpactUsd: 1200000,
      sponsorName: "Rep. Elena Vance",
    },
    amendments: [
      {
        id: "amd-4021-1",
        sectionId: "sec-4021-3",
        authorUid: "persona-counsel-thorne",
        authorName: "Marcus Thorne, Esq.",
        authorRole: "Legislative Counsel (Lawyer)",
        rationale: "Clarify FOIA exemption boundary for uncertified internal counsel work-product.",
        originalBody: hr4021Sec3.body,
        proposedBody:
          "Clean bill text, official legislative history, and live chamber roll-call votes shall be published exclusively upon certification by the Clerk. Unresolved counsel redlines and deliberative internal notes shall remain privileged.",
        status: "pending",
        createdAt: "2026-11-26T16:40:00.000Z",
      },
    ],
    comments: [
      {
        id: "cmt-4021-1",
        sectionId: "sec-4021-2",
        authorUid: "persona-counsel-thorne",
        authorName: "Marcus Thorne, Esq.",
        authorRole: "Legislative Counsel (Lawyer)",
        body: "Verify appropriations cross-reference before committee markup.",
        visibility: "internal",
        resolved: false,
        createdAt: "2026-11-26T16:45:00.000Z",
      },
    ],
    approvals: [],
    votes: [],
    publicRelease: {
      published: true,
      publishedVersion: 3,
      publishedAt: "2026-11-26T15:30:00.000Z",
      publishedByUid: adminUid,
      publishedByName: adminName,
    },
    createdByUid: "persona-sponsor-vance",
    createdByName: "Rep. Elena Vance",
    createdAt: "2026-11-24T10:00:00.000Z",
    updatedAt: "2026-11-26T16:45:00.000Z",
  };

  const hr4021Revs: DocumentRevision[] = [
    {
      id: "rev-4021-1",
      documentId: "doc-hr-4021",
      versionNumber: 1,
      stageId: "drafting",
      stageName: "Sponsor Drafting",
      actorUid: "persona-sponsor-vance",
      actorName: "Rep. Elena Vance",
      actorRole: "Bill Sponsor (Legislator)",
      actionType: "create",
      summary: "Introduced H.R. 4021: Open Civic Records & Digital Modernization Act",
      publicVisible: true,
      timestamp: "2026-11-24T10:00:00.000Z",
      snapshot: {
        title: docHr4021.title,
        subtitle: docHr4021.subtitle,
        sections: [hr4021Sec1, hr4021Sec2V1, hr4021Sec3],
        metadata: docHr4021.metadata,
      },
      diffs: computeDocumentDiff([], [hr4021Sec1, hr4021Sec2V1, hr4021Sec3]),
    },
    {
      id: "rev-4021-2",
      documentId: "doc-hr-4021",
      versionNumber: 2,
      stageId: "drafting",
      stageName: "Sponsor Drafting",
      actorUid: "persona-sponsor-vance",
      actorName: "Rep. Elena Vance",
      actorRole: "Bill Sponsor (Legislator)",
      actionType: "edit",
      summary: "Strengthened auditability and cryptographic timestamp requirements in Section 2",
      publicVisible: true,
      timestamp: "2026-11-25T11:15:00.000Z",
      snapshot: {
        title: docHr4021.title,
        subtitle: docHr4021.subtitle,
        sections: [hr4021Sec1, hr4021Sec2V2, hr4021Sec3],
        metadata: docHr4021.metadata,
      },
      diffs: computeDocumentDiff([hr4021Sec1, hr4021Sec2V1, hr4021Sec3], [hr4021Sec1, hr4021Sec2V2, hr4021Sec3]),
    },
    {
      id: "rev-4021-3",
      documentId: "doc-hr-4021",
      versionNumber: 3,
      stageId: "legal_review",
      stageName: "Legislative Counsel Review",
      actorUid: "persona-sponsor-vance",
      actorName: "Rep. Elena Vance",
      actorRole: "Bill Sponsor (Legislator)",
      actionType: "submit",
      summary: "Submitted to Legislative Counsel for statutory review",
      publicVisible: true,
      timestamp: "2026-11-26T14:00:00.000Z",
      snapshot: {
        title: docHr4021.title,
        subtitle: docHr4021.subtitle,
        sections: [hr4021Sec1, hr4021Sec2V2, hr4021Sec3],
        metadata: docHr4021.metadata,
      },
      diffs: [],
    },
    {
      id: "rev-4021-4",
      documentId: "doc-hr-4021",
      versionNumber: 4,
      stageId: "legal_review",
      stageName: "Legislative Counsel Review",
      actorUid: "persona-counsel-thorne",
      actorName: "Marcus Thorne, Esq.",
      actorRole: "Legislative Counsel (Lawyer)",
      actionType: "redline_proposed",
      summary: "Proposed statutory redline on Section 3 FOIA privilege boundary",
      publicVisible: false,
      timestamp: "2026-11-26T16:40:00.000Z",
      snapshot: {
        title: docHr4021.title,
        subtitle: docHr4021.subtitle,
        sections: [hr4021Sec1, hr4021Sec2V2, hr4021Sec3],
        metadata: docHr4021.metadata,
      },
      diffs: [],
    },
  ];

  const hr4088Sections = [
    {
      id: "sec-4088-1",
      heading: "Section 1. Short Title",
      body: 'This Act may be cited as the "Rural Broadband Infrastructure Grant Act".',
      order: 1,
    },
    {
      id: "sec-4088-2",
      heading: "Section 2. Fiber Deployment Grants",
      body: "Authorizes $45,000,000 in competitive matching grants to municipal cooperatives delivering symmetric gigabit connectivity to underserved counties.",
      order: 2,
    },
  ];

  const hr4088Vote = {
    id: "vote-4088-floor",
    stageId: "floor_vote",
    stageName: "Chamber Floor Vote",
    question: "Shall H.R. 4088 pass the Chamber and proceed to Clerk Enrollment?",
    status: "open" as const,
    openedAt: "2026-11-28T13:00:00.000Z",
    quorumPercent: 50,
    passThresholdPercent: 50,
    eligibleVoterCount: 4,
    publicVisible: true,
    ballots: [
      {
        voterUid: "persona-sponsor-vance",
        voterName: "Rep. Elena Vance",
        voterTitle: "Sponsor, District 7",
        choice: "yea" as const,
        castAt: "2026-11-28T13:05:00.000Z",
      },
      {
        voterUid: "persona-chair-nair",
        voterName: "Sen. Priya Nair",
        voterTitle: "Chair, Committee on Modernization",
        choice: "yea" as const,
        castAt: "2026-11-28T13:09:00.000Z",
      },
      {
        voterUid: "persona-floor-okafor",
        voterName: "Rep. David Okafor",
        voterTitle: "Floor Member, District 14",
        choice: "nay" as const,
        castAt: "2026-11-28T13:14:00.000Z",
      },
    ],
  };

  const docHr4088: WorkflowDocument = {
    id: "doc-hr-4088",
    tenantId: options.tenantId,
    identifier: "H.R. 4088",
    title: "Rural Broadband Infrastructure Grant Act",
    subtitle: "Cleared Legal, Committee, and Appropriations; currently in live Chamber Floor Vote.",
    documentType: "Bill",
    templateId: "tpl-congressional-bill",
    workflowId: "wf-congressional-bill",
    currentStageId: "floor_vote",
    status: "active",
    versionNumber: 5,
    sections: hr4088Sections,
    metadata: {
      session: "119th Congress",
      committee: "House Energy & Infrastructure",
      fiscalImpactUsd: 45000000,
      sponsorName: "Rep. Elena Vance",
    },
    amendments: [],
    comments: [],
    approvals: [
      {
        id: "apr-4088-1",
        stageId: "legal_review",
        actorUid: "persona-counsel-thorne",
        actorName: "Marcus Thorne, Esq.",
        actorRole: "Legislative Counsel (Lawyer)",
        decision: "approved",
        note: "Statutory authority and grant mechanics verified.",
        timestamp: "2026-11-25T10:00:00.000Z",
      },
      {
        id: "apr-4088-2",
        stageId: "committee_review",
        actorUid: "persona-chair-nair",
        actorName: "Sen. Priya Nair",
        actorRole: "Committee Chair",
        decision: "approved",
        note: "Reported favorably; referred to Appropriations due to fiscal impact.",
        timestamp: "2026-11-26T15:00:00.000Z",
      },
      {
        id: "apr-4088-3",
        stageId: "appropriations",
        actorUid: "persona-chair-nair",
        actorName: "Sen. Priya Nair",
        actorRole: "Committee Chair",
        decision: "approved",
        note: "Offset certified; cleared for floor vote.",
        timestamp: "2026-11-27T17:00:00.000Z",
      },
    ],
    votes: [hr4088Vote],
    publicRelease: {
      published: true,
      publishedVersion: 5,
      publishedAt: "2026-11-28T13:15:00.000Z",
      publishedByUid: adminUid,
      publishedByName: adminName,
    },
    createdByUid: "persona-sponsor-vance",
    createdByName: "Rep. Elena Vance",
    createdAt: "2026-11-20T09:00:00.000Z",
    updatedAt: "2026-11-28T13:15:00.000Z",
  };

  const hr4088Revs: DocumentRevision[] = [
    {
      id: "rev-4088-1",
      documentId: "doc-hr-4088",
      versionNumber: 1,
      stageId: "drafting",
      stageName: "Sponsor Drafting",
      actorUid: "persona-sponsor-vance",
      actorName: "Rep. Elena Vance",
      actorRole: "Bill Sponsor (Legislator)",
      actionType: "create",
      summary: "Introduced H.R. 4088: Rural Broadband Infrastructure Grant Act",
      publicVisible: true,
      timestamp: "2026-11-20T09:00:00.000Z",
      snapshot: {
        title: docHr4088.title,
        subtitle: docHr4088.subtitle,
        sections: hr4088Sections,
        metadata: docHr4088.metadata,
      },
      diffs: computeDocumentDiff([], hr4088Sections),
    },
    {
      id: "rev-4088-2",
      documentId: "doc-hr-4088",
      versionNumber: 2,
      stageId: "committee_review",
      stageName: "Committee Markup",
      actorUid: "persona-counsel-thorne",
      actorName: "Marcus Thorne, Esq.",
      actorRole: "Legislative Counsel (Lawyer)",
      actionType: "approve",
      summary: "Certified legal sufficiency -> auto-routed to Committee Markup",
      publicVisible: true,
      timestamp: "2026-11-25T10:00:00.000Z",
      snapshot: {
        title: docHr4088.title,
        subtitle: docHr4088.subtitle,
        sections: hr4088Sections,
        metadata: docHr4088.metadata,
      },
      diffs: [],
    },
    {
      id: "rev-4088-3",
      documentId: "doc-hr-4088",
      versionNumber: 3,
      stageId: "appropriations",
      stageName: "Appropriations Review",
      actorUid: "persona-chair-nair",
      actorName: "Sen. Priya Nair",
      actorRole: "Committee Chair",
      actionType: "approve",
      summary: "Committee approved ($45M fiscal impact) -> auto-routed to Appropriations Review",
      publicVisible: true,
      timestamp: "2026-11-26T15:00:00.000Z",
      snapshot: {
        title: docHr4088.title,
        subtitle: docHr4088.subtitle,
        sections: hr4088Sections,
        metadata: docHr4088.metadata,
      },
      diffs: [],
    },
    {
      id: "rev-4088-4",
      documentId: "doc-hr-4088",
      versionNumber: 4,
      stageId: "floor_vote",
      stageName: "Chamber Floor Vote",
      actorUid: "persona-chair-nair",
      actorName: "Sen. Priya Nair",
      actorRole: "Committee Chair",
      actionType: "approve",
      summary: "Appropriations cleared -> auto-routed to Chamber Floor Vote",
      publicVisible: true,
      timestamp: "2026-11-27T17:00:00.000Z",
      snapshot: {
        title: docHr4088.title,
        subtitle: docHr4088.subtitle,
        sections: hr4088Sections,
        metadata: docHr4088.metadata,
      },
      diffs: [],
    },
    {
      id: "rev-4088-5",
      documentId: "doc-hr-4088",
      versionNumber: 5,
      stageId: "floor_vote",
      stageName: "Chamber Floor Vote",
      actorUid: adminUid,
      actorName: adminName,
      actorRole: "Chief Clerk (Admin)",
      actionType: "vote_opened",
      summary: "Opened live roll-call vote and published clean bill to Public Portal",
      publicVisible: true,
      timestamp: "2026-11-28T13:00:00.000Z",
      snapshot: {
        title: docHr4088.title,
        subtitle: docHr4088.subtitle,
        sections: hr4088Sections,
        metadata: docHr4088.metadata,
      },
      diffs: [],
    },
  ];

  const hr4105Sections = [
    {
      id: "sec-4105-1",
      heading: "Section 1. Short Title",
      body: 'This Act may be cited as the "Municipal Cyber Resilience Standards Act".',
      order: 1,
    },
    {
      id: "sec-4105-2",
      heading: "Section 2. Baseline Encryption & Incident Reporting",
      body: "Internal Working Draft: Municipalities receiving federal infrastructure funds shall adopt MFA and 24-hour breach notification.",
      order: 2,
    },
  ];

  const docHr4105: WorkflowDocument = {
    id: "doc-hr-4105",
    tenantId: options.tenantId,
    identifier: "H.R. 4105",
    title: "Municipal Cyber Resilience Standards Act",
    subtitle: "Private sponsor draft — intentionally withheld from Public Portal until Clerk release.",
    documentType: "Bill",
    templateId: "tpl-congressional-bill",
    workflowId: "wf-congressional-bill",
    currentStageId: "drafting",
    status: "active",
    versionNumber: 1,
    sections: hr4105Sections,
    metadata: {
      session: "119th Congress",
      committee: "House Cybersecurity Subcommittee",
      fiscalImpactUsd: 0,
      sponsorName: "Rep. Elena Vance",
    },
    amendments: [],
    comments: [
      {
        id: "cmt-4105-1",
        sectionId: "sec-4105-2",
        authorUid: "persona-sponsor-vance",
        authorName: "Rep. Elena Vance",
        authorRole: "Bill Sponsor (Legislator)",
        body: "Private note: confirm whether rural towns get a 180-day grace period before publishing.",
        visibility: "internal",
        resolved: false,
        createdAt: "2026-11-28T08:30:00.000Z",
      },
    ],
    approvals: [],
    votes: [],
    publicRelease: { published: false },
    createdByUid: "persona-sponsor-vance",
    createdByName: "Rep. Elena Vance",
    createdAt: "2026-11-28T08:00:00.000Z",
    updatedAt: "2026-11-28T08:30:00.000Z",
  };

  const hr4105Revs: DocumentRevision[] = [
    {
      id: "rev-4105-1",
      documentId: "doc-hr-4105",
      versionNumber: 1,
      stageId: "drafting",
      stageName: "Sponsor Drafting",
      actorUid: "persona-sponsor-vance",
      actorName: "Rep. Elena Vance",
      actorRole: "Bill Sponsor (Legislator)",
      actionType: "create",
      summary: "Created private working draft H.R. 4105",
      publicVisible: false,
      timestamp: "2026-11-28T08:00:00.000Z",
      snapshot: {
        title: docHr4105.title,
        subtitle: docHr4105.subtitle,
        sections: hr4105Sections,
        metadata: docHr4105.metadata,
      },
      diffs: computeDocumentDiff([], hr4105Sections),
    },
  ];

  const publicReleases: PublicRelease[] = [
    {
      documentId: docHr4021.id,
      tenantId: options.tenantId,
      identifier: docHr4021.identifier,
      title: docHr4021.title,
      subtitle: docHr4021.subtitle,
      documentType: docHr4021.documentType,
      published: true,
      publishedVersion: 3,
      publishedAt: "2026-11-26T15:30:00.000Z",
      publishedByUid: adminUid,
      publishedByName: adminName,
      stageName: "Legislative Counsel Review",
      statusLabel: "In Legislative Counsel Review",
      cleanSections: [hr4021Sec1, hr4021Sec2V2, hr4021Sec3],
      metadata: docHr4021.metadata,
      publicHistory: hr4021Revs
        .filter((r) => r.publicVisible)
        .map((r) => ({
          versionNumber: r.versionNumber,
          stageName: r.stageName,
          actionType: r.actionType,
          summary: r.summary,
          actorName: r.actorName,
          actorRole: r.actorRole,
          timestamp: r.timestamp,
        })),
      closedVotes: [],
    },
    {
      documentId: docHr4088.id,
      tenantId: options.tenantId,
      identifier: docHr4088.identifier,
      title: docHr4088.title,
      subtitle: docHr4088.subtitle,
      documentType: docHr4088.documentType,
      published: true,
      publishedVersion: 5,
      publishedAt: "2026-11-28T13:15:00.000Z",
      publishedByUid: adminUid,
      publishedByName: adminName,
      stageName: "Chamber Floor Vote",
      statusLabel: "Live Chamber Floor Vote",
      cleanSections: hr4088Sections,
      metadata: docHr4088.metadata,
      publicHistory: hr4088Revs
        .filter((r) => r.publicVisible)
        .map((r) => ({
          versionNumber: r.versionNumber,
          stageName: r.stageName,
          actionType: r.actionType,
          summary: r.summary,
          actorName: r.actorName,
          actorRole: r.actorRole,
          timestamp: r.timestamp,
        })),
      activeVote: hr4088Vote,
      closedVotes: [],
    },
  ];

  return {
    tenant: {
      id: options.tenantId,
      name: options.tenantName || "U.S. Congress — Legislative Modernization Demo",
      slug: options.tenantSlug || "us-congress-demo",
      domain: "government",
      publicPortalEnabled: true,
      publicPortalTitle: "Public Legislative Registry",
      publicPortalDescription:
        "Clean bill texts, certified legislative histories, and live chamber roll-call votes published by the Office of the Clerk.",
      createdAt: "2026-01-05T09:00:00.000Z",
      updatedAt: "2026-11-28T13:15:00.000Z",
      ownerUid: adminUid,
    },
    roles: GOVERNMENT_ROLES,
    members,
    workflows: [
      CONGRESSIONAL_BILL_WORKFLOW_TEMPLATE,
      CORPORATE_CONTRACT_WORKFLOW_TEMPLATE,
      HOUSEHOLD_PROJECT_WORKFLOW_TEMPLATE,
    ],
    templates: [
      CONGRESSIONAL_BILL_DOCUMENT_TEMPLATE,
      COMMITTEE_RESOLUTION_TEMPLATE,
      CORPORATE_MSA_DOCUMENT_TEMPLATE,
      HOUSEHOLD_PLAN_DOCUMENT_TEMPLATE,
    ],
    documents: [docHr4021, docHr4088, docHr4105],
    revisionsByDocument: {
      [docHr4021.id]: hr4021Revs,
      [docHr4088.id]: hr4088Revs,
      [docHr4105.id]: hr4105Revs,
    },
    publicReleases,
    installedPlugins: [],
  };
}

export type SimulatedPersonaScenarioId =
  | "sponsor_revise_and_submit"
  | "counsel_propose_redline"
  | "counsel_disapprove_return"
  | "counsel_certify_advance"
  | "chair_approve_committee"
  | "floor_member_vote_yea";

export interface SimulatedPersonaScenario {
  id: SimulatedPersonaScenarioId;
  label: string;
  actorUid: string;
  actorLabel: string;
  description: string;
}

export const SIMULATED_PERSONA_SCENARIOS: SimulatedPersonaScenario[] = [
  {
    id: "sponsor_revise_and_submit",
    label: "Rep. Vance: Revise & Submit to Legal",
    actorUid: "persona-sponsor-vance",
    actorLabel: "Rep. Elena Vance (Sponsor)",
    description: "Sponsor updates operative text and submits the draft to Legislative Counsel.",
  },
  {
    id: "counsel_propose_redline",
    label: "Counsel Thorne: Propose Legal Redline",
    actorUid: "persona-counsel-thorne",
    actorLabel: "Marcus Thorne, Esq. (Lawyer)",
    description: "Legislative Counsel proposes a statutory compliance redline on Section 1.",
  },
  {
    id: "counsel_disapprove_return",
    label: "Counsel Thorne: Disapprove & Auto-Return",
    actorUid: "persona-counsel-thorne",
    actorLabel: "Marcus Thorne, Esq. (Lawyer)",
    description: "Counsel disapproves the draft, automatically routing it back to Sponsor Drafting.",
  },
  {
    id: "counsel_certify_advance",
    label: "Counsel Thorne: Certify & Advance",
    actorUid: "persona-counsel-thorne",
    actorLabel: "Marcus Thorne, Esq. (Lawyer)",
    description: "Counsel certifies legal sufficiency, automatically advancing to Committee Markup.",
  },
  {
    id: "chair_approve_committee",
    label: "Sen. Nair: Approve Committee Report",
    actorUid: "persona-chair-nair",
    actorLabel: "Sen. Priya Nair (Chair)",
    description: "Committee Chair approves the bill (routing via fiscal impact condition).",
  },
  {
    id: "floor_member_vote_yea",
    label: "Rep. Okafor: Vote Yea on Open Roll Call",
    actorUid: "persona-floor-okafor",
    actorLabel: "Rep. David Okafor (Floor)",
    description: "Floor Member casts or switches their recorded vote to Yea on the active roll call.",
  },
];

export async function runSimulatedPersonaScenario(
  engine: WorkflowEngine,
  tenantId: string,
  documentId: string,
  scenarioId: SimulatedPersonaScenarioId
): Promise<WorkflowDocument> {
  const doc = await engine.backend.getDocument(tenantId, documentId);
  if (!doc) {
    throw new Error(`Document "${documentId}" not found`);
  }

  switch (scenarioId) {
    case "sponsor_revise_and_submit": {
      if (doc.currentStageId !== "drafting") {
        throw new Error("Sponsor edit/submit requires the bill to be in Sponsor Drafting stage.");
      }
      const nextSections = doc.sections.map((s, i) =>
        i === 0
          ? { ...s, body: `${s.body} [Sponsor revision recorded at ${new Date().toISOString().slice(11, 19)} UTC]` }
          : s
      );
      await engine.updateDocument({
        tenantId,
        documentId,
        actorUid: "persona-sponsor-vance",
        sections: nextSections,
        summary: "Sponsor incorporated feedback prior to legal submission",
      });
      return engine.submitDocument({
        tenantId,
        documentId,
        actorUid: "persona-sponsor-vance",
        note: "Submitted by Rep. Elena Vance for Legislative Counsel review",
      });
    }
    case "counsel_propose_redline": {
      const target = doc.sections[doc.sections.length - 1] ?? doc.sections[0];
      return engine.proposeAmendment({
        tenantId,
        documentId,
        actorUid: "persona-counsel-thorne",
        sectionId: target.id,
        proposedBody: `${target.body}\n\nStatutory clarity clause: All implementing agencies shall publish compliance standards within 60 days.`,
        rationale: "Ensure enforceable statutory deadline and judicial clarity.",
      });
    }
    case "counsel_disapprove_return": {
      return engine.recordDecision({
        tenantId,
        documentId,
        actorUid: "persona-counsel-thorne",
        decision: "rejected",
        note: "Returned by Legislative Counsel: resolve statutory cross-reference ambiguity before Committee.",
      });
    }
    case "counsel_certify_advance": {
      return engine.recordDecision({
        tenantId,
        documentId,
        actorUid: "persona-counsel-thorne",
        decision: "approved",
        note: "Legal form and statutory authority certified.",
      });
    }
    case "chair_approve_committee": {
      return engine.recordDecision({
        tenantId,
        documentId,
        actorUid: "persona-chair-nair",
        decision: "approved",
        note: "Reported favorably by Committee on Modernization.",
      });
    }
    case "floor_member_vote_yea": {
      const openVote = doc.votes.find((v) => v.status === "open");
      if (!openVote) {
        throw new Error("No open roll-call vote on this bill.");
      }
      return engine.castVote({
        tenantId,
        documentId,
        actorUid: "persona-floor-okafor",
        voteSessionId: openVote.id,
        choice: "yea",
      });
    }
  }
}
