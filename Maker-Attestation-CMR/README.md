# Maker Attestation — Copilot Managed Runtime

The app uses ordinary Dataverse CRUD, the two attestation tables and native
record permissions. No custom C#, custom API, workflow or extra automation is
required. See the [table guide](../solution/maker-attestation/README.md) for
storage and the limits of app-managed lifecycle rules.

For the 2.0 attestation release, use the matching **MakerAttestation 2.0**
backend and **CoE 1.4** campaign writer. Upgrade the backend and both clients
together; the legacy custom API/C# runtime is removed. Follow the
[coordinated upgrade guidance](../solution/maker-attestation/README.md#upgrade-and-verification)
before replacing a 1.x deployment.

A separate maker-response app, not a Power Apps Code App. It uses the native
Managed Apps SDK and the **MakerAttestation** Dataverse solution in
[`solution/maker-attestation`](../solution/maker-attestation/README.md).
The solution has two custom tables: campaigns and assignment/response cycles.
See the [repository deployment guide](../deployments/README.md) for independent
backend/frontend promotion, private destination workspaces and acceptance gates.

## Deploy the maker app

For the current matching downloads and shorter update/deleted-folder paths,
use the [install/update guide](../deployments/maker-attestation.md).
The [release-set manifest](../attestation-release.json) identifies the backend,
CoE and tagged CMR source that belong together; do not pair these clients with
an older backend ZIP that lacks `msftcsa_resourcenavigation`.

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
Dataverse privileges authorize every actual operation.
Administrators can inspect campaigns, current response totals, pending
assignments, decisions, comments, timestamps, responsible identities and previous
cycles. They can explicitly reopen a review or close a campaign. Ordinary makers
do not load administrative data. Dataverse authorizes every operation; the
authority is not granted by a display name, email or a client-side role flag,
and the app never assigns a role.

My reviews supports current-page selection and explicit **select all matching**
across display pages, followed by confirmed bulk Keep, Retire or Not mine.
The **Resource type** filter defaults to **All types** and groups captured
resources into **Agents**, **Apps** (canvas, model-driven, code and other apps),
**Flows** (cloud and agent flows), and **Power Pages**. It works with search and
target-date filters in both To review and History. Changing a filter returns to
the first page and clears selection; select all matching includes only editable
reviews in the filtered scope, across display pages.
Retire means an intention, not resource deletion. The default preserves each
review's comment; replacing all selected comments requires an explicit option.
The existing Dataverse connector performs conditional native changesets of up
to 50 reviews, rather than a client-side loop of individual update requests.
Progress distinguishes verified saves, failed and unsent reviews. Retry uses
the same frozen request identities; Stop prevents later batches but cannot undo
one already in flight. A multi-batch selection is not one global transaction.

Each review shows its maker message and optional advisory target date, including
due/overdue filtering. A past date never disables an otherwise editable review.
Resource actions in My reviews and the individual review drawer open Power Apps,
Power Automate or Copilot Studio in a separate tab without recording a response.
Model-driven deep links use captured app-module and logical-name metadata; older
assignments without it explicitly browse the environment's Apps list instead.
Confirmed Managed Apps open **My Managed Apps**, not a resource-specific page.
Unknown types/subtypes show an unavailable explanation rather than a guessed link.
Portal links show the resource now, not a historical snapshot, and do not grant
resource permissions or establish whether a resource still exists.

The matching additive backend schema includes the nullable
`msftcsa_resourcenavigation` Item memo. Install that schema before using this
client version; old assignments may leave the memo empty. New captured metadata
is copied to successor cycles without rerunning inventory.

The separate admin description stays on the Campaign and is not copied into
maker assignments. CoE retains its contact handoff, per-maker linked email drafts
and separate notification-request placeholder. This app does not send email or
install flows.

### Manual maker outreach (backend 2.1.0.0)

The source version adds **Administration -> campaign -> Maker outreach**.
It requires the additive Campaign columns `msftcsa_emailtemplate` and
`msftcsa_manualoutreach`; the older 2.0.1.0 backend ZIP does not contain them.
Do not deploy this workspace against that ZIP or manually remove its upgrade
check. Publish and install a matching verified backend release before rollout.
Ordinary My reviews remains independent of this outreach-specific schema.

Administrators save one shared subject and rich-text message per campaign,
including highlighting, lists and HTTPS links. The default email starts with
**Hello,**, uses the campaign's **Maker Message**, and includes its advisory
target date and a **Review and attest** link. Administrators paste the CMR play
URL into **Attestation app link**; it is saved with the campaign template,
separately from editable message content. Generated resource lists and the
review link cannot be edited out of the draft.

- **BCC message** copies a generic message and only selected ready addresses.
  It does not disclose maker identities or resource lists in the body.
- **Individual maker** prepares that maker's current captured assignments and
  their resource links. Never paste an individual draft into a multi-maker BCC
  message.
- **Copy formatted email**, plain-text and subject/address copying prepare
  clipboard content only. Paste into your mail client and send there yourself.
  Formatted clipboard support varies by host; failures remain visible.
- After sending outside the app, explicitly mark the confirmed recipient subset
  **sent manually**. This records the latest address, time and administrator,
  not actual sending, delivery or receipt. Copying never marks anything sent.

Dataverse-reported work addresses are resolved from captured responsible makers.
Missing, disabled, noninteractive, invalid and duplicate-address cases need
separate review; no UPN fallback, reassignment or automatic role grant is used.
The latest manual-contact record survives reloads and is shared by administrators.
Changed addresses or assignment cycles need renewed review. Clearing a mistaken
mark is a correction, not an unsend action; this is not a full email history.
Both template and manual-contact state remain on the administrator-only Campaign.
They do not change maker decisions, campaign phase or CoE notification requests.

Normal Dataverse row security enforces assignment ownership; hiding rows in
React is not access control.
Keep, Retire and Not mine are recorded decisions, not resource mutations.
An explicit confirmation is required. Makers can update their current response
while the campaign is open; the app disables further responses after closure.
Reopening creates a new cycle while preserving the previous response.

Phase, current/history, snapshot and response-field restrictions are app
conventions, not server-enforced column restrictions. Direct API callers with
Item Write can edit writable fields on rows they can access. Response time and
observation provenance are app-managed metadata; Dataverse ModifiedBy/ModifiedOn
remain native audit fields. The app does not set the SubmittedBy lookup when a
maker saves and does not require additional maker Append/AppendTo privileges.

Retries reuse the same request ID and response payload after an ambiguous
failure. Refresh or reopen the app to verify persisted results.

Both apps use ordinary Dataverse creates, reads and updates. Install the matching
schema and existing user-level Item Read/Write maker role before using them.
When migrating a legacy C# installation, coordinate both frontend versions with
removal of its obsolete Custom API/assembly/steps; do not uninstall the solution
or delete its tables/data.
The same migration requirement applies to CoE's campaign create/close/reopen
actions. An old published CoE is not a compatible writer merely because campaign
reads still work; use the current matching Local Play client until CoE is
separately upgraded. Deploying this maker app does not publish CoE.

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
