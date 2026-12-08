# Saved configurations

Queries, dashboards (including their tabs and tiles), favorites, and personal
table preferences are saved in the Dataverse **Saved Configuration** table
(`msftcsa_savedconfiguration`). Query builder specifications and executable
clauses stay together. Dashboard tiles retain their own query snapshots:
deleting a saved query does not delete or rewrite a tile.

## Maker Research templates

The [Maker Research design guide](maker-research-design.md#template-persistence)
explains why investigation scope and results are separate from reusable
definitions, and what future extensions must preserve.

Maker Research uses the same table and verified revision protocol with a
distinct `maker-research-query` kind and version-1 definitions. Templates save
the name, description, unbound Basic specification or Advanced clauses,
relationship and agents-only defaults, resource/summary exercise, and page
size. Optional settings retain per-family Findings layouts and reusable
message/signature text. Layouts include visible column order, custom property
paths/titles/types, widths and sort for All, Apps, Flows, Agents and Power Pages.
Temporary table filters/search are excluded. Basic templates retain their editable specification; Advanced templates
do not synthesize one. A built-in summary may have an empty base clause array:
the workspace compiles its summary when the investigation is bound.

Only template fields are persisted. Maker identity, selected environment,
recipient details, recipient-specific draft overrides, selected resources,
query results, paging tokens and simulated-send status
are not template data. Remove `createdBy`, `ownerId` and `environmentId`
predicates (including expression-valued predicates and nested subqueries)
before saving; the workspace binds those constraints separately. Validation
rejects embedded scope rather than silently stripping or broadening it.

Review reusable message/signature text before saving: typed maker names or case
details are not automatically anonymized. Loading restores the reusable setup,
not the previous investigation. Existing query-only version-1 templates remain
supported; loading one restores default layouts/text rather than inheriting
the previously loaded template's settings.

Research templates are not ordinary saved queries or dashboard query sources.
Configuration can filter, validate, open and soft-delete them. Open navigates
to `/maker-research?load=<definition-id>`. Updates and deletions require the
loaded revision; refreshing the library cannot authorize overwriting a newer
template. Failed writes preserve the caller's draft with no browser fallback.

## Access and setup

Include the table and its columns in the app's solution, bind its generated
Dataverse data source in the destination environment, and grant the app's users
user-level Create, Read, Write and Delete privileges on the table through an
appropriate Dataverse security role. Importing the solution does not itself
grant access.

Records are user-owned. Reads additionally restrict `ownerid` to the current
Dataverse principal, including for administrators; an Entra object ID is not a
Dataverse system-user ID. Authenticated tenant and subject identifiers come
from the Power Apps host context. The tenant label organizes records and does
not authorize access: Dataverse record ownership and security roles remain the
security boundary. Missing host context or denied access produces an error,
not a browser-only fallback.

## Manage and import

Open **Configuration** beside Settings to search, filter, open, and delete
saved items. Supported configurations also remain available in their existing
query, dashboard, and table interfaces.

Legacy browser records are never imported automatically because they have no
trusted tenant/account scope. Choose **Review browser import**, verify the
displayed authenticated tenant, and explicitly confirm ownership before
importing each record. Validation is per record. Repeating an identical import
is idempotent; a different record with the same identity is not overwritten.
An item is reported saved only after a remote read verifies it. Browser originals
are always retained, including after verified imports and failures.

Malformed payloads, unsupported schemas, oversized records, and denied writes
remain errors. Existing remote data is not replaced with defaults. Failed query
and dashboard saves retain the editor's draft. Table changes remain active in
the current view on failure; keep that view open and resolve/reload before
retrying. Empty dashboard libraries do not silently create starter records.

## Revision and conflict behavior

The current generated SDK has no supported conditional-update/`If-Match`
option. The app therefore creates immutable revisions rather than performing
unsafe last-writer-wins updates. A revision's deterministic primary key depends
on the authenticated identity, configuration kind/key, and predecessor.
Competing writes from the same predecessor attempt the same primary key;
Dataverse's duplicate-key rejection permits only one distinct payload.
Identical retries are accepted only after readback matches.

Conflicts preserve the caller's draft and require reloading before retrying.
Query drafts retain the revision they loaded, including across workspace
navigation; refreshing the library or toggling favorites never advances that
draft's overwrite baseline.
This is not an ETag update or a pre-read atomicity claim. Schema version 1
payloads have a 1 MB UTF-8 limit, including revision metadata; names and
configuration keys have a 200-character limit.

**Delete removes an item from active configurations by appending a tombstone.**
Prior revisions remain in Dataverse. Administrators must define an appropriate
retention/cleanup policy; deleting only a tombstone or a recent revision can
expose an older revision again, so retention must treat each identity's whole
revision chain together. The management page does not permanently erase rows.

## Deliberate exclusions

Zones, custom groups/tags, inventory caches, original credit-report captures,
report journals, and operation journals are not migrated by this feature.
Query-result and explicitly session-scoped table preferences remain
session/browser data. Configuration payloads contain preferences and query
definitions, not loaded inventory result records. Organization-wide sharing,
cross-user editing, scheduling, and physical revision cleanup are not provided.

Local tests exercise generated-service request contracts, revisions/conflicts,
import and UI behavior using mocks. They do not prove destination consent,
security-role assignment, or calls from the deployed Power Apps host; validate
those separately in each destination environment.
