# Power Platform CoE — Code App

**A tenant-wide inventory and governance console for your Power Platform Center of Excellence, delivered as a Power Apps Code App.**

It runs *inside* the Power Apps player — no external hosting, no separate auth, no
data warehouse to stand up — and reads your tenant's live inventory directly
through the **Power Platform for Admins V2** connector. Open it the way you open
any other app in `make.powerapps.com`, and you get a fast, modern admin surface
over every environment, app, flow, agent, connector, and DLP policy in the
tenant.

> Built with React 19 + TypeScript + Vite + Fluent UI v9, packaged as a managed
> Power Platform solution (`PPCoECodeApp`).

**Two Code Apps, with optional companion deployments:** `PP-CoE-CodeApp/` remains the inventory/governance app,
including Power Platform credit reporting and its existing Graph enrichment.
`CostControls-CodeApp/` now owns the separate MAC/Graph Cost Controls playground,
reporting, policies and credit requests, with its own app identity and
custom-connector registration. `Maker-Attestation-CMR/` is a separate native
Copilot Managed Runtime maker/admin app, backed by the independent
`MakerAttestation` Dataverse solution. See [Deployment structure](deployments/README.md)
for standalone CMR versus Dataverse-dependent deployment paths.

![Dashboards](PP-CoE-CodeApp/docs/img/01-dashboards.png)

---

## Why this exists

If you run a Power Platform Center of Excellence, you already know the problem:
**the platform grows faster than your ability to see it.** Makers spin up apps,
flows, and Copilot Studio agents across dozens — sometimes hundreds — of
environments. Ownership decays as people change teams and leave the company. DLP
policies drift apart environment by environment. And the question "what do we
actually have, who owns it, and what breaks if we change a policy?" turns into a
multi-day spreadsheet exercise.

The Microsoft CoE Starter Kit answers a lot of this, but it's a heavy install:
sync flows, Dataverse tables, scheduled jobs, and a data lag between reality and
what you see. **This app takes a different bet.** It asks the tenant
admin APIs *live*, on demand, from inside a Code App — so there's almost nothing
to deploy, nothing to keep in sync, and what you see is what's true right now.

**Who it's for:** CoE leads, platform admins, and governance teams who need to
*see, search, and act on* tenant inventory without building a data pipeline
first.

### What you get out of it

- **Real-time inventory** — no sync lag, no nightly jobs. Every list reflects the tenant as it is this minute.
- **Near-zero infrastructure** — it's a Code App in a managed solution. Import it, wire one connection, done.
- **Governance you can act on** — find orphaned resources, compare and clone DLP policies, and model policy blast radius *before* you enforce.
- **Answers, not just lists** — build dashboards, run templated queries, and scan deep properties across the whole tenant.
- **One hop to the right portal** — every detail page deep-links to the maker studio, PPAC, or Copilot Studio for the resource you're looking at.

---

## What it does

The app is organized the way a CoE admin thinks: **browse your resources**,
**get insights**, and **manage risk & governance**.

### 📚 Resource explorer — see everything, drill into anything

Browse every resource type the tenant exposes, each with a consistent
paginated list and a rich detail page:

| Resource | What you see |
|---|---|
| **Apps** | Canvas, model-driven, code, and app-builder apps — owner, environment, type, premium/connector usage |
| **Flows** | Cloud flows and agent flows with owner and environment |
| **Agents** | Copilot Studio agents (first-party Dynamics `msdyn_*` agents filtered out so counts stay honest) |
| **Environments** | Every environment with type, region, and group membership |
| **Environment groups** | Managed environment groups, their members, and the governance rules applied to them |
| **Connectors** | The tenant connector catalog with licensing **tier** (premium/standard) and publisher |

Every **detail page** gives you the full picture in one place:

- **Copyable identifiers** — the primary record ID sits beneath its name, with one-click copy icons for IDs and schema names in the Identifiers section. If clipboard access is blocked by the browser or player, the value stays selectable for manual copying.
- **Owner resolution** done right — owner/creator GUIDs are resolved against Entra ID, and the app correctly distinguishes a *deleted user* from a *guest*, a *service principal / Enterprise Application*, or a *managed identity*. (An `aaduser` miss is **not** "deleted user" — and the app knows the difference.)
- **Portal actions bar** — context-aware deep links that jump you straight to the Power Apps maker, Power Automate maker, Copilot Studio, or the Power Platform Admin Center for *this exact* resource.
- **Connectors used**, with premium flagging.
- **Supplemental admin details** — licensing posture, embedded-app type, DLP evaluation — fetched on demand from the admin connector (never as part of the bulk load).
- **Raw JSON** of the underlying inventory payload, one accordion away.
- A **Cmd/Ctrl+K user lookup** to paste any GUID and resolve who it is.

![Agents](PP-CoE-CodeApp/docs/img/02-agents.png)
![Apps](PP-CoE-CodeApp/docs/img/03-apps.png)
![Flows](PP-CoE-CodeApp/docs/img/04-flows.png)
![Environments](PP-CoE-CodeApp/docs/img/05-environments.png)
![Environment groups](PP-CoE-CodeApp/docs/img/06-environment-groups.png)

### 📈 Insights — turn inventory into answers

- **Dashboards** — build your own. Multi-tab dashboards with seven tile types (KPI, table, bar, pie, line, combo, stacked bar). Tiles are configured visually with a query builder, written as raw clauses, or computed client-side over nested data (e.g., connector usage). KPI tiles support trend sparklines and percent-change badges. No PowerApps maker required — it's all in the app.
- **Queries** — a templated query builder for the questions CoE admins ask constantly ("show me everything using any premium connector," "find every resource of type X"). Templates include *dynamic* ones generated live from the connector catalog, so "premium" always means premium *today*. Save your own, export to CSV.
- **Tenant scans (deep inventory)** — go beyond what the standard lists show. Fan out across the whole tenant (or one environment group, or one environment) and surface *deep* properties — embedded-app type, premium-API usage, licensing posture — with a filter builder, a column picker, and CSV export. The property catalog is **forward-compatible**: it pairs hand-curated, friendly fields with an *observed* schema auto-discovered from live responses, so when Microsoft adds a new admin field you can query it the next day without a code change. A drift detector flags when curated fields stop showing up.
- **PDE landscape** — a view over personal developer / default-environment sprawl.

### 🛡️ Risk & governance — find and fix the problems

- **Ownerless resources** — a tenant-wide scan that buckets every owner into health categories: *unresolved* (deleted user — the ~95% case), *service principal* (with Microsoft-first-party vs. custom-SP distinction and the SP's escalation contacts), *disabled* (departed employee in grace period), *guest*, *active*, and well-known *sentinel* placeholders. Orphaned resources block environment clones and represent real governance debt — this finds them at tenant scale and exports each bucket to CSV.

### 🔒 DLP & ACP — policy tooling that prevents outages

Three tools that turn DLP from a manual, side-by-side PPAC chore into something
you can reason about:

- **Comparator** — a side-by-side diff of two DLP policies: scope, default classification, and per-connector bucket placement, with divergences highlighted. Catch policy drift before it causes inconsistent enforcement.
- **Impact** — *before-you-break-it* analysis. Pick a policy and see exactly which apps, flows, and agents in scope use the connectors it would block (or already-unmanaged custom connectors). Quantify the blast radius before you enforce.
- **Duplicator** — clone an existing DLP policy's connector buckets and default classification verbatim to one or more target environments in a couple of clicks, instead of hand-rebuilding it in PPAC.

![Security comparator](PP-CoE-CodeApp/docs/img/07-security-comparator.png)
![DLP comparator](PP-CoE-CodeApp/docs/img/08-dlp-comparator.png)

### 🧩 Zones *(experimental, behind a feature flag)*

A personal, drag-and-drop organizational layer on top of environment groups —
the parent hierarchy Microsoft doesn't ship. Arrange Managed environment groups
and your own custom "standard" groups on a Kanban board, link DLP policies, and
roll up reporting per zone.

---

## How it works

```
                 Power Apps player (browser, in an iframe)
                 ┌──────────────────────────────────────────┐
                 │   PP CoE Code App (React 19 + Fluent v9)  │
                 │                                           │
   Admin gate ▶  │   feature slices: apps · flows · agents · │
   (preflight    │   environments · dashboards · security · │
    permission   │   queries · tenant-scans · zones · …      │
    probe)       │                  │                        │
                 │        shared/inventory-core (runQuery)   │
                 │   LRU cache · throttle · 429 retry · paging│
                 └──────────────────┬────────────────────────┘
                                    │  Power Platform for Admins V2
                                    ▼      (+ Entra / Graph for owners)
                          Live tenant inventory
```

**The engine.** Everything sits on top of `shared/inventory-core`, a small query
engine that wraps the connector's `QueryResources` API. It builds clauses,
executes them, and adds the production-hardening the raw API lacks: an **LRU
cache** (with opt-in longer TTLs and a `forceFresh` bypass), **request
throttling**, automatic **429 retry with jittered backoff**, and a workaround for
the connector's unreliable pagination (it always sends *both* `SkipToken` and
`Skip`, and treats `skipToken` as authoritative). Every call returns a typed
`DataResult<T>` so errors surface as UI panes instead of crashes.

**Preflight access gate.** On boot the app probes for admin access and classifies
failures precisely — a 403 routes you to a PIM-activation prompt, a 401 to a
"connection broken" pane, transient 429/503/network errors auto-retry — so you
never stare at a blank screen wondering whether it's you or the tenant.

**Feature-slice architecture.** The code is organized *vertically by feature*,
not horizontally by layer. Each feature owns its data, views, and routes behind a
single public `index.ts`; features may use `shared/*` but never reach into each
other. ESLint boundaries and CI enforce it, which keeps the blast radius of any
change small and predictable. See
[`.github/copilot-instructions.md`](.github/copilot-instructions.md) for the full
contributor guide.

---

## Repo layout

```
PP-CodeApp-CoE/
├── PP-CoE-CodeApp/           # The Power Apps Code App (React 19 + TS + Vite + Fluent UI v9)
│   ├── src/
│   │   ├── app/              # shell: router, providers, TopBar, SideNav
│   │   ├── features/         # vertical slices: apps, flows, agents, environments,
│   │   │                     #   dashboards, security, queries, deep-inventory, zones, …
│   │   ├── shared/           # inventory-core (the engine), deep-inventory catalog,
│   │   │                     #   ui, portal-actions, user-lookup, connector-catalog
│   │   ├── generated/        # auto-generated connector clients — DO NOT hand-edit
│   │   └── featureFlags/     # cross-cutting feature flags
│   └── docs/                 # schema samples, payload samples, integration guides
├── CostControls-CodeApp/      # Independent MAC/Graph Cost Controls app
├── packages/api-explorer/     # Shared request/response inspector UI
├── code-apps.json             # Explicit app-to-solution mapping
├── solution/                 # Separately owned Power Platform solution sources
│   ├── src/                  # Tracked: Solution.xml, Customizations.xml, *.meta.xml
│   ├── managed/src/          # CoE genuine managed export baseline
│   ├── cost-controls/        # CostControls unmanaged and managed export baselines
│   └── out/                  # (gitignored) Packed solution zips
├── scripts/
│   ├── pack-solution.mjs     # Build the Code App + pack the solution zip
│   └── pull-solution.mjs     # Capture verified/sanitized exports for review
└── .github/workflows/        # CI, CodeQL, release
```

---

## Getting started

### Install it from a release (admins)

The Code App ships as a managed Power Platform solution.

For CoE releases with attestation support, use the
[matching backend, CoE and CMR release set](deployments/maker-attestation.md#download-a-matching-set).
Import **MakerAttestation first**. The CoE ZIP does not include that backend
or the maker-facing CMR app; independently picking old/new release files can
produce a schema mismatch.

1. Download the matching managed solution ZIPs listed in the release notes
   from [Releases](../../releases).
2. Import it into a Dataverse environment (maker portal → **Solutions** →
   **Import**, or `pac solution import`).
3. Bind the solution's **Connection References** to destination connections.
   The Admins connections require tenant admin / PIM access. Graph, licensing
   and Power Platform API HTTP references need separate audience-specific
   connections; preserve the flow invoker mappings.
4. Open the **PP CoE Code App** from the apps list. The preflight gate confirms
   access on first load.

For pulling cloud changes back into git, building self-contained zips, and how
the release workflow ships managed solutions, see
[`solution/README.md`](solution/README.md).
For recurring red HTTP connection rows after import, see the
[deployed admission diagnosis and recovery](solution/README.md#recurring-imported-app-admission-failure).
Re-exporting a broken source publication does not repair it.

### Deploy the Maker Attestation app

The maker app is a separate **Copilot Managed Runtime (CMR)** deployment, not
another Code App. After installing its backend, follow the
[install/update guide](deployments/maker-attestation.md)
for copyable CLI commands, app/environment IDs, deleted-folder recovery and
maker access. The CoE release
workflow does not deploy the CMR app.

### Run it locally (contributors)

```powershell
cd PP-CoE-CodeApp
npm install            # installs deps + auto-heals generated connectors via postinstall
npm run dev            # local dev server on :5173, accessed through the Power Apps player
```

**Connection setup is also required for local development.** The Vite plugin
serves the entire `power.config.json` to the local Power Apps player, including
flow dependencies and connectors for routes you have not opened. The tracked
HTTP `sharedConnectionId` values are portability placeholders, not usable local
bindings. A working deployed app does not resolve those local placeholders.
Use the plugin's **Local Play** URL and resolve the three distinct HTTP
connections in a private `PP-CoE-CodeApp/power.bindings.local` file for the
configured environment before expecting admission to succeed. This file follows
the existing `*.local` ignore rule; the dev-only overlay leaves the tracked
configuration portable. Do not commit resolved IDs, remove capabilities to hide
the prompt, or reuse one audience's connection for another.

For the exact Graph/licensing/Power Platform API references and the separate
Cost Controls connection check, see
[Local-development connection admission](solution/README.md#local-development-connection-admission).

### Push the current checkout to the source environment

From `PP-CoE-CodeApp/`, use **`npm run push`** when ready to deploy, separately
from `npm run dev`. It reads this checkout's ignored `power.bindings.local`,
shows the configured source environment and existing app for confirmation,
builds fresh assets, takes a private source backup, publishes through PAC with
the solution mappings preserved, then verifies a fresh source solution export.
It does not import anywhere or produce a managed release.

Requires Node 22.18+, npm and authenticated PAC on PATH. The one-time private
bindings setup is shared with local development. Use `npm run push -- --dry-run`
to build/check local staging without any tenant commands, or
`npm run push -- --help` for details. Do not use `pa app push` 1.3.0 or 1.4.2
for routine publication: their exported registration loses logical connection names.
See [publishing details](solution/README.md#single-command-source-publish).

Common commands (run from `PP-CoE-CodeApp/`):

```powershell
npm run lint           # ESLint (incl. feature-boundary rules)
npx tsc --noEmit       # type-check
npm run build          # tsc -b && vite build
npm run push           # confirm, build, back up, publish source app and verify its export
npm run test:run       # Vitest, single CI run
npm test               # Vitest in watch mode
```

### Daily work and releases

| Stage | How to operate |
|---|---|
| Start work | Create a feature worktree from the latest `dev`, the repository default. Each session keeps its own feature branch. |
| Integrate | Push the feature branch and open a PR with **base `dev`**. Merge after required checks pass; squash is fine here. |
| Prepare a release | Verify the intended dev build and solution baselines, then open a **`dev` -> `main`** promotion PR. Use a merge commit, not squash/rebase. |
| Publish | Manually dispatch the selected app's release workflow on **`main`**. CoE and CostControls have separate versioned managed ZIPs. |

For attestation, publication is complete only when the matching backend ZIP,
CoE ZIP and tagged CMR source/instructions are actually available on GitHub.
[`attestation-release.json`](attestation-release.json) records that set.
CoE publication verifies the real published backend ZIP's schema, asset digest
and matching source revision first. A merge alone is not a distributable release.

Both `dev` and `main` require PRs and passing CI, CodeQL and branch-policy
checks; direct and force pushes are blocked, including for administrators.
`main` only accepts promotion PRs from this repository's `dev` branch.
No second reviewer is required, so the maintainer can merge their own PRs.

Existing worktrees do not switch branches or bases when the default changes.
For an older session, explicitly check its ancestry and set the PR base to
`dev`; do not just rename its branch. The Copilot app may retain a selected
base, so confirm **`dev`** when creating a session. Accept the reviewed
`.github/github-app.yml` configuration in the app when prompted; it supplies
agent guidance, not a hidden branch-switching script.

`main` is approved release source, not an automatic production deployment.
Automatic dev tenant deployment is separately gated and remains disabled until
private settings, reviewed cloud fingerprints and the protected environment
are configured. Worktrees isolate files, **not** the shared cloud apps.

CI (lint + type-check + build + tests) runs on relevant pushes and every PR to `dev` and `main` via
[`ppcoecodeapp-ci.yml`](.github/workflows/ppcoecodeapp-ci.yml); CodeQL runs on
push/PR and weekly via
[`ppcoecodeapp-codeql.yml`](.github/workflows/ppcoecodeapp-codeql.yml).

---

## Reference docs

The `PP-CoE-CodeApp/docs/` folder holds the hard-won, paid-for-once knowledge
behind the app. Read the relevant one before changing the matching area:

- **[Inventory schema samples](PP-CoE-CodeApp/docs/inventory-schema-samples.md)** —
  real `properties` payloads for every resource type, plus the clause-builder
  gotchas. Includes the canonical
  [Owner / creator GUID resolution](PP-CoE-CodeApp/docs/inventory-schema-samples.md#owner--creator-guid-resolution)
  callout. **Read this before adding any owner lookup, ownerless filter, or
  maker-attribution rollup.**
- **[Portal actions engine](PP-CoE-CodeApp/docs/portal-actions.md)** — the
  registry-driven command bar on each detail page. Read before adding a new
  portal button.
- **[Queries workspace](PP-CoE-CodeApp/docs/queries.md)** — draft/execution
  ownership, UTC and rolling date semantics, paired connector evidence,
  saved queries, selectable columns, and explicit complete/partial CSV exports.
- **[Admin connector inventory](PP-CoE-CodeApp/docs/admin-connector-inventory.md)** &
  **[Admin payload samples](PP-CoE-CodeApp/docs/admin-payload-samples.md)** — the
  on-demand, per-record admin-connector enrichments (and the two governance
  models for env groups).
- **[Governance rules catalog](PP-CoE-CodeApp/docs/governance-rules-catalog.md)** —
  the full schema reference for every known environment-group rule.
- **[Connector generator fixup](PP-CoE-CodeApp/docs/connector-generator-fixup.md)** —
  why `src/generated/` is auto-healed on `npm install` and must not be
  hand-edited.
- **[Roadmap](PP-CoE-CodeApp/docs/roadmap.md)** — the parking lot of ideas not
  yet built, each with enough context to start cold.

---

## Status & expectations

This is a **prototype** that demonstrates building a custom CoE on live inventory
data — and it's grown into a genuinely useful one. It reads tenant inventory in
real time and offers targeted write actions (e.g., DLP policy duplication); it is
not a replacement for the full Microsoft CoE Starter Kit's historical analytics
and automation. Treat it as a fast, modern admin surface that complements your
existing governance tooling. Zones is experimental, ships behind a feature
flag, and defaults off.

---

## License

See [LICENSE](LICENSE).
