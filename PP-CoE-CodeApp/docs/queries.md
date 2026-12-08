# Queries investigation workspace

## Maker Research

For architecture, query/result contracts, safety invariants and extension
guidance, see [Maker Research design](maker-research-design.md).

Open **Insights > Maker Research** for a read-only maker investigation. Start
with one or more selected environments, or explicitly opt into **All environments**.
Search environments by name or ID, remove individual selections, or add a GUID
or `Default-<tenant-guid>` manually. Empty selection never means All. Switching
All off restores the previous selections. The built-in exercises find a maker's
resources, combine maker counts across the selected environment scope, or drill
into a maker while retaining that same scope. Attribution defaults to **Created by**;
**Currently owned by** is a distinct alternative, not a fallback.

Enter an Entra object GUID or resolve an exact email/UPN. Ambiguous email matches
require selection. A lookup miss does not establish a deleted account: the GUID
can identify a service principal or another identity absent from the user table.
Directory lookup is bounded and on demand; if email filtering is unsupported or
denied in the deployed virtual table, use a GUID instead. Existing identity
chips reuse the shared cache without enumerating users.

Choose **Query-first discovery** in Investigation approach when the resource
criteria come first, rather than a particular maker. For example, choose the
**Standard-harness agents** starter and selected environments or All
environments. The query contains resource filters plus the executed environment
scope, not a maker predicate. Resource templates remain reusable and unbound.
Basic resource queries support maker review; Advanced output is inspection-only.

Load every result page, then choose **Prepare maker review**. The app resolves
only creator/owner GUIDs referenced by that complete result. Review Created,
Currently owned, Both (overlap), and distinct resource counts. Do not sum those
overlapping maker counts to calculate total matching resources.

**Owner follow-ups** includes only current owners and their currently owned
matches. Creator-only appearances never become recipients automatically.
Each recipient needs a resolved user with reported mail; missing mail does not
fall back to UPN. Disabled accounts, invalid mail and duplicate owner addresses
need review. Lookup misses do not prove an account is deleted or identify an SPN
or group. Cancel/retry pending or failed lookups, or download **identity
exceptions** with affected resources, original GUIDs, roles and reasons.

Review individual owner drafts, copy email/download full owner CSV, and navigate
Ready / not simulated, Simulated sent, or Needs attention. Edits remain isolated
per owner while navigating. **Simulate send** and **Simulate send all ready**
record temporary progress only; no email is sent. Bulk confirmation excludes
ineligible/already-simulated entries. Editing content or changing output columns
returns affected drafts to Ready. A new run, stale query, approach change,
leaving or reloading discards this review and simulated progress. Query-first
outreach never accepts partial inventory.

Research explicitly covers canvas, model-driven, code and managed/App Builder
apps; cloud, agent and workflow agent flows; Copilot Studio agents; and
**Power Pages sites (preview)**. First-party Dynamics agents whose schema names
start with `msdyn_` are excluded. The agents-only shortcut retains the same
attribution and environment controls. Power Pages requires eligible admin access;
zero returned sites is not proof of tenant-wide absence. Sites have resource
inspection rather than an invented detail-page route. Existing dashboard and
ordinary-query default populations are unchanged.

The workspace reuses the Queries **Basic / Advanced** editor. Scope controls
bind maker/environment predicates outside the reusable body. Basic returns a
canonical resource list or grouped maker summary. Advanced output remains a
generic custom result, including when opened from the summary exercise; it
cannot directly supply a follow-up resource table. Return to Basic for the
standard resource query. Paired connector-operation evidence still requires
the existing Queries candidate-scan workflow.

**Copy KQL** renders the same validated clauses used by execution, or reports
that a clause cannot be represented. **Copy clauses** returns only the array.
**Copy Options** returns a separate initial-page object with `Top`, `Skip: 0`,
and `SkipToken: ""`, never a previous continuation token. **API batch size**
(up to 500) is not a total-results limit or a display-page size.
Findings shows **25 rows per display page** for resource lists, complete maker
breakdowns and Advanced results. Previous/Next browses loaded rows without
another inventory request. Filtering and sorting operate on all loaded rows
before display paging; selections survive display-page and resource-section
changes. Load more/Load all fetch additional inventory without resetting the
display page. A new execution resets display paging.
API paging sends both Skip and SkipToken; maker counts are
pivoted only after every aggregate page loads. Failed, cancelled, repeated-token
or safety-limited reads remain incomplete. Query edits retain the previous
snapshot for inspection but disable continuation and follow-up until rerun.

Save personal templates as a distinct Maker Research configuration kind.
Templates retain Basic editability or Advanced clauses, name/description,
relationship, exercise, agent scope and page-size defaults. They also retain
All/per-family Findings columns (including custom paths/titles, widths and sort)
and reusable admin message/signature text. Use **Save Findings setup as template**
beside Findings to reach the save controls, then **Save as new template** or
**Update template**. Review reusable wording before saving: typed names and case
details are not automatically anonymized. Templates do **not**
save selected maker/environment bindings, identity matches, findings,
continuation tokens, temporary table filters/search, personalized owner-draft
overrides or simulated-send status. Bound scope expressions must be removed
before saving a reusable template. Saves use verified revisions and conflict
handling; there is no local-storage fallback. Configuration management opens
these definitions in Maker Research, not as ordinary dashboard query sources.
Load the template, choose the next maker/environment scope, and rerun to reuse
the setup. Older query-only templates remain supported and load default
layouts/message rather than inheriting another template's settings.
Unsaved research scope, findings and email text live only in page memory;
leaving the page or reloading discards them.

Resource Findings retains **All resources** and has separate **Agents**, **Apps**,
**Flows** and **Power Pages** sections over the same loaded inventory.
Each section has its own tailored columns: agent **Harness**, app **App subtype**,
flow **State**, and site **Status / Visibility**. Missing metadata is
**Not reported**, not inferred. Agent harness is schema-backed; flow state uses
the observed `status` field with legacy `state` / `flowState` fallbacks.
Section counts are loaded counts until the scan completes. Each type offers
its own populated KQL, clauses-only array, and separate initial Options.
These queries retain all executed maker/environment predicates and custom
filters; executing a copy elsewhere performs a separate, nontransactional read.

**Inspect resource** opens a non-blocking side panel with the record's returned
properties. Findings stays usable. Open **Columns** to keep that inspected
record alongside the custom-column editor, search property paths/values, and
click a path to fill the editor. Without an inspected record, the reference is
the first displayed row after filtering, sorting and paging. Nested paths and
array indexes are supported, for example `properties.connectors.0.connectorId`.
Only loaded properties are available; inspection does not fetch another record.
Full returned JSON remains available when the bounded path list is truncated.

Chosen visible columns, their order, and custom columns flow into the email
preview, both copy formats and full follow-up CSV. Customize All resources for
a shared layout, or customize a type for its own override. Untouched types keep
their friendly defaults unless All has a layout. Display filtering does not
choose an email subset: explicitly select resources for that. Review custom
property values before sharing. Column choices survive section changes; an
explicit template save also retains them for future investigations. Display
filters/search remain temporary and are not restored from the template.

For one maker's current Basic resource result, prepare an editable follow-up
with a greeting, counts by resource type, and the explicit executed environment
scope. The environment count is the number of distinct environments containing
the chosen resources, **not environment ownership**. The email has separate
nonempty resource-type tables with the same friendly type-specific columns and
**at most 15 rows per type**, each captioned "Showing X of Y". Email is static,
not interactively paged; use Findings or the CSV for remaining resources.
Choose all matching resources or an explicitly selected subset. Complete output
requires every page; using loaded rows instead requires explicit partial-mode
consent for that run and labels both message and CSV accordingly. Rich copy
supplies escaped HTML plus plain text when supported; clipboard refusal is
visible and a separate plain-text action remains available. The CSV includes
the full chosen set, including type-specific details, rather than only the
visible 25 or email preview. It quotes fields and guards spreadsheet formulas
without exporting raw technical columns. Counts always describe the chosen
complete, partial or selected set, not unqueried resources.

Regular maker investigations also have a separate **Owner follow-up - simulation
only** section. After all Basic resource pages load, choose **Prepare owner
follow-up**. Its preview includes only matching resources currently owned by
that investigated maker; creator matches now owned by someone else are excluded.
The existing **Investigation follow-up draft** keeps its original creator/owner
copy/export meaning. Each preview is labeled; owner-specific message edits do
not change the reusable text saved with the template.

Simulation requires a resolved current user with a reported mail address.
Known disabled accounts, unresolved IDs and missing/invalid mail require
attention; no UPN fallback is used. Partial-copy consent does not enable
simulation. Ready/simulated/attention status and individual/all-ready simulation
work as in query-first review, but only the investigated owner can be a
recipient. A rerun, changed scope/query, template load, navigation or reload
discards simulated progress. Query-first templates expose reusable message and
signature controls in the save section; personalized queue edits are never
saved as defaults.

**Nothing is sent or attached automatically.**
Inventory is not usage telemetry. The disabled Future actions area performs no
sharing, reassignment, deletion, quarantine or blocking.

### Durable maker attestations

**Create attestation** is separate from simulated outreach. It requires a
complete, current Basic canonical result and archives the query as executed,
its scope and capture time. Assignments use resolved current owners only, never
creators or email fallbacks. Excluded owners are shown and require explicit
subset acknowledgement before creation. No email or resource change is made.

The optional **Attestations** page tracks current responses and prior cycles,
with explicit reopen and close confirmations. Install the independent
MakerAttestation backend in the CoE app's existing Dataverse environment; this
feature does not add a mandatory connector or silently use another organization.
The separate [CMR maker app](../../Maker-Attestation-CMR/README.md) provides both
personal reviews and a server-authorized administrator experience.

Both apps use ordinary Dataverse row reads, creates and updates, not a custom
attestation operation. Makers can update their current response while its campaign
is Active. Closed campaigns and previous cycles remain read-only.
The Code App registers Campaign, Item, system-user and team tables in its normal
Dataverse configuration. Install MakerAttestation before deploying this CoE
version. Safe campaign title/instructions/phase
are copied onto assignments; makers do not receive access to the original query.

## Managed Apps Estate dashboard

Create **Managed Apps Estate** from the dashboard templates. Its Overview,
People, Environment & governance, and Connectors tabs share one in-memory
snapshot per open dashboard/refresh. Apps (`microsoft.powerapps/apps` with
`subType: microsoftApp`), environments and groups load concurrently and drain
every page using both Skip and SkipToken. Repeated/non-advancing pages,
conflicting duplicate records, missing collections and incomplete reads fail
explicitly rather than producing capped successful totals. Opening another tab,
expanding a detail table or rendering another tile reuses that snapshot;
**Refresh** makes one new shared inventory and assignment read. Snapshot time
and loading/failure state appear once in the dashboard header. Leaving the dashboard discards its source; fetched
records are not saved with the dashboard or shared through a global estate cache.

The population includes all environment types and system-associated creators;
it does not inherit customer-app or Canvas-only exclusions. Creator metrics use
**createdBy**, never current owner. Inline names and the existing user lookup
cache supply friendly labels without additional identity requests. Creator cells
always show the **full GUID**, plus a name when available. Click the GUID to open
the existing on-demand identity lookup; resolving it updates the cells from the
shared cache without reloading inventory/ACP or changing counts. A lookup miss
keeps the GUID and uses neutral wording (deleted accounts and service principals
cannot be distinguished by an `aaduser` miss). A name not yet looked up is not
a data-quality issue; a missing creator ID is. Top creators chart labels always
show the full creator GUID, even when a name is known. Its wider label area and
locally scrollable plot preserve the full labels on narrow cards; other charts
keep their existing plot width.
Creation counts and daily 30/90-day trends use the same snapshot time and exact
lookback boundaries. Unknown/invalid/future creation dates are reported separately.
Origins retain returned values, with the existing Copilot Studio friendly label.
Environment type composition charts count **apps**; their collapsed
Environment counts tables show the separate distinct environment totals. The
ranked group table shows group name, app/environment counts and ACP assignment
without clipping group labels. Missing environment IDs contribute only to app counts;
missing mappings, unknown managed status and ungrouped membership stay distinct.

For this managed-app population, absent `powerPlatformConnectors` means **No
connectors used**, just like `[]`. A malformed list or entry remains unknown.
Popularity counts a normalized connector once per app, even if its ID is repeated
or expressed as both a bare slug and an ARM path. Friendly catalog labels have a
slug fallback. An app using several connectors contributes to several bars;
Other sums connector-app pairs, not distinct apps across the tail. Other
categorical charts retain their full totals when top categories are collapsed.
Connector usage and ACP coverage use composition donuts with visible counts
and snapshot denominators, including unknown/malformed categories. ACP group
coverage shows counts and the assessed-group count, not a misleading percentage
over unknown groups. Ranked creators/connectors retain bars; creation stays a
time series. Recent creation counts stay separate from a collapsed, nonzero-only
data-coverage disclosure; methodology is under About this measure.
Detail tables expand locally and link to actual app (including environment
context), environment and group detail routes; charts do not invent filtered URLs.

ACP coverage reads `ListRuleAssignmentsByEnvironmentGroupId` once per relevant
app-bearing group, at most three calls concurrently. Complete returned policy and
group identities establish assignment; even a policy with zero explicit connector
entries counts as assigned. An empty complete assignment list establishes absence.
Read errors, incomplete collections and ambiguous associations are **Unable to
assess**, never absence. Ordinary Model A group-rule buckets are not interpreted
as ACP assignment identities, merged with Model B policy identities, or fetched
to infer absence. Policy/action bodies are not needed for this assignment-only
report. Each app belongs to exactly one coverage category; distinct app-bearing
groups have separate counts, and groups without ACP list affected app/environment
counts. Ungrouped is neither non-managed nor proof of unrestricted connectors.
Coverage is not compliance, an effective-permission test, usage telemetry or a
transactional tenant snapshot. No mutation/recovery journal or move runner is
changed by this read-only dashboard.

Existing saved Managed Apps Estate dashboards receive the revised presentation
through normal dashboard read normalization; recreation is not required. Only
tiles matching the exact first-build metric, title, parameters and visualization
defaults are upgraded and marked `presentation: 2`. IDs, tabs, placement, sizes,
other dashboards and customized titles/visualizations/parameters are preserved.
The normalized revision is persisted on the next ordinary dashboard write.
Creator cells always use full identities even in customized legacy tables; a
customized old chart retains its chosen presentation rather than being overwritten.
The redundant Managed-environment status tile is no longer included. Only its
unchanged medium-size default on the original governance tab (or an unassigned
legacy tab) is removed from existing saved layouts, including the original
paired-bar and revised donut forms. Renamed, moved, resized or otherwise customized
versions are retained. Environment classification and move-safety checks are
unchanged; this is a reporting-tile removal, not a population/eligibility change.

Queries is a local-first investigation tool. The library is searchable,
collapsible, and supports favorites. Nothing in this workflow provisions
Dataverse tables, changes tenant permissions, or schedules background exports.

## Drafts, executions, and navigation

Basic and Advanced are separate drafts. The first switch to Advanced seeds it
from Basic; later switches retain each draft, including invalid Advanced text.
Use **Replace Advanced with current Basic clauses** to intentionally replace
Advanced. Loading a template or a saved query starts that query's draft.

Every result set belongs to immutable executed clauses and request options.
Changing filters, scope, mode, page size, or the loaded query marks the results
**Query changed - run again**. Old results remain useful to inspect, but cannot
be continued or exported using the edited draft. Late responses from superseded
requests or from a page that has been left are ignored.

The draft, loaded saved-query identity, mode, library settings, CSV mode, and
selected columns are kept in `sessionStorage` for this tab. Results and
continuation state remain in JavaScript memory only, so returning from a
resource detail page restores them without writing tenant records to durable
browser storage. A full reload can restore the draft, but requires another run
to fetch results. Invalid/older workspace data opens a fresh draft with a
warning and does not change saved queries.

## Filters and dates

The Basic condition builder has a **Root group** and one level of subgroups.
Choose **Match all (AND)** or **Match any (OR)** for each group. Conditions in
a subgroup stay together; the readable condition summary includes explicit
parentheses. Resource types always constrain the entire condition tree,
regardless of the root operator.

The root has a neutral surface; lavender-tinted boxes, numbered legends, and
spacing mark subgroup boundaries. The tint indicates containment, not AND/OR,
validity, or a relationship between separate subgroups. Changing a match
operator or removing a sibling does not change the tint. High-contrast mode
uses system-colored borders and labels rather than depending on color.

For example:

```text
Canvas apps AND (
  Environment ID equals Production-ID
  AND (Is quarantined equals true OR Is managed equals false)
)
```

This includes only Production resources that are quarantined or explicitly
unmanaged. Missing/null `isManaged` is not false and does not satisfy the
second branch on its own. Use two Match all subgroups beneath a Match any
root to express `(A AND B) OR (C AND D)`.

**Add condition** adds to the chosen group. **Add group** is available at the
root only. Empty subgroups and an empty Match any root are invalid; Run,
Save, and clause copying stay disabled until they are repaired or removed.
An empty Match all root means no conditions beyond the resource-type scope.
Single-condition groups are valid. Imported structures deeper than one
subgroup level are rejected explicitly, never flattened.

Old saved `filters` arrays are displayed as a Match all root without changing
their stored form. Editing the tree stores a typed `conditions` expression
and clears the legacy array. A spec cannot contain competing nonempty flat
filters and grouped conditions.

Field suggestions use the inventory field catalog and selected resource types.
Operators and inputs follow field kinds; unknown field paths remain available
as an escape hatch. Incomplete filters are errors, never silently omitted.
Boolean values are explicit true/false; missing data is not displayed as false.
Catalog suggestions are a union for mixed scopes: a field may not be reported
on all selected types. Legacy array-emptiness semantics treat a missing array
as empty. Empty-array filters do not require a value.

Known operators lower to genuine parenthesized KQL expressions inside the
connector's `Clause[]` contract. Grouping is not implemented by chaining
unrelated `where` clauses. **Copy clauses JSON** is the runnable connector
payload: paste it into Advanced or another compatible clause editor to
preserve the same grouping. **Copy reusable query JSON** is a separate
builder envelope that also retains editable groups and relative presets.
Unsupported legacy operators inside a grouped tree produce a visible
validation error rather than approximate grouping; raw Advanced clauses
remain the escape hatch.

| Date choice | Meaning |
|---|---|
| Last X days (rolling) | Strictly after X complete 24-hour durations before the run's reference time; positive whole days; lower bound only, so future timestamps also match |
| Today (UTC) | Current UTC midnight inclusive through next UTC midnight exclusive |
| Yesterday (UTC) | Previous UTC midnight inclusive through current UTC midnight exclusive |
| On date (UTC) | Selected UTC midnight inclusive through next midnight exclusive |
| Date range (UTC) | Start date inclusive through midnight after the selected end date exclusive |
| Before/after timestamp | Explicit ISO date/time with `Z` or an offset, e.g. `2026-03-08T01:30:00-08:00` |

UTC is deliberately visible in calendar labels. These are not the viewer's
local calendar days, and daylight saving does not shorten or lengthen them.
Basic run execution fixes a reference time for relative predicates so paging
cannot cross into a different date window. Saving preserves the relative
`QuerySpec`, not a date calculated when Save was clicked. Rerunning recomputes
the window. Builder dashboard tiles also recompute relative predicates when
they execute. Raw clauses preserve their own KQL expressions and backend
evaluation semantics; arbitrary raw `now()` expressions are not rewritten.

## Connector and operation evidence

Independent **Connector** and **Operation** fields retain raw clause
compatibility. Independent matches may be reported by different connector
entries on the same resource. They do not prove a connector/operation pair.

For an Operation filter, set **Within connector** to require operation evidence
from that connector specifically. Matching normalizes ARM paths, case, and the
optional `shared_` prefix, and uses the same shared evidence reader as the
Connectors feature. Reported actions and trigger operations are distinguished
from reference-only connector declarations. None of these are runtime execution
or audit-log evidence.

A connector and its paired operation remain one atomic condition, including
inside OR groups. An OR sibling cannot cause an operation reported on another
connector to become a matching pair. Candidate filtering must remain a
superset of the complete expression: it must not incorrectly require every
ordinary branch when the group says Match any.

The clause API cannot expand nested connector/operation pairs. Paired Queries
therefore drain the complete candidate query before exact client-side matching.
Failed or safety-limited scans never display candidate rows as confirmed
matches. They keep any previous investigation results and show an error.
Paired specs can be saved and shared with **Copy reusable query JSON**.
Advanced/raw-clause conversion and raw dashboard conversion cannot express the
pairing and are blocked rather than returning misleading cross-connector
matches or a false zero. Dashboard support for such specs explicitly reports
the unsupported paired execution path.

Ordinary non-paired groups retain their expression in dashboard snapshots and
server-side aggregates. The dashboard tile editor preserves grouped saved
queries rather than flattening them into its legacy flat-filter editor.
Exact paired groups still require the complete Queries client-filtered scan
and are explicitly unsupported in dashboard execution.

## Results and CSV

Results use the shared [table-view controls](table-views.md): searchable
column selection, column ordering/resizing, sorting, and typed column filters.
These are presentation controls over loaded rows, not query conditions;
changing them does not mark an execution stale or change saved query clauses.
Projected/aggregate results offer only fields returned by that execution.
Use **Add custom column** for a returned dotted property path and your own
title/type; nested values and literal projected aliases are supported without
changing the executed query. Missing values remain Not reported.
**Load all results** explicitly fetches remaining pages without exporting.
**Export current view** exports matching loaded rows in visible column order;
the existing loaded/complete/raw export actions retain their original scope.

Inventory columns are selectable from the same catalog, with type-aware
defaults for owner, environment, dates, status, and declared connectors.
Friendly names use existing environment/identity facilities without replacing
IDs. Inspect raw rows to copy original JSON and resource IDs. Only complete
resource identities create detail links. Project, summarize, count, and
identity-less outputs instead use columns discovered from their returned shape.

**Export loaded** exports only fetched rows. **Export complete result** follows
continuation tokens until the connector reports no continuation. Every request
uses both the token and cumulative offset; approximate totals are informational.
Repeated/cyclic tokens and no-progress pages stop with an incomplete warning.
Export also stops at a 200-page safety limit per attempt.

Request failures, cancellation, and safety-limit stops do not automatically
download an incomplete file. Fetched rows are retained and an explicit
**Download partial CSV** choice is offered. A retry can resume from a valid
retained token. A connector paging anomaly requires rerunning.

CSV can contain the displayed field paths or all flattened raw fields. It
always preserves original values/IDs, not resolved display names; the filename
identifies `loaded`, `all`, or `partial`. The same choice applies to complete
and partial exports. Clipboard and persistence failures are visible.

## Saving and sharing

Loading a saved query retains its identity while editing and shows unsaved
changes. **Update existing** changes its query content without changing its ID;
**Save as new** creates another query. Rename/description edits and favorites
are independent. Existing `ppcoe.savedQueries.v1` entries remain compatible;
malformed storage is not silently overwritten. Failed writes never claim
success or close the Save dialog.

**Copy reusable query JSON** includes the builder spec, source, clauses, and
page size. Import accepts that envelope, legacy raw `Clause[]`, or
`{ "clauses": [...] }`. Reusable builder JSON retains relative dates and
connector pairing. Raw clauses remain compatible, but cannot encode exact
client-side pairing. Existing dashboard tiles own their own query snapshots;
updating or deleting a saved library entry does not mutate those snapshots.
