# Maker Attestation — Copilot Managed Runtime

A separate maker-response app, not a Power Apps Code App. It uses the native
Managed Apps SDK and the **MakerAttestation** Dataverse solution in
[`solution/maker-attestation`](../solution/maker-attestation/README.md).
The solution has two custom tables: campaigns and assignment/response cycles.
See the [repository deployment guide](../deployments/README.md) for independent
backend/frontend promotion, private destination workspaces and acceptance gates.

## Set up

1. Import the backend solution into the target Dataverse environment.
2. Create or bind an externally built Copilot Managed Runtime app with the
   native `ms` CLI. Keep its actual `ms.config.json` local; it is ignored.
   The environment's policies must permit CLI app creation and external
   artifact deployment.
3. Add the Dataverse action source through the CLI using
   `shared_commondataserviceforapps`, action mode, the
   `msftcsa_attestationitem` table and the target environment. Generate clients;
   never hand-edit `generated/`.
4. Configure an individual delegated Dataverse connection, share the app only
   with intended makers, and assign the solution's maker role separately.
   Administrator permissions and a maker link do not provision other users.
   Each user must review and accept the app's first-use Dataverse connection
   consent before their reviews or administrative data can load.
5. Run `npm ci`, `npm run test:run`, `npm run lint`, and `npm run build`.
   Use `ms app pack` to inspect the native package and `ms app deploy` for an
   explicitly approved target. This is not a `pac code push` deployment.

Availability, licensing and tenant policy for Copilot Managed Runtime and
Dataverse must be confirmed for each tenant. This app does not promise that
Dataverse or CMR is available without an appropriate entitlement.

## Identity and responses

The app obtains the actual signed-in user from
`getUser()` in `@microsoft/managed-apps/auth`, then checks that the Dataverse connection
caller has the same Entra object ID. A missing or mismatched identity blocks
reads and submissions. Review results must also belong to that identity.
No email address, URL-supplied user ID, creator fallback or shared
administrator connection is used to choose the maker.

The same app opens **Administration** for users with the System Administrator
or Maker Attestation Administrator role, including team-inherited roles, with
**My reviews** still available. The role lookup selects the experience only;
Dataverse privileges and table validation authorize every actual operation.
Administrators can inspect campaigns, current response totals, pending
assignments, decisions, comments, timestamps, responsible identities and previous
cycles. They can explicitly reopen a review or close a campaign. Ordinary makers
do not load administrative data. Dataverse authorizes every operation; the
authority is not granted by a display name, email or a client-side role flag,
and the app never assigns a role.

Normal Dataverse row security enforces assignment ownership. The backend remains
the authorization boundary; hiding rows in React is not access control.
Keep, Retire and Not mine are recorded decisions, not resource mutations.
An explicit confirmation is required. Makers can update their current response
while the campaign is open; closing a campaign prevents further edits.
Reopening creates a new cycle while preserving the previous response.

Retries reuse the same request ID and response payload after an ambiguous
failure. Refresh or reopen the app to verify persisted results.

Both apps use ordinary Dataverse creates, reads and updates. They do not invoke
the legacy `msftcsa_Attestation` Custom API. Deploy the updated backend and
user-level Item Read/Write maker role before deploying these clients.

An optional `campaignId` launch hint narrows the view only when the host forwards
it to the app URL. It never grants access. Without a forwarded hint, the maker
can review all of their assignments and search by campaign or resource.

## CoE integration

Maker Research creates campaigns from a complete, current canonical result,
archives the executed query and scope, and explicitly identifies excluded-owner
subsets. The CoE Attestations page tracks current responses and prior cycles.
The backend must be installed in the CoE app's existing Dataverse environment;
the integration does not silently redirect to another organization.
No email or resource-changing automation is included.
