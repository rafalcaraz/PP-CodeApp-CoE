"""Regression tests for deployment authorization and destination isolation."""

import copy
import hashlib
import json
import os
import tempfile
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import managed_deployment as runner
from test_release_management import package


class InstalledRegistrationTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.app = {"appRoot": "app", "managedSolutionRoot": "managed", "solutionName": "Fixture"}
        (self.root / "app").mkdir()
        (self.root / "managed" / "CanvasApps").mkdir(parents=True)
        (self.root / "managed" / "CanvasApps" / "fixture.meta.xml").write_text("<CanvasApp/>", "utf-8")
        (self.root / "scripts").mkdir()
        (self.root / "scripts" / "verify-code-app-export.mjs").write_bytes(
            Path(__file__).with_name("verify-code-app-export.mjs").read_bytes(),
        )
        self.databases = {"default.cds": {"dataSources": {"savedconfigurations": {
            "entitySetName": "contoso_savedconfigurations", "logicalName": "contoso_savedconfiguration",
        }}}}
        references = {"admin": {
            "id": "/providers/Microsoft.PowerApps/apis/shared_powerplatformadminv2",
            "xrmConnectionReferenceLogicalName": "contoso_Admin", "dataSources": ["admin"],
        }}
        self.config = {"connectionReferences": references, "databaseReferences": self.databases}
        (self.root / "app" / "power.config.json").write_text(json.dumps(self.config), "utf-8")
        self.target = {
            "organizationId": "00000000-0000-0000-0000-000000000001",
            "environmentId": "00000000-0000-0000-0000-000000000002",
            "apps": {"coe": {
                "appId": "00000000-0000-0000-0000-000000000003",
                "settings": {"ConnectionReferences": [{
                    "LogicalName": "contoso_Admin", "ConnectionId": "existing-admin",
                    "ConnectorId": references["admin"]["id"],
                }]},
            }},
        }
        self.rows = {
            "organization": {"organizationid": self.target["organizationId"]},
            "canvasapp": {
                "canvasappid": self.target["apps"]["coe"]["appId"],
                "appopenuri": "https://apps.example.invalid/" + self.target["environmentId"],
                "connectionreferences": json.dumps(references),
                "cdsdependencies": json.dumps({"cdsdependencies": [
                    {"logicalname": "contoso_Admin", "componenttype": 10156},
                    {"logicalname": "contoso_savedconfiguration", "componenttype": 1},
                ]}),
                "databasereferences": json.dumps(self.databases),
            },
            "solution": {
                "solutionid": "00000000-0000-0000-0000-000000000004",
                "version": "1.0.0.1", "ismanaged": True,
            },
            "connectionreference": {
                "connectionid": "existing-admin", "connectorid": references["admin"]["id"],
            },
        }
        self.client = SimpleNamespace(records=SimpleNamespace(list=self.records))
        for name, value in (("ROOT", self.root), ("registry", lambda: {"coe": self.app})):
            patcher = patch.object(runner, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def records(self, entity, select, **_kwargs):
        if entity == "solutioncomponent":
            return []
        return [{field: value for field, value in self.rows[entity].items() if field in select}]

    def imported(self):
        before = runner.snapshot(self.client, self.target)
        self.rows["solution"]["version"] = "1.0.0.2"
        return before, runner.snapshot(self.client, self.target)

    def test_installed_database_metadata_reaches_the_real_export_verifier(self):
        before, after = self.imported()
        runner.verify_after(before, after, "coe", "1.0.0.2", self.root)

    def test_missing_or_changed_installed_table_registration_is_still_rejected(self):
        wrong_table = copy.deepcopy(self.databases)
        wrong_table["default.cds"]["dataSources"]["savedconfigurations"]["logicalName"] = "contoso_other"
        for databases in (None, {}, {"default.cds": {"dataSources": {}}}, wrong_table):
            with self.subTest(databases=databases):
                before, after = self.imported()
                after["apps"]["coe"]["registration"]["databasereferences"] = (
                    json.dumps(databases) if databases is not None else None
                )
                with self.assertRaisesRegex(RuntimeError, "Installed registration contract failed"):
                    runner.verify_after(before, after, "coe", "1.0.0.2", self.root)

    def test_installed_table_dependency_is_not_synthesized_from_expected_configuration(self):
        before, after = self.imported()
        after["apps"]["coe"]["registration"]["cdsdependencies"] = json.dumps({
            "cdsdependencies": [{"logicalname": "contoso_Admin", "componenttype": 10156}],
        })
        with self.assertRaisesRegex(RuntimeError, "Dataverse table dependency missing"):
            runner.verify_after(before, after, "coe", "1.0.0.2", self.root)

    def test_app_without_dataverse_allows_null_database_metadata(self):
        self.config["databaseReferences"] = {}
        (self.root / "app" / "power.config.json").write_text(json.dumps(self.config), "utf-8")
        self.rows["canvasapp"]["databasereferences"] = None
        before, after = self.imported()
        runner.verify_after(before, after, "coe", "1.0.0.2", self.root)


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
