# Maker Attestation tables

The independent **MakerAttestation** Dataverse solution contains exactly two
user-owned custom tables and two supplemental security roles. Both the CoE and
native CMR apps use ordinary Dataverse reads, creates, updates and parent deletes.
There is no custom C# assembly, custom API, workflow, business-rule automation,
background worker or automatic user grant.

## Tables and permissions

**Campaign** (`msftcsa_attestationcampaign`, entity set
`msftcsa_attestationcampaigns`) is administrator-only. It stores title,
maker-visible instructions, a separate administrator-only description, optional
advisory target date, original query/scope, capture time, expected population,
Preparing/Active/Closed/Failed phase and separate notification-request metadata.

**Item** (`msftcsa_attestationitem`, entity set `msftcsa_attestationitems`)
stores a captured resource assignment, its responsible maker, response and
cycle. Assignments are owned by the resolved enabled Dataverse maker.
The Maker role grants Basic Item Read/Write only, with no Campaign access or
Item Create/Delete/Assign/Share privileges. The Administrator role grants
organization-wide access to both tables. Roles are not assigned automatically.
App sharing does not grant Dataverse permissions. Verify least-privilege
access separately; a System Administrator test does not prove maker isolation.

Native Dataverse ownership and effective roles enforce which rows a caller can
read/write. App filters and role labels do not grant access. A user with broader
roles may have broader effective access.

The app's response-only editing, phase checks, immutable-looking snapshots,
current/history markers and response metadata are **application behavior**,
not server-enforced column restrictions. A direct API caller with Item Write
can edit writable columns on rows they can access. Administrators may also use
standard Dataverse CRUD outside the apps, including deleting an individual
Item if their native role permits it. Do not describe this model as a
tamper-proof compliance archive.

## App-managed operations

The shared row client in `packages/attestation-contract/src/crud.ts`:

- Validates the explicit inventory snapshot and creates a Preparing campaign.
- Resolves captured owners to enabled interactive Dataverse users; creates
  owned assignments with copied safe campaign context and deterministic
  SHA-256 assignment keys.
- Verifies the complete population, activates the header, then updates maker
  context. Failed/partial creation is recheckable using the same request ID.
- Saves Keep/Retire/Not mine, comment, submission key, app-reported response time
  and a fresh response revision; clears previous observation state.
- Closes the assignment context and campaign with separate verified updates.
- Reopens by creating a successor cycle and marking the previous one historical;
  retries find the same successor instead of generating another.
- Stores administrator observations separately from choices/comments/snapshots.
- Requests one Campaign Delete; native relationship cascading removes its Items.

These are separate requests, not a cross-row transaction. In-progress lifecycle
changes can be partial; errors must remain visible and retryable. Concurrent
direct API writers can bypass application conventions. Native `createdby`,
`createdon`, `modifiedby` and `modifiedon` retain their platform meanings;
app-reported response/observation metadata is not equivalent to those audit fields.
The clients do not write the SubmittedBy lookup when makers save, so ordinary
responses do not require new Append/AppendTo grants.

An administrator recovering a Preparing campaign can use **Resume from captured
request** in its CoE workspace. Load the original captured JSON, review its
request/resource/maker counts, then explicitly confirm. Loading alone is
read-only. Recovery requires the same existing Preparing parent, rechecks its
header and staged rows, and uses the original request/assignment keys. It never
creates a replacement parent or reruns inventory. If the original resource
snapshot was not captured, an archived query alone cannot establish that exact
selection; do not silently substitute current query results. Keep captured
files private because they contain tenant identities and query context.

## Storage contract

Campaign request keys and Item `(campaign, assignmentkey, cycle)` are native
alternate keys. The latter prevents duplicate cycles, not multiple current
markers across separate requests. Existing query-request headers remain
unexecuted archives; no worker reruns the original query or expands assignments.

Safe campaign title/instructions/target date/phase are copied to Items because makers do not
read the parent table. Original query text and provenance remain on Campaign.
Existing instructions remain the **maker message**, never private notes.
`msftcsa_description` is a separate Campaign-only memo (20,000 characters).
`msftcsa_targetdate` on Campaign and `msftcsa_campaigntargetdate` on Item are
optional native **DateOnly** columns. Dates guide action; past dates do not
prevent responses, close campaigns or start jobs.

### Captured resource navigation

Item's nullable `msftcsa_resourcenavigation` memo (2,000 characters) captures
only allowlisted versioned routing context, never a URL or full inventory bag:

```json
{
  "schemaVersion": 1,
  "appModuleId": "11111111-1111-4111-8111-111111111111",
  "logicalName": "example_modelapp"
}
```

`appModuleId`, `logicalName` and `subType` are optional; `schemaVersion: 1` is
required when metadata is present. For generic Power Apps, `subType` distinguishes
`microsoftApp` from `appBuilderApp`. Model-driven app-module IDs are not assumed
to equal inventory resource IDs. New captures retain available metadata; old
rows/requests remain valid without it. No inventory rerun or backfill is needed.
Creation/readback/retry checks include this metadata without changing native
alternate keys or assignment identities. Successor cycles copy it unchanged.

Consumers derive destinations with the shared
`resolveAttestationResourceLink` contract, not arbitrary stored URLs:

| Captured resource | Current destination |
|---|---|
| Canvas/code app | `https://make.powerapps.com/environments/{env}/apps/{id}/details` |
| Model-driven app with complete routing | `https://make.powerapps.com/environments/{env}/insights/{appModuleId}/{logicalName}/pivot/Details/{displayName}/Model/` |
| Model-driven app without complete routing; App Builder | Environment Apps list, labeled `Browse apps in this environment` |
| Cloud flow | `https://make.powerautomate.com/environments/{env}/flows/{id}/details` |
| Copilot Studio agent | `https://copilotstudio.microsoft.com/environments/{env}/bots/{id}/overview` |
| Generic app with `microsoftApp` subtype | `https://managedapps.cloud.microsoft/`, labeled `Open My Managed Apps`; locate the app manually |
| Unknown generic subtype, other flow variants, Power Pages | Explicit unavailable reason, not an invented route |

Use fixed HTTPS hosts, encoded path segments, GUID IDs and GUID/Default-GUID
environments. Only exact matching inventory ARM paths may supply a resource
GUID. A destination does not prove access/existence or reproduce a historical
snapshot; model-driven routing still needs live destination verification.
Malformed persisted metadata yields an explicit unavailable reason, while
otherwise valid review/response actions remain usable.

Install this **additive nullable column before matching frontend readers and
writers**. Schema preflight selects it explicitly and reports an actionable
backend-upgrade error if unavailable. Preserve existing rows and recovery
captures; do not uninstall the solution. This addition changes neither roles
nor response permissions nor the notification JSON contract below.

### Maker outreach and user-owned flows

#### Manual-outreach additions in 2.1.0.0

The native CMR Administration workspace uses two additional nullable Campaign
memo columns. Install the matching **2.1.0.0** managed backend before updating
CMR; these are **not included in the older 2.0.1.0 ZIP**:

| Logical name | Contents |
|---|---|
| `msftcsa_emailtemplate` | Bounded versioned JSON containing the shared subject, constrained rich-text document, confirmed CMR play URL and revision. |
| `msftcsa_manualoutreach` | Bounded versioned JSON retaining only the latest manual-contact record for each captured maker. |

Both remain administrator-only because they belong to Campaign, not maker-owned
Items. No third table, role grant or sender is added. A manual mark records an
administrator's statement, address snapshot, time, template and assignment
context; it is not evidence that email was sent or delivered and is not a
tamper-proof audit log. App-managed validation and conditional writes do not
create server-side column restrictions.

Writes use the Campaign ETag to prevent silent overwrites between administrators,
then verify readback. Missing schema/ETags, stale recipients, concurrent edits and
storage limits are explicit errors. Bulk marks cover only a confirmed frozen
recipient subset. New/reopened assignments or changed addresses do not inherit
an apparently current send mark. Corrections retain no full event history.

Rich-text content is constrained and validated before generating HTML/plain text.
Generic BCC bodies contain no maker-specific resource lists; individual drafts
include only that maker's current assignments. No copy action records a manual
mark or updates the notification-request fields below. The outreach-specific
schema check must not block ordinary maker reviews on older installations.

The creation handoff can copy ready maker addresses, a spreadsheet-safe recipient
table and excluded resources. The campaign workspace resolves only captured
current-assignment identities, on explicit request. Missing users, disabled
accounts, missing/invalid reported mail and duplicate addresses need review;
there is no UPN fallback. Creation exclusions are not retroactively reconstructed
from current assignments or durably archived by this contact list.

**Notify makers (placeholder)** sends no email. After confirmation it performs
one ordinary Campaign update with these optional columns, then verifies it:

| Logical name | Native type / limit | Meaning |
|---|---|---|
| `msftcsa_notificationstatus` | Text, 40 | App writes `requested`, never `sent` |
| `msftcsa_notificationrequestkey` | Text, 36 | New GUID for each explicit request; the same key is retained for retries |
| `msftcsa_notificationrequestedon` | Date and time | App-reported request time, not delivery evidence |
| `msftcsa_notificationrecipients` | Memo, 1,000,000 | Versioned JSON snapshot of the resolved recipient subset and maker-safe context |

This state is independent of campaign phase. It does not close the campaign or
block responses. No flow is installed or enabled. An administrator may choose
to build a Power Automate flow with a suitably authorized Dataverse connection:

1. Trigger on Campaign updates selecting **only**
   `msftcsa_notificationrequestkey`; require notification status `requested`.
2. Read the Campaign and deduplicate by its ID plus request key in the flow's own
   durable processing facility before performing external actions; this solution
   does not add another table for that purpose. Serializing the
   trigger alone is not deduplication. Recheck that the key still matches.
3. Parse `msftcsa_notificationrecipients` as the version-1 contract below and
   iterate its `recipients`. A snapshot can intentionally exclude unresolved
   contacts; it is not proof every campaign maker was notified.
4. To prepare each maker's resource list, list Items with
   `_msftcsa_campaign_value eq <campaign-guid> and msftcsa_iscurrent eq true and
   msftcsa_responsibleobjectkey eq '<recipient-object-guid>'`.
   Enable connector pagination where necessary. These are stored assignments;
   **do not rerun the original query to determine recipients or expand scope**.
   An administrator-owned flow can also read each Item's optional
   `msftcsa_resourcenavigation` JSON and apply the routing rules above, retaining
   explicit portal/unavailable labels and a separate CMR response link. Do not
   guess Managed Apps for missing subtypes or include another maker's resources.
5. If technical context is needed, read `msftcsa_querydefinition` (the archived
   authored definition, bound clauses and initial Options), `msftcsa_querytext`
   (readable query), `msftcsa_sourcescope` and `msftcsa_capturediso` from that
   administrator-only Campaign. Do not copy private query/description into maker
   email merely because the flow can read them.
6. Optionally write the flow's own `handled`/failure status without changing the
   request key. Keep actual sends, delivery evidence and retries in the flow's
   own records; the app's request time is not a mail receipt. A newer request
   supersedes these latest-request fields, so copy the selected snapshot into
   the flow's own run before processing and avoid overwriting a newer key.

For example, the recipient memo contains:

```json
{
  "schemaVersion": 1,
  "requestId": "11111111-1111-4111-8111-111111111111",
  "campaignId": "22222222-2222-4222-8222-222222222222",
  "campaignTitle": "Review captured resources",
  "makerMessage": "Please review whether these resources are still needed.",
  "targetDate": "2027-01-31",
  "makerLink": null,
  "recipients": [
    {
      "objectId": "33333333-3333-4333-8333-333333333333",
      "displayName": "Example maker",
      "email": "maker@example.invalid"
    }
  ]
}
```

`targetDate` and `makerLink` may be null. Email addresses use reported directory
mail, not UPN guesses. The app validates GUIDs, duplicate identities/addresses,
HTTPS links and storage limits; it does not claim directory snapshots stay
current forever. The original query is referenced by `campaignId`, not duplicated
into the recipient memo or maker-visible Item. Ordinary makers have no Campaign
read privilege; this integration is for an authorized administrator/flow owner,
not a reason to broaden maker access. Request fields and snapshots are
app-managed latest state, not server-immutable history or an exactly-once queue.

### Bulk maker responses

CMR selection is independent of its 25-row display pages. An explicit action
can select all matching editable reviews, then confirm Keep, Retire or Not mine.
Retire records an intention only; it deletes neither resource nor assignment.
Individual comments are preserved unless the maker explicitly chooses one
common replacement.

The existing Dataverse connector's native `$batch` changesets carry up to 50
conditional PATCH operations with row ETags per request. Each changeset is a
transaction, not the entire multi-batch selection. Selected rows are preflighted
and read back in grouped requests. Closed/history/foreign/changed rows are not
blindly overwritten. The UI distinguishes verified saves, failures and unsent
reviews, retaining request identities for safe retry. Cancellation stops later
batches; it does not undo an in-flight batch. Unsupported transport fails
explicitly rather than silently reverting to one write request per review.

The latest non-sensitive observation uses these Item columns:

| Logical name | Type / limit | Purpose |
|---|---|---|
| `msftcsa_retirementobservation` | Memo, 2,000 | State/source/reason/time/app actor/cycle/response revision JSON |
| `msftcsa_retirementstate` | Text, 20 | Queryable outcome |
| `msftcsa_responserevision` | Text, 36 | Fresh app-generated response edit identity |
| `msftcsa_observedresponserevision` | Text, 36 | Response revision the saved observation checked |

Makers saving through the apps reset observation fields atomically with the
answer. Observation writes re-read the current response and verify the exact
saved receipt. Grouped outcome reads include only observations whose recorded
revision still matches the response; stale or legacy NULL state is Not checked.
These checks do not prevent an authorized direct API caller from forging
app-managed fields. Grouped reads are not a transactional multi-request snapshot.

Reconciliation is read-only against captured resource IDs. Inventory absence is
not proof of deletion. Campaign deletion NEVER deletes underlying apps, agents,
flows or sites. Parent/child absence is verified after Delete; asynchronous
cascade jobs may remain pending or fail partially. Native audit, recycle-bin
and retention policies still apply.

## Upgrade and verification

**Version 2.0 is a coordinated upgrade with CoE 1.4 and the CMR source from
the same release.** It removes the legacy custom API, C# assembly and guard
steps. Older maker apps and CoE writers can depend on their automatic
ownership/context/stamping behavior and must not keep writing after cutover.
Schedule a maintenance window, preserve a recovery package and data backup,
and upgrade the managed backend with **stage-and-upgrade**, not an update that
leaves removed components installed. Then deploy both compatible frontends,
retaining each destination app identity and connection bindings. Never
uninstall the solution to remove old components: that can delete campaign data.
The CoE ZIP does not include this backend or deploy the native maker app.

Confirm the exact environment and existing solution. Before changing it, take a
private unmanaged solution backup and retain the compatible deployed frontend
artifact. Apply additive schema through supported Dataverse metadata APIs in
this solution, then export/unpack the actual platform definitions.

When migrating a legacy C# installation, coordinate both clients with removal
of only its obsolete attestation Custom API, processing steps/types and assembly.
Do not uninstall the solution, delete either table or discard existing data.
Do not remove the legacy server implementation while a deployed client still
depends on its automatic ownership/context/stamping behavior.

**Legacy writer compatibility:** this applies to both the maker app and CoE,
not just CMR. Older published CoE campaign creation, close and reopen actions
also depended on the removed server implementation. Existing campaign reads
may still work, but that does not make those clients compatible writers.
After backend cutover, use only a frontend revision containing the ordinary-CRUD
orchestration. During local migration testing, use the matching current CoE
Local Play client; do not use a still-published legacy CoE for administration
writes. Publishing an updated CoE requires separate authorization and is not
performed by upgrading the tables or maker app.

No signing key, compiler or plug-in registration is required for this model.
Native solution exports contain schema and roles, not campaign data or
frontend deployments. Frontend deployment, solution export and cloud mutation
each require their appropriate explicit authorization.

Offline checks:

```powershell
npm --prefix packages\attestation-contract test
npm --prefix packages\attestation-contract run typecheck
python -m unittest discover -s scripts -p test_attestation_schema.py
```

Use clearly identified, separately approved synthetic rows for live lifecycle
tests and clean up only those exact rows. Verify maker access with a genuinely
least-privilege account before broader distribution.
