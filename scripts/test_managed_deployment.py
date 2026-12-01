"""Focused local tests: python -m unittest discover -s scripts -p test_managed_deployment.py."""

import base64
import copy
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

try:
    from .managed_deployment_core import (
        app_fingerprint, encrypt_backup, next_version, stamped_versions, validate_settings,
    )
except ImportError:
    from managed_deployment_core import (
        app_fingerprint, encrypt_backup, next_version, stamped_versions, validate_settings,
    )


APPS = {
    "coe": {"key": "coe", "appRoot": "CoE", "solutionRoot": "solution/src",
            "managedSolutionRoot": "solution/managed/src", "solutionName": "PPCoECodeApp"},
    "cost-controls": {"key": "cost-controls", "appRoot": "Cost",
                      "solutionRoot": "solution/cost/src",
                      "managedSolutionRoot": "solution/cost/managed/src",
                      "solutionName": "CostControlsCodeApp"},
}
HTTP = "/providers/Microsoft.PowerApps/apis/shared_webcontents"
ADMIN = "/providers/Microsoft.PowerApps/apis/shared_powerplatformadminv2"


class DirectoryTest(unittest.TestCase):
    def setUp(self):
        # Never use the machine-wide temporary directory or the real repository HEAD.
        self.directory = tempfile.TemporaryDirectory(
            prefix=".managed-test-", dir=Path(__file__).resolve().parent,
        )
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)

    def write(self, name, content="input"):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
        return path


class FingerprintTests(DirectoryTest):
    def git(self, *args):
        return subprocess.run(
            ["git", "-c", "user.name=Unit Test", "-c", "user.email=unit@example.invalid",
             "-c", "commit.gpgsign=false", *args],
            cwd=self.root, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        ).stdout

    def commit(self):
        self.git("add", "--all")
        self.git("commit", "--quiet", "-m", "fixture")

    def setUp(self):
        super().setUp()
        self.git("init", "--quiet")
        for path in (
            "CoE/src/main.ts", "CoE/package-lock.json", "CoE/power.config.json",
            "Cost/src/main.ts", "Cost/package.json", "packages/shared/src/main.ts",
            "scripts/pack-solution.mjs", "code-apps.json",
            "solution/src/Other/Solution.xml", "solution/managed/src/Other/Solution.xml",
            "solution/cost/src/Other/Solution.xml",
            "solution/cost/managed/src/Other/Solution.xml",
            "connectors/CostControlsCustomConnector/apiDefinition.swagger.json",
        ):
            self.write(path)
        self.commit()

    def fingerprints(self):
        return {key: app_fingerprint(self.root, app) for key, app in APPS.items()}

    def test_isolated_app_source_config_lock_and_solution_changes(self):
        for path in (
            "CoE/src/main.ts", "CoE/power.config.json", "CoE/package-lock.json",
            "solution/src/Other/Solution.xml", "solution/managed/src/Other/Solution.xml",
        ):
            with self.subTest(path=path):
                before = self.fingerprints()
                self.write(path, "changed")
                self.commit()
                after = self.fingerprints()
                self.assertNotEqual(before["coe"], after["coe"])
                self.assertEqual(before["cost-controls"], after["cost-controls"])
        before = self.fingerprints()
        self.write("Cost/src/main.ts", "cost change")
        self.commit()
        after = self.fingerprints()
        self.assertEqual(before["coe"], after["coe"])
        self.assertNotEqual(before["cost-controls"], after["cost-controls"])

    def test_shared_inputs_change_both_apps(self):
        for path in ("packages/shared/src/main.ts", "scripts/pack-solution.mjs",
                     "code-apps.json", "package-lock.json"):
            with self.subTest(path=path):
                before = self.fingerprints()
                self.write(path, "shared change")
                self.commit()
                after = self.fingerprints()
                self.assertTrue(all(before[key] != after[key] for key in APPS))

    def test_connector_changes_cost_controls_only(self):
        before = self.fingerprints()
        self.write("connectors/CostControlsCustomConnector/apiDefinition.swagger.json", "changed")
        self.commit()
        after = self.fingerprints()
        self.assertEqual(before["coe"], after["coe"])
        self.assertNotEqual(before["cost-controls"], after["cost-controls"])

    def test_docs_tests_and_untracked_or_dirty_worktree_do_not_change_fingerprint(self):
        before = self.fingerprints()
        for path in (
            "CoE/README.md", "CoE/docs/design.json", "CoE/screenshots/page.png",
            "CoE/src/view.test.tsx", "CoE/src/view.spec.ts", "CoE/tests/data.json",
            "CoE/vitest.config.ts", "CoE/playwright.config.ts", "CoE/tsconfig.test.json",
            "CoE/src/test/setup.ts", "packages/shared/__mocks__/service.ts",
            "scripts/test_managed_deployment.py", "scripts/pack-solution.test.mjs",
            "solution/README.md",
        ):
            self.write(path)
        self.commit()
        self.assertEqual(before, self.fingerprints())
        self.write("CoE/src/main.ts", "dirty")
        self.git("add", "CoE/src/main.ts")
        self.write("CoE/node_modules/untracked.js")
        self.write("CoE/src/untracked.ts")
        self.assertEqual(before, self.fingerprints())

    def test_deletion_and_rename_change_fingerprint(self):
        before = self.fingerprints()
        (self.root / "CoE/src/main.ts").unlink()
        self.commit()
        self.assertNotEqual(before["coe"], self.fingerprints()["coe"])
        before = self.fingerprints()
        self.git("mv", "Cost/src/main.ts", "Cost/src/renamed.ts")
        self.commit()
        self.assertNotEqual(before["cost-controls"], self.fingerprints()["cost-controls"])

    def test_git_failure_is_explicit_and_does_not_expose_stderr(self):
        with patch("subprocess.run", side_effect=subprocess.CalledProcessError(
            1, "git", stderr=b"private fixture deployment data",
        )):
            with self.assertRaisesRegex(RuntimeError, "^Cannot read the checked-out Git tree\\.$"):
                app_fingerprint(self.root, APPS["coe"])


class VersionTests(unittest.TestCase):
    def test_same_newer_and_repeat_deployments(self):
        self.assertEqual(next_version("1.2.3.4", "1.2.3.4"), "1.2.3.5")
        self.assertEqual(next_version("1.3.0.0", "1.2.3.4"), "1.3.0.0")
        self.assertEqual(next_version("1.2.3.4", "1.2.3.5"), "1.2.3.6")
        self.assertEqual(next_version("1.10.0.0", "1.9.0.0"), "1.10.0.0")

    def test_carry_and_overflow(self):
        for installed, expected in (
            ("1.2.3.65535", "1.2.4.0"), ("1.2.65535.65535", "1.3.0.0"),
            ("1.65535.65535.65535", "2.0.0.0"), ("0.0.0.0", "0.0.0.1"),
        ):
            with self.subTest(installed=installed):
                self.assertEqual(next_version("0.0.0.0", installed), expected)
        with self.assertRaises(ValueError):
            next_version("0.0.0.0", "65535.65535.65535.65535")

    def test_invalid_inputs(self):
        for invalid in ("1.2.3", "1.2.3.4.5", "-1.0.0.0", "1.2.x.4", "1.2.3.65536",
                        " 1.2.3.4", "1.2.3.4\n", "１.2.3.4", "", None, 1234):
            with self.subTest(invalid=invalid):
                with self.assertRaises(ValueError):
                    next_version(invalid, "1.0.0.0")
                with self.assertRaises(ValueError):
                    next_version("1.0.0.0", invalid)


class SettingsTests(unittest.TestCase):
    def setUp(self):
        self.config = {"connectionReferences": {
            "graph": {"id": HTTP, "xrmConnectionReferenceLogicalName": "ref_graph"},
            "licensing": {"id": HTTP, "xrmConnectionReferenceLogicalName": "ref_licensing"},
            "admin": {"id": ADMIN, "xrmConnectionReferenceLogicalName": "ref_admin"},
            "flow": {"id": "/providers/Microsoft.PowerApps/apis/shared_logicflows",
                     "workflowDetails": {"dependencies": {"shared_webcontents-1": "licensing"}}},
        }}
        self.settings = {"EnvironmentVariables": [], "ConnectionReferences": [
            {"LogicalName": logical, "ConnectorId": connector, "ConnectionId": connection}
            for logical, connector, connection in (
                ("ref_graph", HTTP, "fixture-graph"),
                ("ref_licensing", HTTP, "fixture-licensing"),
                ("ref_admin", ADMIN, "fixture-admin"),
            )
        ]}

    def test_valid_case_insensitive_bindings_preserve_source_and_settings(self):
        self.settings["ConnectionReferences"][0]["ConnectorId"] = HTTP.upper()
        before_config, before_settings = copy.deepcopy(self.config), copy.deepcopy(self.settings)
        validate_settings(self.config, self.settings)
        self.assertEqual(self.config, before_config)
        self.assertEqual(self.settings, before_settings)

    def test_reject_duplicate_missing_extra_or_wrong_connector(self):
        mutations = (
            lambda refs: refs.append(copy.deepcopy(refs[0])),
            lambda refs: refs.pop(),
            lambda refs: refs.append({**refs[0], "LogicalName": "ref_extra"}),
            lambda refs: refs[0].update(ConnectorId=ADMIN),
        )
        for mutate in mutations:
            with self.subTest(mutate=mutate):
                settings = copy.deepcopy(self.settings)
                mutate(settings["ConnectionReferences"])
                with self.assertRaises(ValueError):
                    validate_settings(self.config, settings)

    def test_reject_placeholders_without_echoing_binding_values(self):
        for value in ("", " ", "<private-connection>", "${PRIVATE_ID}", "PLACEHOLDER",
                      "replace-me", "your-connection", "connection-id",
                      "00000000-0000-0000-0000-000000000000", None):
            with self.subTest(value=value):
                self.settings["ConnectionReferences"][0]["ConnectionId"] = value
                with self.assertRaises(ValueError) as caught:
                    validate_settings(self.config, self.settings)
                if value and value.strip():
                    self.assertNotIn(value, str(caught.exception))

    def test_distinct_http_audiences_normalize_full_paths_and_case(self):
        refs = self.settings["ConnectionReferences"]
        refs[1]["ConnectionId"] = HTTP.upper() + "/CONNECTIONS/FIXTURE-GRAPH"
        with self.assertRaisesRegex(ValueError, "distinct"):
            validate_settings(self.config, self.settings)
        refs[1]["ConnectionId"] = HTTP + "/connections/fixture-other"
        validate_settings(self.config, self.settings)
        refs[1]["ConnectionId"] = ADMIN + "/connections/fixture-other"
        with self.assertRaises(ValueError):
            validate_settings(self.config, self.settings)

    def test_environment_values_and_workflow_overrides_are_forbidden(self):
        for value in (None, {}, "", [{"SchemaName": "OAuthSecret", "Value": "private-value"}]):
            with self.subTest(value=value):
                settings = copy.deepcopy(self.settings)
                settings["EnvironmentVariables"] = value
                with self.assertRaises(ValueError) as caught:
                    validate_settings(self.config, settings)
                self.assertNotIn("private-value", str(caught.exception))
        for key in ("workflowDetails", "dependencies", "Invoker"):
            settings = copy.deepcopy(self.settings)
            settings[key] = {"alias": "changed"}
            with self.assertRaises(ValueError):
                validate_settings(self.config, settings)
        settings = copy.deepcopy(self.settings)
        del settings["EnvironmentVariables"]
        with self.assertRaises(ValueError):
            validate_settings(self.config, settings)


class StampTests(DirectoryTest):
    def setUp(self):
        super().setUp()
        self.app = APPS["coe"]
        self.paths = [self.root / self.app[key] / "Other" / "Solution.xml"
                      for key in ("solutionRoot", "managedSolutionRoot")]
        self.originals = []
        for flag, path in enumerate(self.paths):
            path.parent.mkdir(parents=True)
            original = (
                '\ufeff<?xml version="1.0" encoding="utf-8"?>\r\n'
                '<ImportExportXml><SolutionManifest><!-- retain formatting -->\r\n'
                f' <Version> 1.2.3.4 </Version><Managed>{flag}</Managed>'
                '<Publisher><Version>9.9.9.9</Version></Publisher>'
                '</SolutionManifest></ImportExportXml>\r\n'
            ).encode("utf-8")
            path.write_bytes(original)
            self.originals.append(original)

    def test_only_direct_version_changes_and_exact_originals_restore(self):
        before_files = set(self.root.rglob("*"))
        with stamped_versions(self.root, self.app, "1.2.3.5"):
            for path, original in zip(self.paths, self.originals):
                self.assertEqual(path.read_bytes(), original.replace(b"1.2.3.4", b"1.2.3.5"))
        self.assertEqual([path.read_bytes() for path in self.paths], self.originals)
        self.assertEqual(set(self.root.rglob("*")), before_files)

    def test_packaging_exception_restores_bytes_and_flags(self):
        with self.assertRaisesRegex(RuntimeError, "pack failed"):
            with stamped_versions(self.root, self.app, "2.0.0.0"):
                raise RuntimeError("pack failed")
        self.assertEqual([path.read_bytes() for path in self.paths], self.originals)

    def test_mismatch_and_wrong_managed_flags_fail_before_writing(self):
        for old, new in ((b"1.2.3.4", b"1.2.3.6"), (b"<Managed>1", b"<Managed>0")):
            self.paths[1].write_bytes(self.originals[1].replace(old, new))
            before = [path.read_bytes() for path in self.paths]
            with self.assertRaises(ValueError):
                with stamped_versions(self.root, self.app, "2.0.0.0"):
                    self.fail("Invalid source was stamped")
            self.assertEqual([path.read_bytes() for path in self.paths], before)

    def test_partial_write_failure_restores_both_sources(self):
        write_bytes = Path.write_bytes
        failed = False

        def fail_second_once(path, data):
            nonlocal failed
            if path == self.paths[1] and not failed:
                failed = True
                raise OSError("fixture write failure")
            return write_bytes(path, data)

        with patch.object(Path, "write_bytes", fail_second_once):
            with self.assertRaises(OSError):
                with stamped_versions(self.root, self.app, "2.0.0.0"):
                    self.fail("Partial write should fail")
        self.assertEqual([path.read_bytes() for path in self.paths], self.originals)

    def test_utf16_originals_are_preserved(self):
        for path in self.paths:
            text = path.read_bytes().decode("utf-8-sig").replace('encoding="utf-8"', 'encoding="utf-16"')
            path.write_bytes(text.encode("utf-16"))
        originals = [path.read_bytes() for path in self.paths]
        with stamped_versions(self.root, self.app, "3.0.0.0"):
            self.assertIn("3.0.0.0", self.paths[0].read_bytes().decode("utf-16"))
        self.assertEqual([path.read_bytes() for path in self.paths], originals)

    def test_invalid_or_duplicate_manifest_version_is_not_written(self):
        for data in (
            b"<invalid",
            self.originals[0].replace(b"</Version><Managed>", b"</Version><Version>1.0.0.0</Version><Managed>", 1),
            self.originals[0].replace(b"1.2.3.4", b"1.2.bad.4"),
        ):
            self.paths[0].write_bytes(data)
            with self.assertRaises(ValueError):
                with stamped_versions(self.root, self.app, "2.0.0.0"):
                    self.fail("Invalid XML was stamped")
            self.assertEqual(self.paths[0].read_bytes(), data)
            self.assertEqual(self.paths[1].read_bytes(), self.originals[1])


class EncryptionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric import rsa

        cls.private_key = rsa.generate_private_key(public_exponent=65537, key_size=3072)
        cls.public_pem = cls.private_key.public_key().public_bytes(
            serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo,
        )

    def decrypt(self, envelope):
        from cryptography.hazmat.primitives import hashes
        from cryptography.hazmat.primitives.asymmetric import padding
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM

        key = self.private_key.decrypt(
            base64.b64decode(envelope["wrappedKey"]),
            padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None),
        )
        self.assertEqual(len(key), 32)
        aad = json.dumps(envelope["context"], sort_keys=True, separators=(",", ":"),
                         ensure_ascii=False, allow_nan=False).encode("utf-8")
        return AESGCM(key).decrypt(base64.b64decode(envelope["nonce"]),
                                  base64.b64decode(envelope["ciphertext"]), aad)

    def test_roundtrip_randomization_and_no_plaintext(self):
        payload = b"private fixture backup contents\x00\xff"
        context = {"solution": "fixture", "run": 42, "nested": {"z": "\u00e9", "a": True}}
        result = encrypt_backup(payload, self.public_pem, context)
        envelope = json.loads(result)
        self.assertEqual(envelope["schema"], 1)
        self.assertEqual(envelope["algorithm"], "RSA-OAEP-256+A256GCM")
        self.assertEqual(len(base64.b64decode(envelope["nonce"])), 12)
        self.assertEqual(envelope["context"], context)
        self.assertNotIn(payload, result)
        self.assertEqual(self.decrypt(envelope), payload)
        self.assertNotEqual(result, encrypt_backup(payload, self.public_pem, context))

    def test_context_and_ciphertext_tampering_fail(self):
        from cryptography.exceptions import InvalidTag

        envelope = json.loads(encrypt_backup(b"backup", self.public_pem, {"run": 1}))
        changed_context = copy.deepcopy(envelope)
        changed_context["context"]["run"] = 2
        with self.assertRaises(InvalidTag):
            self.decrypt(changed_context)
        ciphertext = bytearray(base64.b64decode(envelope["ciphertext"]))
        ciphertext[0] ^= 1
        envelope["ciphertext"] = base64.b64encode(ciphertext).decode("ascii")
        with self.assertRaises(InvalidTag):
            self.decrypt(envelope)

    def test_rejects_small_rsa_non_rsa_private_and_invalid_keys(self):
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric import ec, rsa

        keys = (
            rsa.generate_private_key(public_exponent=65537, key_size=2048).public_key(),
            ec.generate_private_key(ec.SECP256R1()).public_key(),
        )
        invalid = [key.public_bytes(serialization.Encoding.PEM,
                                   serialization.PublicFormat.SubjectPublicKeyInfo) for key in keys]
        invalid.extend((b"invalid private fixture", self.private_key.private_bytes(
            serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )))
        for key in invalid:
            with self.subTest(key_type="invalid"):
                with self.assertRaises(ValueError) as caught:
                    encrypt_backup(b"backup", key, {})
                self.assertNotIn("private fixture", str(caught.exception))

    def test_rejects_invalid_context_and_accepts_empty_backup(self):
        for context in ([], {"bad": float("nan")}, {"bad": object()}):
            with self.subTest(context_type=type(context).__name__):
                with self.assertRaises(ValueError):
                    encrypt_backup(b"backup", self.public_pem, context)
        self.assertEqual(self.decrypt(json.loads(encrypt_backup(b"", self.public_pem, {}))), b"")


if __name__ == "__main__":
    unittest.main()
