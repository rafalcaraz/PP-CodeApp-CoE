"""Re-verify an imported deployment after the missing-DatabaseReferences checker defect."""

import argparse
import base64
import copy
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile

import managed_deployment as runner
from managed_deployment_core import encrypt_backup
from release_management import verify_managed_zip


def decrypt(encrypted, private_key):
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    envelope = json.loads(encrypted)
    if envelope["schema"] != 1 or envelope["algorithm"] != "RSA-OAEP-256+A256GCM":
        raise ValueError("Unsupported recovery envelope.")
    context = envelope["context"]
    aad = json.dumps(context, sort_keys=True, separators=(",", ":"), ensure_ascii=False,
                     allow_nan=False).encode("utf-8")
    key = private_key.decrypt(base64.b64decode(envelope["wrappedKey"], validate=True), padding.OAEP(
        mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None,
    ))
    return AESGCM(key).decrypt(base64.b64decode(envelope["nonce"], validate=True),
                              base64.b64decode(envelope["ciphertext"], validate=True), aad), context


def reconcile(repo, deployment_id, run_id, sha, client, target, private_key, artifacts):
    if (not re.fullmatch(r"[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+", repo)
            or not re.fullmatch(r"[a-f0-9]{40}", sha)
            or deployment_id <= 0 or run_id <= 0):
        raise ValueError("Invalid reconciliation identity.")
    deployment = runner.api(repo, f"deployments/{deployment_id}")
    payload = deployment["payload"]
    if isinstance(payload, str):
        payload = json.loads(payload)
    key = payload["app"]
    apps = runner.registry()
    if (key not in apps or deployment["sha"] != sha or deployment["task"] != "managed-validation"
            or deployment["environment"] != f"validation-{key}"
            or payload["schema"] != 1 or str(payload["runId"]) != str(run_id)
            or not re.fullmatch(r"[a-f0-9]{64}", payload["fingerprint"])):
        raise ValueError("Deployment provenance does not match the requested reconciliation.")
    run = runner.api(repo, f"actions/runs/{run_id}")
    if (run["head_sha"] != sha or run["head_branch"] != "dev" or run["event"] != "workflow_run"
            or run["status"] != "completed" or run["conclusion"] != "failure"
            or run["path"] != ".github/workflows/deploy-validation.yml"
            or run["repository"]["full_name"] != repo
            or payload["artifactName"] != f"managed-validation-{sha}-{run['run_attempt']}"):
        raise ValueError("Recovery evidence is not from the exact failed automatic deployment.")

    def require_failed():
        statuses = runner.api(repo, f"deployments/{deployment_id}/statuses?per_page=1")
        if not statuses or statuses[0]["state"] != "failure":
            raise ValueError("Deployment status changed; reconciliation requires a failed deployment.")

    require_failed()
    available = runner.api(repo, f"actions/runs/{run_id}/artifacts?per_page=100")
    matches = [item for item in available["artifacts"] if item["name"] == payload["artifactName"]]
    if (len(matches) != 1 or matches[0]["expired"]
            or datetime.fromisoformat(matches[0]["expires_at"].replace("Z", "+00:00"))
            <= datetime.now(timezone.utc)):
        raise ValueError("The original recovery artifact is unavailable or expired.")
    app = apps[key]
    original_config = json.loads(runner.command(
        ["git", "show", f"{sha}:{app['appRoot']}/power.config.json"], label="Original configuration",
    ))
    current_config = json.loads((runner.ROOT / app["appRoot"] / "power.config.json").read_text("utf-8"))
    if original_config != current_config:
        raise ValueError("App registration changed since the imported source; manual investigation required.")
    checker_sha = runner.command(["git", "rev-parse", "HEAD"], label="Checker revision").strip()
    if not re.fullmatch(r"[a-f0-9]{40}", checker_sha):
        raise ValueError("Checker revision is invalid.")
    runner.assert_ci(repo, checker_sha)
    if runner.command(["git", "status", "--porcelain", "--untracked-files=no"],
                      label="Clean checker checkout").strip():
        raise ValueError("Reconciliation requires a clean reviewed checker checkout.")

    with tempfile.TemporaryDirectory(prefix="managed-reconciliation-") as directory:
        temporary = Path(directory)
        runner.command(["gh", "run", "download", str(run_id), "--repo", repo,
                        "--name", payload["artifactName"], "--dir", temporary], label="Original recovery evidence")
        provenance = json.loads((temporary / f"{key}.provenance.json").read_text("utf-8"))
        for field, expected in (("app", key), ("commit", sha), ("version", payload["version"]),
                                ("fingerprint", payload["fingerprint"])):
            if provenance[field] != expected:
                raise ValueError("Package provenance differs from the original deployment.")
        encrypted_package = (temporary / f"{key}.package.encrypted.json").read_bytes()
        package, package_context = decrypt(encrypted_package, private_key)
        before_bytes, before_context = decrypt((temporary / f"{key}.before.encrypted.json").read_bytes(), private_key)
        for context in (before_context, package_context):
            if context["schema"] != 1 or context["app"] != key or context["commit"] != sha:
                raise ValueError("Encrypted recovery context differs from the original deployment.")
        before = json.loads(before_bytes)
        if (package_context["packageVersion"] != payload["version"]
                or package_context["installedVersion"] != before_context["installedVersion"]
                or before["apps"][key]["solution"]["version"] != before_context["installedVersion"]):
            raise ValueError("Encrypted package and pre-import version do not agree.")
        verify_managed_zip(package, app["solutionName"], payload["version"], "sha256:" + provenance["sha256"])
        failures = list(temporary.glob("failure-*.encrypted.json"))
        if len(failures) != 1:
            raise ValueError("Expected one authenticated failure diagnostic.")
        diagnostic, context = decrypt(failures[0].read_bytes(), private_key)
        error = json.loads(diagnostic)["error"]
        if (context != {"schema": 1, "kind": "failure"}
                or not error.startswith("Installed registration contract failed:")
                or "Expected exactly one app DatabaseReferences element" not in error):
            raise ValueError("This operation only reconciles the known post-import checker defect.")
        after = runner.snapshot(client, target)
        if before["organization"] != after["organization"]:
            raise ValueError("The live organization differs from the original pre-import evidence.")
        baseline = copy.deepcopy(before)
        for other, state in baseline["apps"].items():
            if other != key and "databasereferences" not in state["registration"]:
                actual = after["apps"][other]["registration"].get("databasereferences")
                if actual is not None and (not isinstance(actual, str) or json.loads(actual) != {}):
                    raise ValueError("Legacy baseline cannot prove unrelated database registration unchanged.")
                state["registration"]["databasereferences"] = actual
        runner.verify_after(baseline, after, key, payload["version"], temporary)
        verified_at = datetime.now(timezone.utc).isoformat()
        evidence = {
            "originalBefore": before, "verifiedAfter": after, "provenance": provenance,
            "encryptedPackageSha256": hashlib.sha256(encrypted_package).hexdigest(),
        }
        from cryptography.hazmat.primitives import serialization
        public_key = private_key.public_key().public_bytes(
            serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo,
        )
        encrypted_after = encrypt_backup(json.dumps(evidence).encode("utf-8"), public_key, {
            "schema": 1, "kind": "retrospective-verification", "deploymentId": deployment_id,
            "originalRunId": run_id, "commit": sha, "checkerCommit": checker_sha,
            "app": key, "packageVersion": payload["version"], "verifiedAt": verified_at,
        })
        artifacts.mkdir(parents=True, exist_ok=True)
        evidence_file = artifacts / f"deployment-{deployment_id}.verified-after.encrypted.json"
        for path, data in (
            (artifacts / f"deployment-{deployment_id}.package.encrypted.json", encrypted_package),
            (evidence_file, encrypted_after),
        ):
            with path.open("xb") as output:
                output.write(data)
                output.flush()
                os.fsync(output.fileno())
            if path.read_bytes() != data:
                raise ValueError("Encrypted recovery evidence did not persist correctly.")
        require_failed()
        if runner.snapshot(client, target) != after:
            raise ValueError("Destination changed during reconciliation; no status was changed.")
        runner.api(repo, f"deployments/{deployment_id}/statuses", {
            "state": "success", "auto_inactive": False,
            "log_url": f"https://github.com/{repo}/commit/{checker_sha}",
            "description": f"Retrospective installed contracts verified {verified_at}",
        })
    return evidence_file


def main():
    from azure.identity import AzureCliCredential
    from cryptography.hazmat.primitives import serialization
    from PowerPlatform.Dataverse.client import DataverseClient
    from PowerPlatform.Dataverse.core.config import OperationContext

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", required=True)
    parser.add_argument("--deployment-id", required=True, type=int)
    parser.add_argument("--run-id", required=True, type=int)
    parser.add_argument("--sha", required=True)
    parser.add_argument("--recovery-key", required=True, type=Path)
    parser.add_argument("--artifacts", required=True, type=Path)
    args = parser.parse_args()
    target = runner.target_config()
    private_key = serialization.load_pem_private_key(args.recovery_key.read_bytes(), password=None)
    with DataverseClient(
        base_url=target["url"], credential=AzureCliCredential(tenant_id=target["tenantId"]),
        context=OperationContext(user_agent_context="app=dataverse-skills/1.18.0;skill=dv-solution;agent=copilot"),
    ) as client:
        reconcile(args.repo, args.deployment_id, args.run_id, args.sha, client, target, private_key, args.artifacts)
    print("Retrospective installed contracts verified; exact deployment recovery ledger reconciled.")


if __name__ == "__main__":
    main()
