# `@diurnalproductions/open-workflow`

Open-source (MIT) TypeScript document-generation, multi-stage workflow, plugin, and GenUI/A2UI control library designed for **Firebase**, **custom HTTP/REST backends**, or **self-hosted Docker** deployments — with optional GitHub public civic mirroring.

Built to modernize legacy legislative systems (such as aging OCaml bill-drafting stores) and rigid SharePoint workflows, while remaining flexible enough for corporate contract redlining and household project management.

## Key Capabilities

- **Directed-Graph Workflow Engine (`WorkflowEngine`)**: Multi-stage routing with conditional branches (e.g. automatic Appropriations referral when `fiscalImpactUsd > 0`), required approval counts, automatic disapproval return edges, and roll-call voting with quorum & pass-threshold auto-advancement.
- **GenUI & A2UI v1.0 Protocol (`@a2ui/web_core` + `@a2ui/react`)**: Role-adaptive A2UI surfaces (`admin` / Clerk, `counsel` / Lawyer, `legislator`, `basic`) generated dynamically via `MessageProcessor` and custom A2UI catalog components, plus natural-language GenUI surface synthesis (`LocalRuleGenUIProvider` & `RemoteGenUIProvider`).
- **Extensible Plugin System (`@diurnalproductions/open-workflow/plugins`)**:
  - **Built-in Showcase Packs**: `legislative-fiscal-scoring` (CBO fiscal widget + Fast-Track Continuing Resolution + USLM `.xml` exporter), `legal-compliance-counsel` (counsel verification checklist + Executive Order workflow + `ethics_officer` role), `civic-engagement-widgets` (readability metrics + public portal notice banner), and `household-family-ops`.
  - **Runtime JSON & URL Plugins**: Load custom `OpenWorkflowPluginManifest` JSON files or URLs directly from the Studio **Plugins** tab or drop `*.json` manifests into `/plugins` when self-hosting.
  - **Programmatic React & A2UI Plugins**: Register `ReactCodePlugin` extensions with custom React slot widgets (`document_header`, `document_footer`, `public_banner`), custom A2UI catalog components (`buildCatalogWithPlugins`), programmatic `DocumentExporter`s, and `WorkflowEngineHook` listeners.
- **Lawyer Redlining & Immutable History**: Tracked section amendments (`proposeAmendment`, `resolveAmendment`), internal vs. public comments, deterministic word-level LCS diffs (`computeWordDiff`), monotonic revision snapshots, and Clerk/Admin rollback (`restoreRevision`).
- **Configurable RBAC & Multi-Tenancy**: 17 fine-grained permissions, role permission matrix, per-user `grant`/`revoke` overrides, and strict tenant isolation (`openWorkflowTenants/{tenantId}/...`).
- **Public Clean-Bill Portal (`PublicPortalView`)**: Exposes *only* Clerk-certified clean snapshots, public-safe legislative histories, and live roll-call votes — never leaking unpublished drafts, internal notes, or pending counsel redlines.
- **Multi-Format Exports (`DocumentExporterRegistry`)**: Built-in exports for **PDF** (`pdf-lib`), **Word `.docx`** (`docx` with real strikethrough & bold underline redlines), **Markdown**, **HTML**, **Plain Text**, and **JSON**, plus plugin-supplied custom export formats (such as USLM XML or CSV).

## Architecture: Firebase, Custom HTTP Backend, or Self-Hosted Docker

- **Pure Firebase (`@diurnalproductions/open-workflow/firebase`)**: `FirebaseClientWorkflowAdapter` (Web SDK) and `FirebaseAdminWorkflowAdapter` (Admin SDK) connect to **any** Firebase project (`openWorkflowTenants/{tenantId}/...`) with declarative multi-tenant RBAC in [`firestore.rules`](./firestore.rules).
- **Custom HTTP Backend (`@diurnalproductions/open-workflow/http`)**: `HttpWorkflowAdapter` speaks a clean REST contract (`GET/PUT/DELETE /tenants/{tenantId}/...`) so organizations can back Open Workflow with their own PostgreSQL, Go, Python, or Node service.
- **Self-Hosted Docker & Local JSON File (`@diurnalproductions/open-workflow/node` + `@diurnalproductions/open-workflow/server`)**: Includes a standalone HTTP server + bundled Studio/Portal UI, `JsonFileWorkflowAdapter`, drop-in `./plugins/*.json` loader, [`Dockerfile`](./Dockerfile), and [`docker-compose.yml`](./docker-compose.yml).
- **Optional Public Mirror (`@diurnalproductions/open-workflow/github`)**: When enabled by a Clerk/Admin, `GitHubMirrorAdapter` commits *only* Clerk-published clean bills and public JSON history to a public GitHub repository while keeping private drafts and legal redlines out of GitHub.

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
- `OPEN_WORKFLOW_API_TOKEN`: optional bearer token protecting `/api/state`, `/api/action`, and `/api/storage/*`

## Consulting & Custom Setup

Need help migrating an existing OCaml, SharePoint, or custom legislative/enterprise document system to Open Workflow, authoring custom plugins, or deploying in Docker/Kubernetes/Firebase? Diurnal Productions offers hands-on architecture and setup consulting at [diurnalproductions.com/open-workflow](https://diurnalproductions.com/open-workflow) or `info@diurnalproductions.com`.

## License

MIT © 2026 Diurnal Productions
