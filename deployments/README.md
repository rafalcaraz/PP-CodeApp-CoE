# Deployment structure

Deployable applications and their backends have independent identities and
lifecycles. Sharing a repository does not make them one deployment.

**Installing or updating Maker Attestation?** Start with the
[matching downloads and install/update guide](maker-attestation.md).
This guide covers the additional validation, isolation and recovery details.

| Unit | Source | Deployment mechanism | Dependencies |
|---|---|---|---|
| CoE Code App | `PP-CoE-CodeApp/` | Existing guarded publish/package tooling; `PPCoECodeApp` managed solution | Existing CoE connector/flow configuration |
| CostControls Code App | `CostControls-CodeApp/` | Existing guarded publish/package tooling; `CostControlsCodeApp` managed solution | Its own connector/configuration |
| Maker Attestation backend | `solution/maker-attestation/` | Managed Dataverse solution `MakerAttestation` | Dataverse; MicrosoftCSA/msftcsa publisher travels in the solution |
| Maker Attestation CMR | `Maker-Attestation-CMR/` | Native Managed Apps CLI build, pack and deploy | MakerAttestation backend in the bound Dataverse environment |
| Future standalone CMR | Its own `<Name>-CMR/` root | Native Managed Apps CLI build, pack and deploy | Only its explicitly documented connectors/services; no implied Dataverse solution |

`code-apps.json` remains the registry for the **two Code Apps only**. Do not put
CMR apps into that registry, fabricate a `power.config.json` for them, or send
their bundles through the Code App publisher/release workflow.
This guide defines the deployment convention, not a new automatic deployment
engine. Existing dev/validation/release workflows do not deploy MakerAttestation
or CMR apps. Adding those targets to automation requires a separate reviewed
change and explicit destination authorization.

## Repository boundaries

- `<Name>-CMR/`: native frontend, generated clients, dependency lockfile, tests
  and app-specific setup/acceptance documentation.
- `solution/<backend>/src/`: exported Dataverse definitions and intended signed
  runtime components when required by that particular backend. Maker Attestation
  uses two native tables and roles only; it has no custom C#/workflow dependency.
- `packages/`: portable shared contracts, not tenant bindings or credentials.
- `deployments/`: public, tenant-neutral deployment documentation. Keep actual
  destination identities, evidence and recovery artifacts in approved private
  storage, not in this directory.

For each new CMR, its README must explicitly say **standalone** or name its
required backend solution and API contract. Document connectors, delegated
identity, supported runtime/CLI, configuration, dependency order and acceptance
checks. Do not create an empty Dataverse solution for a standalone CMR.

## Destination isolation and preflight

### Complete matching set

A request to bring a destination current is complete only when its required
backend/schema, **published CoE campaign writer** and native CMR app are
compatible. Local Play, a passing build, a merged PR or a GitHub release is not
proof that the published CoE was updated. Check every required unit, including
the authoring environment's published app when that is the requested destination.
If authorization covers only part of the set, stop at that boundary, identify
the outdated published unit and obtain the missing approval before claiming
completion. Never hide the gap behind a Local Play instruction.

Retain installed solution versions, frontend source/deployment revisions,
destination binding checks and real published-runtime acceptance for the whole
set. Schema compatibility can be established from the installed fields and
contract even when an authoring solution's version label differs from a
deployment-only validation stamp. Do not republish already compatible components
or an unrelated application merely to make version labels look alike.

Use an isolated deployment workspace per destination, preserving the app and
relative `packages/` layout. Restore dependencies from committed lockfiles.
Do not swap the development checkout's `ms.config.json` back and forth between
tenants. Never copy development connection bindings into a destination config.

Keep the following in a private deployment record:

| Identity/evidence | Required record |
|---|---|
| Destination | Tenant, environment and organization IDs, Dataverse URL when applicable, authenticated account |
| Frontend | Existing CMR app ID or explicitly approved new app creation, play URL, prior deployed revision |
| Backend | Solution unique name/version, managed package SHA-256, source revision, API compatibility |
| Connections/access | Destination-generated connection references, per-user consent status, separately approved sharing/roles |
| Result | Import job/deployment receipt, component checks, runtime acceptance, unresolved gates, recovery location |

Before cloud changes, confirm the destination with its owner and verify both
PAC (`pac org who`) and native CLI (`ms auth status --json`) identities.
They have separate authentication contexts. A correct PAC profile does not mean
the native CLI is using the same tenant. Check for an existing destination app
before creating one. Do not recreate or overwrite an app because its ID differs
from development.

Compare the outgoing frontend source with the prior published revision, not
only the integration branch or installed registration. A published build may
contain unmerged feature work. Account for those changes explicitly before
replacing it, and verify the retained journeys in the actual new runtime;
matching dependencies and a newer version do not establish feature parity.

CLI app creation and external artifact deployment must be permitted by the
destination's policies. Stop at a denied policy; do not enable settings, change
repository type, or substitute Code App publishing to bypass it. Appropriate
CMR/Dataverse licensing, environment availability and maker entitlement must be
established separately.

## Dataverse-dependent CMR: deployment order

1. Validate backend source/schema/contracts and frontend tests, lint and build
   from the intended source revision. Preserve signing-key continuity for
   backend updates when that backend uses signing; keep any private key outside source control.
2. Export a **managed** backend from the approved authoring environment. Inspect
   the actual ZIP: solution identity/version, managed flag, component inventory,
   missing dependencies, roles/table validation and intended assembly. Keep its hash
   and private evidence. Repacking unmanaged source is not proof of a managed
   export or a successful destination import.
3. Inventory the destination before import. For an update, preserve the prior
   verified package, version, registration and recovery plan; reject unexpected
   drift. Do not assume the previous deployment succeeded because an import did.
4. Import that backend into the confirmed destination, then verify the installed
   version, managed status, two tables/keys, safe item context columns and exact
   role privileges. Maker Attestation has no custom assembly, custom API,
   synchronous guard steps or workflow to install.
   The maker role needs user-level Item Read and Write, not Campaign access.
   Do not register an unmanaged replacement over the managed backend.
5. In the isolated destination workspace, create the approved new CMR app or
   bind its existing identity. For Maker Attestation, use native `ms app init`
   with `--repo none`, the confirmed environment ID and the existing source.
   Generate the Dataverse action source for that destination with
   `ms app add data-source --connector shared_commondataserviceforapps --as action
   --dataverse-environment-id <environment-id> --table msftcsa_attestationitem
   --use-sso`. Verify generated metadata; do not hand-edit generated clients.
6. Build/package with the native CLI, inspect the package, and deploy to that
   app identity. Recheck destination identity and latest deployed revision
   immediately before updating an existing app; worktree isolation does not
   isolate its cloud app.
7. Have the intended user complete their own connection consent. Explicitly
   provision approved app sharing and supplemental roles separately; a link or
   successful app deployment does not grant Dataverse access.
8. Complete runtime acceptance and retain the receipts and exact verified
   revisions. Record partial outcomes honestly if import succeeds but frontend
   provisioning, consent or user isolation remains blocked.

Use the installed CLI's `--help` for supported flags; do not assume future CLI
versions fix prior registration/deployment defects. The current native app
requires Node >=24.11 and uses the pinned local CLI from its lockfile.
Never use `pac code push` for a CMR app.

### Maker Attestation acceptance

- The Dataverse connection caller matches the native signed-in Entra object ID.
  Roles select the administrator experience; Dataverse authorizes every actual
  table read and update independently of that UI choice.
- Administrators can track current counts, decisions, comments and historic
  cycles. Ordinary makers cannot load campaigns or another maker's items.
- Verify with **two real, least-privilege users**, not only a System
  Administrator. Test unauthorized row access, repeated app edits while open,
  app rejection after closure, retry after partial campaign creation, stale cycle,
  explicit reopen and history preservation. Obtain approval for test writes;
  use synthetic resources and retain/close history instead of deleting it.
- Test campaign links in the real host, reload persistence, delegated connector
  calls and consent. Local tests or successful CLI exits are insufficient.
- No email, automatic retirement, query worker or automatic role assignment is
  included. A recorded Retire response does not change a resource.

CoE's optional integration calls its **existing app Dataverse environment**.
Install MakerAttestation there before using its campaign actions. If the CMR
uses another environment, do not claim the apps share campaigns: choose and
approve one common backend environment first. Do not silently redirect CoE's
existing binding or republish either Code App as part of a CMR deployment.

## Standalone CMR path

Skip the Dataverse export/import steps only when the app genuinely has no
Dataverse backend dependency. Still confirm destination, policies, app identity,
connector bindings, licensing, consent, access and latest deployed revision.
Build and deploy with native tooling, then verify the actual authenticated
runtime. "Standalone" means independently deployable, not unauthenticated or
free of connector/data permissions.

## Promotion, updates and recovery

### GitHub release completeness

`attestation-release.json` binds the managed backend, managed CoE and tagged
native CMR source into one release set. CI checks the source versions and
required Item columns. The CoE publication workflow additionally downloads the
already-published matching backend ZIP, verifies its GitHub SHA-256 digest,
managed solution identity/version, actual Item schema and exact source-tag
revision before creating the CoE release.

Publish the backend's genuine verified managed export first, with release
notes linking the matching CoE release and CMR source/deployment guide.
Then dispatch the selected CoE workflow from that same approved `main`
revision. Inspect the downloaded final assets and both release links before
declaring the release complete. Keep unfinished releases visibly identified;
never substitute a source merge, old ZIP or tenant-bound CMR package.

Local artifact preflight:

```powershell
python scripts\attestation_release.py --source-check --backend-zip "<managed-backend.zip>" --coe-zip "<managed-coe.zip>"
```

When schema or client requirements change, update the release set and versions
together. Source validation is not destination import/consent acceptance.

### Protected promotion and recovery

Push feature branches and target feature PRs at `dev`; never push directly to
`dev` or `main`. Permission to push is not permission to merge, release or change
tenant policy. Stable releases remain explicitly authorized promotions from
`dev` to `main`.

Promote compatible backend/frontend revisions as separately identifiable units:
backend first for additive compatible changes, followed by its CMR consumer.
Breaking API changes need an explicit migration/compatibility plan. Avoid
removing backend components still used by a deployed consumer.

Do not uninstall the backend as a rollback: it can remove attestation data.
Preserve campaigns and captured response history. Recover through an approved,
tested forward fix or compatible prior frontend artifact; managed backend
updates require an explicitly reviewed version/recovery plan, not an automatic
downgrade. Retain private exports, hashes and deployment evidence durably before
temporary artifacts expire.
