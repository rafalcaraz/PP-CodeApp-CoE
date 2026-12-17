# Maker Research: design and extension guide

This is the implementation design reference for **Insights > Maker Research**
(`/maker-research`). Read it before extending the feature or reviewing a
change to its behavior. It records current decisions and invariants, not
authorization to implement future actions.

For administrator instructions, see [Queries](queries.md#maker-research).
For persistence and ownership rules, see
[Saved configurations](saved-configurations.md#maker-research-templates).
For field evidence and API limitations, see
[Inventory schema samples](inventory-schema-samples.md).

## Purpose and boundaries

Maker Research combines three related jobs:

1. Investigate resources attributed to one maker, or summarize makers within
   an explicit environment scope.
2. Teach and reuse the query by exposing equivalent KQL, a JSON clauses-only
   array, and separate initial pagination Options.
3. Prepare a manual maker follow-up with readable resource tables and a full
   CSV export.

Inventory investigation is read-only. It does not send email, attach files, infer active
usage, or share, transfer, delete, quarantine or block resources. Disabled
future-action controls are placeholders, not hidden implementations.
Query-first and regular maker owner outreach can record **simulated** sends in page memory.
Those markers are not messages, delivery receipts or durable audit history.
The separate durable-attestation action writes Campaign/Item records from an
explicit completed snapshot. Its contact handoff does not send mail; the CoE
campaign workspace can record an explicit notification request for optional
administrator-owned automation. That request is not a simulated send or a
delivery receipt. See the [attestation table guide](../../solution/maker-attestation/README.md#maker-outreach-and-user-owned-flows).

Attestation capture also carries allowlisted navigation metadata from the
original retained inventory snapshot: model-driven `appModuleId`/`logicalName`
and generic-app `subType`. It does not accept replacement routing metadata from
an edited eligible-resource row, persist arbitrary URLs or rerun inventory to
backfill existing assignments. The shared attestation package resolves portal
destinations for CMR and CoE's per-maker copyable campaign email drafts. Those
drafts use stored current assignments and remain separate from simulated
investigation follow-up and notification requests.

## Architectural decisions

| Decision | Reason and consequence |
|---|---|
| Keep the workspace inside `features/queries/maker-research/` | It shares the Queries editor, execution primitives and result renderer without reaching into sibling features. Do not copy feature-specific logic out of Agents, Apps or Flows views. |
| Bind investigation scope separately from reusable definitions | A template can be reused for another maker/environment without retaining the previous investigation's identity or results. |
| Compile clauses first; render KQL from those clauses | Execution and copied examples share one source of truth. Do not maintain a separate handwritten KQL implementation of a UI query. |
| Use canonical Basic resource results for follow-up | Arbitrary Advanced output can contain aggregates, projections or joins and is not proof of a valid resource list. |
| Keep one loaded inventory for the resource-type sections | Switching Agents/Apps/Flows/Power Pages views does not issue duplicate reads or create conflicting per-section snapshots. |
| Separate fetch, display and email sizes | An API batch is not a total-result limit, a display page, or an email preview. |
| Persist templates, not investigations | Validated reusable query/layout/message defaults use the Saved Configuration store. Results, bindings, selection, recipient overrides and simulated receipts remain in page memory. |
| Show both attribution roles; contact current owners only | Creator appearances support investigation, but never substitute for current ownership in the outreach audience. |
| Require complete results for query-first outreach | Partial inventory and arbitrary Advanced output cannot establish the owner recipient/resource sets. |

Use the existing inventory data layer and generated connector client. Do not
introduce a new HTTP client, app-wide result context or browser-storage fallback.
The page's Scope, Query, Findings and Follow-up steps share the same in-memory
investigation. Navigation by itself does not run queries, resolve owner
identities, save configurations, or create campaigns. Findings and follow-up
retain their same-run state when hidden; actual query changes and reruns still
apply the existing invalidation rules. Query formats and template actions
open in a secondary drawer rather than expanding the main page.

The source links below describe the actual implementation paths, including
existing `data/` and `components/` dependencies.

## Implementation map

Paths are relative to the app's `src/` directory.

| Module | Responsibility |
|---|---|
| [`features/queries/routes.tsx`](../src/features/queries/routes.tsx) | Lazy route registration; navigation is exposed through `components/SideNav.tsx`. |
| [`MakerResearchView.tsx`](../src/features/queries/maker-research/MakerResearchView.tsx) | Page orchestration: identity, scope, editor, templates, execution snapshots, stale detection, continuation and follow-up eligibility. |
| [`EnvironmentScopePicker.tsx`](../src/features/queries/maker-research/EnvironmentScopePicker.tsx) | Local search and multi-selection over the environment-name map; manual environment-ID entry. |
| [`model.ts`](../src/features/queries/maker-research/model.ts) | Scope validation/binding, supported types/families, canonical projection, resource normalization, family queries and maker-summary pivot. |
| [`kql.ts`](../src/features/queries/maker-research/kql.ts) | Validated clauses-to-KQL rendering; unsupported forms fail explicitly. |
| [`ResourceFindings.tsx`](../src/features/queries/maker-research/ResourceFindings.tsx) | All-resource and per-family views, selection, links, inspection reference and scoped per-type query copies. |
| [`ResourceProperties.tsx`](../src/features/queries/maker-research/ResourceProperties.tsx) | Non-modal resource drawer and searchable property/path reference inside the Columns dialog; reads the loaded snapshot without fetching. |
| [`resourceColumns.ts`](../src/features/queries/maker-research/resourceColumns.ts) | Shared friendly column definitions and visible/custom layout resolution for Findings and email output. |
| [`followup.ts`](../src/features/queries/maker-research/followup.ts) | Pure email/CSV construction, per-family preview limits, HTML escaping, spreadsheet-formula protection and rich clipboard support. |
| [`FollowupPanel.tsx`](../src/features/queries/maker-research/FollowupPanel.tsx) | Editable message/signature, chosen-set and partial-consent controls, preview, copy and download actions. |
| [`discovery.ts`](../src/features/queries/maker-research/discovery.ts) | Resource-role grouping, bounded referenced-GUID resolution, contact eligibility, exception CSV and owner draft revisions. |
| [`MakerReview.tsx`](../src/features/queries/maker-research/MakerReview.tsx) | Completed-run maker review, identity progress/cancellation/retry, role drilldown and exceptions. |
| [`MakerOwnerFollowup.tsx`](../src/features/queries/maker-research/MakerOwnerFollowup.tsx) | Complete maker-first result's single-owner simulation; only resolves the investigated maker and reuses the owner queue. |
| [`OutreachQueue.tsx`](../src/features/queries/maker-research/OutreachQueue.tsx) | Owner-only draft isolation, status/search/navigation and individual/bulk simulated sends. |
| [`QueryEditorFields.tsx`](../src/features/queries/QueryEditorFields.tsx), [`QueryResults.tsx`](../src/features/queries/QueryResults.tsx) | Reused Basic/Advanced editor and generic output; research-specific options must not change ordinary Queries defaults. |
| [`execution.ts`](../src/features/queries/execution.ts) | Shared pure execution/paging primitives. Maker Research keeps its run in component state, not the ordinary Queries remembered-execution singleton. |
| [`data/userEnrichment.ts`](../src/data/userEnrichment.ts) | Existing GUID resolution/cache and bounded exact email/UPN candidate lookup. |
| [`data/savedQueries.ts`](../src/data/savedQueries.ts) | Research-definition validation, field allowlisting and template lifecycle APIs. |
| [`shared/resource-table/ResourceTable.tsx`](../src/shared/resource-table/ResourceTable.tsx) | Full-loaded-set filtering/sorting followed by client-side display pagination. |
| [`shared/saved-configurations/store.ts`](../src/shared/saved-configurations/store.ts) | Authenticated ownership, verified writes, immutable revisions and deletion tombstones. |

## Scope and identity contracts

**Maker-first attribution is explicit.** `createdBy` is the default relationship;
`ownerId` means current ownership. Neither is a fallback for the other.
A missing-identity summary bucket can be investigated, but it is not eligible
for a personalized maker follow-up.

**Query-first mode is transient.** `ResearchScope.investigationMode: "query"`
omits the maker predicate but retains environment and population safeguards.
It requires the resource exercise; the existing maker-summary workflow is
not reinterpreted as outreach. Both creator and current owner are inspected,
while only owner associations become outreach resources. The mode is not
stored in reusable definitions; existing resource templates can be reused.

**Environment scope is an explicit choice.** `ResearchScope.environmentIds`
is a normalized, deduplicated set of GUID or `Default-<guid>` identifiers.
Selected scope compiles to a case-insensitive `in~` predicate on
`tostring(properties.environmentId)`. Only explicit All environments omits
that predicate. Empty selection is invalid, never shorthand for All.
Switching All on preserves the selected IDs for switching back.
Typing environment-search text does not change the query.

**Directory lookup is bounded.** GUID input supports investigation even when
the user table cannot resolve it. Email/UPN lookup performs narrow equality
queries, validates exact returned matches and rejects incomplete/oversized
candidate sets. Multiple candidates require selection; lookup failure must
not trigger directory enumeration or silently select a candidate. An
unresolved GUID is not evidence that an account is deleted: it may identify
a service principal, managed identity or another unavailable identity.

**The population is deliberate.** Research includes the four app types,
three flow types, Copilot Studio agents and Power Pages sites declared in
`RESEARCH_TYPES`. First-party Dynamics agents whose schema names start with
`msdyn_` are excluded. Environment records, environment groups and connector
catalog records are not added to maker resource counts. The agents-only
control narrows this population without dropping attribution or environment
scope. Summary-to-maker drilldown preserves the selected/all-environment scope.

## Query and result contracts

`compileResearch` validates scope and the reusable query body, applies the
population and scope predicates, and composes the Basic or Advanced body.
Basic paired connector-operation evidence is rejected with guidance to use
the ordinary Queries candidate-scan workflow; it is not silently treated as
a server-only filter.

For Basic resource investigations, `canonicalResources` appends an explicit
projection. Keep these aliases consistent with `researchResources`:

| Group | Aliases |
|---|---|
| Identity and display | `resourceId`, `resourceType`, `resourceName`, `environmentId` |
| Attribution and dates | `createdBy`, `ownerId`, `createdAt`, `modifiedAt` |
| Type-specific details | `harness`, `subType`, `state`, `siteVisibility` |
| Inspection and custom columns | Original `properties` bag |

Retaining `properties` increases each resource's payload compared with an
aliases-only projection, but avoids per-record connector calls when inspecting
resources or adding custom columns. `retainSourceRecord` attaches the source
non-enumerably; normalization/export of ordinary resource fields must not
silently serialize the bag. Conflicting duplicate property bags are errors too.

The normalizer also accepts nested inventory records. A resource's identity is
the case-normalized **environment + type + resource ID** tuple, not the resource
ID alone. Identical duplicates collapse; missing required identities,
unsupported types or conflicting duplicates produce an error rather than an
exportable, success-shaped result.

Type-specific columns use reported metadata, not inference:

- Agents: documented `properties.harness`.
- Apps: `properties.subType`, with friendly labels for known subtypes.
- Flows: observed `properties.status`, then legacy `state` / `flowState`.
- Power Pages: reported status and site visibility.

Missing metadata is **Not reported**, not inactive, false or a guessed harness.
Keep documented schema support distinct from observed payload behavior.

Basic maker summaries group by maker and resource family across the executed
environment scope. `makerSummaries` pivots only a complete aggregate result;
invalid counts and repeated groups are errors. These are inventory-record
counts, not active usage, unique people or environment ownership.

Advanced output stays generic and cannot directly enable email follow-up.
KQL copying supports a defined subset of validated clauses; a valid API query
can still have an unsupported KQL rendering. Report that limitation rather
than fabricate an equivalent query.

Per-type query copies add a family type constraint to the executed canonical
clauses. They retain the original maker/environment constraints and custom
filters, even when those filters make the type's result empty. Copies are
independently executable, but copying or browsing a family does not execute
another query inside the workspace.

## Execution, paging and stale-state rules

An executed run retains its compiled clauses, cloned scope, execution key,
timestamp, rows and continuation state. A scope/editor change retains the
previous findings for inspection but marks them stale, clears selection and
disables continuation/follow-up until rerun. Generation guards ignore late
inventory and identity responses after a newer action or page unmount.

| Layer | Size / behavior | Must not do |
|---|---|---|
| API batch | Configurable 1-500; default 500. Send both continuation token and cumulative `Skip`. | Treat `Top` or approximate `totalRecords` as proof that all results loaded. |
| Findings display | 25 loaded rows per page, including maker summaries and Advanced output. Filter/sort the full loaded set before slicing. | Fetch inventory, clear selection or consume partial consent on Previous/Next. |
| Email preview | First 15 chosen rows per nonempty resource family, with "Showing X of Y". | Pretend a static email can page, or label a preview as the full resource list. |
| CSV | Entire eligible chosen set, including selections across pages/families. | Export only the visible page or the email's first 15 rows. |

Load more/Load all append inventory while retaining the current display page.
A new execution resets paging; changing table filters/sort or the family view
also resets the relevant display page. Query copies always expose initial
Options separately (`Top`, `Skip: 0`, `SkipToken: ""`), not a live continuation.

Repeated tokens, non-advancing resource identities, cancellation, errors and
the drain safety limit must not turn unfinished reads into complete inventory.
Retained results keep their own snapshot/completion status. Inventory reads
are not transactional snapshots; changing inventory or destination permissions
can affect coverage even when every available page has loaded.

## Follow-up and privacy

### Inspection and column layout

**Inspect resource** opens a non-modal side drawer: Findings remains interactive.
The drawer displays the loaded identity and returned properties, not a second
live read. Closing it retains that record as the Columns reference. Changing
resource family or starting a new run invalidates the inspection reference.
Without an inspected record, Columns uses the first currently displayed record
after filtering, sorting and display paging, not the first record fetched.
An empty display or unavailable source properties gets an explicit message.

The Columns dialog puts the property reference beside its controls and stacks
them on narrow screens. Clicking a path populates the custom-column editor;
inspection can copy a path instead. Paths support nested fields and numeric
array indexes. Browsing is bounded to 200 paths and nested depth 8, with a
visible truncation notice; full returned JSON remains available. Literal keys
containing dots are left in that JSON rather than offered as ambiguous paths.

Working column views live in page memory, keyed by All resources or resource family.
A customized family overrides All; an uncustomized family inherits All when
available, otherwise it retains its friendly defaults. Remounting a family
restores its page-local view. Explicit template saves retain column order,
custom definitions, widths and sort, but never temporary row filters/search,
selection, inspection or display-page state. Loading a template remounts the
Findings view to apply its layout even when a table is already mounted.
No browser-storage fallback is used. The shared table's initial-view, change callback and reference
slot are opt-in and must preserve ordinary callers' persistence behavior.

Email preview, rich/plain copy and full follow-up CSV use visible column order,
titles and custom paths, excluding Select/Inspect actions. All contributes only
columns that apply to the family. CSV unions the chosen families' columns,
leaves nonapplicable cells blank and disambiguates duplicate titles rather than
overwriting values. Display filters, sorting and paging do **not** change the
follow-up row set; selection/partial consent still control resource eligibility.
Missing custom values remain Not reported; false and zero remain actual values.
Only explicitly chosen custom properties enter follow-up, never the source bag
automatically. Administrators must review chosen values before sharing.

### Query-first maker review and simulated outreach

Run reusable Basic resource criteria without a maker binding, optionally using
the **Standard-harness agents** starter. It filters `properties.harness` to
`Standard` and preserves the explicit environment scope. The field/value is
documented in the [agent schema](https://learn.microsoft.com/en-us/microsoft-copilot-studio/admin-agent-inventory#core-properties).
KQL, clauses-only arrays and separate Options describe the executed query as
usual. Advanced results remain inspection-only.

The review is enabled only for a complete, current canonical result. Failed,
cancelled, repeated-token or safety-limited inventory reads cannot bypass that
gate through maker-first partial consent. Grouping and owner navigation reuse
the loaded snapshot without issuing one inventory query per maker.

`groupMakerResources` groups valid normalized creator/owner GUIDs and preserves
environment/type/resource identity. Created and Owned overlap; Both is their
intersection. The maker's resource union contains each resource once. A
creator-only maker remains visible but is not an outreach recipient. An owner
who created other people's current resources receives only their own currently
owned matching subset, not their complete creator/owner union.

Preparation looks up only referenced GUIDs through the existing `lookupUser`
cache/in-flight seam, with four feature-level workers. Distinguish pending,
found, missing-user and failed results; verify response identity. Cancellation
stops additional scheduling and ignores late responses. Retry only failed or
pending lookups; a negative cache result is not silently retried by clearing
the app-wide cache. Successful resolutions remain usable after other failures.

Contact eligibility requires reported single-address `mail`; no UPN, creator
or guessed-recipient fallback. Known disabled users, missing/invalid mail and
duplicate addresses among otherwise eligible owner GUIDs need review.
Do not merge identities by display name/address, infer a missing object's
type, or claim that a reported mail address proves deliverability.

Exception CSV is one row per affected resource/relationship/identity issue.
It retains original reported IDs (or explicitly missing IDs), friendly resource
type/environment, resource/environment IDs, role and reason. A creator issue
does not disqualify an independently resolved current owner. Protect every
cell against spreadsheet formulas; exclude raw properties and unrelated user
profile fields.

Owner follow-ups support All, Ready / not simulated, Simulated sent and Needs
attention views, search, 25-row list pages, and previous/next owner navigation.
Message/signature edits are owned by the queue, not the mounted draft editor,
so navigating recipients cannot lose or cross-copy personalized text.
The formatter retains its 15-per-type preview and full owner CSV, with the
chosen/custom Findings columns.

Simulation is disabled while lookups are pending. Once they settle, failures
and ineligible contacts remain skipped while good owner drafts are ready.
Bulk confirmation captures ready unsimulated revisions and revalidates them
when confirmed. Per-owner receipts are keyed by identity and draft revision:
recipient, owner-only resource values, output columns and message/signature.
Changed drafts/columns retire old receipts, including if an old layout is
restored; table widths/filters and navigation do not count as content edits.
Repeated clicks do not create extra sent counts.

Every action and status explicitly says simulated. No send connector, Outlook
draft, attachment or network delivery operation exists. The completed-run
review unmounts on a new inventory load, stale scope/query or approach change;
its drafts/progress are discarded. Leaving/reloading also discards them.

### Maker-first eligibility and export safety

Follow-up requires a current Basic canonical resource run for one maker,
without an in-progress load or normalization error. A complete run is eligible;
an incomplete run additionally requires explicit partial-mode consent tied to
that run's identifier. A new run cannot inherit that consent.

The draft states the executed relationship and environment scope, counts the
chosen resources by family, and counts distinct containing environment IDs.
Selecting a subset changes those counts and labels the output as selected.
Partial output describes loaded counts, not full totals. Summary queries and
Advanced results cannot be used as substitute resource evidence.

**Investigation follow-up draft** retains these copy/export semantics.
**Owner follow-up - simulation only** is a separate preview: it intersects
the complete matching inventory with resources currently owned by the executed
maker GUID, even when the investigation queried creators. It never includes
another current owner's resources or expands the audience to those owners.
Zero owned matches shows an explanation without contact lookup. Preparation
resolves only the investigated maker through the existing guarded resolver;
reported mail is required, with no UPN fallback and known disabled users blocked.
Partial-copy consent never enables simulation. Summary, Advanced, stale,
busy and incomplete runs cannot mount an eligible owner simulation.

The owner queue uses the same eligibility, revision invalidation, temporary
receipts and individual/all-ready simulation rules in both investigation modes.
The ordinary draft and owner preview have separate recipient edits; editing an
owner's message cannot alter the reusable template text or investigation draft.

Findings and email share type-specific column definitions. HTML is escaped;
CSV cells and custom headers are quoted and guarded against spreadsheet-formula execution.
Rich clipboard failures are visible and do not claim success or silently
downgrade to plain text. Plain-text copy remains an explicit separate action.
Neither copy nor CSV download sends a message or attaches a file.

Maker inputs, selected environments, query results, selected resources,
recipient overrides and partial consent live in page memory. Reusable
message/signature and column layouts are persisted only through an explicit
template save/update. Research tables do not independently persist investigation
views; Advanced output passes `persistView={false}` to
the otherwise reusable result renderer. The existing identity-resolution
cache is shared in memory, not a persisted investigation store.

### Future integrations: separate design and authorization

Actual email requires selecting/authorizing an email connector and sender or
shared-mailbox model. Define consent, attachment/content limits, throttling,
idempotency, retries, partial batch failures, audit/retention and resumability.
API acceptance is not proof of delivery. Never migrate simulated receipts into
real send history or repurpose an existing Graph HTTP connection for another
audience. Preserve logical references and flow invoker/run-only contracts.

Richer identity investigation may use an approved Graph diagnostic experience
for one unresolved ID, following the shared connector-playground request/
response and approval conventions. Evaluate object typing and targeted users,
service principals, groups or deleted objects under least-privilege consent
and the correct object-ID namespace. Distinguish permission denial, absence
and unsupported types; a user miss alone proves none of them.
SPNs/managed identities need an explicitly reviewed responsible contact.
Groups may require a verified mailbox or reviewed steward. Never automatically
expand membership, pick the resource creator, or infer a recipient from a name.
These are documentation-only extension ideas, not implemented permissions or
connectors.

## Template persistence

Use the distinct `maker-research-query` configuration kind and the
`MakerResearchDefinition` versioned contract in `data/savedQueries.ts`.
Persist only the definition's name/description, source, editable Basic spec
or Advanced clauses, API batch-size default, relationship, agents-only flag,
exercise and lifecycle/revision metadata. Optional `presentation` contains
All/family layouts without filters; optional `followup` contains only reusable
`message` and `signature`. Keep these additions backward-compatible with
existing version-1 query-only templates. Missing optional settings restore
friendly defaults, not settings inherited from a previously loaded template.

The save UI describes these fields and is reachable from Findings. Reusable
text is page-controlled; owner queue edits are separate temporary overrides.
Query-first mode exposes explicit reusable text controls for its owner defaults.
Never save whichever personalized recipient draft happens to be selected.
User-entered text is not automatically anonymized: administrators must remove
maker-specific wording before saving reusable text.

The save boundary validates and allowlists fields, including nested clauses,
layout definitions and reusable text. Layouts exclude Select/Inspect actions,
row filters, unknown family keys and captured resource/profile values.
It rejects bound scope predicates/expressions rather than silently deleting
them. This is conservative validation, not a full KQL semantic analyzer;
do not assume arbitrary alias-based scope expressions can be proven reusable.
Run-time scope validation does not replace save-time validation.

Updates/deletions require the revision loaded by the editor. Re-listing the
library must not advance that overwrite baseline. The shared store verifies
writes and uses immutable revisions/tombstones, not last-writer-wins updates
or a browser-only fallback. Keep research templates out of ordinary saved-query
and dashboard-source lists. See [Saved configurations](saved-configurations.md)
for ownership, permissions and conflict details.

## Extending the feature safely

### Add a type-specific column

Verify the inventory field and document whether it is schema-backed or
observed. Add the canonical projection and normalized field in `model.ts`,
then add its family presentation in `resourceColumns.ts`. Update the friendly
CSV mapping in `followup.ts` when it belongs in exports. Cover populated,
missing and unsafe-text values. Do not introduce per-record enrichment calls
just to fill an optional cell.

### Add a resource type or family

Update the inventory type/field registries as needed, then keep `RESEARCH_TYPES`,
`FAMILY_TYPES`, the summary classification expression, summary pivot/columns,
normalization, links and follow-up counts consistent. A new family also needs
an explicit friendly-column and CSV decision. Preserve environment-aware
identity and revisit first-party exclusions deliberately. Do not expand
ordinary dashboard/query default populations as an incidental side effect.

### Add an exercise or change a saved definition

Keep scope binding in the compiler and reusable filters in the editor/template.
Use canonical resources only when their shape can actually be guaranteed;
otherwise keep output generic and follow-up disabled. A new persisted shape
requires explicit versioning/compatibility work in validation, storage and
Configuration management. A new transient control is not automatically
template data. Preserve existing ordinary Queries defaults.

### Introduce a resource action

Treat this as a separate design change, not enabling a placeholder button.
Specify supported resource types, authorization, exact environment/resource
identity, confirmation, partial-result behavior, error reporting and inventory
cache invalidation. Do not reuse stale findings or add automatic email sending,
sharing, reassignment, deletion, quarantine or blocking implicitly.

## Review and validation guide

| Review concern | Existing evidence / checks to preserve |
|---|---|
| Scope and normalization | `maker-research/model.test.ts`: selected/all environments, normalization, attribution, family queries, resource identity and complete summary shape. |
| Environment selection | `maker-research/EnvironmentScopePicker.test.tsx`: name/ID search, retained selections, manual Default IDs and clearing. |
| Execution and UX | `maker-research/MakerResearchView.test.tsx`: stale/late responses, incomplete reads, display boundaries, selection, family views, query copies and follow-up gating. |
| Output safety and limits | `maker-research/model.test.ts`: per-type previews, friendly full CSV, partial/selected labels, missing metadata and escaped output. |
| Inspection and chosen columns | Maker Research view tests: non-modal inspection, inspected/first-displayed reference, clickable custom paths, tab retention and email/CSV synchronization. Model tests cover source privacy, duplicate comparisons, nested values, family overrides and custom-header safety. |
| Query-first discovery | `maker-research/discovery.test.ts`, `MakerReview.test.tsx`, model/view tests: environment-only criteria, role overlap, owner-only draft isolation, lookup cancellation/retry, contact gaps, exception safety and simulation revision lifecycle. |
| Template isolation | `data/savedQueries.makerResearch.test.ts`, configuration/store tests: unbound definitions, validation, revisions, verified writes and separation from ordinary queries. |
| Shared-component regression | QueriesView, QueryResults, execution, workspace and ResourceTable tests: preserve ordinary behavior when research-specific options are absent. |

Test paths above are relative to `src/features/queries/` except those beginning
with `data/` (relative to `src/`) and the shared ResourceTable/store tests.
Read [the testing playbook](../tests/TESTING.md) and
[coverage gaps](../tests/coverage-gaps.md) before changing tests. Start with
focused affected tests; follow repository rules for lint, type-checking and
builds when changing code.

Mock-based checks do not prove deployed directory filtering, caller privileges,
Power Pages visibility, rich clipboard permissions or destination connection
consent. Validate those in the relevant host when required; do not describe
local success as tenant-wide or cross-tenant proof. Keep tenant identifiers,
local bindings and deployment-validation diaries out of public documentation.
