# PP CoE Code App

The Power Apps **Code App** that powers the Power Platform Center of Excellence
inventory & governance console. React 19 + TypeScript + Vite + Fluent UI v9,
running inside the Power Apps player and reading tenant inventory live through the
**Power Platform for Admins V2** connector.

> 👉 For the product overview — what it does, why it exists, and how to install
> it from a release — see the [repository root README](../README.md).
> This file is the **developer** quick reference.

## Prerequisites

- Node.js (LTS) and npm
- [Power Platform CLI (`pac`)](https://learn.microsoft.com/power-platform/developer/cli/introduction)
  authenticated to a Dataverse environment with admin access
- A **Power Platform for Admins V2** connection in the target environment

## Setup

```powershell
npm install        # deps + auto-heal generated connectors (postinstall)
npm run dev        # dev server on :5173, opened through the Power Apps player
```

> `npm install` runs `scripts/fixup-generated-connectors.mjs` to repair the
> auto-generated connector clients under `src/generated/`. Never hand-edit that
> folder — see [`docs/connector-generator-fixup.md`](docs/connector-generator-fixup.md).

## Credit reporting: API access and follow-up

**Cost Controls > Power Platform credit usage** submits reports through
`PP-Request-Credit-Licensing-Report`, then uses the **Power Platform for Admins V2**
connector to poll status. `PP-Download-Credit-Licensing-Report` downloads through
the connector and returns the CSV as its `result` text output, avoiding the Code
App SDK's CSV response-parsing limitation. The generation flow returns the initial
operation URL in `reportlocation`, or an error message. Status checks wait
30 seconds, or longer when the service exposes a longer `Retry-After` interval.
The existing generic `PP-API-Wrapper-Flow` is not used by this reporting path.
Local bindings are
documented in [`solution/README.md`](../solution/README.md#local-development-connection-admission).

For PIM-managed administrator access, **activate the required eligible admin
role before requesting reports**, for the identity used by the invoker connection.
Being eligible is not the same as having an active role. Check activation and
connection identity when troubleshooting authentication/authorization errors;
an invalid Authorization header or gateway timeout alone does not prove a PIM issue.
Do not automatically resubmit a report after an uncertain submission.

**Follow-up:** revisit this reporting setup as additional Power Platform
reporting API capabilities become available. Reassess the transport, permissions,
header/file response contracts and available report types rather than assuming
the current generation-flow approach is permanent. See
[`docs/connector-playground.md`](docs/connector-playground.md#power-platform-credit-usage)
for the current lifecycle and limitations.

For reusable collection APIs, retained captures, reconciliation rules, ZIP
provenance and examples for other features, read the
[credit-report framework guide](docs/credit-report-framework.md).

## Usability patterns

Expandable sections use `shared/ui/Disclosure`: a full-row native summary with
visible focus and expansion affordances. Keep technical provenance collapsed;
show task-defining controls such as query customization and environment scope
initially. Forward native `ref`, `open` and `onToggle` when a section controls
focus, saved state or lazy loading.

Use searchable pickers for large populations and fixed choices for short lists.
Environment filters load all pages and search names or IDs; typing alone never
changes the selected scope. Disabled actions need a visible reason, not just a
tooltip. `ResourceTable.exportDisabledReason` describes temporary prerequisites;
intentionally unsupported exports retain their disabled state.

The app is desktop-first. Below 900px the sidebar becomes a Navigation drawer.
Complex administration workspaces need 720px of **content width** and show guidance
instead of clipped controls below that size. Lists, details and Settings remain
available. These guardrails do not imply full mobile support or accessibility
conformance.

## Common commands

| Command | What it does |
|---|---|
| `npm run dev` | Local dev server (`:5173`), accessed via the Power Apps player |
| `npm run build` | `tsc -b && vite build` (CI build mode — strictest type-check) |
| `npm run lint` | ESLint, including the feature-boundary rules |
| `npx tsc --noEmit` | Type-check only |
| `npm run test:run` | Vitest, single CI run |
| `npm test` | Vitest in watch mode |
| `npm run test:coverage` | Vitest with coverage |
| `npm run e2e` | Playwright smoke tests (needs a deployed URL — see `tests/e2e/README.md`) |
| `npm run screenshots` | Refresh the docs screenshots in `docs/img/` |

## Project structure

The codebase is organized **vertically by feature**. Features may import from
`shared/*`, `generated/*`, `app/*`, and `featureFlags/*` — but never from a
sibling feature, and never past another feature's `index.ts`. ESLint and CI
enforce this.

```
src/
├── app/            # shell: router, providers, TopBar, SideNav
├── features/       # vertical slices (apps, flows, agents, environments,
│                   #   dashboards, security, queries, deep-inventory, zones, …)
├── shared/         # inventory-core (the query engine), deep-inventory catalog,
│                   #   ui, portal-actions, user-lookup, connector-catalog
├── generated/      # auto-generated connector clients — DO NOT hand-edit
└── featureFlags/   # cross-cutting feature flags
```

## Bundle loading

Feature routes are lazy-loaded. The user-lookup dialog loads on first open.
The shell reads scan status through `shared/deep-inventory/status`, avoiding
the full feature barrel. Agent-evidence normalization and its YAML parser
stay out of startup; they load with the scan feature or on demand when a
Copilot agent scan retrieves evidence to process.
Vite splits Fluent
components by usage rather than forcing every widget into an initial vendor
chunk. React, charts, and routing retain separate cacheable vendor chunks.

The Power Platform API playground includes a large generated schema catalog.
Its chunk may exceed the 700 kB build-warning threshold, but is fetched only
when visiting that playground. Keep the warning enabled to catch growth;
chunk size alone does not measure startup cost.

## Testing

Tests live next to the code they test (`*.test.ts` / `*.test.tsx`). Pure
functions in `shared/inventory-core/` must have unit tests; each feature view
should have at least one smoke test with a mocked data layer. Don't hit the real
`QueryResources` connector in tests — mock it with `vi.mock`. See
[`tests/TESTING.md`](tests/TESTING.md) for the full playbook and
[`tests/e2e/README.md`](tests/e2e/README.md) for Playwright/E2E specifics.

> Run `npm run build` before pushing test-heavy changes — `tsc -b` (project
> references, used in CI) is stricter than `tsc --noEmit`.

## Conventions

- **UI:** Fluent UI v9 only (`@fluentui/react-components` + `@fluentui/react-icons`). No v8, no other UI libs.
- **Styling:** `makeStyles` + `tokens`. No inline styles except one-off computed values.
- **Router:** `react-router-dom` v7 `HashRouter` (required inside the player iframe).
- **Async data:** every call returns `DataResult<T>`; surface errors via `<ErrorPane>`, loading via `<LoadingPane>`.
- **Caching:** `runQuery` already caches, throttles, and retries 429s. Use `forceFresh: true` to bypass; call `invalidateInventoryCache()` after any write.

See the [root agent guide](../.github/copilot-instructions.md) for the complete
architecture rules and per-task required reading.
