# Solution — Dataverse-side artifacts

This repository contains independently deployed Code Apps, Dataverse backends
and Copilot Managed Runtime (CMR) apps. See the
[deployment guide](../deployments/README.md) for dependency order, private
destination configuration and verification.

The two independently registered Code Apps retain their existing solutions.
[`code-apps.json`](../code-apps.json) is the app-to-solution mapping used by the tools.

| App | Unmanaged source | Managed source | Solution |
|---|---|---|---|
| CoE | `solution/src/` | `solution/managed/src/` | `PPCoECodeApp` |
| CostControls | `solution/cost-controls/src/` | `solution/cost-controls/managed/src/` | `CostControlsCodeApp` |

The independent [Maker Attestation backbone](maker-attestation/README.md) lives
under `solution/maker-attestation/src/`. It contains two custom Dataverse tables,
query-provenance storage and supplemental native
security roles. The [maker/admin CMR app](../Maker-Attestation-CMR/README.md) is a
separate native deployment that consumes this backend. Neither is a third Code
App. Both remain outside `code-apps.json` and the existing Code App
deployment/release paths. CoE's campaign integration registers the attestation
tables as Dataverse dependencies. Import the backend before upgrading that CoE
version or binding/deploying its CMR
consumer; a solution import does not deploy or share that CMR app.

CoE retains inventory, governance, its existing Graph enrichment, and Admins V2
Power Platform credit reporting/consumption dashboards. CostControls owns the
MAC/Graph custom-connector playground, balances, historical usage/funding reports,
user investigations, policies and credit requests. Its only registered connector
is `msftcsa_MACCostControlsConnRef`; it does not inherit CoE's Graph HTTP,
Dataverse, admin connectors, flows or admin-access gate.

| Component | Purpose |
|---|---|
| **Other/Solution.xml** | Solution manifest (unique name, **version**, dependencies, root components) |
| **Other/Customizations.xml** | Connection references, root component declarations |
| **CanvasApps/\<appName\>.meta.xml** | Code App metadata stub for PP CoE Code App |
| **Entities/msftcsa_SavedConfiguration/** | User-owned saved queries, dashboards and table views stored as versioned JSON |

> Compiled Code App bundles are ignored. Packaging builds fresh assets and
> rewrites package URIs in a private staging copy, never in tracked metadata.

### Saved configuration table

CoE includes one user/team-owned table, `msftcsa_savedconfiguration`
(entity set `msftcsa_savedconfigurations`). Its six application columns are
`msftcsa_name` (text, 200 characters), `msftcsa_kind` (text, 50),
`msftcsa_configurationkey` (text, 200), `msftcsa_targettenant` (text, 36),
`msftcsa_payload` (multiline text, 1,048,576) and `msftcsa_schemaversion`
(positive whole number). Dataverse supplies the row ID, owner and timestamps.

Configure the destination's app-user security role with user-level Create,
Read, Write and Delete privileges on this table. Ownership and Dataverse
security enforce access; the target-tenant column is a data partition, not
an authorization boundary. Administrator validation does not establish that
an ordinary user's role is configured correctly.

Solutions transport the table schema, not users' configuration records.
Saved items remain in the hosting Dataverse environment when browser data
is cleared; moving to another environment requires a separate data
migration or backup/restore. Existing browser-only items must be explicitly
imported into the intended tenant before clearing their browser data.

**CoE Assistant retirement (source changes only):** The deleted
`msftcsa_PPCoEAgent` and its topics/knowledge components have been removed
from both CoE solution source trees, together with the app's dedicated
`msftcsa_PPCopilotStudio` connection reference. CoE now registers five
non-MAC connector bindings rather than six. The flow mappings, Dataverse
agent-inventory dependencies, and standalone CostControls solution remain
unchanged. These edits are not a fresh cloud export or a deployed upgrade.
Follow the guarded publish/export/deployment process before shipping this
change to an environment.

The separate CostControls solution stages its connector with
`msftcsa_MACCostControlsConnRef`. Its OAuth settings reference
`msftcsa_MACCostControlsClientId` and `msftcsa_MACCostControlsClientSecret`;
their committed definitions contain no default or current credential values.
Supply the values privately in the destination environment and create/bind
the connector connection there. Never commit exported defaults containing
credentials, signed connector download URLs, or resolved connection IDs.
The tracked Code App metadata preserves logical connection references without
source-environment connection IDs; resolve bindings in the destination.

### Automatic managed validation

`deploy-validation.yml` upgrades affected solutions after successful **push CI
on the exact current `dev` commit**. It does not publish an authoring app,
promote `main`, or create a release. The separate authoring deployment gate
remains independent. Set repository variable `PP_VALIDATION_DEPLOY_ENABLED=true`
only after a successful manual trial on `dev`.

Configure the GitHub environment `validation` to accept only `dev`, with a
dedicated environment-scoped Dataverse deployment application. Its Entra
federated credential must trust GitHub's OIDC issuer, audience
`api://AzureADTokenExchange`, and subject
`repo:<owner>/<repository>:environment:validation`. No client password is needed.
Store `VALIDATION_CLIENT_ID`, `VALIDATION_TENANT_ID`, `VALIDATION_TARGET`, and
`VALIDATION_BACKUP_PUBLIC_KEY` as environment secrets. Keep actual target
identities and connection bindings out of public configuration and logs.

`VALIDATION_TARGET` is private JSON containing `url`, `tenantId`,
`organizationId`, `environmentId`, and an `apps` object keyed by
[`code-apps.json`](../code-apps.json). Each app supplies its existing destination
`appId` and PAC import `settings` with exact existing `ConnectionReferences`
(`LogicalName`, `ConnectionId`, `ConnectorId`) and empty `EnvironmentVariables`.
Standard connector identities must match source. A custom connector may retain
its approved destination-specific generated API suffix; its logical identity
must remain unchanged. OAuth current values are never read or supplied.

The runner builds fresh managed ZIPs, verifies package contracts, snapshots
both installed applications, rejects concurrent destination changes, and imports
with stage-and-upgrade. Post-import checks cover app identities, installed
version, logical references, HTTP dependencies, flow invokers/activation,
unchanged destination bindings, OAuth record identities and the unrelated app.
Installed registration checks read the app's actual Dataverse database references
and require its registered tables and solution dependencies; expected configuration
is not substituted for missing installed metadata.
GitHub Deployments records (`validation-<app>`) retain successful input
fingerprints independently, so partial failures do not redeploy an unchanged
successful app. Documentation/test-only changes are excluded from fingerprints.
Validation versions are greater than the installed version, stamped only in
temporary packaging inputs; no source-version commit or release tag is created.
Choose a higher reviewed source version before a later public release.

Recovery artifacts contain encrypted packages and metadata snapshots, not a
Dataverse backup/export of the installed managed solution. The initial run
requires an existing checksummed managed release matching the installed version;
later runs require the previous successful workflow's encrypted package.
Bootstrap recovery verifies GitHub's ZIP digest, its managed solution manifest
and release tag; no public JSON attachment or release-note metadata is needed.
Artifacts expire after 30 days: retain them in approved private storage before
expiry. A missing recovery artifact or unexpected installed version blocks the
upgrade. Keep the RSA private recovery key offline; only its public key belongs
in GitHub. Recovery requires an explicitly authorized roll-forward rebuild of
the prior source with a higher solution version, not an automatic downgrade.
Structural checks do not prove player consent or delegated connector access;
verify those in the destination app after the first deployment.

For the specific post-import checker defect that omitted `DatabaseReferences`,
`scripts/reconcile_managed_deployment.py` can retrospectively verify the exact
failed deployment using its retained recovery artifact. Run it locally from a
clean, push-CI-verified checker checkout against the approved target, supplying
the exact repository, deployment ID, run ID and source SHA, a private recovery-key
path and a durable private artifact directory. Never upload the recovery key.
It authenticates and decrypts the original before/package/failure evidence,
checks package identity and provenance, and reruns the live installed contracts.
It preserves encrypted package and verified-after evidence before recording a
timestamped retrospective success status on that exact deployment. It does not
import a solution, change the original workflow conclusion, replace its artifact
reference, or bypass version/drift checks. Expired recovery evidence, registration
changes, unrelated state changes and other failures require investigation instead.

Before publishing, run `node --test scripts/connection-config.test.mjs` from
the repository root. This checks that each exported flow's invoker connections
are mapped to the matching app dependencies, including the licensing wrapper.
The checked-in HTTP connection IDs are placeholders: resolve Graph, licensing,
and Power Platform API bindings privately in the source environment before
pushing. This check verifies source wiring, not published metadata or player
consent. Inspect the exported app's logical references and flow dependencies
after publishing, before releasing the managed ZIP.
Connection-reference numeric component codes can differ between environments.
The verifier uses the stable `componenttypeplatformname` when present, retaining
the source numeric-code check only for older untagged metadata.

### Local-development connection admission

`npm run dev` uses the modern Vite plugin, which serves the active app-root
`power.config.json` at `__vite_powerapps_plugin__/power.config.json`. The local
player admits **all registered connections**, including flow dependencies and
unused feature routes, before the React app can run. A deployed app uses its
published registration instead; healthy deployed consent does not prove that
the local configuration is resolved.

The tracked configuration deliberately has three `<connection-id>` HTTP
placeholders. The dev-only local binding overlay resolves these from
`PP-CoE-CodeApp/power.bindings.local`, which is excluded by the existing
`*.local` ignore rule. Keep tracked `power.config.json` unchanged. Bind each
logical reference to an existing healthy connection in its configured environment,
keeping logical references and flow aliases unchanged:

| Logical reference | Purpose / audience | Invoker dependency |
|---|---|---|
| `msftcsa_HTTPEntraPreAuthGraph` | Direct Graph calls, `https://graph.microsoft.com` | None (`webcontents` data source) |
| `msftcsa_PPLicensingAPI` | `https://licensing.powerplatform.microsoft.com` | `PPLicensingAPI-Wrapper-Flow`, `shared_webcontents-1` |
| `msftcsa_HTTPWithEntraPPAPI` | `https://api.powerplatform.com` | `PP-API-Wrapper-Flow`, `shared_webcontents` |

The HTTP display names are identical, but these are not duplicate references.
Do not bind all three to the healthy Power Platform API connection or switch
flows from invoker to embedded connections to bypass admission.

The private file is JSON with exactly `environmentId` and `sharedConnections`.
The latter maps the three logical names above to full
`/providers/Microsoft.PowerApps/apis/shared_webcontents/connections/<connection-id>`
paths. Its environment must equal the tracked configuration's environment.
The overlay replaces only existing `sharedConnectionId` fields; it does not add
connectors, change flow mappings, or pin unshared OAuth connectors. Invalid private
metadata returns an explicit admission error, not unresolved fallback bindings.
The file is read on each metadata request, and its raw file URL is blocked.
It is not included in production builds or publishing configuration.

`msftcsa_MACCostControlsConnRef` is a separate custom-connector connection. Its
lack of a pinned `sharedConnectionId` is not itself an error. If the player asks
to refresh it, inspect that connection's actual failure in the configured
environment and its solution binding. Its OAuth configuration depends on
`msftcsa_MACCostControlsClientId` / `msftcsa_MACCostControlsClientSecret`; the
tracked placeholders do not establish the live values. Token expiry, missing
consent, invalid client settings and permissions need the actual connection
error to distinguish. Do not assume expiry or change credentials automatically.

Use the **Local Play** URL printed by the current dev server after local
private-binding updates. Never commit resolved connection IDs or credentials, and
never apply the legacy PAC publishing translation to the modern local-dev
configuration. Repairing local bindings does not require publishing or
changing/removing the app's capabilities.

### Recreating a missing private binding file

The tracked [power.bindings.example.json](../PP-CoE-CodeApp/power.bindings.example.json)
is a **nonfunctional, placeholder-only template**. Copy it to
`PP-CoE-CodeApp/power.bindings.local` inside the worktree you are using. Do not
replace a working private file with the example. Worktrees do not inherit
ignored files from another checkout.

Fill in these values privately:

1. Replace `environmentId` with the exact `environmentId` from this worktree's
   `PP-CoE-CodeApp/power.config.json`. This identifies the environment, not the
   tenant, app, or Dataverse organization ID.
2. Replace each `<...-connection-name>` with the actual Power Apps connection
   name/ID for that audience. Keep the complete
   `/providers/Microsoft.PowerApps/apis/shared_webcontents/connections/` prefix.
   The three values must be distinct, existing, healthy HTTP-with-Entra
   connections with the audiences in the table above.
3. Keep the logical-name keys unchanged. They are solution reference names,
   not connection IDs. Do not add tokens, passwords, client secrets,
   authorization headers, flow IDs, or other fields to the file.

Find candidate connections with the installed CLI:

```powershell
pa connection list --environment-id "<environmentId-from-power.config.json>" --search shared_webcontents --json --non-interactive
```

The returned connection `name` (or the final segment of its `id` path) is the
value that replaces a connection-name placeholder. It might be a compact
alphanumeric ID or a name such as `shared-webcontents-<guid>`; it is **not**
the `shared_webcontents` connector type, a display name, the app's reference
dictionary key, a flow GUID, or the logical reference name.

Identical display names are not enough to choose a binding. To confirm the
existing solution mapping, inspect Dataverse's `connectionreferences` table
in the configured source environment, selecting `connectionid` and
`connectionreferencelogicalname` for the three names above. Use each reference's
bound connection and verify its audience and health. `pa connection
list-references` lists solution components but does not establish the bound
connection ID. A `Connected` status alone does not establish the HTTP audience
or the caller's permissions.

After restoring the file, `npm run dev` reads it through the local overlay;
use the current server's Local Play URL. Before an authorized publication,
`npm --prefix PP-CoE-CodeApp run push -- --dry-run` builds and verifies the
private staging without tenant commands. It does not prove live consent.
An unresolved placeholder or wrong environment must fail rather than be guessed.

A private backup from this same environment can instead be copied back under
the exact filename `power.bindings.local`. Revalidate it: connection bindings can
change or expire. The file is gitignored, not encrypted. Keep any Downloads
backup private and out of shared repositories, chat, logs, release artifacts,
or folders shared with other people. Never commit a filled-in example.

### Single-command source publish

From `PP-CoE-CodeApp/`, run:

```powershell
npm run push
```

Or, from the repository root, `npm --prefix PP-CoE-CodeApp run push`.
This is a deployment command; `npm run dev` still only starts local development.
When bringing a destination current, verify all required published consumers
as a [complete matching set](../deployments/README.md#complete-matching-set).
Local Play must never be reported as acceptance of an outdated published CoE.
The source environment and existing app come from **this checkout's**
`power.config.json`. Review the displayed target and type `yes` to publish.
There is no environment override or app-creation fallback.

One-time prerequisites: Node 22.18+, npm, PAC on PATH with an existing
authenticated profile, and this checkout's ignored `power.bindings.local` in
the exact local-development format above. The three HTTP mappings must all be
present and distinct, with the correct environment and connector paths. The
script reuses the same binding parser as Vite; it never edits the original
configuration/private file, discovers credentials or creates connections.
Configured binding IDs do not prove their actual OAuth health/audience.

The command:

1. Confirms the source target and checks PAC access with
   `pac env who --environment <configured-environment-id>`. Failure stops
   before building, exporting a backup or publishing.
2. Clears only this app's `dist/` and builds the current checkout. It never uses
   an earlier session's staging folder, private config or stale built assets.
3. Resolves bindings privately, runs the connection-safe adapter and checks the
   complete staged logical/flow mapping before any publish.
4. Captures an unmanaged source backup into a new private directory and prints
   its path. Keep it private; move it to durable private storage if needed.
5. Runs `pac code push` for the existing source app and `PPCoECodeApp`.
6. Exports/unpacks a fresh unmanaged source solution and verifies the actual app
   metadata. Temporary resolved config, bundle and verification export are
   deleted; the pre-push backup remains.

A per-app/environment lock blocks concurrent invocations **on this machine**
across worktrees. It cannot stop another computer, maker portal or raw CLI
publisher: coordinate first and preserve any newer/cloud-only work. The
temporary directory/backup inherits the current user's Windows permissions
(owner-only modes on POSIX); no identifiers/credentials are put in tracked files.
If a process is killed, follow the explicit stale-lock path in its error only
after confirming the owning process stopped. Do not delete broad temp folders.

On Windows, the official `pac.cmd` launcher can return exit zero even when its
child PAC command fails. The publisher reads the launcher's locally advertised
selected version and verifies/invokes that installation's native `tools/pac.exe`
instead, preserving the actual exit code. An unrecognized shim, missing selected
installation or inconsistent version fails explicitly, without trying another
version or changing authentication. Batch tools such as npm use `cmd.exe` with
literal argument quoting and disabled expansion; switches are not passed with
embedded quote characters. Real local Windows tests check argument round-trip
and nonzero exits without tenant requests.

```powershell
npm run push -- --dry-run  # fresh build + private staging checks; NO tenant commands
npm run push -- --yes      # explicitly approve the configured target without a prompt
npm run push -- --help
```

Build, binding, adapter or backup failure stops before push. A nonzero push can
leave uncertain cloud state; it does not imply rollback. A successful push
followed by failed export/verification is reported as **Published, but export
verification failed; do not distribute**. There is no automatic rollback,
authentication, retry publication, destination import or connection mutation.
Success verifies source structural portability, not destination consent/calls.

This dev-publish command intentionally retains no managed release artifact.
Before sharing/importing a managed ZIP, export it separately and run the actual
artifact verifier below; managed/unmanaged exports can differ.

### Why the publisher uses PAC

The `pa` 1.3.0 push mapper omits `xrmConnectionReferenceLogicalName`, even when
registration saved it correctly. Publishing with it can drop solution-aware
HTTP bindings from the exported app. A real CostControls publication with
`pa` 1.4.2 also lost its logical connection-reference name; a fresh export caught
it, and the connection-safe PAC publication restored it. Upgrading alone does
not fix or validate portability. The older `pac code push` preserves those
fields, but requires flow connections in its older dependency/hint format,
not the modern `workflowDetails` format.

`npm run push` automates the adapter sequence. For low-level diagnosis only,
after building use the adapter below with a **privately resolved modern
configuration**. It preserves logical reference names, translates flow
dependencies and Dataverse metadata, and rejects unresolved HTTP bindings.
It writes only to a new directory outside the repository and does not publish.
Copy the **current** modern configuration, not an earlier private copy: the
adapter now rejects a different source app/environment, missing or changed
connectors, logical names, data sources, Dataverse registration, flow entity IDs
or invoker aliases. It also rejects reusing one HTTP binding across audiences.
It cannot establish the actual audience or OAuth health from an ID; check those
in the source environment.

```powershell
node --test scripts\connection-config.test.mjs scripts\prepare-code-app-publish.test.mjs
node scripts\prepare-code-app-publish.mjs --config "<private-resolved-power.config.json>" --output "<new-private-publish-directory>"
Push-Location "<new-private-publish-directory>"
pac code push --environment "<source-environment-id>" --solutionName PPCoECodeApp
Pop-Location
```

Verify a fresh solution export before releasing: the app's
`ConnectionReferences` and `CdsDependencies` must retain
`msftcsa_HTTPEntraPreAuthGraph`, `msftcsa_PPLicensingAPI`, and
`msftcsa_HTTPWithEntraPPAPI`. The licensing flow must depend on its HTTP entry
through `parameterHintsV2.shared_webcontents-1`; the Dataverse wrapper flows
must still depend on the Admins V2 connector. A successful CLI exit is not
sufficient evidence. Do not feed the translated publish configuration back
into modern `pa app add` commands, or publish again with the affected npm CLI and undo
the workaround.

First-time solution association is a separate check: PAC reported success with
`--solutionName` while the new app was absent from the solution export. Explicit
solution-ID targeting through the modern CLI established membership, followed
immediately by the safe PAC publication and verification of both export types.
Do not treat CLI success as proof of membership or initialize a second app to
repair an existing app's association.

Run the export verifier on the actual ZIP's expanded metadata (not the older
tracked `.meta.xml`). For example, from the repository root:

```powershell
Expand-Archive -LiteralPath "<exported-managed.zip>" -DestinationPath "<new-private-export-directory>"
node scripts\verify-code-app-export.mjs --xml "<new-private-export-directory>\customizations.xml"
```

The verifier checks every app connection identity, logical reference, HTTP
solution dependency, flow entity ID, invoker alias, and both directions of the
dependency graph against modern `power.config.json`. An export-created runtime
connection ID or `workflowName` may legitimately differ; those are not used as
equality checks. A failure is a release blocker, not a reason to edit the ZIP
to conceal the dependency. If the export contains multiple apps, pass the
individual app's exported metadata file instead of the combined customizations.

CI runs the root connection and publishing regression tests, including the
verifier's rejection cases. It does not publish or authenticate to a tenant.
Only one session should publish to the shared source app at a time; take a
private backup and check for newer cloud changes before publishing from a
worktree.

### Recurring imported-app admission failure

The inspected `2026-11-04T12:29:27Z` export has all 11 app entries and intact
flow dependency/alias mappings, but **all seven connector logical names and
all three HTTP CDS connection-reference dependencies are absent**. Its three
HTTP entries still carry source-environment runtime bindings. The older tracked
metadata has the logical names and HTTP dependencies. Passing source tests or
merging the local-development binding overlay therefore does not fix that
published/exported registration.

The installed npm CLI 1.3.0's push mapper explicitly reconstructs connection
entries without `xrmConnectionReferenceLogicalName`, while retaining
`sharedConnectionId` and translating the flow graph. That is a confirmed
metadata-loss mechanism matching this export, not evidence that the user's
connections expired. Export alone does not establish which command last
published it, or prove this is the only destination admission problem.
Unrelated optional metadata is not used as the diagnosis.

**Recovery requires a new source publication and export**, not another export
of the same bad publication or editing the exported XML. The following are
operator steps, not operations performed by the validation scripts:

1. Confirm the source app/environment and newest cloud revision and coordinate
   a single publisher.
2. Configure the three private HTTP bindings once as described above, then
   run `npm --prefix PP-CoE-CodeApp run push`. It builds, backs up, preserves
   logical names/flow invoker aliases and verifies a fresh source export.
3. Export the newly published solution explicitly from that source environment:

   ```powershell
   pac solution export --environment "<source-environment-id>" --name PPCoECodeApp --path "<new-private-managed.zip>" --managed true
   Expand-Archive -LiteralPath "<new-private-managed.zip>" -DestinationPath "<new-private-export-directory>"
   node scripts\verify-code-app-export.mjs --xml "<new-private-export-directory>\customizations.xml"
   ```

4. Only if the actual managed artifact passes, import it into the destination,
   bind its connection references to the appropriate destination connections,
   retain flow run-only/invoker wiring, and complete consent there. Verify the
   app opens and the Graph, licensing and PP API calls work. If admission still
   fails, inspect the affected destination connection's actual error.

The verifier reports all missing logical names and HTTP dependencies together;
it never logs runtime connection IDs. Its success proves the structural
registration contract, **not** successful destination import, consent or calls.
Connection resource IDs are bindings, not OAuth secrets. No source binding IDs
belong in tracked metadata; the Cost Controls OAuth placeholders and
environment-variable references must remain intact.

---

## Source-first lifecycle

1. Make app and solution changes on a feature branch targeting `dev`. Capture any maker changes from the
   confirmed dev environment as **both** managed and unmanaged exports.
2. Verify and sanitize the exports, review their differences, and replace the
   corresponding tracked trees in a PR. Never commit raw exports, bindings,
   OAuth settings or environment-variable values.
3. CI validates both app builds and their isolated registration/source contracts.
4. After `dev` passes CI, the separately gated dev job can import source-built
   unmanaged packages into the configured development environment, preserving
   logical references and invoker mappings. It checks an approved cloud
   fingerprint first and retains a private pre-import backup; a different
   fingerprint stops before importing.
5. Fresh unmanaged **and** managed exports are verified and sanitized into a
   workflow artifact named for the exact commit. Review any source drift in a PR,
   not a bot commit directly to `dev` or `main`.
6. Before release, manually import the source-built managed package into a
   separate-tenant validation environment using its own bindings and credentials.
   Verify logical references, player consent and a harmless live read, while
   preserving the existing CoE registration.
   This cross-tenant check is not automated or enforced by the current workflows.
7. Promote reviewed, development-validated changes from `dev` to `main` through
   a PR. Both branches run CI; only `dev` triggers development deployment.
8. Manual releases from `main` rebuild the selected app from that Git commit and its
   matching managed solution source. No live-environment export occurs in the
   release job.

The dev job is **off by default** (`PP_DEV_DEPLOY_ENABLED` must equal `true`).
Provision both apps and capture their baselines before enabling it. Configure
the development GitHub environment named in the deployment workflow with required
reviewers; workflow YAML cannot create an approval rule. The job deliberately
requires an approved current-cloud fingerprint per app, so enabling it is not
permission to overwrite unknown maker or other-session work. Source changes and
cloud cutover are separate operations.

## Capture maker changes for review

Confirm the environment first, then run from the repository root with a **new**
output directory (prefer a private directory outside the checkout):

```powershell
node scripts\pull-solution.mjs --app coe --environment "https://<development-org>.crm.dynamics.com" --output "<new-private-capture>"
node scripts\pull-solution.mjs --app cost-controls --environment "https://<development-org>.crm.dynamics.com" --output "<another-new-private-capture>"
```

The tool checks the explicit environment, exports both package types, validates
their real names/types and registrations, removes compiled bundles, source
connection bindings and environment-variable defaults/current values, and rejects
literal OAuth credentials or signed download URLs. Export-generated connector
display-icon URLs are omitted from app registration snapshots, since they can
contain temporary signed asset links; functional URLs remain subject to the
credential check. It preserves flow invoker
aliases. Raw temporary exports are deleted even on failure. Review the remaining
content too: automatic sanitization is not a general secret/tenant-data detector.

Only verified captures are copied to the fresh output directory, as
`unmanaged/src/` and `managed/src/`. Nothing overwrites the repo automatically.
Review and replace the app's two source trees from that capture, including intended
deletions; do not merge an old managed tree with a newer unmanaged one. Keep
solution versions aligned across the pair. Commit through a normal reviewed PR.

For dev preflight, compute the approved fingerprint from this sanitized unmanaged
capture (no tenant call):

```powershell
node scripts\deploy-solution.mjs --fingerprint "<private-capture>\unmanaged\src"
```

The successful deployment prints the next fingerprint. Review/approve it before
updating the corresponding GitHub environment variable. Any intervening maker
change invalidates approval instead of being silently overwritten.

Fingerprints normalize export-generated flow runtime names only when the same
hint carries a valid stable workflow entity ID. Workflow IDs, invoker aliases,
dependencies and all other metadata remain protected. Recompute and review
previously approved fingerprints after this normalization changes; old hashes
are not silently accepted.

---

## 🔄 Build a self-contained zip (from source)

Use this to build a solution ZIP locally without publishing to the source
environment. From the repo root:

```powershell
node scripts\pack-solution.mjs --app coe
node scripts\pack-solution.mjs --app coe --managed
node scripts\pack-solution.mjs --app cost-controls --managed
```

The packer validates the selected app identity and exported baseline, copies
solution source to a private staging directory, builds fresh app assets, updates
the staged package URI list, packs with PAC and unpacks/verifies the **actual**
ZIP. Only then is it promoted into `solution/out/<app>/`, with a SHA-256/provenance
sidecar (the GitHub commit is recorded in CI). Use `--output "<new-directory>"`
for a different destination. Existing artifacts are never silently overwritten.

The configured HTML entry point must be the **first** `CodeAppPackageUri`,
with content type `text/html`. The player opens that first URI: alphabetically
sorting the whole bundle can display a JavaScript chunk instead of launching
the app. Packed-artifact verification checks this order as well as file hashes.

**Managed and unmanaged are different exported formats.** Managed builds use
the real managed source tree; the tool never changes `<Managed>0</Managed>` to
`1` to simulate conversion. See Microsoft's
[SolutionPackager package-type rules](https://learn.microsoft.com/power-platform/alm/solution-packager-tool#managed-and-unmanaged-solutions).

This is offline packaging, not evidence of destination deployability. Verify
import, connection bindings, connector OAuth configuration, consent and relevant
calls separately. Beta Cost Management APIs remain unsupported for production.

---

## 🚀 Releases

Releases remain manual. Select `coe` or `cost-controls` in
[release.yml](../.github/workflows/release.yml) on main. It validates both apps,
requires matching genuine managed/unmanaged baselines, rebuilds the selected app,
verifies the packed ZIP and creates an app-specific version tag. The release
uploads only the installable managed ZIP. Optional notes describe user-facing
changes; build boilerplate is not added. Build receipts stay in the workflow's
Actions artifacts for 90 days, not in the release downloads or notes.
After a successful upload/digest check, the workflow keeps the newest three
published stable releases **per app**. Legacy CoE releases count toward that
limit by their managed ZIP identity. Drafts, prereleases and unrelated releases
are left alone; Git tags are retained when older releases/assets are deleted.
There is no tenant
authentication in the release build and no dependency on whatever happens to be
published at dispatch time.

Dev deployment uses the following **GitHub environment** settings, not committed
connection IDs or secrets:

| Secret | Description |
|---|---|
| `PP_DEV_URL` (variable) | Confirmed development Dataverse URL; must match the app configuration and guarded deployment target |
| `PAC_APP_ID`, `PAC_CLIENT_SECRET`, `PAC_TENANT_ID` (secrets) | Deployment identity with appropriate dev access |
| `COE_DEPLOYMENT_SETTINGS`, `COST_CONTROLS_DEPLOYMENT_SETTINGS` (secrets) | PAC deployment-settings JSON for each app's destination bindings/variables |
| `COE_APPROVED_CLOUD_SHA256`, `COST_CONTROLS_APPROVED_CLOUD_SHA256` (variables) | Reviewed current-cloud snapshot fingerprints; mismatches stop before import |

The repo-level `PP_DEV_DEPLOY_ENABLED=true` variable enables the post-CI `dev`
job. Never enable it before the initial two-app provisioning/cutover and baseline
review. The workflow retains raw backup exports privately on the runner only;
they are not durable backups after runner teardown. Preserve an independent
private backup before approving a material cutover. Only sanitized snapshots are
uploaded as workflow artifacts.

---

## 🆕 First-time setup (new contributor)

1. Install each app's dependencies using its lockfile; follow the app README.
2. Use local builds/tests without any tenant access. CostControls has a separate
   dev identity; local builds do not prove player consent or delegated API access.
3. For CoE local play, restore the ignored audience-specific private bindings
   described above. CostControls does not require CoE's HTTP bindings.
4. Before cloud setup, confirm the dev environment, publisher, solution ownership
   and safe component migration order. Do not create a replacement CoE app or
   reuse its app ID for CostControls.
   Move the custom connector/reference/variable components into CostControls
   ownership and remove them **from the CoE solution**, not from the environment.
   Importing an unmanaged package does not delete components removed from its
   source. Fresh-export verification rejects lingering CoE ownership. Existing
   managed installs require the standalone solution to own all four MAC
   components **before** upgrading CoE. Back up the destination registrations,
   audience-specific bindings, flow invoker mappings and OAuth record identities,
   then use a managed stage-and-upgrade rather than an update that leaves the old
   layer behind. Verify that only CoE's MAC ownership disappeared, both app IDs
   and standalone bindings survived, and CoE's remaining flow contracts match.
   Verify consent and relevant live calls in every destination.
   Already-open player tabs can show cached old code;
   use the player's **Refresh** banner to load the new version.
5. After authorized provisioning, capture both exported baselines, verify
   CostControls consent and relevant calls, then enable protected CI deployment.

See the root [`README.md`](../README.md) for ongoing dev workflow.
