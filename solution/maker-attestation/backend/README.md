# Dataverse table validation

The CoE and CMR apps use ordinary Dataverse **Create**, **Retrieve** and
**Update** requests against the two attestation tables. There is no custom
attestation operation in either app's data path.

`TableWrites.cs`, called by synchronous table steps, provides the checks that
must also apply outside the apps:

- Administrators create campaign headers, create assignments, activate complete
  populations, close campaigns and create later review cycles.
- Assignments are owned by their resolved Dataverse maker. The maker role grants
  user-level Item **Read and Write**, not create/delete/assign/share or Campaign access.
- Makers update only decision, comment and submission key on their own current
  assignments while the campaign is Active. Already-submitted answers remain
  editable until closure. The server stamps respondent and response time.
- Makers cannot change resource snapshots, ownership, campaign context, audit
  fields or current-cycle markers.
- Safe campaign title, instructions and phase are copied onto Item records.
  Original queries and scope remain on the administrator-only Campaign table.
- Reopening creates another Item cycle, preserving the previous cycle. Closed
  campaigns and previous cycles do not accept responses.

The applications filter by the actual Dataverse connection caller and compare
that identity with the independently signed-in CMR user. Filters, links and UI
role detection never grant record access. Effective organization-wide Campaign
Write is checked server-side for administrative writes.

Normal record requests are separate transactions. A failed campaign launch may
leave a Preparing campaign with some assignments; retry the same launch request
rather than inventing a new campaign. Activation checks population and maker
Read/Write access. These requests are not a cross-record transactional API.

## Migration and registration

Before upgrading an API-based installation, back up its unmanaged solution and
confirm the environment and publisher. Run the normal registration, not
`--update-assembly-only`: the migration needs new columns, maker Write privilege
and safe context backfilled onto existing items. No user is automatically given
a role or app access. Existing answers are not changed by the backfill.

The added Item columns are `msftcsa_campaigntitle` (text, 200),
`msftcsa_campaigninstructions` (multiline text, 20,000) and
`msftcsa_campaignphase` (whole number, matching Campaign phase option values).
This still uses exactly two custom tables.

```powershell
pac org who
pac solution export --name MakerAttestation --managed false `
  --path <private-directory>\before-backend.zip

& .\solution\maker-attestation\backend\build.ps1 `
  -Tools <private-directory>\tools -Output <private-directory>\build `
  -Key <private-directory>\signing.snk -Test

python .\solution\maker-attestation\backend\register.py `
  --environment <approved-url> --tenant <tenant-guid> `
  --auth-path <dataverse-plugin-scripts> `
  --assembly <private-directory>\build\MakerAttestation.Backend.dll `
  --evidence <private-directory>\registration.json
```

Keep the existing signing key for assembly upgrades. Tools, keys, destination
bindings, exports and real data belong in private artifacts, not source control.
Registration requires an approved role-permission change. Deploy the backend
before either client.

After registration, export and unpack in separate commands:

```powershell
pac solution export --name MakerAttestation --managed false --overwrite `
  --path <private-directory>\MakerAttestation.zip
pac solution unpack --zipfile <private-directory>\MakerAttestation.zip `
  --folder solution\maker-attestation\src --packagetype Unmanaged
```

Commit the platform-generated schema, roles, steps and rebuilt assembly together
with their source. Do not package the old export with the new clients.

## Verification

The build command above exercises normal response updates, repeated edits,
ownership/protected-field rejection and activation permissions, as well as the
legacy compatibility tests. These are in-memory tests, not proof of actual
Dataverse role behavior.

Destination acceptance must check ordinary row creation, complete activation,
maker read/write, response edits, closed-campaign rejection and administrative
tracking. An administrator testing their own response does not prove maker
isolation: separately test two genuinely least-privilege users before distribution.

## Legacy compatibility

Previously exported installations may still contain `msftcsa_Attestation` and
its router. Neither current app invokes it, and registration no longer creates
it. Existing components are not silently deleted during migration. The old
`verify.py` exercises that legacy protocol only; it is not acceptance evidence
for the normal-row clients.
