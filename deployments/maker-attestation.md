# Maker Attestation: install and update

## Download a matching set

Use the versions in [`attestation-release.json`](../attestation-release.json),
not independently chosen "latest" files:

| Component | Matching release |
|---|---|
| Dataverse backend | [MakerAttestation 2.1.0.0](../../../releases/tag/maker-attestation-v2.1.0.0) |
| CoE campaign writer | [PPCoECodeApp 1.4.2.0](../../../releases/tag/coe-v1.4.2.0) |
| Native CMR app source | The `maker-attestation-v2.1.0.0` tag in this repository |

Import the **backend first**, then CoE, into the same environment. Bind CoE's
connection references to that destination's connections. CMR is installed
separately below; CostControls is not required.

**Already seeing a schema error mentioning `msftcsa_resourcenavigation`?**
The older backend 2.0.0.0 ZIP does not contain it. Import the matching backend
update without uninstalling the solution, then reload the published app.
If the column exists, inspect the underlying error for read permissions or a
wrong Dataverse binding. Do not remove the schema check or delete data.

**Updating for manual maker outreach?** Import backend **2.1.0.0 first**:
2.0.1.0 does not contain Campaign's `msftcsa_emailtemplate` and
`msftcsa_manualoutreach` memo columns. Then update CoE and deploy the tagged
CMR source to your **existing app ID**, following Future updates below.
In published CMR, open **Administration > campaign > Maker outreach**.
Verify the formal email starts with Hello, the Maker Message and target date;
enter your destination's CMR play URL in **Attestation app link** and save.
Reload to check the shared template persists. Copying content does not mark
an email sent; manual marks are separate administrator statements, not delivery
evidence. No mail permission, sender, new role or third table is required.

## First installation

Install Git and **Node.js 24.11+**. Use PowerShell, replace the placeholders,
and stop on any command error. Use a separate folder for each destination.

```powershell
$release = "maker-attestation-v2.1.0.0"
$admin = "<destination-admin-UPN>"
$environmentId = "<destination-environment-GUID>"
$backup = "C:\CMR-backups\validation-tenant"

git clone --branch $release --single-branch https://github.com/rafalcaraz/PP-CodeApp-CoE.git CMR-validation
Set-Location .\CMR-validation
npm --prefix .\packages\attestation-contract ci
npm --prefix .\Maker-Attestation-CMR ci
Set-Location .\Maker-Attestation-CMR

npx ms auth login --account $admin
npx ms auth status --json
```

Verify the **active account and tenant** belong to your destination. The login
account is a hint, not a guarantee; use `npx ms auth switch --account $admin`
if the wrong cached account is active, then check again.

```powershell
# NEW app only. Never run init when updating/recovering an existing app.
npx ms app init --display-name "Maker Attestation" --environment-id $environmentId --repo none
npx ms app add data-source --connector shared_commondataserviceforapps --as action --dataverse-environment-id $environmentId --table msftcsa_attestationitem --use-sso
npx ms app info --json
```

Record the new **app ID**, environment ID and tenant ID. Confirm the app and
Dataverse binding point to the intended destination before deploying:

```powershell
npx ms app deploy
npx ms app info --json
npx ms app play
```

## Save this outside the checkout

After a successful deployment, save its private destination configuration and
schema metadata. This is what makes a deleted-folder recovery possible:

```powershell
New-Item $backup -ItemType Directory -Force | Out-Null
Copy-Item .\ms.config.json "$backup\ms.config.json" -Force
Copy-Item .\.ms\schemas $backup -Recurse -Force
```

Keep the app/environment/tenant IDs, source tag and deployment receipt alongside
the backup. Retain the previous packed artifact for recovery. Never commit these
private files or use another tenant's configuration.

## Future updates, including a deleted folder

Import any required backend/CoE updates first. Choose the new approved release
tag from its release notes; keep using the **same existing CMR app**.

**Have the folder?** From that destination's repository root:

```powershell
git fetch origin --tags
git checkout --detach maker-attestation-v2.1.0.0
npm --prefix .\packages\attestation-contract ci
npm --prefix .\Maker-Attestation-CMR ci
Set-Location .\Maker-Attestation-CMR
```

Stop if Git reports local changes; preserve private configuration. This release
adds editor dependencies, so restore both lockfiles before deploying.

**Deleted the folder?** Repeat the clone/install commands above using the chosen
tag, but **do not run `app init` or repeat first-install registration**. Restore
this destination's backup from inside `Maker-Attestation-CMR`. Use the explicit
registration workaround below only for the matching refresh error:

```powershell
Copy-Item "$backup\ms.config.json" .\ms.config.json
New-Item .\.ms -ItemType Directory -Force | Out-Null
Copy-Item "$backup\schemas" .\.ms -Recurse -Force
```

For either path, set your existing IDs and compare the explicit lookup with the
local configuration:

```powershell
$appId = "<existing-app-GUID-from-its-play-URL>"
$environmentId = "<existing-environment-GUID>"
npx ms auth status --json
npx ms app info --app $appId --environment-id $environmentId --json
npx ms app info --json
```

Both results must show the **same expected app/environment**, correct tenant
and Dataverse destination. Stop on any mismatch. After retaining the prior
artifact/receipt and checking nobody deployed newer work:

```powershell
npx ms app refresh data-source
```

Stop on a refresh failure before deploying. **Reported with Managed Apps CLI
0.30.0:** refresh can process the same table twice, with one path incorrectly
using the entity-set name `msftcsa_attestationitems` as a logical table name.
That path can return a misleading 404 even when the singular table exists and
another refresh path succeeds. A partial success is not sufficient.

For **this specific plural-name 404**, first confirm the singular table exists
in the verified destination. From the existing app folder, refresh its
registration explicitly using the **singular logical name**:

```powershell
npx ms app add data-source --connector shared_commondataserviceforapps --as action --dataverse-environment-id $environmentId --table msftcsa_attestationitem --use-sso
npx ms app info --app $appId --environment-id $environmentId --json
npx ms app info --json
```

Confirm registration succeeds and both lookups still match the original app,
environment and intended Dataverse destination before continuing. This updates
the existing app's registration; **do not recreate the app or uninstall the
backend**. Stop on any remaining failure or identity mismatch. Do not treat
unrelated 404s, permissions errors or missing schema as this CLI issue.

After a successful normal refresh or the verified workaround:

```powershell
npx ms app deploy
npx ms app info --json
npx ms app play
```

Verify the published version and use the host's **Refresh** if offered.
Refresh the backup after success.

**Lost the backup too?** App/environment IDs support lookup, but the pinned CLI
cannot clone our `--repo none` apps or restore all bindings in one command.
Recover the destination configuration before deploying; do not create a
replacement app or guess connection IDs.

## Maker access

Only when deliberately granting access, run
`npx ms app share "<maker-UPN>" --access play`. Separately assign the Dataverse
**Maker Attestation Maker** role; campaign administrators use **Maker Attestation
Administrator**. Appropriate CMR licensing/spending-policy coverage and each
maker's own Dataverse consent are required.

Set CoE's maker-review destination to this app's play URL. Validate two ordinary
makers can read/save/reload their own assignments but cannot access each other's
rows or campaign administration. An administrator-only test does not establish
isolation. Deployment does not automatically share apps, grant roles, send email
or retire resources.
