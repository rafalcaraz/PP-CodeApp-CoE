# Cost Controls Code App

Standalone React/TypeScript Code App for the Microsoft 365 admin center
(MAC) Cost Controls Graph-beta custom connector. The app is separately provisioned
and published in `ralop-prov`, using its own identity in `power.config.json`.
Verified, sanitized unmanaged and managed baselines are under
`solution/cost-controls/`. Do not copy the CoE app identity into it.
The source-built managed `1.0.0.0` package has also imported successfully into
the separate Diamond tenant, retaining its existing MAC connection and OAuth
configuration. CoE `1.1.0.12` has since been upgraded separately in Diamond,
removing its MAC registration and solution ownership while preserving this
app's identity, registration, MAC binding and OAuth current-value records.
The corrected HTML-first package launches the standalone UI in Diamond. The user
completed consent and confirmed the initial balance read. Current balances was
also re-read successfully after the CoE upgrade. Other operations and other
users' permissions have not been verified.

## Local development and validation

From the repository root:

```powershell
npm ci --prefix CostControls-CodeApp
npm --prefix CostControls-CodeApp run lint
npm --prefix CostControls-CodeApp run build
npm --prefix CostControls-CodeApp run test:run
npm --prefix CostControls-CodeApp run dev
```

The local server uses port 3001. Generated SDK calls require
a real Power Apps host and this app's separately configured connection.

Both apps have independent lockfiles; there is no root workspace install.
Each consumes `../packages/api-explorer` through a `file:` dependency.
`.npmrc` sets `install-links=true` so npm copies that package into the app's
own `node_modules`, where its React/Fluent peer dependencies resolve. Reinstall
after editing package sources. CoE compatibility re-exports and their tests
exercise the same package implementation.

## Scope and authentication

- Reporting: daily usage, funding by month, balances, user investigation.
- Management: spending policies, services, groups, alert recipients, credit
  requests and reviewed decisions.
- Playground: `#/cost-management-api`, with typed generated dispatch and
  exact-request write confirmation.

The only registered data source is
`msftcsa_5fcostcontrosl_2dcustomconn_5f55e4fbc80e016c41`, using logical reference
`msftcsa_MACCostControlsConnRef`. Its custom connector owns delegated Graph
authentication. The app does not register Graph HTTP, Dataverse, Admins V2,
Power Automate adapters, or CoE providers/admin gates/catalog bootstrap.
Connector consent, API availability and server-side authorization still apply.

Power Platform credit reports, retained captures, Consumption & Value
dashboards and CoE's independent Graph service-principal enrichment remain in
`PP-CoE-CodeApp`.

There is no shared CoE inventory cache here. Reads are uncached, policy changes
explicitly refresh current policy data, and request decisions reread the queue.
Timeouts are not automatically replayed; ETag revalidation and reviewed
snapshots remain required.

## Generated clients and ALM

The custom service/model moved intact from CoE; do not hand-edit them.
Postinstall repairs generator syntax and produces scoped metadata/barrels:

```powershell
node scripts\fixup-generated-connectors.mjs CostControls-CodeApp
node --test scripts\fixup-generated-models.test.mjs scripts\fixup-generated-app-metadata.test.mjs
```

The checked-in `.power/schemas/appschemas/dataSourcesInfo.json` is the canonical
operation-metadata input to `fixup-generated-app-metadata.mjs`; refresh it along
with connector schema/client regeneration. The generator filters it against
this app's registrations and emits `dataSourcesInfo.ts` and the generated
barrel deterministically.

See the root `code-apps.json` and `solution/README.md` for source-first solution
validation and deployment gates. `npm run push` selects `--app cost-controls`;
it updates this existing app and requires deployment authorization. Building locally
does not validate the exported connector snapshot, destination import,
runtime consent or any live Graph operation.
