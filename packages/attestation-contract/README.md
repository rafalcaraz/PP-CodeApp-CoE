# Attestation contract

Portable, versioned data contracts for the planned Dataverse/CMR attestation
app and independent SharePoint canvas alternative. This package has no runtime
connector, authentication or tenant dependency.

**Implementation status:** contracts only. It does not create campaigns, persist
responses, send email, provision permissions or enforce server-side finality.
Neither maker app nor the PP CoE campaign integration is implemented here.
The separate [Dataverse schema](../../solution/maker-attestation/README.md)
provides storage definitions; importing it does not install these missing
application/security behaviors.

## Contract

`parseCampaignSeed` validates and copies a version-1 campaign, including an
explicit environment scope, source capture timestamp, resource selection and
current-owner assignments. It accepts a selected subset only from a source
marked complete. The marker is provenance supplied by the administrator, not
proof that a query completed or that the caller has permission.

Resources use the same nine inventory resource types as Maker Research. Their
identity includes tenant, environment, type and resource ID. Identical duplicate
snapshots collapse; conflicting snapshots fail. Unrecognized fields, including
raw property bags, contact details and simulated-send receipts, are rejected.
Text, serialized scope and archive limits match the Dataverse storage limits;
oversize input is rejected rather than silently truncated.
Owner GUIDs are not verified directory users: the integration must separately
resolve eligible contacts and the backend must verify assignment access.

`groupCampaignRecipients` groups the validated current-owner assignments; it
never substitutes a creator or guesses a recipient from an email address.

`parseQueryProvenance` validates a versioned query archive: the original authored
definition JSON, bound `QueryResources` clause JSON, initial paging options and
readable KQL. JSON/text strings are preserved exactly, including whitespace.
The JSON must be an authored object and a nonempty array of typed clause objects;
this is an archival shape check, not another query compiler or semantic validator.
The existing query engine must independently validate any future execution.
Archive/text limits match the parent table's storage limits, including JSON
escaping in the serialized archive.

`parseCampaignSeed` optionally carries this archive with an already-complete
snapshot; file imports without an originating query remain valid.
The eventual Maker Research launcher must include the query from the completed
run, not unsaved editor state. `parseCampaignQueryRequest` instead requires a
query, explicit tenant/scope and `populationMode: "query-request"`; it rejects
resource rows, capture timestamps and completeness claims. This is an unexecuted
request for a future worker, not a populated campaign or proof automation ran.
Neither parser executes queries, creates children or starts background work.

`parseAttestationSubmission` validates Keep / Retire / Not mine, an optional-value
comment string, request/item IDs and a positive response cycle. Actor and server
timestamp fields cannot be supplied by the caller. Retire is an answer, not an
instruction to delete or modify the resource.

The backend must independently authenticate the caller, verify their current
assignment/cycle, enforce finality, deduplicate requests, and preserve accepted
history when an administrator reopens an item. Client-side parsing is not an
authorization boundary.

## Local checks

With Node.js 24.11 or later, from this directory:

```powershell
npm ci
npm test
npm run typecheck
```

Tests use synthetic data only. No cloud sign-in is needed. Destination settings,
connections, exports and real maker/resource data must remain outside source
control.
