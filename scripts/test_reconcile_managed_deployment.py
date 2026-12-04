"""Guarded recovery regressions; no live auth, imports or GitHub status changes."""

import copy
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

import reconcile_managed_deployment as recovery
from managed_deployment_core import encrypt_backup
from test_release_management import package


class ReconciliationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.private_key = rsa.generate_private_key(public_exponent=65537, key_size=3072)
        cls.public_key = cls.private_key.public_key().public_bytes(
            serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo,
        )

    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        (self.root / "app").mkdir()
        self.config = {"connectionReferences": {"admin": {}}}
        (self.root / "app" / "power.config.json").write_text(json.dumps(self.config), "utf-8")
        self.sha, self.checker = "a" * 40, "b" * 40
        self.payload = {
            "schema": 1, "app": "coe", "runId": "456", "version": "1.0.0.1",
            "fingerprint": "c" * 64, "artifactName": f"managed-validation-{self.sha}-1",
        }
        self.deployment = {
            "sha": self.sha, "task": "managed-validation", "environment": "validation-coe",
            "payload": self.payload,
        }
        self.run = {
            "head_sha": self.sha, "head_branch": "dev", "event": "workflow_run",
            "status": "completed", "conclusion": "failure", "run_attempt": 1,
            "path": ".github/workflows/deploy-validation.yml", "repository": {"full_name": "owner/repo"},
        }
        self.artifact = {"name": self.payload["artifactName"], "expired": False,
                         "expires_at": "2999-01-01T00:00:00Z"}
        self.before = {
            "organization": {"organizationid": "approved"},
            "apps": {"coe": {"registration": {}, "solution": {"version": "1.0.0.0"}},
                     "other": {"registration": {}}},
        }
        self.after = copy.deepcopy(self.before)
        self.after["apps"]["coe"]["solution"]["version"] = "1.0.0.1"
        self.after["apps"]["other"]["registration"]["databasereferences"] = None
        package_bytes = package()
        self.provenance = {
            "app": "coe", "commit": self.sha, "version": "1.0.0.1",
            "fingerprint": self.payload["fingerprint"], "sha256": hashlib.sha256(package_bytes).hexdigest(),
        }
        context = {"schema": 1, "app": "coe", "commit": self.sha, "installedVersion": "1.0.0.0"}
        self.files = {
            "coe.provenance.json": json.dumps(self.provenance).encode(),
            "coe.before.encrypted.json": encrypt_backup(json.dumps(self.before).encode(), self.public_key, context),
            "coe.package.encrypted.json": encrypt_backup(
                package_bytes, self.public_key, {**context, "packageVersion": "1.0.0.1"},
            ),
            "failure-123.encrypted.json": encrypt_backup(json.dumps({
                "error": "Installed registration contract failed: Expected exactly one app DatabaseReferences element",
            }).encode(), self.public_key, {"schema": 1, "kind": "failure"}),
        }
        self.statuses = []
        self.status_state = "failure"
        self.artifacts = self.root / "private-evidence"
        for name, value in (
            ("ROOT", self.root),
            ("registry", lambda: {"coe": {"appRoot": "app", "solutionName": "PPCoECodeApp"}}),
            ("command", self.command), ("api", self.api), ("assert_ci", lambda *_: None),
        ):
            patcher = patch.object(recovery.runner, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def command(self, args, **_kwargs):
        if args[:2] == ["git", "show"]:
            return json.dumps(self.config)
        if args[:2] == ["git", "rev-parse"]:
            return self.checker
        if args[:2] == ["git", "status"]:
            return ""
        if args[:3] == ["gh", "run", "download"]:
            for name, data in self.files.items():
                (Path(args[args.index("--dir") + 1]) / name).write_bytes(data)
            return ""
        self.fail(f"Unexpected operation: {args[:3]}")

    def api(self, _repo, endpoint, payload=None):
        if endpoint == "deployments/123":
            return self.deployment
        if endpoint == "actions/runs/456":
            return self.run
        if endpoint == "actions/runs/456/artifacts?per_page=100":
            return {"artifacts": [self.artifact]}
        if endpoint == "deployments/123/statuses?per_page=1":
            return [{"state": self.status_state}]
        if endpoint == "deployments/123/statuses" and payload is not None:
            self.assertTrue((self.artifacts / "deployment-123.verified-after.encrypted.json").is_file())
            self.assertEqual((self.artifacts / "deployment-123.package.encrypted.json").read_bytes(),
                             self.files["coe.package.encrypted.json"])
            self.statuses.append(payload)
            return {}
        self.fail(f"Unexpected API operation: {endpoint}")

    def reconcile(self):
        return recovery.reconcile(
            "owner/repo", 123, 456, self.sha, object(), {}, self.private_key, self.artifacts,
        )

    def test_exact_verified_import_retains_encrypted_evidence_before_retrospective_success(self):
        with patch.object(recovery.runner, "snapshot", return_value=self.after), \
                patch.object(recovery.runner, "verify_after") as verify:
            evidence_file = self.reconcile()
        self.assertEqual(verify.call_args.args[0]["apps"]["other"]["registration"],
                         {"databasereferences": None})
        evidence, context = recovery.decrypt(evidence_file.read_bytes(), self.private_key)
        self.assertEqual(json.loads(evidence)["verifiedAfter"], self.after)
        self.assertEqual(context["originalRunId"], 456)
        self.assertEqual(context["checkerCommit"], self.checker)
        self.assertEqual(self.statuses[0]["state"], "success")
        self.assertIn("Retrospective", self.statuses[0]["description"])
        self.assertIn(context["verifiedAt"], self.statuses[0]["description"])

    def test_wrong_failed_run_expired_artifact_and_incorrect_provenance_never_change_status(self):
        mutations = (
            lambda: self.run.update(head_sha="d" * 40),
            lambda: self.artifact.update(expired=True),
            lambda: self.artifact.update(expires_at="2000-01-01T00:00:00Z"),
            lambda: self.payload.update(version="1.0.0.2"),
            lambda: self.files.update({"coe.package.encrypted.json": b"tampered"}),
        )
        for mutate in mutations:
            with self.subTest(mutation=mutate):
                original = copy.deepcopy((self.run, self.artifact, self.payload, self.files))
                mutate()
                with self.assertRaises((ValueError, KeyError)):
                    self.reconcile()
                self.assertEqual(self.statuses, [])
                self.run, self.artifact, self.payload, self.files = original
                self.deployment["payload"] = self.payload

    def test_failed_live_contracts_cannot_reconcile(self):
        with patch.object(recovery.runner, "snapshot", return_value=self.after), \
                patch.object(recovery.runner, "verify_after", side_effect=ValueError("flow drift")):
            with self.assertRaisesRegex(ValueError, "flow drift"):
                self.reconcile()
        self.assertEqual(self.statuses, [])

    def test_legacy_baseline_accepts_actual_empty_json_database_registration(self):
        self.after["apps"]["other"]["registration"]["databasereferences"] = "{}"
        with patch.object(recovery.runner, "snapshot", return_value=self.after), \
                patch.object(recovery.runner, "verify_after") as verify:
            self.reconcile()
        self.assertEqual(verify.call_args.args[0]["apps"]["other"]["registration"],
                         {"databasereferences": "{}"})
        self.assertEqual(len(self.statuses), 1)

    def test_legacy_baseline_rejects_nonempty_or_malformed_database_registration(self):
        for actual in ('{"default.cds":{}}', "null", "[]", '""', "{", {}, []):
            with self.subTest(actual=actual), \
                    patch.object(recovery.runner, "snapshot", return_value=self.after), \
                    patch.object(recovery.runner, "verify_after") as verify:
                self.after["apps"]["other"]["registration"]["databasereferences"] = actual
                with self.assertRaises(ValueError):
                    self.reconcile()
                verify.assert_not_called()
                self.assertEqual(self.statuses, [])
                self.assertFalse(self.artifacts.exists())

    def test_evidence_write_failure_or_concurrent_destination_change_cannot_reconcile(self):
        open_file = Path.open

        def fail_evidence(path, *args, **kwargs):
            if args and args[0] == "xb":
                raise OSError("private evidence unavailable")
            return open_file(path, *args, **kwargs)

        with patch.object(recovery.runner, "snapshot", return_value=self.after), \
                patch.object(recovery.runner, "verify_after"), \
                patch.object(Path, "open", fail_evidence):
            with self.assertRaises(OSError):
                self.reconcile()
        self.assertEqual(self.statuses, [])
        changed = copy.deepcopy(self.after)
        changed["apps"]["coe"]["solution"]["version"] = "1.0.0.2"
        with patch.object(recovery.runner, "snapshot", side_effect=[self.after, changed]), \
                patch.object(recovery.runner, "verify_after"):
            with self.assertRaisesRegex(ValueError, "Destination changed"):
                self.reconcile()
        self.assertEqual(self.statuses, [])


if __name__ == "__main__":
    unittest.main()
