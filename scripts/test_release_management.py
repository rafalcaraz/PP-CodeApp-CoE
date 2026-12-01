import copy
import hashlib
import io
import unittest
from unittest.mock import patch
import zipfile

import release_management as releases


APPS = {
    "coe": {"solutionName": "PPCoECodeApp"},
    "cost-controls": {"solutionName": "CostControlsCodeApp"},
    "future-app": {"solutionName": "FutureApp"},
}


def release(identity, app="coe", tag=None, **changes):
    return {
        "id": identity, "tag_name": tag or f"{app}-v1.0.0.{identity}",
        "draft": False, "prerelease": False, "published_at": f"2026-01-{identity:02}T00:00:00Z",
        "assets": [{"name": f"{APPS[app]['solutionName']}_v1.0.0.{identity}_managed.zip"}],
        **changes,
    }


def package(solution="PPCoECodeApp", version="1.0.0.1", managed="1"):
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w") as archive:
        archive.writestr("solution.xml", f"""<ImportExportXml><SolutionManifest>
          <UniqueName>{solution}</UniqueName><Version>{version}</Version>
          <Managed>{managed}</Managed></SolutionManifest></ImportExportXml>""")
    return output.getvalue()


class ReleaseTests(unittest.TestCase):
    def test_retains_three_per_app_including_legacy_tags_and_future_apps(self):
        history = [release(number, tag=tag) for number, tag in (
            (1, "Release"), (2, "v1.0.0.2"), (3, "v1.0.0.3"), (4, "coe-v1.0.0.4"),
        )]
        history += [release(20, "cost-controls"), release(21, "future-app")]
        kept, deleted = releases.retention_plan(history, APPS, "coe")
        self.assertEqual([row["id"] for row in kept], [4, 3, 2])
        self.assertEqual([row["id"] for row in deleted], [1])
        self.assertEqual(len(releases.retention_plan(history, APPS, "cost-controls")[0]), 1)
        self.assertEqual(len(releases.retention_plan(history, APPS, "future-app")[0]), 1)

    def test_leaves_drafts_prereleases_and_unrelated_releases_untouched(self):
        history = [release(number) for number in range(1, 5)]
        history += [release(28, draft=True), release(29, prerelease=True),
                    release(30, tag="documentation", assets=[])]
        kept, deleted = releases.retention_plan(history, APPS, "coe")
        self.assertEqual([row["id"] for row in kept], [4, 3, 2])
        self.assertEqual([row["id"] for row in deleted], [1])

    def test_orders_by_publication_not_tag_or_api_order(self):
        older_version_published_later = release(4, tag="coe-v0.1.0.0")
        history = [release(1), older_version_published_later, release(3), release(2)]
        self.assertEqual(releases.retention_plan(history, APPS, "coe")[0][0]["id"], 4)

    def test_conflicting_app_identity_blocks_cleanup(self):
        mixed = release(1, tag="cost-controls-v1.0.0.1")
        with self.assertRaisesRegex(ValueError, "conflicting"):
            releases.retention_plan([mixed], APPS, "coe")

    def test_incomplete_published_app_release_blocks_cleanup(self):
        for assets in ([], [{"name": "unrelated.zip"}]):
            with self.subTest(assets=assets), self.assertRaisesRegex(ValueError, "no matching managed ZIP"):
                releases.retention_plan([release(1, assets=assets)], APPS, "coe")

    def test_pruning_deletes_only_excess_release_not_tags_or_other_apps(self):
        history = [release(number) for number in range(1, 5)] + [release(20, "cost-controls")]
        with patch.object(releases, "list_releases", return_value=history), \
                patch.object(releases, "github") as request:
            releases.prune("owner/repo", APPS, "coe", protected_tag="coe-v1.0.0.4")
        request.assert_called_once_with("owner/repo", "releases/1", method="DELETE")

    def test_concurrent_history_change_blocks_deletion(self):
        original = [release(number) for number in range(1, 5)]
        with patch.object(releases, "list_releases", side_effect=[original, original[:3]]), \
                patch.object(releases, "github") as request, self.assertRaisesRegex(ValueError, "changed"):
            releases.prune("owner/repo", APPS, "coe")
        request.assert_not_called()

    def test_asset_download_counts_do_not_falsely_block_retention(self):
        original = [release(number) for number in range(1, 5)]
        fresh = copy.deepcopy(original)
        fresh[0]["assets"][0]["download_count"] = 20
        with patch.object(releases, "list_releases", side_effect=[original, fresh]), \
                patch.object(releases, "github") as request:
            releases.prune("owner/repo", APPS, "coe")
        request.assert_called_once_with("owner/repo", "releases/1", method="DELETE")

    def test_recovery_needs_only_github_digest_and_managed_zip_not_json_assets(self):
        payload = package()
        digest = "sha256:" + hashlib.sha256(payload).hexdigest()
        metadata = release(1)
        metadata["assets"][0]["digest"] = digest
        selected = releases.managed_asset(metadata, "PPCoECodeApp", "1.0.0.1")
        releases.verify_managed_zip(payload, "PPCoECodeApp", "1.0.0.1", selected["digest"])
        self.assertEqual(len(metadata["assets"]), 1)
        for change in ({"digest": None}, {"digest": "sha256:invalid"}, {"name": "other.zip"}):
            invalid = copy.deepcopy(metadata)
            invalid["assets"][0].update(change)
            with self.subTest(change=change), self.assertRaises(ValueError):
                releases.managed_asset(invalid, "PPCoECodeApp", "1.0.0.1")

    def test_rejects_tampering_wrong_app_version_and_unmanaged_recovery(self):
        payload = package()
        digest = "sha256:" + hashlib.sha256(payload).hexdigest()
        for data, solution, version in (
            (payload + b"tampered", "PPCoECodeApp", "1.0.0.1"),
            (payload, "CostControlsCodeApp", "1.0.0.1"),
            (payload, "PPCoECodeApp", "1.0.0.2"),
        ):
            with self.subTest(solution=solution, version=version), self.assertRaises(ValueError):
                releases.verify_managed_zip(data, solution, version, digest)
        unmanaged = package(managed="0")
        with self.assertRaisesRegex(ValueError, "package type"):
            releases.verify_managed_zip(
                unmanaged, "PPCoECodeApp", "1.0.0.1",
                "sha256:" + hashlib.sha256(unmanaged).hexdigest(),
            )


if __name__ == "__main__":
    unittest.main()
