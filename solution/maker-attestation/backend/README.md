# Dataverse server boundary

`msftcsa_Attestation` is one public, unbound **action**, with required string
`Request` and string `Response`. Each contains JSON, not a nested connector
object. For example:

```typescript
PerformUnboundAction("msftcsa_Attestation", {
  Request: JSON.stringify({ operation: "mine" }),
});
```

Failures are real `InvalidPluginExecutionException`/connector failures. There
is no successful error envelope. This backend does not execute inventory
queries, send mail, change resources, or provision/share either maker app.
The portable wire definitions live in `packages/attestation-contract`.

## Commands

| Operation | Authorization and behavior |
|---|---|
| `identity` | Returns initial caller's `{userId,objectId,displayName,canAdminister}`. Enabled interactive, non-application user required. The capability uses the identical effective authorization check as every administrative operation. No caller-ID input, email, role-name check or directory enumeration. |
| `begin` | Administrator; normalized immutable campaign header and request GUID. Snapshot count is positive; unexecuted query requests have no capture/count. Exact retry returns existing phase; conflicting reuse fails. |
| `stage` | Owning administrator, Preparing AppSnapshot only; 1–200 snapshots per batch. Canonical SHA-256 assignment identity, explicit scope, eligible Entra-to-user resolution, individual system-user ownership, exact duplicate equivalence, no overshoot. |
| `activate` | Administrator; paged population verification, expected count, initial cycles, responsible owners and effective item Read access must all agree. Never activates a QueryRequest. |
| `campaigns` | Administrator; paged campaign summaries including archived scope/query text. |
| `track` | Administrator; paged items for one campaign, including history, responsible Entra `ownerId` and Dataverse respondent ID. |
| `mine` | Only initial caller-owned items whose responsible Entra GUID also matches. Always includes that Entra `ownerId`, history and safe parent title/instructions/phase, never parent scope/query or another maker's items. Optional campaign filter. |
| `submit` | Server-derived caller/time; matching owner **and** responsible identity, Active/current/pending cycle. Exact accepted request/choice/comment retries preserve acceptance even after close/reopen; conflicting resubmission fails. |
| `reopen` | Administrator; transactionally demotes old current row and creates next cleared cycle. Original item ID always returns its immediate successor on retry, even after another reopen. |
| `close` | Administrator; idempotently closes, retaining all history. |

`campaigns`, `track` and `mine` return `nextPage: string | null`; pass an opaque
returned cursor back as `page`. Each page is at most 200 rows; there is no
invented total-campaign limit. Cursors are bound to command/caller/campaign,
not trusted as authorization. All reads continue to apply their original
filters and caller-context access checks.

An item has `campaignPhase`, `choice: null`/`submittedAt: null` when unanswered,
and an acceptance timestamp when answered. `retire` is solely a recorded
decision. A query request stays Preparing until separately implemented,
authorized population logic exists; there is no worker in this solution.

## Enforcement

The synchronous Custom API main-operation plugin requires an actual
transaction and uses `InitiatingUserId`, not a JSON identity or shared admin
flow. All administrator commands additionally require the effective global
Campaign Write privilege; campaign/item administration uses the caller's
organization service. Only user lookup, private parent context and permitted
submission writes use the system service. `RetrieveUserPrivilegeByPrivilegeName`
checks actual effective depth, including owner/group-team roles; unlike
`RetrieveUserPrivileges`, it does not flatten inherited team depth to Basic.
System Administrators satisfy the same effective privilege check. Ordinary
makers can still call `identity`, receiving `canAdminister: false`.

Each existing-campaign mutation first performs a row-version conditional parent
update, serializing staging, activation, submission, reopen and closure.
Submission and reopen additionally use conditional item updates. A conflict
rolls back the complete synchronous API transaction; refresh and retry.
Both tables must have optimistic concurrency enabled.

Dataverse DateTime storage discards fractional seconds. The optional campaign
`msftcsa_capturediso` text companion preserves the exact validated original UTC
capture string for immutable header retries and campaign summaries; query
requests leave both capture columns empty. Server acceptance times deliberately
use whole-second UTC precision so the first response and every accepted retry
return the same ISO timestamp.

Synchronous table guards reject direct Create/Update/Delete/Assign/SetState,
plus supported upsert/bulk/state/share messages. A guard only accepts writes
descending from this actual Custom API context with an internal shared marker.
Nested writes carry Dataverse's documented read-only `tag` shared variable,
because in-memory main-operation variables are not reliably copied into nested
pipelines. A tag alone never authorizes a write: a client cannot manufacture
the required server-side Custom API ancestry. Standard-table bulk operations additionally run
their constituent Create/Update pipelines. Installing/bypassing plugins or
changing security/customizations is outside the ordinary-user threat model.

Two **unassigned** supplemental roles are included:

* **Maker Attestation Administrator:** organization-level CRUD, Append,
  AppendTo, Assign and Share on the two attestation tables.
* **Maker Attestation Maker:** user-level Item **Read only**; no Campaign
  privilege, and no Item create/write/delete/assign/share.

These are not full platform sign-in/license/basic-user roles. An administrator
must deliberately provision eligible users, platform access and the
appropriate supplemental role; nobody receives a role or app share
automatically. Activation verifies effective item Read access, not just
ownership. Role registration removes unrelated platform-seeded privileges
and verifies the exact intended privilege set.

`identity` describes the Dataverse **connection caller**, not necessarily the
person viewing a browser that reused somebody else's connection. The app must
use each maker's own connection and compare any independently authenticated
browser identity before displaying assignments. A system-administrator test
does not validate ordinary-maker isolation; a real two-user destination test
remains required before distribution.

## Build and focused tests

The plugin targets .NET Framework 4.6.2 with a strong name and uses only BCL
JSON/crypto plus the supported CRM SDK. No Newtonsoft or other private
dependency is assumed to exist in the sandbox. Windows Framework runtime
and NuGet are required; a global .NET SDK is not.

Keep all tools, outputs and the persistent signing key in a private directory:

```powershell
& .\solution\maker-attestation\backend\build.ps1 `
  -Tools <private-directory>\tools -Output <private-directory>\build `
  -Key <private-directory>\signing.snk -Test
```

The script restores pinned official SDK/compiler/reference packages if
missing. Keep the same signing key for assembly updates. `Tests.cs` uses an
in-memory organization service and simulated platform rollback; it exercises
authorization, owner/Entra matching, identity, finality, immutable request
reuse, exact staging, overshoot, scope, unresolved users, concurrency,
safe projections, query archiving, activation and multi-generation reopen.
It is not a substitute for real Dataverse transaction/role testing.

## Registration and live verification

Confirm the target environment/solution/publisher and back up the unmanaged
solution first. Use an existing supported Dataverse CLI profile and the
plugin's documented `auth.py`; never embed tokens or parse token caches.
The scripts accept environment/tenant/auth/output locations as arguments.
They do not contain destination IDs or assign roles to users.

```powershell
pac org who
pac solution export --name MakerAttestation --managed false `
  --path <private-directory>\before-backend.zip

python .\solution\maker-attestation\backend\register.py `
  --environment <approved-url> --tenant <tenant-guid> `
  --auth-path <dataverse-plugin-scripts> `
  --assembly <private-directory>\build\MakerAttestation.Backend.dll `
  --evidence <private-directory>\registration.json
```

Registration is resumable: existing named metadata is updated, IDs are
resolved authoritatively, dynamic Custom API component types are discovered
instead of hardcoded, and GUID solution membership is verified. For a
subsequent build with the same signing identity, add
`--update-assembly-only` with the existing evidence file to leave API/guards/
roles unchanged. SDK record operations in version 1.1.0 do not support a
`solution` argument, so the script explicitly adds/verifies each component
against the already-confirmed solution.

Live verification deliberately creates synthetic assignments for the currently
authenticated administrator only, records real acceptance/reopen history and
**closes rather than deletes** the clearly labeled campaign. Payloads and
results are written exclusively to the private evidence file:

```powershell
python .\solution\maker-attestation\backend\verify.py `
  --environment <approved-url> --tenant <tenant-guid> `
  --source-environment <source-environment-guid> `
  --auth-path <dataverse-plugin-scripts> `
  --registration-evidence <private-directory>\registration.json `
  --evidence <private-directory>\verification.json
```

It verifies real identity, exact role metadata, strict retries, partial
activation rejection, rejected direct table writes, server acceptance,
history-preserving reopen, safe `mine` context and closed-cycle rejection.
Run a separate actual two-user test with deliberately provisioned, least-
privilege users before claiming ordinary-maker authorization is validated.
For explicitly requested interactive UI verification, add
`--prepare-ui-campaign`: after closing its backend-test campaign, the script
creates a **separate**, clearly labeled Active synthetic campaign with one
pending item owned by the current caller and records its ID privately.
The coordinating UI tester must close that campaign after testing; no history
is deleted.
To prepare just that one assignment without repeating acceptance tests, use
the same arguments with `--prepare-ui-only` and a **new private evidence path**.
It validates the API's actual caller/capability first and confirms `mine`
returns exactly one pending item with that caller's Entra `ownerId`.

Finally export and unpack **in separate commands**:

```powershell
pac solution export --name MakerAttestation --managed false --overwrite `
  --path <private-directory>\MakerAttestation.zip
pac solution unpack --zipfile <private-directory>\MakerAttestation.zip `
  --folder solution\maker-attestation\src --packagetype Unmanaged
python -m unittest discover -s scripts -p test_attestation_schema.py
```

Only the two custom entity roots, intended roles/API/plugin components and
dependencies belong in this solution. Do not include standard-user entity
roots, campaign rows, cloud flows, destination bindings, private evidence or
signing keys. The exported signed plugin binary is an intended deployable
solution component; rebuild its source before any subsequent registration.
