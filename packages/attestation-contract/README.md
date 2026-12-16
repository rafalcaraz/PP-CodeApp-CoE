# Attestation contract

Shared data validation and ordinary Dataverse CRUD for the CoE and native CMR
apps. There is no custom API transport, C# backend, workflow, HTTP client,
authentication layer or tenant binding in this package.

`parseCampaignSeed` validates a completed canonical resource snapshot, explicit
environment scope, capture time, current-owner assignments and optional exact
query provenance. Identical resources deduplicate; conflicting snapshots fail.
`parseCampaignQueryRequest` instead archives an unexecuted request without
inventing inventory/counts. Neither executes queries or starts automation.

`createAttestationRowsClient` from `@ppcoe/attestation-contract/crud` accepts the
host's existing Dataverse row adapter. It resolves owners, copies safe campaign
context, computes assignment keys, creates/activates populations, saves editable
responses, closes campaigns, creates subsequent cycles, records read-only
inventory observations and requests parent deletion. Every write is followed by
an exact readback where applicable; lifecycle partial failures remain explicit.
Alternate keys prevent duplicate campaign requests and assignment cycles.
Creation resolves each distinct owner to an enabled interactive Dataverse user
before adding a new Preparing header, stages all selected resources, then
verifies the complete population before activation. Native owner-privilege
failures retain the owner/request/acknowledged count for actionable recovery;
the apps do not grant roles or skip unprovisioned owners. Retry the original
frozen request after correcting its prerequisites, not a new campaign.
For explicitly captured recovery, `create(seed, progress, { resumeOnly: true })`
requires that exact parent to exist and remain Preparing. A missing or Active
parent causes an explicit error without creating another parent or changing
assignments. Selecting a captured file in CoE only previews it; writes require
a separate confirmation. The saved request is validated, not reconstructed by
rerunning its archived query.

Campaign descriptions remain administrator-only; existing instructions stay
the maker message. Optional DateOnly target dates are validated and copied to
Items without becoming response cutoffs.

## Resource navigation

`AttestationResource` and `AttestationItemView` accept optional
`navigation?: ResourceNavigation | null`. The exported version-1 contract is
`{ schemaVersion: 1; appModuleId?: string; logicalName?: string; subType?: string }`.
`parseResourceNavigation(unknown)` validates allowlisted fields, normalizes the
app-module GUID and returns null for null/undefined. It throws for malformed
metadata; campaign seeds remain strict. Missing metadata stays compatible with
old captured requests. Metadata participates in snapshot conflict/readback
checks but never assignment keys. Reopen copies the stored memo verbatim.

`resolveAttestationResourceLink({ resourceId, resourceType, resourceName,
environmentId, navigation, navigationIssue })` returns either
`{ kind: "direct" | "portal", url, label, description }` or
`{ kind: "unavailable", reason }`. Pass the **whole item view**, or retain its
optional `navigationIssue` alongside `navigation`. Read parsing sets invalid
persisted metadata to null plus an explicit issue; the resolver then returns
unavailable rather than guessing a legacy fallback. Malformed stored JSON never
blocks an otherwise valid review/response.

The resolver uses fixed HTTPS hosts and encoded path segments. It accepts GUID
resource IDs or exact inventory ARM paths matching the captured environment and
resource type; arbitrary trailing-slug extraction is forbidden. `Default-GUID`
environments are supported. Canvas/code apps use Power Apps details; model-driven
apps use captured appModuleId/logicalName insights routing, or the explicitly
labeled environment Apps list when context is missing. Cloud flows use Power
Automate details; agents use Copilot Studio overview. Generic apps route to
My Managed Apps only for `microsoftApp`, and to the environment Apps list for
`appBuilderApp`; unknown/missing subtypes are unavailable. Power Pages and other
flow variants have no invented destination. Portal links are labeled as such.
Routes target current portals, not historical snapshots; they prove neither
access nor existence. Model-driven destinations still require live validation.

Install the matching additive Item schema (`msftcsa_resourcenavigation`, nullable
2,000-character memo) **before** matching readers/writers. Hosts should run
`checkSchema(false)` for makers, or `checkSchema()` for administrators, before
dependent operations; errors explain the required backend upgrade. No live
schema migration or deployment is performed by this package.

`submitMany` requires a host `updateBatch` adapter. It validates captured
selection/ownership/current cycles and ETags, sends up to 50 conditional updates
per batch and verifies receipts with grouped reads. Retries reuse submission
identities and reconcile ambiguous results before resending. There is no
sequential-write fallback. Cancel stops subsequent batches, not in-flight work.

`requestMakerNotification` writes and verifies four ordinary Campaign fields:
status, request key, request time and a versioned safe recipient snapshot.
It preserves campaign phase and original query, checks the audience against
current assignments and retains the same key for retries. It sends no email.
Authorized external flow authors can use the Campaign ID to read its original
query/scope and join Items to each recipient; makers do not receive Campaign
access. See the table guide for the exact columns, JSON example and optional
flow recipe. This latest-state hook is not an immutable event queue or delivery
receipt.

Native Dataverse roles and ownership enforce record access. Application checks
of current cycle, campaign phase, response-only fields and actor/time metadata
are not a replacement for server field enforcement. Direct API callers with
row Write can bypass app conventions. App timestamps/provenance are not
tamper-proof native audit records. The shared client intentionally does not write
the SubmittedBy lookup, avoiding new maker Append/AppendTo requirements.

`groups(campaignId)` uses native scoped `$apply` aggregation, never response
history downloads. It binds campaign identity from the validated query scope.
Omitted nullable choice/state/max-time properties are valid; invalid aggregates,
limits and repeated pages/groups fail explicitly. A second grouped read for
revision-matching observations is needed only when there are Retire intentions.
Unmatched or legacy NULL observations count as Not checked. These separate reads
are not a transactional snapshot; inconsistent totals require refresh.

`itemPage` keeps current and history reads separate and supports fixed
campaign/maker/environment/type/response/outcome filters.
`attestationContinuation` extracts SDK/direct Dataverse/native connector-wrapper
paging metadata without requesting the returned URL or recursively decoding the
opaque cookie. It validates expected table/query scope.

`recordObservation` re-reads the response, stores the checked revision separately
and verifies the exact outcome/revision receipt. `currentRetirementObservation`
hides stale evidence. No resource is modified. `deleteImpact`, `deleteCampaign`
and `deletionStatus` use fresh all-cycle checks and one ordinary parent Delete,
never a child-delete loop or resource deletion. Neither cascade atomicity nor
physical purge is promised.

See the [table and upgrade guide](../../solution/maker-attestation/README.md)
for the two-table storage, native permissions and data-preserving migration.

## Local checks

With Node.js 24.11 or later:

```powershell
npm ci
npm test
npm run typecheck
```

Tests use synthetic data only. Private settings, backups and live data must
remain outside source control.
