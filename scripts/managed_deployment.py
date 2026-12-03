"""Guarded, source-built managed upgrades to one privately configured environment."""

import argparse
import copy
import hashlib
import io
import json
import logging
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlparse
import uuid
import xml.etree.ElementTree as ET

from managed_deployment_core import (
    app_fingerprint, encrypt_backup, next_version, stamped_versions, validate_settings,
)
from release_management import managed_asset, verify_managed_zip

ROOT = Path(__file__).resolve().parents[1]


def command(args, *, label, input_text=None, timeout=3600):
    executable = shutil.which(str(args[0]))
    if not executable:
        raise RuntimeError(f"{label}: required executable is missing.")
    result = subprocess.run(
        [executable, *map(str, args[1:])], cwd=ROOT, input=input_text,
        capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout,
    )
    if result.returncode:
        raise RuntimeError(f"{label} failed:\n{result.stdout}\n{result.stderr}")
    return result.stdout


def api(repo, endpoint, payload=None):
    args = ["gh", "api", f"repos/{repo}/{endpoint}"]
    if payload is not None:
        args += ["--method", "POST", "--input", "-"]
    return json.loads(command(
        args, label="GitHub request", input_text=json.dumps(payload) if payload is not None else None,
    ))


def assert_current(repo, sha):
    if not re.fullmatch(r"[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+", repo):
        raise ValueError("Invalid repository identity.")
    if not re.fullmatch(r"[a-f0-9]{40}", sha):
        raise ValueError("Invalid source revision.")
    if api(repo, "git/ref/heads/dev")["object"]["sha"] != sha:
        raise ValueError("Source is no longer the current dev revision; refusing a stale deployment.")
    if command(["git", "rev-parse", "HEAD"], label="Checkout verification").strip() != sha:
        raise ValueError("Checkout does not match the validated source revision.")


def assert_ci(repo, sha):
    runs = api(repo, f"actions/workflows/ppcoecodeapp-ci.yml/runs?event=push&head_sha={sha}&per_page=100")
    if not any(
        run["head_sha"] == sha and run["head_branch"] == "dev"
        and run["event"] == "push" and run["conclusion"] == "success"
        and run["head_repository"]["full_name"] == repo
        for run in runs["workflow_runs"]
    ):
        raise ValueError("This exact dev revision has not passed the required push CI workflow.")


def registry():
    return json.loads((ROOT / "code-apps.json").read_text("utf-8"))


def last_success(repo, key):
    for page in range(1, 21):
        deployments = api(
            repo, f"deployments?environment=validation-{key}&task=managed-validation&per_page=100&page={page}",
        )
        for deployment in deployments:
            statuses = api(repo, f"deployments/{deployment['id']}/statuses?per_page=1")
            if statuses and statuses[0]["state"] == "success":
                payload = deployment["payload"]
                if isinstance(payload, str):
                    payload = json.loads(payload)
                if payload.get("schema") != 1 or payload.get("app") != key:
                    raise ValueError("Deployment ledger has an unexpected schema.")
                if not re.fullmatch(r"[a-f0-9]{64}", payload.get("fingerprint", "")):
                    raise ValueError("Deployment ledger has an invalid fingerprint.")
                return payload
        if len(deployments) < 100:
            return None
    raise ValueError("Deployment ledger exceeds the bounded history window.")


def plan(repo, sha):
    assert_current(repo, sha)
    assert_ci(repo, sha)
    result = []
    for key, app in registry().items():
        fingerprint = app_fingerprint(ROOT, app)
        previous = last_success(repo, key)
        if previous is None or previous["fingerprint"] != fingerprint:
            result.append({"app": key, "fingerprint": fingerprint})
    return result


def guid(value):
    if not isinstance(value, str) or str(uuid.UUID(value)) != value.lower():
        raise ValueError("Private target contains an invalid identity.")
    return value.lower()


def destination_config(app, config, settings):
    # A custom connector's generated API suffix differs across environments.
    # Only the already-approved destination binding may replace that suffix.
    expected = copy.deepcopy(config)
    refs = {ref.get("xrmConnectionReferenceLogicalName", "").lower(): ref
            for ref in expected["connectionReferences"].values()
            if ref.get("xrmConnectionReferenceLogicalName")}
    custom = list((ROOT / app["managedSolutionRoot"] / "Connectors").glob("*.xml"))
    for binding in settings.get("ConnectionReferences", []):
        ref = refs.get(binding.get("LogicalName", "").lower())
        actual = binding.get("ConnectorId", "").lower()
        if ref and actual != ref["id"].lower():
            source = ref["id"].lower()
            if (not custom or not re.fullmatch(r".+-5f[0-9a-f]{16}", actual)
                    or not re.fullmatch(r".+-5f[0-9a-f]{16}", source)
                    or actual.rsplit("-5f", 1)[0] != source.rsplit("-5f", 1)[0]):
                raise ValueError("Private settings change the connector, not its destination suffix.")
            ref["id"] = binding["ConnectorId"]
    validate_settings(expected, settings)
    return expected


def target_config():
    target = json.loads(os.environ["VALIDATION_TARGET"])
    url = urlparse(target["url"])
    if (url.scheme != "https" or not url.hostname or url.username or url.password
            or url.port is not None or url.query or url.fragment or url.path not in ("", "/")
            or not re.fullmatch(r"[a-z0-9-]+\.crm[0-9]*\.dynamics\.com", url.hostname)):
        raise ValueError("Private target must be an HTTPS Dataverse organization URL.")
    for name in ("tenantId", "organizationId", "environmentId"):
        guid(target[name])
    if target["tenantId"].lower() != os.environ["VALIDATION_TENANT_ID"].lower():
        raise ValueError("Authentication tenant differs from the private target.")
    apps = registry()
    if set(target["apps"]) != set(apps):
        raise ValueError("Private target must specify exactly the registered applications.")
    for key, app in apps.items():
        config = json.loads((ROOT / app["appRoot"] / "power.config.json").read_text("utf-8"))
        configured = target["apps"][key]
        guid(configured["appId"])
        if (guid(config["environmentId"]) == guid(target["environmentId"])
                or guid(config["appId"]) == guid(configured["appId"])):
            raise ValueError("Managed validation must not overwrite a source-authoring application.")
        destination_config(app, config, configured["settings"])
    return target


def one(client, entity, **kwargs):
    rows = list(client.records.list(entity, top=2, **kwargs))
    if len(rows) != 1:
        raise ValueError(f"Expected exactly one {entity} record.")
    return {field: value for field, value in rows[0].items() if not field.startswith("@")}


def snapshot(client, target):
    organization = one(client, "organization", select=["organizationid"])
    if guid(str(organization["organizationid"])) != guid(target["organizationId"]):
        raise ValueError("Connected organization is not the approved managed target.")
    result = {"organization": organization, "apps": {}, "bindings": {}, "oauthIds": []}
    for key, app in registry().items():
        source = ROOT / app["managedSolutionRoot"]
        metadata = list((source / "CanvasApps").glob("*.meta.xml"))
        if len(metadata) != 1:
            raise ValueError("Expected one managed app registration.")
        name = metadata[0].name.removesuffix(".meta.xml")
        installed = one(client, "canvasapp", filter=f"name eq '{name}'",
                        select=["canvasappid", "appopenuri", "connectionreferences", "cdsdependencies",
                                "databasereferences"])
        if (guid(str(installed["canvasappid"])) != guid(target["apps"][key]["appId"])
                or target["environmentId"].lower() not in installed["appopenuri"].lower()):
            raise ValueError("Destination app registration differs from the approved identity.")
        solution = one(client, "solution", filter=f"uniquename eq '{app['solutionName']}'",
                       select=["solutionid", "version", "ismanaged"])
        if not solution["ismanaged"]:
            raise ValueError("Destination installation is not managed.")
        components = sorted(({
            "componenttype": row["componenttype"], "objectid": str(row["objectid"]),
        } for row in client.records.list(
            "solutioncomponent", filter=f"_solutionid_value eq {guid(str(solution['solutionid']))}",
            select=["componenttype", "objectid"],
        )), key=lambda row: (row["componenttype"], row["objectid"]))
        config = json.loads((ROOT / app["appRoot"] / "power.config.json").read_text("utf-8"))
        workflows = {}
        for ref in config["connectionReferences"].values():
            details = ref.get("workflowDetails")
            if details:
                identity = guid(details["workflowEntityId"])
                row = one(client, "workflow", filter=f"workflowid eq {identity}",
                          select=["workflowid", "clientdata", "statecode"])
                workflows[identity] = row
        result["apps"][key] = {"registration": installed, "solution": solution,
                               "components": components, "workflows": workflows}
        for binding in target["apps"][key]["settings"]["ConnectionReferences"]:
            logical = binding["LogicalName"]
            if not re.fullmatch(r"[A-Za-z0-9_]+", logical):
                raise ValueError("Invalid connection-reference logical name.")
            row = one(client, "connectionreference",
                      filter=f"connectionreferencelogicalname eq '{logical}'",
                      select=["connectionid", "connectorid"])
            if (row["connectionid"].lower() != binding["ConnectionId"].lower()
                    or row["connectorid"].lower() != binding["ConnectorId"].lower()):
                raise ValueError("Destination binding differs from the approved private settings.")
            result["bindings"][logical] = row
        for definition in (source / "environmentvariabledefinitions").glob("*"):
            schema = definition.name
            if not re.fullmatch(r"[A-Za-z0-9_]+", schema):
                raise ValueError("Invalid environment-variable schema.")
            row = one(client, "environmentvariabledefinition", filter=f"schemaname eq '{schema}'",
                      select=["environmentvariabledefinitionid"])
            values = list(client.records.list(
                "environmentvariablevalue",
                filter=f"_environmentvariabledefinitionid_value eq {guid(str(row['environmentvariabledefinitionid']))}",
                select=["environmentvariablevalueid"],
            ))
            result["oauthIds"].extend(str(value["environmentvariablevalueid"]) for value in values)
    result["oauthIds"].sort()
    return result


def verify_after(before, after, key, version, temporary):
    if before["bindings"] != after["bindings"] or before["oauthIds"] != after["oauthIds"]:
        raise ValueError("Existing bindings or OAuth current-value record identities changed.")
    for other in registry():
        if other != key and before["apps"][other] != after["apps"][other]:
            raise ValueError("An unrelated managed application changed during the upgrade.")
    app = registry()[key]
    current = after["apps"][key]
    if current["solution"]["version"] != version:
        raise ValueError("Imported solution version was not installed.")
    config_path = ROOT / app["appRoot"] / "power.config.json"
    config = json.loads(config_path.read_text("utf-8"))
    settings = {"EnvironmentVariables": [], "ConnectionReferences": [
        {"LogicalName": logical,
         "ConnectionId": before["bindings"][logical]["connectionid"],
         "ConnectorId": before["bindings"][logical]["connectorid"]}
        for ref in config["connectionReferences"].values()
        if (logical := ref.get("xrmConnectionReferenceLogicalName"))
    ]}
    config = destination_config(app, config, settings)
    config_path = temporary / "destination.config.json"
    config_path.write_text(json.dumps(config), "utf-8")
    xml = ET.Element("CanvasApp")
    for element, field in (("ConnectionReferences", "connectionreferences"),
                           ("CdsDependencies", "cdsdependencies"),
                           ("DatabaseReferences", "databasereferences")):
        ET.SubElement(xml, element).text = current["registration"][field]
    metadata = temporary / "registration.xml"
    ET.ElementTree(xml).write(metadata, encoding="utf-8", xml_declaration=True)
    command(["node", ROOT / "scripts" / "verify-code-app-export.mjs", "--xml", metadata,
             "--config", config_path], label="Installed registration contract")
    for reference in config["connectionReferences"].values():
        details = reference.get("workflowDetails")
        if not details:
            continue
        identity = guid(details["workflowEntityId"])
        row = current["workflows"][identity]
        connections = json.loads(row["clientdata"])["properties"]["connectionReferences"]
        actual = {alias: ref["connection"]["connectionReferenceLogicalName"]
                  for alias, ref in connections.items()
                  if ref.get("runtimeSource", "").lower() == "invoker"}
        expected = {alias: config["connectionReferences"][dependency]["xrmConnectionReferenceLogicalName"]
                    for alias, dependency in details["dependencies"].items()}
        if actual != expected or row["statecode"] != before["apps"][key]["workflows"][identity]["statecode"]:
            raise ValueError("Installed flow invoker mapping or activation state changed.")


def status(repo, deployment, state):
    api(repo, f"deployments/{deployment}/statuses", {
        "state": state, "auto_inactive": False,
        "log_url": f"https://github.com/{repo}/actions/runs/{os.environ['GITHUB_RUN_ID']}",
        "description": f"Managed validation {state}",
    })


def recovery_package(repo, key, installed, temporary, artifacts):
    previous = last_success(repo, key)
    recovery = temporary / "recovery"
    recovery.mkdir()
    if previous:
        if previous["version"] != installed:
            raise ValueError("Installed version differs from the last verified deployment.")
        command(["gh", "run", "download", str(previous["runId"]), "--repo", repo,
                 "--name", previous["artifactName"], "--dir", recovery], label="Previous recovery artifact")
        package = recovery / f"{key}.package.encrypted.json"
        envelope = json.loads(package.read_bytes())
        if (envelope["schema"] != 1 or envelope["context"]["app"] != key
                or envelope["context"]["packageVersion"] != installed):
            raise ValueError("Previous encrypted package does not match the installed version.")
        shutil.copyfile(package, artifacts / f"{key}.previous-package.encrypted.json")
    else:
        app = registry()[key]
        tag = f"{key}-v{installed}"
        release = api(repo, f"releases/tags/{tag}")
        asset = managed_asset(release, app["solutionName"], installed)
        command(["gh", "release", "download", tag, "--repo", repo,
                 "--pattern", asset["name"], "--dir", recovery],
                label="Initial managed recovery release")
        packages = list(recovery.glob("*.zip"))
        if len(packages) != 1:
            raise ValueError("Expected one managed recovery release package.")
        package = packages[0]
        verify_managed_zip(package.read_bytes(), app["solutionName"], installed, asset["digest"])
        reference = api(repo, f"git/ref/tags/{tag}")["object"]
        for _ in range(5):
            if reference["type"] == "commit":
                break
            if reference["type"] != "tag":
                raise ValueError("Recovery release tag does not reference a commit.")
            reference = api(repo, f"git/tags/{reference['sha']}")["object"]
        if reference["type"] != "commit" or not re.fullmatch(r"[a-f0-9]{40}", reference["sha"]):
            raise ValueError("Recovery release tag cannot be resolved safely.")
        (artifacts / f"{key}.previous-package.encrypted.json").write_bytes(encrypt_backup(
            package.read_bytes(), os.environ["VALIDATION_BACKUP_PUBLIC_KEY"].encode("ascii"),
            {"schema": 1, "app": key, "packageVersion": installed, "commit": reference["sha"]},
        ))


def deploy(repo, sha, artifacts):
    from azure.identity import AzureCliCredential
    from PowerPlatform.Dataverse.client import DataverseClient
    from PowerPlatform.Dataverse.core.config import OperationContext

    target = target_config()
    public_key = os.environ["VALIDATION_BACKUP_PUBLIC_KEY"].encode("ascii")
    # Validate recovery encryption before any authentication or mutation.
    encrypt_backup(b"preflight", public_key, {"schema": 1})
    client = DataverseClient(
        base_url=target["url"], credential=AzureCliCredential(tenant_id=target["tenantId"]),
        context=OperationContext(
            user_agent_context="app=dataverse-skills/1.18.0;skill=dv-solution;agent=copilot",
        ),
    )
    selected = plan(repo, sha)
    if not selected:
        print("No changed applications require deployment.")
        return
    command(["pac", "auth", "create", "--name", "github-validation", "--githubFederated",
             "--tenant", target["tenantId"], "--applicationId", os.environ["VALIDATION_CLIENT_ID"],
             "--environment", target["url"]], label="Federated PAC authentication")
    os.environ["GITHUB_SHA"] = sha
    for item in selected:
        key, fingerprint = item["app"], item["fingerprint"]
        app = registry()[key]
        before = snapshot(client, target)
        installed = before["apps"][key]["solution"]["version"]
        baseline = ET.parse(ROOT / app["managedSolutionRoot"] / "Other" / "Solution.xml").findtext(
            "./SolutionManifest/Version",
        )
        version = next_version(baseline, installed)
        context = {"schema": 1, "app": key, "commit": sha, "installedVersion": installed}
        (artifacts / f"{key}.before.encrypted.json").write_bytes(encrypt_backup(
            json.dumps(before).encode("utf-8"), public_key, context,
        ))
        deployment = api(repo, "deployments", {
            "ref": sha, "task": "managed-validation", "environment": f"validation-{key}",
            "auto_merge": False, "required_contexts": [], "production_environment": False,
            "transient_environment": False,
            "payload": {"schema": 1, "app": key, "fingerprint": fingerprint, "version": version,
                        "runId": os.environ["GITHUB_RUN_ID"],
                        "artifactName": f"managed-validation-{sha}-{os.environ['GITHUB_RUN_ATTEMPT']}"},
        })["id"]
        status(repo, deployment, "in_progress")
        try:
            with tempfile.TemporaryDirectory(prefix="managed-validation-") as directory:
                temporary = Path(directory)
                recovery_package(repo, key, installed, temporary, artifacts)
                command(["npm", "--prefix", ROOT / app["appRoot"], "ci"],
                        label=f"{key} locked dependencies")
                with stamped_versions(ROOT, app, version):
                    command(["node", ROOT / "scripts" / "pack-solution.mjs", "--app", key,
                             "--managed", "--output", temporary / "package"], label=f"{key} managed packaging")
                packages = list((temporary / "package").glob("*.zip"))
                if len(packages) != 1:
                    raise ValueError("Expected exactly one verified managed package.")
                package = packages[0]
                (artifacts / f"{key}.package.encrypted.json").write_bytes(encrypt_backup(
                    package.read_bytes(), public_key, {**context, "packageVersion": version},
                ))
                (artifacts / f"{key}.provenance.json").write_text(json.dumps({
                    "app": key, "commit": sha, "version": version, "fingerprint": fingerprint,
                    "sha256": hashlib.sha256(package.read_bytes()).hexdigest(),
                }, indent=2), "utf-8")
                settings = temporary / "settings.json"
                settings.write_text(json.dumps(target["apps"][key]["settings"]), "utf-8")
                assert_current(repo, sha)
                # Abort if a maker or another publisher changed either app while building.
                if snapshot(client, target) != before:
                    raise ValueError("Destination changed during packaging; refusing to overwrite newer work.")
                command(["pac", "solution", "import", "--path", package, "--environment", target["url"],
                         "--settings-file", settings, "--stage-and-upgrade", "--async",
                         "--max-async-wait-time", "60", "--publish-changes"], label=f"{key} managed import",
                        timeout=4200)
                after = snapshot(client, target)
                verify_after(before, after, key, version, temporary)
                (artifacts / f"{key}.after.encrypted.json").write_bytes(encrypt_backup(
                    json.dumps(after).encode("utf-8"), public_key, {**context, "installedVersion": version},
                ))
            status(repo, deployment, "success")
            print(f"{key}: managed upgrade and installed contracts verified ({version}).")
        except Exception:
            try:
                status(repo, deployment, "failure")
            except Exception as status_error:
                raise RuntimeError("Deployment failed and the GitHub failure status could not be recorded.") from status_error
            raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=["plan", "deploy"])
    parser.add_argument("--sha", required=True)
    parser.add_argument("--artifacts", type=Path)
    args = parser.parse_args()
    repo = os.environ["GITHUB_REPOSITORY"]
    if args.operation == "plan":
        selected = plan(repo, args.sha)
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
            output.write(f"changed={'true' if selected else 'false'}\n")
        print("Affected apps: " + (", ".join(item["app"] for item in selected) or "none"))
    else:
        if args.artifacts is None:
            raise ValueError("An encrypted artifact directory is required.")
        args.artifacts.mkdir(parents=True, exist_ok=True)
        deploy(repo, args.sha, args.artifacts)


if __name__ == "__main__":
    private_logs = io.StringIO()
    logging.basicConfig(stream=private_logs, level=logging.WARNING, force=True)
    try:
        main()
    except Exception as error:
        # Public repositories have public logs; tenant/CLI error detail stays encrypted.
        destination = os.environ.get("VALIDATION_DIAGNOSTICS")
        key = os.environ.get("VALIDATION_BACKUP_PUBLIC_KEY")
        if destination and key:
            path = Path(destination)
            path.mkdir(parents=True, exist_ok=True)
            (path / f"failure-{time.time_ns()}.encrypted.json").write_bytes(encrypt_backup(
                json.dumps({"error": str(error), "logs": private_logs.getvalue()}).encode("utf-8"),
                key.encode("ascii"), {"schema": 1, "kind": "failure"},
            ))
        print(f"Managed validation failed ({type(error).__name__}); inspect the per-app deployment ledger.",
              file=sys.stderr)
        if destination and key:
            print("Private diagnostic detail is in the encrypted workflow artifact.", file=sys.stderr)
        sys.exit(1)
