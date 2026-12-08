# Inventory schema samples

> **Why this file exists.** The `PowerPlatformResources` Azure Resource Graph
> table returned by the
> [Power Platform for Admins V2 connector](https://learn.microsoft.com/power-platform/admin/inventory-api)
> exposes a *dynamic* per-row `properties` bag whose shape depends on the
> resource `type`. Official docs
> ([schema](https://learn.microsoft.com/power-platform/admin/inventory-schema),
> [API](https://learn.microsoft.com/power-platform/admin/inventory-api))
> describe the high-level columns but lag the live payload. This file is the
> source of truth for **what the connector actually returns to us today**, so
> future Copilot sessions (and humans) can reason about the data layer without
> re-running ad-hoc queries.
>
> **Maintain this file.** Whenever a new resource shape appears in the wild, or
> a field is added/removed, paste the new sample under the right section and
> update the field notes. Keep samples redacted of anything sensitive (GUIDs
> are fine; specific tenant info should be replaced with `XXXX...`).

## Conventions used throughout

- All resources share a common envelope: top-level `id`, `name` (the GUID),
  `type`, `tenantId`, `location` (region), plus a dynamic `properties` bag.
- `properties.environmentId` is the environment GUID a resource lives in.
- `properties.ownerId`, `properties.createdBy`, `properties.lastModifiedBy`
  are usually GUIDs. Some resource types replace them with an object like
  `{ id, displayName, email }` — the data layer (`src/data/inventory.ts`)
  reads both shapes via `ownerDisplayName()`. **See the
  [Owner / creator GUID resolution](#owner--creator-guid-resolution)
  section below for what those GUIDs can actually point to** — it is *not*
  always a human user.
- `properties.isQuarantined`, `properties.isManaged` are booleans when
  populated. Agent `isManaged` can be null (including Agent Builder agents);
  preserve null as unavailable / not applicable, not explicitly unmanaged.

## Grouped visual query clauses

Visual `QuerySpec` documents may contain an authoritative `conditions` tree:
an `all` (AND) or `any` (OR) root, individual condition leaves, and at most
one level of subgroups. When `conditions` exists, legacy `filters` must be
`[]`; imports reject competing filters, malformed trees and deeper nesting.
Only the ALL root may be empty (meaning no additional filter).
Old specs without `conditions`, raw clauses and existing tile snapshots
retain their original meaning and legacy clause shape.

The resource-type selection is always a separate outer AND constraint.
For example, canvas-app scope AND `(location == 'west' OR location == 'east')`
produces executable `Clause[]`, not a serialized builder document:

```json
[
  {
    "$type": "where",
    "FieldName": "type",
    "Operator": "==",
    "Values": ["'microsoft.powerapps/canvasapps'"]
  },
  {
    "$type": "where",
    "FieldName": "(((location == 'west')) or ((location == 'east')))",
    "Operator": "==",
    "Values": ["true"]
  }
]
```

The second `FieldName` is a parenthesized KQL boolean expression, just as
existing date clauses use expression-valued fields such as
`todatetime(properties.createdAt)`. Copying these clauses into Advanced
preserves grouping. Multi-bound calendar dates remain one atomic AND
expression even when their parent is OR. Sentinels and array-emptiness
helpers inline their existing KQL expressions, preventing auxiliary-column
name collisions across leaves. Grouped operators are explicitly limited
to the supported comparisons, string/list tests, UTC date operators and
array-emptiness tests; unknown/freeform operators remain available only in
legacy flat specs or raw clauses.

All server aggregate paths (count, time series and cumulative baseline)
reuse this same lowering; they must never flatten groups. Dashboard
grouped conditions are read-only in the tile editor and are preserved on
visualization edits; edit them in Queries or convert server-expressible
conditions to Advanced clauses.

Connector-specific operation conditions are different: their connector and
operation IDs are one exact atomic predicate, evaluated using shared
connector-operation evidence after a **complete candidate drain**. The
server candidate predicate replaces each paired atom with `true` (a
monotone superset), while regular leaves also return server-computed
boolean evidence in per-plan `__queryEvidence_<random>_<index>` columns.
`matches` evaluates the tree using exact pairing and those booleans only;
`false` and `null` do not match, while omitted or nonboolean evidence
explicitly fails the scan. `projectResult` removes only those generated
top-level aliases before results are displayed or exported. No approximate
JavaScript reimplementation of KQL is used. Pair-containing queries cannot
be represented as equivalent raw clauses or server-only dashboard
aggregates; these paths fail closed and the UI explains the restriction.
Never publish candidate totals/rows as final results.

## Owner / creator GUID resolution

> **Read this before adding any "owner name lookup" UI, dashboard tile,
> or `ownerless`-style filter.** The `ownerId` / `createdBy` /
> `lastModifiedBy` GUIDs on inventory rows are **Entra object IDs**, and
> Entra object IDs are not exclusively users.

Resolved by `src/data/userEnrichment.ts` (the GUID → user resolver
backing the Cmd+K lookup dialog and the in-page owner chips —
`src/components/UserChip.tsx`, used by `useUserDisplay`) against the
Dataverse `aaduser` virtual table. **Resolution is reactive: any GUID
resolved anywhere in the app (the dialog, a chip on a detail page, a
batched list-view render) populates everywhere it's rendered, with no
re-fetch.** See `src/hooks/useUserDisplay.ts` for the subscription
plumbing.

### What an owner GUID can actually be

| Kind | Where it lives in Entra | In `aaduser`? | Typical source |
| --- | --- | --- | --- |
| **User (member)** | Users blade | ✅ | Maker built it manually. |
| **User (guest)** | Users blade (`userType=Guest`) | ✅ | B2B-invited maker. |
| **Deleted user** | Gone | ❌ (Graph 404) | Account offboarded, asset orphaned. |
| **Service principal** | **Enterprise Applications** blade | ❌ (Graph 404) | Power Platform Pipelines, ALM SPN, custom deployment identity. |
| **Managed identity / system account** | Enterprise Applications blade | ❌ (Graph 404) | First-party Microsoft components, e.g. some `00000000-0000-0000-0000-…` ids. |

### Why "not found in `aaduser`" ≠ "deleted user"

`aaduser` is a thin wrapper over Microsoft Graph's `/users` endpoint.
Service principals live at `/servicePrincipals`, not `/users`, so any
GUID owned by an SPN looks identical to a deleted user from
`aaduser`'s perspective — both return `Request_ResourceNotFound`. **Do
not label a missing lookup as "deleted user" in UI copy.** Use neutral
wording like *"Could not locate a current valid user with this GUID"*
and call out both possibilities (deleted account **or** Enterprise
Application object id). The Cmd+K lookup dialog
(`src/components/UserLookupDialog.tsx`) is the canonical example.

### How to disambiguate when it matters

When you actually need to know which kind of identity a GUID points to:

1. **Check Entra → Enterprise Applications** with the GUID as the
   Object ID filter. A hit means SPN. The most common CoE scenario is a
   Pipelines deployment SPN, which becomes the `createdBy` of every
   asset it deploys.
2. **Check Entra → Users → Deleted users**. A hit there confirms
   deletion (within the 30-day soft-delete window).
3. **(Future option)** Resolve through Dataverse using
   `systemuser` filtered by `applicationid`. This catches any service
   principal that has been granted Dataverse access via an
   *Application User* (which the Power Platform Pipelines deployment
   SPN typically has been). It will **not** catch external SPNs that
   never registered with Dataverse — for those, only a custom Microsoft
   Graph connector to `/servicePrincipals/{id}` covers the full set.
   See the roadmap entry for the planned `userEnrichment` chain extension.

   > **Note:** Earlier drafts of this doc referenced a Dataverse
   > `serviceprincipal` virtual table "symmetric to `aaduser`". **That
   > table does not exist.** The Microsoft Entra ID Dataverse virtual
   > tables feature only ships `aaduser` and `aadgroup` — there is no
   > equivalent SPN virtual table to fall through to.

### Implications for dashboards & filters

- **"Ownerless" / orphaned-asset tiles** that count rows where the
  owner can't be resolved will over-report if they don't subtract
  SPN-owned assets. In a tenant that uses Power Platform Pipelines this
  can be a large fraction of all artifacts.
- **"Top creators" rollups** keyed by `createdBy` will surface the
  pipelines SPN as the "top creator" if not filtered out.
- The data layer never replaces the raw GUID with a friendly name — it
  always falls through to `ownerId` in `ownerDisplayName()`. Resolution
  is a presentation concern handled per-page.

## Resource types covered

These are the **12 resource types** the inventory exposes today, per the
[official schema docs](https://learn.microsoft.com/power-platform/admin/inventory-schema).
All of them are read by this app — there are no unmodeled types as of now.

| `type` value | Friendly | Sample below? | App view |
| --- | --- | --- | --- |
| `microsoft.powerplatform/environmentgroups` | Environment groups | structural (no live capture yet) | `/environment-groups` |
| `microsoft.powerplatform/environments` | Environments | structural (no live capture yet) | `/environments` |
| `microsoft.powerapps/canvasapps` | Canvas apps | ✅ real | `/apps` |
| `microsoft.powerapps/modeldrivenapps` | Model-driven apps | ✅ real | `/apps` |
| `microsoft.powerapps/codeapps` | Code / vibe apps | ✅ real (code) | `/apps` |
| `microsoft.powerapps/apps` | Managed / App Builder apps | ✅ real (App Builder) | `/apps` |
| `microsoft.powerautomate/cloudflows` | Cloud flows | ✅ real | `/flows` |
| `microsoft.powerautomate/agentflows` | Agent flows | shape matches cloud flows | `/flows` |
| `microsoft.powerautomate/m365agentflows` | Workflow agent flows | shape matches cloud flows | `/flows` |
| `microsoft.copilotstudio/agents` | Copilot Studio agents | ✅ real | `/agents` |
| `microsoft.powerpages/sites` | Power Pages sites (Preview) | structural (no live capture yet) | Explicit Queries / Maker Research scope; no standalone view |
| `microsoft.powerplatformconnector/connectors` | Connector catalog (Preview) | structural (no live capture yet) | `/connectors` |

> Items marked **structural** are reconstructed from the official schema docs
> rather than captured from a live tenant. Update them with a real payload
> when one is available.
>
> Connector records are catalog entities, not environment-owned operational
> resources. The app includes Connector only when it is explicitly selected;
> empty visual-query scopes resolve to the stable ten-type reporting universe
> so catalog growth cannot inflate existing resource totals.
> Power Pages sites are likewise opt-in: they do not change the default
> ten-type query/reporting universe or connector-usage scans.

## KQL / clause-builder gotchas

Captured while building the data layer. Don't relearn these the hard way:

1. **`orderby` on dynamic fields requires an explicit cast.** ARG rejects
   `order by properties.displayName` with `ExpressionKeyCantBeDynamic`.
   Always wrap: `order by tostring(properties.displayName)` (or
   `tolong()` / `todouble()` as appropriate).
2. **`where ... contains` values MUST be single-quoted.** Without quotes the
   bare token is parsed as a column name and ARG fails with
   `Operator_FailedToResolveEntity`. Embed-quote escaping is KQL convention
   (double them). The clause builder handles this in
   `buildListClauses` → `nameContains`.
3. **`where ... ==` and `in~` also single-quote values**, e.g.
   `Values: ["'microsoft.powerapps/canvasapps'"]`.
4. **Connector IDs are inconsistent across resource types.** Canvas apps,
   agents, and flows publish bare `shared_xxx` or `commondataserviceforapps`,
   while **app-builder apps publish full ARM paths** like
   `/providers/Microsoft.PowerApps/apis/shared_sharepointonline`.
   `normalizeConnectorId()` in the data layer strips ARM paths down to the
   trailing slug; `friendlyConnectorName()` tries both with and without the
   `shared_` prefix when looking up display names.
5. **Pagination.** Single response capped via `Top` (we use 500). Continue
   with the returned `skipToken` and also send `Skip=rowsLoaded`.
   `skipToken` is authoritative; treat `totalRecords` as approximate.
6. **Errors are not `Error` instances.** The runtime throws
   `PowerDataRuntimeHttpError = { message, status, requestId, innerError }`
   where `innerError` is a stringified JSON of the ARG
   `{code, message, details[]}` payload. See `formatError()` in `inventory.ts`.
7. **Filtering on connector usage needs `has`, not `==`.** The connectors
   array is dynamic, so `where properties.powerPlatformConnectors == 'x'`
   fails. Use `has` (tokenised) or `contains` (substring). The Queries
   view exposes a `__connector` sentinel field (see `translateFilter` in
   `inventory.ts`) that emits an `extend` shim concatenating the three
   shapes (`properties.powerPlatformConnectors`, `properties.connectors`,
   `properties.trigger`, and `properties.triggerOperation`) into a single string column, then a single `has`
   against it — covers canvas/flow/agent/app-builder in one clause without
   needing `mv-expand` (which isn't in the Clause whitelist).

---

### Connector references versus direct operation usage

The connector catalog lists **available** actions and triggers. That does not
mean a resource uses them. In particular, a canvas app referencing `shared_sql`
without `operations` is a connector/data-source reference, not evidence that
the app uses SQL delete actions.

The connector detail page preserves **Connector references** and adds **Direct
operation usage**. Select one or more operation IDs with **Any selected
operation** or **All selected operations**, or select **Find usage** beside a
catalog operation. An empty selection finds any reported operation on that
connector. An operation ID not present in the catalog can be added explicitly;
observed IDs are also offered after loading.

The structured clause API cannot expand nested arrays. The finder therefore
loads connector-prefiltered candidates across apps, flows, and agents, using
both continuation tokens and cumulative skip, then checks each operation
**inside the matching connector entry**. Operation IDs are case-insensitive;
connector ARM paths and bare/shared-prefix variants are normalized. Operations
on another connector never satisfy a selected combination. Flow triggers are
included with a **trigger** label, and disabled operations are labeled rather
than treated as execution evidence.

The complete loaded snapshot is reused while changing selections, match mode,
or resource category. Refresh reloads it. Results and the catalog display
25 rows per page; exports retain all matching rows, not just the current page.
The loader rejects failed/inconsistent paging and scans exceeding the
25-page, 500-rows-per-page safety bound per resource category rather than
presenting partial results as complete. These guarantees concern the returned
inventory records, **not complete dependency coverage**: missing operation IDs
do not prove an action is unused, and reported configuration is not runtime
execution telemetry.

### Visual-query calendar dates and connector pairing

`QueryFilterOp` includes `today`, `yesterday`, `onDate`, and `dateRange`.
Calendar dates are explicitly **UTC**, never browser-local time. `onDate`
accepts `YYYY-MM-DD`; `dateRange` accepts `YYYY-MM-DD,YYYY-MM-DD` with both
visible dates inclusive. The translator casts the field with `todatetime`
and emits `>=` UTC midnight at the start and `<` UTC midnight after the end.
Default clauses use server-relative `startofday(now(), offset)` for
today/yesterday, including tile refreshes. `lastNdays` remains a positive
whole-number rolling `ago(Nd)`
duration, not a calendar window. Array `isempty`/`!isempty` and
today/yesterday require no value.

For compatibility, `lastNdays` is strictly **lower-bound-only**:
`field > ago(Nd)`, or `field > datetime(referenceTime - N × 24 hours)` in a
frozen Run plan. It does not impose `field <= referenceTime`, so
future-dated inventory timestamps are not excluded. Do not describe this
as a bounded historical interval. UTC `today` deliberately covers the
entire calendar day through (but excluding) the next midnight, including
timestamps later today than the Run instant.

`validateQuerySpec(spec)` reports incomplete/invalid filters; unknown field
paths and legacy/freeform operators remain allowed. For safe render-time
previews, `buildClausesFromSpec` returns a fail-closed `where 1 == 0` clause
instead of dropping invalid filters or throwing. Validate before executing.

Legacy `__connector` and `__operation` remain **independent any-location
token searches**, not correlated evidence. An operation filter can optionally
carry `connectorId` to require exact operation evidence inside that connector.
`buildQueryExecutionPlan(spec, referenceTime?: Date)` exposes
`{ clauses, requiresClientFiltering, matches(item) }`. Queries Run supplies its
reference instant to freeze both rolling durations and calendar boundaries
to absolute datetimes for all continuation pages; a rerun supplies a fresh
instant. Omitting it retains server-relative date expressions.
When client filtering is required, clauses select only
candidates; the caller must drain the entire scoped candidate set with
continuation token **and cumulative Skip**, reject errors/repeated tokens/
empty continuation pages/safety-cap truncation, and apply `matches` before
counting, paginating or exporting. Do not display candidate totals as exact
matches. Paired filters deliberately do not use the legacy token bag as a
prefilter: prefix normalization could otherwise exclude valid records.

No nested-array correlation is available in the clause whitelist. A regex
over serialized JSON cannot safely establish pairs across arbitrary nested
objects. Therefore raw clause builders fail closed for paired specs, and
server aggregate helpers return an explicit unsupported-pairing error.
Dashboards/raw queries using legacy unpaired filters remain unchanged;
paired specs need client-drain integration, not unpaired/raw conversion.
Dashboard tiles show a visible unsupported error for paired builder specs
rather than a misleading zero. Tile editing prevents paired builder-to-raw
conversion and disables paired saved-query choices in Advanced mode.
The shared `shared/connector-usage` abstraction is reused by the connector
finder and Queries execution predicate. Evidence distinguishes reported
actions and flow triggers, preserves disabled metadata, and never infers
actions from catalog capabilities or reference-only declarations. It remains
configuration evidence, **not runtime telemetry or complete dependency
coverage**.

## Environment groups

`type: "microsoft.powerplatform/environmentgroups"`

**Structural sample (per the official schema):**

```json
{
  "id": "/providers/Microsoft.PowerPlatform/environmentGroups/aaaa0000-bb11-2222-33cc-444444dddddd",
  "name": "aaaa0000-bb11-2222-33cc-444444dddddd",
  "type": "microsoft.powerplatform/environmentgroups",
  "tenantId": "1557f771-4c8e-4dbd-8b80-dd00a88e833e",
  "location": "unitedstates",
  "properties": {
    "displayName": "Finance",
    "description": "All finance team environments",
    "createdAt": "2025-06-01T08:00:00Z",
    "createdBy": "aaaa0000-bb11-2222-33cc-444444dddddd",
    "lastModifiedAt": "2026-01-15T10:30:00Z"
  }
}
```

**Notable fields (per docs):**

- `properties.displayName`, `properties.description` — shown in list/detail.
- `properties.createdAt`, `properties.createdBy`, `properties.lastModifiedAt`.
- Only top-level + shared fields beyond these.

**Currently consumed by the app:** displayName, description, createdAt,
createdBy, location, lastModifiedAt (list/detail data; shown on detail).

> **TODO:** Replace with a real captured payload to confirm shape and uncover
> any undocumented fields.

## Environments

`type: "microsoft.powerplatform/environments"`

**Structural sample (per the official schema):**

```json
{
  "id": "/providers/Microsoft.PowerPlatform/environments/aaaa0000-bb11-2222-33cc-444444dddddd",
  "name": "aaaa0000-bb11-2222-33cc-444444dddddd",
  "type": "microsoft.powerplatform/environments",
  "tenantId": "1557f771-4c8e-4dbd-8b80-dd00a88e833e",
  "location": "unitedstates",
  "properties": {
    "displayName": "Contoso Production",
    "environmentType": "Production",
    "isManaged": true,
    "environmentGroup": "Finance",
    "environmentGroupId": "aaaa0000-bb11-2222-33cc-444444dddddd",
    "createdAt": "2025-06-01T08:00:00Z",
    "createdBy": "aaaa0000-bb11-2222-33cc-444444dddddd",
    "lastModifiedAt": "2026-01-15T10:30:00Z"
  }
}
```

**Notable fields (per docs):**

- `properties.environmentType` — `Production`, `Default`, `Sandbox`, `Trial`,
  `Developer`, `Dataverse for Teams`.
- `properties.isManaged` — boolean for Managed Environment status.
- `properties.environmentGroup` / `properties.environmentGroupId` — the
  group the env belongs to (both name and ID, when assigned).
- `properties.lastModifiedAt`.

**Currently consumed by the app:** all of the above plus shared fields.

> **TODO:** Replace with a real captured payload to confirm shape and uncover
> any undocumented fields (e.g. lifecycle state, security group bindings).

## Canvas apps

`type: "microsoft.powerapps/canvasapps"`

**Sample payload (real):**

```json
{
  "id": "/providers/Microsoft.PowerPlatform/environments/205e47a9-7271-ef0b-9bea-a2043340d801/providers/Microsoft.PowerApps/canvasApps/7313ce98-9cbc-43cb-8558-b5575895f1f7",
  "name": "7313ce98-9cbc-43cb-8558-b5575895f1f7",
  "type": "microsoft.powerapps/canvasapps",
  "tenantId": "1557f771-4c8e-4dbd-8b80-dd00a88e833e",
  "location": "unitedstates",
  "properties": {
    "lastModifiedAt": "2026-05-19T18:38:50.8429161Z",
    "displayName": "FaceFinder",
    "createdBy": "05782d11-e48a-4a54-97a1-ba40039a058d",
    "createdAt": "2026-05-19T17:53:19.7795382Z",
    "environmentId": "205e47a9-7271-ef0b-9bea-a2043340d801",
    "powerPlatformConnectors": [
      {
        "connectorId": "shared_logicflows",
        "operations": [{ "operationId": "Run" }]
      },
      {
        "connectorId": "shared_office365users",
        "operations": [
          { "operationId": "SearchUserV2" },
          { "operationId": "UserProfile_V2" },
          { "operationId": "UserPhoto_V2" }
        ]
      },
      { "connectorId": "shared_office365" }
    ],
    "ownerId": "05782d11-e48a-4a54-97a1-ba40039a058d",
    "isQuarantined": false,
    "lastModifiedBy": "05782d11-e48a-4a54-97a1-ba40039a058d"
  }
}
```

**Notable fields:**

- `properties.powerPlatformConnectors` — array of `{ connectorId, operations[] }`.
  `operations` items are objects with `operationId`. Sometimes a connector is
  referenced with no `operations` array at all (e.g. `shared_office365` above).
- Canvas apps additionally publish (when present) `sharedUsersCount`,
  `sharedGroupsCount`, `lastLaunchedTime`, `appType`, `isFeaturedApp`,
  `bypassConsent`.

## Model-driven apps

`type: "microsoft.powerapps/modeldrivenapps"`

**Sample payload (real):**

```json
{
  "id": "/providers/Microsoft.PowerPlatform/environments/1aa337f4-6e46-ee58-9a43-64ca3c359b0f/providers/Microsoft.PowerApps/modelDrivenApps/84eafd43-7bf1-6e81-357b-81a2805064ae",
  "name": "84eafd43-7bf1-6e81-357b-81a2805064ae",
  "type": "microsoft.powerapps/modeldrivenapps",
  "tenantId": "1557f771-4c8e-4dbd-8b80-dd00a88e833e",
  "location": "unitedstates",
  "properties": {
    "lastModifiedAt": "2026-05-21T02:21:30.7875392Z",
    "displayName": "Customer Service Hub",
    "createdBy": "00000000-0000-0000-0000-5157eaa02fcd",
    "createdAt": "2022-06-07T20:08:39.0840913Z",
    "environmentId": "1aa337f4-6e46-ee58-9a43-64ca3c359b0f",
    "ownerId": "00000000-0000-0000-0000-5157eaa02fcd",
    "isQuarantined": false,
    "lastModifiedBy": "00000000-0000-0000-0000-5157eaa02fcd",
    "logicalName": "Customerservicehub",
    "appModuleId": "29cf5b12-8de2-ec11-bb3d-000d3a378dee"
  }
}
```

**Notable fields:**

- Sparse compared to Canvas apps. No `powerPlatformConnectors`, no
  `sharedUsersCount`.
- **Dataverse-specific extras:** `logicalName`, `appModuleId`.

## Code apps

`type: "microsoft.powerapps/codeapps"`

**Sample payload (real):**

```json
{
  "id": "/providers/Microsoft.PowerPlatform/environments/eb2d8ba3-28a6-efa4-8878-509c60c9fe1a/providers/Microsoft.PowerApps/codeApps/7c8ebb07-1732-47d6-8ce9-0b4de06f2dba",
  "name": "7c8ebb07-1732-47d6-8ce9-0b4de06f2dba",
  "type": "microsoft.powerapps/codeapps",
  "tenantId": "1557f771-4c8e-4dbd-8b80-dd00a88e833e",
  "location": "unitedstates",
  "properties": {
    "lastModifiedAt": "2026-05-21T02:31:53.3341819Z",
    "displayName": "Agent Evaluations Viewer",
    "createdBy": "f89e1b16-63fb-4b09-b8e8-0a859966a74c",
    "createdAt": "2026-05-21T02:31:53.1814107Z",
    "environmentId": "eb2d8ba3-28a6-efa4-8878-509c60c9fe1a",
    "ownerId": "f89e1b16-63fb-4b09-b8e8-0a859966a74c",
    "isQuarantined": false,
    "lastModifiedBy": "f89e1b16-63fb-4b09-b8e8-0a859966a74c",
    "subType": "byocApp"
  }
}
```

**Notable fields:**

- The sparsest of all app types. Don't expect connector metadata or share
  counts — they're not in the inventory schema for code apps today.
- `properties.subType` distinguishes `"byocApp"` (code app) from
  `"vibeApp"` (vibe app). The Apps list labels and server-side sub-type
  filter distinguish these without introducing a new resource type.

## Managed and App Builder apps

`type: "microsoft.powerapps/apps"`

**Sample payload (real):**

```json
{
  "id": "/providers/Microsoft.PowerPlatform/environments/c8cf736f-0219-e6f4-8dc6-1dac5dc4400a/providers/Microsoft.PowerApps/apps/c79bf7f9-01e1-4f30-b333-ae8f3c1520b4",
  "name": "c79bf7f9-01e1-4f30-b333-ae8f3c1520b4",
  "type": "microsoft.powerapps/apps",
  "tenantId": "1557f771-4c8e-4dbd-8b80-dd00a88e833e",
  "location": "unitedstates",
  "properties": {
    "lastModifiedAt": "2026-01-28T18:22:08.3341625Z",
    "displayName": "RecipeMate",
    "createdBy": "4523ed17-b9e7-4dc8-9882-93beb22d691f",
    "createdAt": "2026-01-15T19:12:17.3191716Z",
    "environmentId": "c8cf736f-0219-e6f4-8dc6-1dac5dc4400a",
    "ownerId": "4523ed17-b9e7-4dc8-9882-93beb22d691f",
    "isQuarantined": false,
    "lastModifiedBy": "4523ed17-b9e7-4dc8-9882-93beb22d691f",
    "connectors": [
      {
        "connectorId": "/providers/Microsoft.PowerApps/apis/shared_sharepointonline",
        "connectionType": "invoker"
      }
    ],
    "subType": "appBuilderApp"
  }
}
```

**Notable fields:**

- **Connector shape is different.** Uses `properties.connectors`
  (not `powerPlatformConnectors`), each entry is
  `{ connectorId, connectionType }` — **no `operations`**.
- `connectorId` is a full ARM path. The data layer normalizes it to the
  trailing slug (`shared_sharepointonline`).
- `connectionType` values seen: `"invoker"`.
- `subType: "appBuilderApp"`.
- The same resource type also includes managed apps with
  `subType: "microsoftApp"`; both are included in app inventory.

**Managed-app origin:** observed responses use either `properties.origin`
(`"CopilotStudio"`, for example) or `properties.createdIn`
(`"Copilot Studio"`). The shared origin reader prefers a nonempty string origin,
then a nonempty string createdIn; blank or non-string values do not suppress a
valid fallback. Only those two known Copilot Studio spellings are grouped under
one display/category. Unknown strings remain distinct, and neither original
field is modified, including when both fields conflict. No origin is inferred
from package inventory, subtype or identity metadata.

**Apps-page managed-app details:** the existing `microsoftApp` classifier enables
the managed-app properties and Packages sections. They read the original
inventory properties, with no supplemental or registry lookup. Runtime metadata
includes `hasCustomMiddleTier`; edit/run sharing displays returned user, group,
guest and service-principal counts and `entireTenant`, without zero-filling
absent counts. Generic app sharing totals are not substituted for these scopes.

`npmPackages` contains returned `{ name, version }` entries. The detail's
**Search packages** matches names and versions in this list only. Missing list,
explicit empty list and malformed list/entries remain distinct. Coverage shows
the declared `npmPackageCount` separately from returned entries; truncation,
unresolved packages and inconsistent/malformed metadata remain visible.
`directProduction` is labeled **direct production dependencies**, not full
transitive coverage. Only internally consistent version-1 direct-production
metadata with explicit nontruncation and zero unresolved packages is labeled
reported complete; future scope/version values remain readable without that
claim. This is not a dependency execution or vulnerability assessment.

On **Apps**, add **Packages** through **Columns**, then use its column filter
to find managed apps by a returned package name or version. This reuses loaded-row
filtering, saved views and CSV export, not a new server-side package query.
Load more apps to expand that search scope. Ordinary **Search by name** and
non-managed app behavior are unchanged. A missing package match does not prove
the dependency is absent when inventory is incomplete or unreported.

**Managed Apps Estate reporting contract:** for `microsoftApp` inventory rows,
absent `properties.powerPlatformConnectors` means **No connectors used**, the same
as an empty array. A present malformed list/entry remains unknown, and an inventory
read failure is an error, not zero usage. This is the managed-app dashboard's
inventory definition, not an inference about effective permissions or actual
connector execution. It does not change the separate App Builder payload above
or the existing governance move-safety evidence gates.

**Current documented connector-usage coverage (September 28, 2026):**
code/vibe apps, managed apps, and App Builder apps are not covered by the
connector-usage preview. The `properties.connectors` shape above remains an
observed legacy payload and is still read when present. Empty usage must not
be interpreted as proof of no dependencies. Model-driven apps rarely report
connectors; embedded canvas-page usage is on the canvas page record.
Tabular connectors can have empty operation arrays, and built-in Power
Automate actions (including HTTP) are not captured. Connector usage contains
IDs; names, tiers, and publisher metadata come from the separate catalog.

## Cloud flows

`type: "microsoft.powerautomate/cloudflows"`

Also applies (similar shape) to `microsoft.powerautomate/agentflows` and
`microsoft.powerautomate/m365agentflows`.

**Sample payload (real):**

```json
{
  "id": "/providers/Microsoft.PowerPlatform/environments/fb203903-e611-e7a3-bdac-22470f743517/providers/Microsoft.PowerAutomate/cloudFlows/43a6b8f7-6242-65c2-23fa-76a2c07021fa",
  "name": "43a6b8f7-6242-65c2-23fa-76a2c07021fa",
  "type": "microsoft.powerautomate/cloudflows",
  "tenantId": "1557f771-4c8e-4dbd-8b80-dd00a88e833e",
  "location": "westus",
  "properties": {
    "lastModifiedAt": "2026-05-20T19:24:41.2950729Z",
    "displayName": "Setup Wizard | Get Solution Environment Variable Definitions Details",
    "createdBy": "4523ed17-b9e7-4dc8-9882-93beb22d691f",
    "createdAt": "2026-05-18T21:55:31Z",
    "environmentId": "fb203903-e611-e7a3-bdac-22470f743517",
    "ownerId": "4523ed17-b9e7-4dc8-9882-93beb22d691f",
    "powerPlatformConnectors": [
      {
        "connectorId": "commondataserviceforapps",
        "operations": [{ "operationId": "ListRecords" }]
      }
    ],
    "lastModifiedBy": "",
    "workflowEntityId": "d8a8c388-8a25-f011-8c4e-00224808dbf5",
    "flowTriggerType": "Instant",
    "trigger": {
      "operationId": "RequestPowerAppV2",
      "connectorId": "",
      "connectorDisplayName": "Power Apps",
      "operationDisplayName": "When Power Apps calls a flow (V2)"
    },
    "status": "Activated"
  }
}
```

**Notable fields:**

- `properties.status` — **the canonical run-state field for flows.**
  Values observed: `"Activated"`, `"Suspended"`, `"Stopped"`, `"Started"`,
  `"NotStarted"`. (Older or alternate names `state` / `flowState` may show
  up; the data layer falls back to those.)
- `properties.flowTriggerType` — `"Instant"`, `"Automated"`, `"Recurrence"`,
  `"Manual"`.
- `properties.trigger` — current Preview schema: scalar connector ID describing
  what fires the flow. Empty for non-connector triggers.
- `properties.triggerOperation` — current Preview schema: scalar trigger
  operation ID.
- Older captured payloads used a nested `properties.trigger` object with
  `{ operationId, connectorId, connectorDisplayName, operationDisplayName }`.
  The data layer and flow dashboard templates coalesce both shapes.
- `properties.workflowEntityId` — Dataverse-side ID for cross-referencing.
- `properties.powerPlatformConnectors` uses bare connector IDs like
  `commondataserviceforapps` (no `shared_` prefix).

## Power Pages sites (Preview)

Schema-backed structural example, **not a live tenant capture**, from the
[official Power Pages inventory schema](https://learn.microsoft.com/power-platform/admin/inventory-schema#power-pages-sites-preview).
The shared fields include display name, created date and creator. Site-specific
fields are:

| Field under `properties` | Type |
| --- | --- |
| `environmentId`, `ownerId` | string (environment / Entra object ID) |
| `lastModifiedAt` | UTC datetime |
| `status`, `provisioningState` | string |
| `anonymousAccessAllowed`, `maintenanceMode` | boolean |
| `siteVisibility`, `siteType` | string |
| `customSiteUrl`, `siteUrl` | string (URL; custom URL may be empty) |

```json
{
  "name": "00000000-0000-0000-0000-000000000101",
  "type": "microsoft.powerpages/sites",
  "location": "unitedstates",
  "properties": {
    "displayName": "Example support site",
    "environmentId": "00000000-0000-0000-0000-000000000001",
    "ownerId": "00000000-0000-0000-0000-000000000002",
    "createdBy": "00000000-0000-0000-0000-000000000002",
    "createdAt": "2026-09-01T08:00:00Z",
    "lastModifiedAt": "2026-09-21T10:08:21Z",
    "status": "Online",
    "anonymousAccessAllowed": false,
    "provisioningState": "Succeeded",
    "maintenanceMode": false,
    "siteVisibility": "private",
    "customSiteUrl": "",
    "siteType": "Production",
    "siteUrl": "https://example.powerappsportals.com/"
  }
}
```

Site identity includes environment, type and resource ID. No standalone site
detail route is modeled. Preview availability and caller access can limit
coverage: a failed/unsupported query is an error, not zero sites, and an empty
result alone does not establish tenant-wide absence. Missing properties mean
unavailable, not false or inactive.

## Connector catalog (Preview)

`type: "microsoft.powerplatformconnector/connectors"`

**Structural sample (per the official schema):**

```json
{
  "name": "shared_sharepointonline",
  "type": "microsoft.powerplatformconnector/connectors",
  "properties": {
    "displayName": "SharePoint",
    "connectorId": "shared_sharepointonline",
    "description": "SharePoint helps organizations share and collaborate.",
    "publisher": "Microsoft",
    "tier": "Standard",
    "releaseTag": "Production",
    "isDeprecated": false,
    "operations": [
      {
        "operationId": "GetItems",
        "displayName": "Get items",
        "description": "Gets items from a SharePoint list.",
        "method": "GET"
      }
    ]
  }
}
```

**Important semantics:**

- Connector catalog records don't have meaningful environment, owner,
  location, created, or modified fields.
- Catalog count is a separate metric from counts of deployed apps, flows,
  agents, environments, and groups.
- The catalog supplies display name, publisher, tier, release stage,
  deprecation status, and operation metadata for enriching connector usage.
- Connector inventory is Preview and isn't available in every cloud. The app
  falls back to environment-probed `ListConnectors` when the inventory query
  fails; fallback results are marked incomplete.
- Absence from an incomplete or unavailable catalog is not proof that a
  connector is custom or Premium. The app only makes that inference after a
  complete inventory catalog loads.

## Copilot Studio agents

`type: "microsoft.copilotstudio/agents"`

**Sample payload (real):**

```json
{
  "id": "/providers/Microsoft.PowerPlatform/environments/eb2d8ba3-28a6-efa4-8878-509c60c9fe1a/providers/Microsoft.CopilotStudio/agents/18fdcde8-4e1b-f111-8341-0022480a5972",
  "name": "18fdcde8-4e1b-f111-8341-0022480a5972",
  "type": "microsoft.copilotstudio/agents",
  "tenantId": "1557f771-4c8e-4dbd-8b80-dd00a88e833e",
  "location": "unitedstates",
  "properties": {
    "displayName": "ITSNowAgent",
    "createdBy": "f89e1b16-63fb-4b09-b8e8-0a859966a74c",
    "createdAt": "2026-03-09T00:28:36Z",
    "isManaged": false,
    "isWebSearchEnabledForKnowledge": false,
    "environmentId": "eb2d8ba3-28a6-efa4-8878-509c60c9fe1a",
    "sharedWithViewers": { "groupCount": 0, "userCount": 0, "entireTenant": false },
    "instructionsCharactersCount": 300,
    "authentication": "Microsoft Entra",
    "powerPlatformConnectors": [
      {
        "connectorId": "shared_service-now",
        "operations": [
          {
            "createdBy": "f89e1b16-63fb-4b09-b8e8-0a859966a74c",
            "requiresEndUserConsent": false,
            "connectionProvider": "Maker",
            "operationId": "CreateRecord",
            "isEnabled": true,
            "usedAs": "Tool",
            "whenCanBeUsed": "Anytime",
            "connectionIdSharedByMaker": "c38aa8deb7cc42e08ece17d575a5cc51"
          },
          {
            "createdBy": "f89e1b16-63fb-4b09-b8e8-0a859966a74c",
            "requiresEndUserConsent": false,
            "connectionProvider": "End user",
            "isEnabled": true,
            "usedAs": "Knowledge",
            "whenCanBeUsed": "Anytime"
          }
        ]
      }
    ],
    "ownerId": "f89e1b16-63fb-4b09-b8e8-0a859966a74c",
    "orchestration": "Generative",
    "isQuarantined": false,
    "sharedWithEditors": { "groupCount": 0, "userCount": 0 },
    "lastPublishedAt": "2026-05-16T02:02:30Z",
    "schemaName": "copilots_header_msftcsa_ITServiceAgent",
    "capabilitiesCounts": {
      "distinctPowerPlatformConnectorsOperations": 4,
      "distinctPowerPlatformConnectors": 1
    },
    "createdIn": "Copilot Studio",
    "channels": ["Teams", "Microsoft 365 Copilot", "Direct Line Channels"],
    "model": "Claude Sonnet 4.5",
    "entraAppId": "0b749073-a170-4fd1-a761-529a68008630",
    "titleId": "T_d3647816-c660-e5b3-4f9e-760f94b5f91e"
  }
}
```

**Notable fields:**

- **Richest schema of any resource type.** Major buckets:
  - **Identity / wiring:** `schemaName`, `entraAppId`, `titleId`, `createdIn`
    (`"Copilot Studio"`), `authentication` (`"Microsoft Entra"`, …),
    `isCLIAgent` (bool — true for CLI-authored agents).
  - **Behavior:** `model` (e.g. `"Claude Sonnet 4.5"`), `orchestration`
    (`"Generative"`, …), `instructionsCharactersCount`,
    `isWebSearchEnabledForKnowledge`.
  - **Composition (arrays — empty for most agents):**
    - `triggers` — **non-empty ⇒ autonomous (event-driven) agent.**
      Empty array on classic conversational agents.
    - `flows` — Power Automate flows wired in as tools. Non-empty means
      the agent invokes flows. Distinct from `powerPlatformConnectors`,
      which are connector references; this is the resolved flow list.
  - **Distribution:** `channels` (string array — e.g. `"Teams"`,
    `"Microsoft 365 Copilot"`, `"Direct Line Channels"`),
    `sharedWithEditors` (`{userCount, groupCount}`), `sharedWithViewers`
    (`{userCount, groupCount, entireTenant}`).
  - **Roll-ups (`capabilitiesCounts`):**
    `distinctPowerPlatformConnectors`,
    `distinctPowerPlatformConnectorsOperations`, **`distinctFlows`**
    (server-side count of the `flows` array — prefer this to
    `array_length(flows)` for filtering since it's a flat scalar).
  - **Lifecycle:** `lastPublishedAt`, `isManaged`, `isQuarantined`.
    There is no documented `publishState`/`state`; an empty
    `lastPublishedAt` indicates a draft.
- **Documented agent schema additions (checked October 29, 2026; no live
  capture yet):** `harness`, `botId`, `entraAgentId`,
  `entraAgentBlueprintId`, and `quarantinedAt` are mapped, suggested in
  query/dashboard pickers, and shown on detail. Newer agents use the Entra
  agent/blueprint identities rather than only the legacy `entraAppId`.
  Identity properties can be absent, especially for Agent Builder agents.
  Null/missing `isManaged` stays null in `AgentRow`; the detail view reports
  it as unavailable / not applicable. Newly created risk-dashboard tiles
  score unmanaged status only when explicitly false; existing saved raw
  tiles retain their saved clauses.
- **Connector operations are RICH for agents** (vs. apps/flows which often
  only give `operationId`). Per-op fields:
  - `usedAs` — `"Tool"`, `"Knowledge"`, `"Topic Tool"`.
  - `connectionProvider` — `"Maker"`, `"End user"`.
  - `requiresEndUserConsent` (bool), `isEnabled` (bool),
    `whenCanBeUsed` (`"Anytime"`, …), `connectionIdSharedByMaker`,
    `createdBy`.
  - Some operations have **no `operationId`** at all — e.g. when a connector
    is used as a Knowledge source without invoking a specific op. The
    UI renders these as `(no operation — connector only)`.
- **Top-level ARM fields are present but empty** for Power Platform
  resources: `kind`, `resourceGroup`, `subscriptionId`, `managedBy`,
  `sku`, `plan`, `tags`, `identity`, `zones`, `extendedLocation`. Don't
  add these to picker suggestions — they're inherited from the generic
  ARM resource envelope and carry no PP-specific signal.

---

## When in doubt

- Read `src/data/inventory.ts` — every field this app actually consumes is
  in the row converters (`toAppRow`, `toFlowRow`, `toAgentRow`, etc.).
- The raw payload is always available in the detail page's
  `Raw inventory payload` accordion. Use it to discover fields not yet
  modeled here.
