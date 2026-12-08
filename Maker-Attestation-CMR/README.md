# Maker Attestation — Copilot Managed Runtime

A separate maker-response app, not a Power Apps Code App. It uses the native
Managed Apps SDK and the **MakerAttestation** Dataverse solution in
[`solution/maker-attestation`](../solution/maker-attestation/README.md).
The solution has two custom tables: campaigns and assignment/response cycles.
See the [repository deployment guide](../deployments/README.md) for independent
backend/frontend promotion, private destination workspaces and acceptance gates.

## Deploy the maker app

The CoE solution ZIP does **not** install this app or its backend.
Install **MakerAttestation first**, then deploy the CMR app separately.

### Before you start

- Install **Node.js 24.11 or newer**. The commands below use the Managed Apps CLI
  version included in this project; no global CLI install is needed.
- Have the destination's **environment ID** and an administrator account.
  The environment must allow CLI app creation and external artifact deployment.
- Cover each maker with **Power Apps Premium or a Copilot Credits spending policy
  that includes Copilot Managed Runtime**. A Microsoft 365 Copilot license alone
  does not cover runtime. See [Microsoft's licensing FAQ](https://learn.microsoft.com/en-us/copilot/managed-runtime/admin/apps/licensing-faq).

### First deployment

1. In Power Apps, select the destination environment and use **Solutions → Import**
   to install the matching **MakerAttestation managed solution**. If using CoE
   campaigns, use CoE's existing Dataverse environment so both apps see the same data.
2. Get the repository source for your release, keeping its folder layout.
   Use a separate working copy for each destination. Open PowerShell at the
   repository root:

   ```powershell
   npm --prefix packages\attestation-contract ci
   npm --prefix Maker-Attestation-CMR ci
   Set-Location Maker-Attestation-CMR
   npx ms auth login --account "<deployment-admin-UPN>"
   npx ms auth status
   ```

3. Check that the signed-in account belongs to the intended tenant. Create the
   app and connect it to that environment's attestation table:

   ```powershell
   $environmentId = "<destination-environment-ID>"
   npx ms app init --display-name "Maker Attestation" --environment-id $environmentId --repo none
   npx ms app add data-source --connector shared_commondataserviceforapps --as action `
     --dataverse-environment-id $environmentId --table msftcsa_attestationitem --use-sso
   npx ms app info
   ```

4. Confirm the app and environment shown by `app info`, then deploy and open it:

   ```powershell
   npx ms app deploy
   npx ms app play
   ```

   Deployment builds and uploads the app. To inspect the build first, use
   `npx ms app pack`. Do not use the Code App publisher or `pac code push`.

### Give makers access

Share with the intended makers, not the whole tenant:

```powershell
npx ms app share "<maker-UPN>" --access play
```

In Dataverse, also assign **Maker Attestation Maker** to those users.
For campaign administrators, use **Maker Attestation Administrator**;
existing System Administrators already have access. App sharing alone does
not grant table permissions.

Each user accepts their own Dataverse connection consent on first open.
Before a wider rollout, check with two ordinary makers that each sees only
their assignments and can save an answer. An administrator-only test is not enough.

### Updating an existing app

Back up the current deployment and upgrade the backend first. Keep that
destination's private `ms.config.json` and existing Dataverse connection;
never copy another tenant's configuration. Use the preparation/sign-in commands
above, check `npx ms app info`, then run `npx ms app deploy`.
**Do not run `app init` again**: it creates a new app.

Keep local configuration out of git. For validation and recovery details, use the
[deployment guide](../deployments/README.md).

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
