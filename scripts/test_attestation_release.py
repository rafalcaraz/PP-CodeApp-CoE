import copy
import hashlib
import io
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import zipfile

import attestation_release as guard


MANIFEST = {
    "schemaVersion": 1,
    "backend": {
        "solution": "MakerAttestation", "version": "2.0.1.0",
        "tag": "maker-attestation-v2.0.1.0", "asset": "MakerAttestation_v2.0.1.0_managed.zip",
    },
    "coe": {
        "solution": "PPCoECodeApp", "version": "1.4.1.0",
        "tag": "coe-v1.4.1.0", "asset": "PPCoECodeApp_v1.4.1.0_managed.zip",
    },
    "cmr": {"sourcePath": "Maker-Attestation-CMR", "sourceTag": "maker-attestation-v2.0.1.0"},
    "requiredItemColumns": ["msftcsa_resourcenavigation"],
}
OUTREACH_COLUMNS = ["msftcsa_emailtemplate", "msftcsa_manualoutreach"]
OUTREACH_MANIFEST = {**MANIFEST, "requiredCampaignColumns": OUTREACH_COLUMNS}
SHA = "a" * 40


def solution_xml(component, managed="1"):
    return (f"<ImportExportXml><SolutionManifest><UniqueName>{component['solution']}</UniqueName>"
            f"<Version>{component['version']}</Version><Managed>{managed}</Managed>"
            "</SolutionManifest></ImportExportXml>").encode()


def item_xml(columns=("msftcsa_resourcenavigation",), entity="msftcsa_AttestationItem"):
    attributes = "".join(f"<attribute><LogicalName>{column}</LogicalName></attribute>" for column in columns)
    return (f"<Entity><Name>{entity}</Name><EntityInfo><entity Name='{entity}'>"
            f"<attributes>{attributes}</attributes></entity></EntityInfo></Entity>")


def package(component=None, *, columns=("msftcsa_resourcenavigation",),
            entity="msftcsa_AttestationItem", managed="1", extra="", campaign_columns=None):
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w") as archive:
        archive.writestr("solution.xml", solution_xml(component or MANIFEST["backend"], managed))
        archive.writestr("customizations.xml",
                         f"<ImportExportXml><Entities>{item_xml(columns, entity)}"
                         f"{item_xml(campaign_columns, 'msftcsa_AttestationCampaign') if campaign_columns is not None else ''}</Entities>"
                         f"{extra}</ImportExportXml>")
    return output.getvalue()


def published(payload):
    return {
        "tag_name": MANIFEST["backend"]["tag"], "draft": False, "prerelease": False,
        "assets": [{
            "id": 123, "name": MANIFEST["backend"]["asset"],
            "digest": "sha256:" + hashlib.sha256(payload).hexdigest(),
        }],
    }


class AttestationReleaseTests(unittest.TestCase):
    def test_outreach_manifest_is_additive_but_requires_both_safe_campaign_columns_when_present(self):
        guard.validate_manifest(copy.deepcopy(MANIFEST))
        guard.validate_manifest(copy.deepcopy(OUTREACH_MANIFEST))
        for columns in (None, [], ["msftcsa_emailtemplate"], OUTREACH_COLUMNS * 2,
                        [*OUTREACH_COLUMNS, "../unsafe"], [*OUTREACH_COLUMNS, 1]):
            with self.subTest(columns=columns), self.assertRaises(ValueError):
                guard.validate_manifest({**MANIFEST, "requiredCampaignColumns": columns})

    def test_actual_backend_zip_requires_campaign_attributes_not_item_or_arbitrary_xml(self):
        payload = package(campaign_columns=OUTREACH_COLUMNS)
        guard.verify_package(payload, MANIFEST["backend"], MANIFEST["requiredItemColumns"],
                             campaign_columns=OUTREACH_COLUMNS)
        for payload in (
            package(), package(campaign_columns=[]),
            package(campaign_columns=["msftcsa_emailtemplate"]),
            package(columns=[*MANIFEST["requiredItemColumns"], *OUTREACH_COLUMNS], campaign_columns=[]),
            package(campaign_columns=[], extra=item_xml(OUTREACH_COLUMNS, "msftcsa_AttestationCampaign")),
        ):
            with self.subTest(digest=hashlib.sha256(payload).hexdigest()), self.assertRaises(ValueError):
                guard.verify_package(payload, MANIFEST["backend"], MANIFEST["requiredItemColumns"],
                                     campaign_columns=OUTREACH_COLUMNS)

    def test_outreach_source_check_reads_both_entity_definitions(self):
        def read(path):
            if path.name == "Entity.xml":
                return (item_xml(OUTREACH_COLUMNS, "msftcsa_AttestationCampaign")
                        if "msftcsa_AttestationCampaign" in path.parts else item_xml()).encode()
            return solution_xml(MANIFEST["backend" if "maker-attestation" in path.parts else "coe"])
        with patch.object(Path, "read_bytes", autospec=True, side_effect=read) as reads, \
                patch.object(Path, "is_dir", return_value=True):
            guard.source_check(OUTREACH_MANIFEST)
        self.assertEqual(len(reads.call_args_list), 5)
        with patch.object(Path, "read_bytes", autospec=True, side_effect=lambda path:
                          item_xml([], "msftcsa_AttestationCampaign").encode()
                          if "msftcsa_AttestationCampaign" in path.parts else read(path)), \
                self.assertRaisesRegex(ValueError, "Campaign is missing required columns"):
            guard.source_check(OUTREACH_MANIFEST)

    def test_outreach_checks_propagate_to_cli_and_published_asset_validation(self):
        payload = package(campaign_columns=OUTREACH_COLUMNS)
        with patch.object(guard, "load_manifest", return_value=OUTREACH_MANIFEST), \
                patch.object(Path, "read_bytes", return_value=payload), \
                patch.object(guard, "verify_package") as verify:
            guard.main(["--backend-zip", "backend.zip"])
        self.assertEqual(verify.call_args.kwargs["campaign_columns"], OUTREACH_COLUMNS)
        with patch.object(guard, "github", side_effect=[
            published(payload), {"object": {"type": "commit", "sha": SHA}},
        ]), patch.object(guard.subprocess, "run", return_value=SimpleNamespace(returncode=0, stdout=payload)), \
                patch.object(guard, "verify_package") as verify:
            guard.check_published_backend(OUTREACH_MANIFEST, "owner/repo", SHA)
        self.assertEqual(verify.call_args.args[4], OUTREACH_COLUMNS)

    def test_strict_manifest_rejects_unsafe_and_inconsistent_inputs(self):
        guard.validate_manifest(copy.deepcopy(MANIFEST))
        for path, invalid in (
            (("schemaVersion",), True), (("schemaVersion",), 2),
            (("backend", "version"), "2.0.1.0/../x"),
            (("backend", "version"), "65536.0.0.0"),
            (("backend",), []),
            (("backend", "tag"), "--help"), (("backend", "asset"), "../backend.zip"),
            (("coe", "solution"), "MakerAttestation"),
            (("coe", "version"), "1.4.0.0"),
            (("cmr", "sourcePath"), "../Maker-Attestation-CMR"),
            (("cmr", "sourceTag"), "main"),
            (("requiredItemColumns",), []),
            (("requiredItemColumns",), ["msftcsa_resourcenavigation", "../unsafe"]),
            (("requiredItemColumns",), ["msftcsa_resourcenavigation"] * 2),
        ):
            manifest = copy.deepcopy(MANIFEST)
            parent = manifest
            for key in path[:-1]:
                parent = parent[key]
            parent[path[-1]] = invalid
            with self.subTest(path=path, invalid=invalid), self.assertRaises(ValueError):
                guard.validate_manifest(manifest)
        with patch.object(Path, "read_text", return_value='{"schemaVersion":1,"schemaVersion":1}'), \
                self.assertRaisesRegex(ValueError, "Duplicate"):
            guard.load_manifest(Path("unused.json"))
        with self.assertRaises(ValueError):
            guard.validate_manifest({**MANIFEST, "destinationId": "not-allowed"})

    def test_source_checks_backend_both_coe_manifests_and_item_schema(self):
        def read(path):
            if path.name == "Entity.xml":
                return item_xml().encode()
            return solution_xml(MANIFEST["backend" if "maker-attestation" in path.parts else "coe"])

        with patch.object(Path, "read_bytes", autospec=True, side_effect=read) as reads, \
                patch.object(Path, "is_dir", return_value=True):
            guard.source_check(MANIFEST)
        self.assertEqual(len(reads.call_args_list), 4)
        for stale_path in (
            ("maker-attestation",), ("solution", "src"), ("managed", "src"),
        ):
            def stale(path):
                if all(part in path.parts for part in stale_path):
                    return read(path).replace(b"<Version>", b"<Version>9")
                return read(path)
            with self.subTest(stale_path=stale_path), \
                    patch.object(Path, "read_bytes", autospec=True, side_effect=stale), \
                    self.assertRaises(ValueError):
                guard.source_check(MANIFEST)
        with patch.object(Path, "read_bytes", autospec=True,
                          side_effect=lambda path: item_xml(()).encode() if path.name == "Entity.xml" else read(path)), \
                self.assertRaisesRegex(ValueError, "missing required columns"):
            guard.source_check(MANIFEST)

    def test_local_managed_packages_accept_matching_backend_and_coe(self):
        guard.verify_package(package(), MANIFEST["backend"], MANIFEST["requiredItemColumns"])
        guard.verify_package(package(MANIFEST["coe"]), MANIFEST["coe"])

    def test_old_backend_wrong_version_identity_or_unmanaged_package_is_rejected(self):
        for payload in (
            package({**MANIFEST["backend"], "version": "2.0.0.0"}),
            package(MANIFEST["coe"]), package(managed="0"),
        ):
            with self.subTest(payload=hashlib.sha256(payload).hexdigest()), \
                    self.assertRaisesRegex(ValueError, "identity, version or package type"):
                guard.verify_package(payload, MANIFEST["backend"], MANIFEST["requiredItemColumns"])
        with self.assertRaises(ValueError):
            guard.verify_package(package(MANIFEST["coe"]), {**MANIFEST["coe"], "version": "1.4.0.0"})

    def test_column_must_be_attribute_of_item_not_another_entity_or_random_node(self):
        for payload in (
            package(columns=()),
            package(entity="msftcsa_AttestationCampaign"),
            package(columns=(), extra=item_xml()),
            package(columns=(), extra="<LogicalName>msftcsa_resourcenavigation</LogicalName>"),
        ):
            with self.subTest(payload=hashlib.sha256(payload).hexdigest()), self.assertRaises(ValueError):
                guard.verify_package(payload, MANIFEST["backend"], MANIFEST["requiredItemColumns"])

    def test_duplicate_zip_manifests_are_rejected(self):
        payload = io.BytesIO(package())
        with zipfile.ZipFile(payload, "a") as archive:
            archive.writestr("SOLUTION.XML", solution_xml(MANIFEST["backend"]))
        with self.assertRaisesRegex(ValueError, "one bounded solution.xml"):
            guard.verify_package(payload.getvalue(), MANIFEST["backend"])

    def check_remote(self, metadata, payload, commit=SHA):
        with patch.object(guard, "github", side_effect=[
            metadata, {"object": {"type": "commit", "sha": commit}},
        ]), patch.object(guard.subprocess, "run", return_value=SimpleNamespace(
            returncode=0, stdout=payload,
        )) as download:
            guard.check_published_backend(MANIFEST, "owner/repo", SHA)
        self.assertEqual(download.call_args.args[0], [
            "gh", "api", "repos/owner/repo/releases/assets/123",
            "--header", "Accept: application/octet-stream",
        ])

    def test_published_backend_requires_digest_and_actual_current_schema(self):
        payload = package()
        self.check_remote(published(payload), payload)
        missing_column = package(columns=())
        with self.assertRaisesRegex(ValueError, "missing required columns"):
            self.check_remote(published(missing_column), missing_column)
        old = package({**MANIFEST["backend"], "version": "2.0.0.0"})
        with self.assertRaisesRegex(ValueError, "identity, version"):
            self.check_remote(published(old), old)
        with self.assertRaisesRegex(ValueError, "digest"):
            self.check_remote(published(payload), payload + b"tampered")
        for digest in (None, "sha256:invalid"):
            metadata = published(payload)
            metadata["assets"][0]["digest"] = digest
            with self.subTest(digest=digest), self.assertRaisesRegex(ValueError, "digest"):
                self.check_remote(metadata, payload)

    def test_published_backend_rejects_drafts_prereleases_and_different_commit(self):
        payload = package()
        for key in ("draft", "prerelease"):
            metadata = {**published(payload), key: True}
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.check_remote(metadata, payload)
        with self.assertRaisesRegex(ValueError, "same commit"):
            self.check_remote(published(payload), payload, commit="b" * 40)

    def test_annotated_backend_tags_are_peeled_to_commit(self):
        with patch.object(guard, "github", side_effect=[
            {"object": {"type": "tag", "sha": "b" * 40}},
            {"object": {"type": "commit", "sha": SHA}},
        ]):
            self.assertEqual(guard.tag_commit("owner/repo", MANIFEST["backend"]["tag"]), SHA)

    def test_remote_arguments_are_validated_before_github_access(self):
        for repo, commit in (("../repo", SHA), ("owner/repo", "--help"), ("owner/repo", "main")):
            with self.subTest(repo=repo, commit=commit), patch.object(guard, "github") as request, \
                    self.assertRaises(ValueError):
                guard.check_published_backend(MANIFEST, repo, commit)
            request.assert_not_called()

    def test_cli_local_packages_do_not_call_github(self):
        with patch.object(guard, "load_manifest", return_value=MANIFEST), \
                patch.object(Path, "read_bytes", side_effect=[package(), package(MANIFEST["coe"])]), \
                patch.object(guard, "github") as request:
            guard.main(["--backend-zip", "backend.zip", "--coe-zip", "coe.zip"])
        request.assert_not_called()


if __name__ == "__main__":
    unittest.main()
