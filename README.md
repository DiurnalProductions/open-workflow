# `@diurnalproductions/open-workflow`

Open-source (MIT) TypeScript document-generation, multi-stage workflow, and GenUI/A2UI control library designed for **Firebase backends** — with optional GitHub public civic mirroring.

Built to modernize legacy legislative systems (such as aging OCaml bill-drafting stores) and rigid SharePoint workflows, while remaining flexible enough for corporate contract redlining and household project management.

## Key Capabilities

- **Directed-Graph Workflow Engine (`WorkflowEngine`)**: Multi-stage routing with conditional branches (e.g. automatic Appropriations referral when `fiscalImpactUsd > 0`), required approval counts, automatic disapproval return edges, and roll-call voting with quorum & pass-threshold auto-advancement.
- **GenUI & A2UI v1.0 Protocol (`@a2ui/web_core` + `@a2ui/react`)**: Role-adaptive A2UI surfaces (`admin` / Clerk, `counsel` / Lawyer, `legislator`, `basic`) generated dynamically via `MessageProcessor` and custom A2UI catalog components, plus natural-language GenUI surface synthesis (`LocalRuleGenUIProvider` & `RemoteGenUIProvider`).
- **Lawyer Redlining & Immutable History**: Tracked section amendments (`proposeAmendment`, `resolveAmendment`), internal vs. public comments, deterministic word-level LCS diffs (`computeWordDiff`), monotonic revision snapshots, and Clerk/Admin rollback (`restoreRevision`).
- **Configurable RBAC & Multi-Tenancy**: 17 fine-grained permissions, role permission matrix, per-user `grant`/`revoke` overrides, and strict tenant isolation (`openWorkflowTenants/{tenantId}/...`).
- **Public Clean-Bill Portal (`PublicPortalView`)**: Exposes *only* Clerk-certified clean snapshots, public-safe legislative histories, and live roll-call votes — never leaking unpublished drafts, internal notes, or pending counsel redlines.
- **Multi-Format Exports (`DocumentExporterRegistry`)**: Built-in exports for **PDF** (`pdf-lib`), **Word `.docx`** (`docx` with real strikethrough & bold underline redlines), **Markdown**, **HTML**, **Plain Text**, and **JSON**, plus custom exporter registration.
- **Document & Workflow Templates**: Presets for Government (Congressional Bill & Resolution), Corporate (MSA Contract), and Household (Project/Budget Plan), plus custom template creation.

## Architecture: Firebase-First with Optional GitHub Mirror

- **Primary Storage (Pure Firebase)**: `FirebaseClientWorkflowAdapter` (Web SDK) and `FirebaseAdminWorkflowAdapter` (Admin SDK) connect to **any** Firebase project (`openWorkflowTenants/{tenantId}/...`). Firestore provides atomic stage transitions, monotonic revision numbering, real-time roll-call tallies, and declarative multi-tenant RBAC via the included [`firestore.rules`](./firestore.rules) without requiring every clerk, lawyer, or citizen to hold a GitHub account.
- **Optional Public Mirror (`GitHubMirrorAdapter`)**: When enabled by a Clerk/Admin, publishing a clean bill optionally commits the certified Markdown bill and public JSON history to a public GitHub repository for permanent civic transparency. Private drafts and privileged legal redlines never touch GitHub.

## Installation

```bash
npm install @diurnalproductions/open-workflow @a2ui/react @a2ui/web_core
```

## Quick Start

```ts
import {
  WorkflowEngine,
  InMemoryWorkflowAdapter,
  defaultExporterRegistry,
} from "@diurnalproductions/open-workflow";
import { createCongressionalDemoSeed } from "@diurnalproductions/open-workflow/presets";

const engine = new WorkflowEngine(new InMemoryWorkflowAdapter());
await engine.seedWorkspace(
  createCongressionalDemoSeed({
    tenantId: "us-congress-demo",
    adminEmail: "clerk@example.gov",
  })
);

const workspace = await engine.getTenantWorkspace("us-congress-demo");
const pdf = await defaultExporterRegistry.exportDocument(
  "pdf",
  workspace.documents[0],
  workspace.revisionsByDocument[workspace.documents[0].id],
  { mode: "clean", includeHistory: true, includeVotes: true, includeMetadata: true }
);
```

### Connecting Your Own Firebase Project

```ts
import { getFirestore } from "firebase/firestore";
import { WorkflowEngine } from "@diurnalproductions/open-workflow";
import { FirebaseClientWorkflowAdapter } from "@diurnalproductions/open-workflow/firebase";

const db = getFirestore();
const engine = new WorkflowEngine(
  new FirebaseClientWorkflowAdapter(db, { rootCollection: "openWorkflowTenants" })
);
```

Server-side with `firebase-admin`:

```ts
import { getFirestore } from "firebase-admin/firestore";
import { WorkflowEngine } from "@diurnalproductions/open-workflow";
import { FirebaseAdminWorkflowAdapter } from "@diurnalproductions/open-workflow/firebase";

const engine = new WorkflowEngine(new FirebaseAdminWorkflowAdapter(getFirestore()));
```

## Consulting & Custom Setup

Need help migrating an existing OCaml, SharePoint, or custom legislative/enterprise document system to Open Workflow and Firebase? Diurnal Productions offers hands-on architecture, custom workflow modeling, and deployment consulting at [diurnalproductions.com/open-workflow](https://diurnalproductions.com/open-workflow) or `info@diurnalproductions.com`.

## License

MIT © 2026 Diurnal Productions
