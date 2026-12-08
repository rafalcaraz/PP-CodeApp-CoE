# Maker Attestation backbone

Independent Dataverse solution **`MakerAttestation`**, publisher **`MicrosoftCSA`**,
prefix **`msftcsa`**. Platform-generated unmanaged schema lives in `src/`.
This is not part of either existing Code App solution or `code-apps.json`.

**Normal Dataverse records.** Both clients use ordinary table creates, reads and
updates. Synchronous table validation and two supplemental security roles protect
assignments and responses. Makers can edit their current answers while a campaign
is open; previous review cycles remain preserved.
See [`backend/README.md`](backend/README.md) for the protocol, security model,
build, registration and validation commands. No email, flow, query worker,
canvas app or automatic user grants are included. CMR and CoE integration
are separate consumers of these tables. Actual least-privilege multi-user
and destination-consent validation remains necessary before distribution.

## Two custom tables

**Attestation Campaign** (`msftcsa_attestationcampaign`, entity set
`msftcsa_attestationcampaigns`) is the administrator-controlled parent.
**Attestation Item** (`msftcsa_attestationitem`, entity set
`msftcsa_attestationitems`) stores one resource assignment and its response
for one cycle. Reopening must create the next cycle in this same table,
preserving previous answers; no separate recipient or response table is needed.
Recipient groups and progress counts can be derived from current-cycle items.
Makers receive user-level Item Read/Write and no parent access; safe parent
context is copied onto assignments rather than exposing the campaign table.

Both tables are user/team owned. Dataverse supplies their primary GUIDs,
ownership and creation/modification timestamps. Built-in users and ownership
relationships do not add custom business tables.

### Campaign columns

| Logical name | Type / limit | Purpose |
|---|---|---|
| `msftcsa_name` | Text, 200 | Campaign title |
| `msftcsa_instructions` | Multiline text, 20,000 | Maker instructions |
| `msftcsa_requestkey` | Text, 36 | Idempotent creation request GUID; unique alternate key |
| `msftcsa_tenantkey` | Text, 36 | Inventory tenant GUID, not an authorization grant |
| `msftcsa_sourcescope` | Multiline text, 20,000 | Serialized explicit all/selected environment scope |
| `msftcsa_querydefinition` | Multiline text, 1,048,576 | Versioned original-query archive described below |
| `msftcsa_querytext` | Multiline text, 100,000 | Readable KQL copy for administrator review |
| `msftcsa_populationmode` | Choice, business required | `AppSnapshot` = `937670000`; `QueryRequest` = `937670001` |
| `msftcsa_capturedon` | Date and time, optional | Actual inventory snapshot time, not request creation time |
| `msftcsa_capturediso` | Text, 24, optional | Exact canonical UTC capture string; preserves milliseconds lost by native DateTime storage and makes immutable request retries exact |
| `msftcsa_selectedsubset` | Yes/no | Items are an explicitly selected subset of complete results |
| `msftcsa_phase` | Choice | Preparing = `937670000`; Active = `937670001`; Closed = `937670002`; Failed = `937670003` |
| `msftcsa_expecteditems` | Whole number, optional, 0..2,147,483,647 | Expected unique item count, once known |
| `msftcsa_schemaversion` | Positive whole number | Version of the persisted campaign contract |

### Item columns

| Logical name | Type / limit | Purpose |
|---|---|---|
| `msftcsa_name` | Text, 200 | Item title |
| `msftcsa_campaign` | Required Campaign lookup | Parent; delete is restricted while items reference it |
| `msftcsa_assignmentkey` | Text, 64 | Stable backend-derived assignment identity |
| `msftcsa_cycle` | Positive whole number | Response cycle |
| `msftcsa_iscurrent` | Yes/no | Current cycle marker; must be backend controlled |
| `msftcsa_environmentkey` | Text, 50 | Environment GUID or `Default-<GUID>` |
| `msftcsa_environmentname` | Text, 200 | Display snapshot |
| `msftcsa_resourcetype` | Text, 100 | Canonical inventory resource type |
| `msftcsa_resourceidentifier` | Text, 2,000 | Resource identifier within its tenant/environment/type |
| `msftcsa_resourcename` | Text, 400 | Display snapshot |
| `msftcsa_responsibleobjectkey` | Text, 36 | Assigned owner's Entra object GUID |
| `msftcsa_decision` | Optional choice | Keep = `937670000`; Retire = `937670001`; NotMine = `937670002`; unset = unanswered |
| `msftcsa_comment` | Multiline text, 10,000 | Response comment |
| `msftcsa_submissionkey` | Text, 36 | Accepted submission request GUID |
| `msftcsa_submittedon` | Optional date and time | Backend-derived acceptance time |
| `msftcsa_submittedby` | Optional system-user lookup | Backend-derived respondent; removing the user clears the lookup |
| `msftcsa_campaigntitle` | Text, 200 | Safe campaign title copied onto the assignment |
| `msftcsa_campaigninstructions` | Multiline text, 20,000 | Safe maker instructions copied onto the assignment |
| `msftcsa_campaignphase` | Whole number | Campaign phase option value copied for maker display |

The Item alternate key is `(msftcsa_campaign, msftcsa_assignmentkey,
msftcsa_cycle)`. This prevents duplicate assignment cycles, but does not by itself
guarantee one current cycle. Normal Create/Update validation controls new
cycles and rejects response updates to previous cycles or closed campaigns.
Current responses are editable while their campaign is Active.
Lookup navigation properties are case-sensitive: `msftcsa_Campaign` and
`msftcsa_SubmittedBy`.

## Original query and future automation

Serialize the `QueryProvenance` contract from
[`packages/attestation-contract`](../../packages/attestation-contract/README.md)
into `msftcsa_querydefinition`. It preserves:

- The original authored definition as an exact JSON string.
- The bound executable `QueryResources` clauses as an exact JSON string.
- Initial paging options (`Top`, `Skip: 0`, `SkipToken: ""`), not a continuation.
- Readable KQL, provider identity and archive schema version.

Store `scope` separately in `msftcsa_sourcescope` and the inventory tenant in
`msftcsa_tenantkey`. Copy the archive's KQL into `msftcsa_querytext`; it is a
convenience view, not an independently editable executable source of truth.
The eventual launcher must capture the definition and clauses from the run
that produced its results, not from an editor changed afterward.

The two population paths are intentionally distinct:

| Path | Parent at creation | Population responsibility |
|---|---|---|
| `AppSnapshot` | Complete capture time/count, actual scope and selection | CoE supplies the already-observed, allowlisted item snapshots; no query rerun |
| `QueryRequest` | Original query and scope; capture time/count remain unset | A future authorized worker executes the query, verifies complete results and creates items |

Leave a new parent in **Preparing** until its expected items and required access
grants are verified. Neither population mode starts work by itself: **there is
no worker or trigger in this solution**. Request creation time is Dataverse's
`createdon`; do not invent a capture time or use zero to mean "not queried yet."
A completed query with no results is different from an unexecuted request.
The implemented backend stages and activates AppSnapshot campaigns only;
QueryRequest headers are archived without fabricated result metadata.

When automation is implemented, it must explicitly claim an eligible
`QueryRequest` in Preparing using concurrency control, not execute on every
campaign edit. Validate the archived definition/clauses with the existing query
engine, authorized tenant/scope and resource-assignment rules before execution.
Follow all pages with both the continuation token and cumulative skip offset;
partial/failed or aggregate-only results cannot establish complete assignments.
Retry the same request and assignment-cycle identities rather than duplicating
parents or children, and do not activate incomplete campaigns.

Keep the original query and assigned snapshots unchanged once activated. A later
query run may return different resources/owners; it must not silently replace
the evidence underlying existing responses. Administrative reopen is an
explicit new response cycle, not an implicit inventory rerun.

Queries can contain private literals and tenant-wide scope. Keep the parent
administrator-only and expose only safe context alongside each maker's
authorized items. Archive parsing is not execution approval, access control,
proof of inventory completeness or a server-side immutability mechanism.
Those server-side access checks live in the ordinary table pipelines.
Table business-required settings are not a replacement for API validation.
Retire is an answer only; nothing here deletes or retires resources.

## Source and packaging

The source contains definitions, not campaign/item rows, connection bindings or
destination URLs. Keep exports, configuration and real query/resource captures
outside source control. Resolve the destination's connections and permissions
privately. Do not reuse the existing Code App publish/package adapters for CMR.

Offline checks, from the repository root:

```powershell
npm --prefix packages\attestation-contract ci
npm --prefix packages\attestation-contract test
npm --prefix packages\attestation-contract run typecheck
python -m unittest discover -s scripts -p test_attestation_schema.py
pac solution pack --zipfile <private-output>\MakerAttestation.zip --folder solution\maker-attestation\src --packagetype Unmanaged
```

This packs the schema and exported backend components, not a complete end-user
attestation application or a verified managed release. Destination import,
consent and real ordinary-maker access still need verification before distribution.
CMR provisioning additionally requires an administrator-approved environment
with CLI creation enabled (`ManagedApps_AppCreationFromCLI`) and a supported
repository/artifact policy. A CMR app is not a Code App, and a canvas/SharePoint
alternative has separate hosting, permissions and licensing requirements.
