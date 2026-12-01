"""Regression tests for deployment authorization and destination isolation."""

import copy
import hashlib
import os
import tempfile
from pathlib import Path
import unittest
from unittest.mock import patch

import managed_deployment as runner
from test_release_management import package


class GuardTests(unittest.TestCase):
    def test_initial_recovery_downloads_only_zip_and_resolves_tag_without_public_receipt(self):
        payload = package()
        release = {"draft": False, "prerelease": False, "assets": [{
            "name": "PPCoECodeApp_v1.0.0.1_managed.zip",
            "digest": "sha256:" + hashlib.sha256(payload).hexdigest(),
        }]}
        calls = []

        def download(args, **_kwargs):
            calls.append(args)
            destination = Path(args[args.index("--dir") + 1])
            (destination / release["assets"][0]["name"]).write_bytes(payload)

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            artifacts = root / "artifacts"
            artifacts.mkdir()
            with patch.object(runner, "last_success", return_value=None), \
                    patch.object(runner, "registry", return_value={"coe": {"solutionName": "PPCoECodeApp"}}), \
                    patch.object(runner, "api", side_effect=[
                        release, {"object": {"type": "commit", "sha": "a" * 40}},
                    ]), patch.object(runner, "command", side_effect=download), \
                    patch.object(runner, "encrypt_backup", return_value=b"encrypted") as encrypt, \
                    patch.dict(os.environ, {"VALIDATION_BACKUP_PUBLIC_KEY": "test-key"}):
                runner.recovery_package("owner/repo", "coe", "1.0.0.1", root, artifacts)
            self.assertEqual((artifacts / "coe.previous-package.encrypted.json").read_bytes(), b"encrypted")
            self.assertEqual(encrypt.call_args.args[2]["commit"], "a" * 40)
            self.assertNotIn("*.provenance.json", calls[0])

    def test_exact_revision_and_push_ci_are_required(self):
        run = {"head_sha": "a" * 40, "head_branch": "dev", "event": "push",
               "conclusion": "success", "head_repository": {"full_name": "owner/repo"}}
        with patch.object(runner, "api", return_value={"workflow_runs": [run]}):
            runner.assert_ci("owner/repo", "a" * 40)
        for field, value in (("head_sha", "b" * 40), ("head_branch", "main"),
                             ("event", "pull_request"), ("conclusion", "failure"),
                             ("head_repository", {"full_name": "fork/repo"})):
            candidate = {**run, field: value}
            with self.subTest(field=field), patch.object(
                runner, "api", return_value={"workflow_runs": [candidate]},
            ), self.assertRaises(ValueError):
                runner.assert_ci("owner/repo", "a" * 40)

    def test_newer_dev_commit_cannot_be_overwritten(self):
        with patch.object(runner, "api", return_value={"object": {"sha": "b" * 40}}):
            with self.assertRaisesRegex(ValueError, "stale"):
                runner.assert_current("owner/repo", "a" * 40)

    def test_ledger_skips_failed_or_in_progress_deployments(self):
        payload = {"schema": 1, "app": "coe", "fingerprint": "a" * 64}
        responses = [
            [{"id": 3}, {"id": 2}, {"id": 1, "payload": payload}],
            [{"state": "in_progress"}], [{"state": "failure"}], [{"state": "success"}],
        ]
        with patch.object(runner, "api", side_effect=responses):
            self.assertEqual(runner.last_success("owner/repo", "coe"), payload)

    def test_failed_or_partial_upgrade_retries_only_unverified_apps(self):
        apps = {"coe": {}, "cost-controls": {}}
        with patch.object(runner, "assert_current"), patch.object(runner, "assert_ci"), \
                patch.object(runner, "registry", return_value=apps), \
                patch.object(runner, "app_fingerprint", return_value="a" * 64), \
                patch.object(runner, "last_success", side_effect=[{"fingerprint": "a" * 64}, None]):
            self.assertEqual(runner.plan("owner/repo", "b" * 40),
                             [{"app": "cost-controls", "fingerprint": "a" * 64}])

    def test_custom_connector_allows_only_destination_specific_suffix(self):
        source = "/providers/Microsoft.PowerApps/apis/shared_contoso-5fcost-5f1111111111111111"
        config = {"connectionReferences": {"custom": {
            "id": source, "xrmConnectionReferenceLogicalName": "contoso_Cost",
            "dataSources": ["contoso_cost_5f1111111111111111"],
        }}}
        settings = {"EnvironmentVariables": [], "ConnectionReferences": [{
            "LogicalName": "contoso_Cost", "ConnectionId": "existing-connection",
            "ConnectorId": source.replace("1111111111111111", "2222222222222222"),
        }]}
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            connectors = root / "managed" / "Connectors"
            connectors.mkdir(parents=True)
            (connectors / "custom.xml").write_text("<Connector/>", "utf-8")
            app = {"managedSolutionRoot": "managed"}
            with patch.object(runner, "ROOT", root):
                resolved = runner.destination_config(app, config, settings)
                self.assertEqual(config["connectionReferences"]["custom"]["id"], source)
                self.assertEqual(resolved["connectionReferences"]["custom"]["dataSources"],
                                 ["contoso_cost_5f1111111111111111"])
                invalid = copy.deepcopy(settings)
                invalid["ConnectionReferences"][0]["ConnectorId"] = source.replace("cost", "other")
                with self.assertRaises(ValueError):
                    runner.destination_config(app, config, invalid)
                (connectors / "custom.xml").unlink()
                with self.assertRaises(ValueError):
                    runner.destination_config(app, config, settings)

    def test_changed_bindings_or_unrelated_app_fail_post_import(self):
        before = {"bindings": {"one": "existing"}, "oauthIds": ["original"],
                  "apps": {"coe": {}, "cost-controls": {"registration": "unchanged"}}}
        with tempfile.TemporaryDirectory() as directory, \
                patch.object(runner, "registry", return_value={"coe": {}, "cost-controls": {}}):
            for change in (
                {"bindings": {"one": "replaced"}},
                {"oauthIds": []},
                {"apps": {"coe": {}, "cost-controls": {"registration": "replaced"}}},
            ):
                with self.subTest(change=change), self.assertRaises(ValueError):
                    runner.verify_after(before, {**before, **change}, "coe", "1.0.0.1", Path(directory))


if __name__ == "__main__":
    unittest.main()
