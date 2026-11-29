# `@diurnalproductions/open-workflow`

Open-source (MIT) TypeScript document-generation, directed-graph workflow, plugin, and GenUI/A2UI control library built for **Firebase**, **custom HTTP/REST backends**, or **self-hosted Docker** deployments — with optional GitHub public civic mirroring.

Designed to replace brittle SharePoint/Power Automate workflows and legacy legislative stores (such as aging OCaml systems) with structured section-level governance, native Word `.docx` round-trip redlining, parallel review branches, cryptographic compliance ledgers, and modular domain plugins.

## Key Capabilities

- **Word `.docx` Round-Trip & Section Optimistic Concurrency**: Export clean `.docx` or native OOXML Track Changes (`<w:ins>` / `<w:del>`), and import existing `.docx`, Markdown, or `.txt` files via `DocumentImporterRegistry` — converting Word tracked changes back into pending workflow redlines with zero SharePoint check-out file-lock deadlocks (`ConcurrencyConflictError`).
- **Parallel Fan-Out / Fan-In Graph Engine, SLA Clocks, & Visual Canvas**: Route documents across parallel review branches (`fanOutStageIds`) with `all`, `any`, or `quorum` join gates (`parallel_join`), enforce mandatory public layovers and business-day SLA escalations (`WorkflowDiagnosticsCard`), run structural graph simulations (`simulateWorkflowDryRun`), and inspect live flows in the SVG `WorkflowGraphCanvas`.
- **Tamper-Evident SHA-256 Audit Ledger & Certified Compliance Packets**: Chains every revision with deterministic SHA-256 hashes (`prevHash` -> `entryHash`, verified via `verifyRevisionChain`), records cryptographic e-signature attestations, enforces Legal Holds and section-level `editableByRoles`, and exports 1-click `compliance-packet.zip` archives containing clean PDF/Markdown, audit JSON, and chain verification proofs.
- **Plugin-First Domain Architecture (`@diurnalproductions/open-workflow/plugins`)**:
  - **`government-legislative-suite` (`GOVERNMENT_LEGISLATIVE_PLUGIN` & `BUILTIN_REACT_CODE_PLUGINS`)**: Dual-referral chamber workflow (`wf-dual-referral-bill`), two-reading municipal ordinance flow (`wf-municipal-ordinance-readings`), statutory line numbering, U.S.C./C.F.R./Pub. L./internal section citation validation, secondary amendment trees + conflict matrix, statutory layover clock widgets, and 1-click FOIA / Sunshine Act Exemption 5 `.zip` packets.
  - **Additional Built-in Packs**: `legislative-fiscal-scoring`, `legal-compliance-counsel`, `civic-engagement-widgets`, and `household-family-ops`.
  - **Custom & Runtime Plugins**: Load JSON manifests via URL, paste custom manifests, drop `./plugins/*.json` into Docker containers, or register code plugins with custom importers, exporters, hooks, React slot controls (`document_header`, `document_editor_toolbar`, `workflow_inspector`, `compliance_panel`, `document_footer`, `public_banner`), and custom A2UI catalog components (`buildCatalogWithPlugins`).
- **Enterprise Identity Sync & Signed Off-App Approval Cards**: Map Microsoft Entra ID, Okta, Google Workspace, and OIDC groups to tenant roles (`syncExternalIdentityMember`) and generate single-use HMAC-SHA256 signed action tokens (`createSignedActionToken`, `executeSignedDecisionToken`) rendered as Email HTML, Microsoft Teams Adaptive Cards, Slack Block Kit payloads, and webhook events.
- **GenUI Plain-English Workflow Synthesizer, Conflict Summarizer, & Cross-Revision Search**: Synthesize validated parallel/conditional workflows directly from natural language (`generateWorkflowFromNaturalLanguage`), summarize amendment conflicts and historical diffs in plain English, and search across active text, metadata, roll-call votes, and archived revisions (`searchWorkspaceDocuments`).
- **Public Clean-Bill Portal (`PublicPortalView`)**: Publishes *only* Clerk-certified clean snapshots, searchable legislative histories, and live roll-call votes — strictly isolating internal comments and confidential redlines.

## Architecture: Firebase, Custom HTTP Backend, or Self-Hosted Docker

- **Pure Firebase (`@diurnalproductions/open-workflow/firebase`)**: `FirebaseClientWorkflowAdapter` (Web SDK) and `FirebaseAdminWorkflowAdapter` (Admin SDK) connect to **any** Firebase project (`openWorkflowTenants/{tenantId}/...`) with declarative multi-tenant RBAC in [`firestore.rules`](./firestore.rules).
- **Custom HTTP Backend (`@diurnalproductions/open-workflow/http`)**: `HttpWorkflowAdapter` speaks a clean REST contract (`GET/PUT/DELETE /tenants/{tenantId}/...`) for PostgreSQL, Go, Python, or Node services.
- **Self-Hosted Docker & Local JSON File (`@diurnalproductions/open-workflow/node` + `@diurnalproductions/open-workflow/server`)**: Includes a standalone HTTP server + bundled Studio/Portal UI, `/api/identity/sync`, `/api/action-tokens`, `/api/action-tokens/execute`, `JsonFileWorkflowAdapter`, drop-in `./plugins/*.json` loader, [`Dockerfile`](./Dockerfile), and [`docker-compose.yml`](./docker-compose.yml).
- **Optional Public Mirror (`@diurnalproductions/open-workflow/github`)**: When enabled by a Clerk/Admin, `GitHubMirrorAdapter` commits *only* Clerk-published clean bills and public JSON history to a public GitHub repository.

## Installation

```bash
npm install @diurnalproductions/open-workflow @a2ui/react @a2ui/web_core
```

## Self-Hosting in Docker

Run the full Studio, Public Portal, REST backend, and `/plugins` loader with one command:

```bash
docker compose up --build
```

Environment variables:

- `OPEN_WORKFLOW_BACKEND`: `"file"` (default, persists to `/data/open-workflow.json`), `"memory"`, `"firebase"`, or `"http"`
- `OPEN_WORKFLOW_PLUGINS_DIR`: directory scanned for `*.json` plugin manifests at startup (default `/plugins`)
- `OPEN_WORKFLOW_DEFAULT_TENANT`: initial tenant ID (default `default-chamber`)
- `OPEN_WORKFLOW_ADMIN_EMAIL`: initial Chief Clerk Admin email
- `OPEN_WORKFLOW_REMOTE_BACKEND_URL` / `OPEN_WORKFLOW_REMOTE_BACKEND_TOKEN`: used when `OPEN_WORKFLOW_BACKEND=http`
- `OPEN_WORKFLOW_API_TOKEN`: optional bearer token protecting API endpoints
- `OPEN_WORKFLOW_ACTION_TOKEN_SECRET`: HMAC-SHA256 signing secret for off-app approval card tokens

## Consulting & Custom Setup

Need help migrating an existing OCaml, SharePoint, or custom legislative/enterprise document system to Open Workflow, authoring custom plugins, or deploying in Docker/Kubernetes/Firebase? Diurnal Productions offers hands-on architecture and setup consulting at [diurnalproductions.com/open-workflow](https://diurnalproductions.com/open-workflow) or `info@diurnalproductions.com`.

## License

MIT © 2026 Diurnal Productions
