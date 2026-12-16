"""Verify the attestation release set without publishing or changing GitHub state.

Offline: --source-check [--backend-zip PATH] [--coe-zip PATH].
Prepublish: --source-check --coe-zip PATH --check-published-backend
            --repo owner/repo --commit FULL_SHA (requires gh and GH_TOKEN).
The backend may be published before CoE; CMR is a source-tagged native app,
not a Code App or a managed ZIP. No destination deployment is implied.
"""

import argparse
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
import zipfile

from release_management import github, managed_asset, verify_managed_zip


ROOT = Path(__file__).resolve().parents[1]
ITEM = "msftcsa_attestationitem"
CAMPAIGN = "msftcsa_attestationcampaign"
SOURCE_MANIFESTS = {
    "backend": ("solution/maker-attestation/src/Other/Solution.xml",),
    "coe": ("solution/src/Other/Solution.xml", "solution/managed/src/Other/Solution.xml"),
}
MAX_XML_BYTES = 32 * 1024 * 1024


def exact_keys(value, keys):
    if not isinstance(value, dict) or set(value) != set(keys):
        raise ValueError(f"Expected manifest fields: {', '.join(keys)}.")


def validate_manifest(value):
    keys = ("schemaVersion", "backend", "coe", "cmr", "requiredItemColumns")
    exact_keys(value, (*keys, "requiredCampaignColumns") if isinstance(value, dict) and "requiredCampaignColumns" in value else keys)
    if type(value["schemaVersion"]) is not int or value["schemaVersion"] != 1:
        raise ValueError("Unsupported attestation release schemaVersion.")
    for key, solution, prefix in (
        ("backend", "MakerAttestation", "maker-attestation"),
        ("coe", "PPCoECodeApp", "coe"),
    ):
        entry = value[key]
        exact_keys(entry, ("solution", "version", "tag", "asset"))
        version = entry["version"]
        if (not isinstance(version, str)
                or not re.fullmatch(r"(?:0|[1-9][0-9]{0,4})(?:\.(?:0|[1-9][0-9]{0,4})){3}", version)
                or any(int(part) > 65535 for part in version.split("."))):
            raise ValueError("Invalid attestation release version.")
        if (entry["solution"] != solution or entry["tag"] != f"{prefix}-v{version}"
                or entry["asset"] != f"{solution}_v{version}_managed.zip"):
            raise ValueError("Unexpected solution, release tag or asset name.")
    exact_keys(value["cmr"], ("sourcePath", "sourceTag"))
    if (value["cmr"]["sourcePath"] != "Maker-Attestation-CMR"
            or value["cmr"]["sourceTag"] != value["backend"]["tag"]):
        raise ValueError("CMR must use its native source path and the backend source tag.")
    columns = value["requiredItemColumns"]
    if (not isinstance(columns, list) or not columns
            or any(not isinstance(column, str)
                   or not re.fullmatch(r"msftcsa_[a-z][a-z0-9_]{0,90}", column) for column in columns)
            or len(set(columns)) != len(columns)
            or "msftcsa_resourcenavigation" not in columns):
        raise ValueError("requiredItemColumns must include msftcsa_resourcenavigation and safe unique names.")
    if "requiredCampaignColumns" in value:
        columns = value["requiredCampaignColumns"]
        if (not isinstance(columns, list)
                or any(not isinstance(column, str)
                       or not re.fullmatch(r"msftcsa_[a-z][a-z0-9_]{0,90}", column) for column in columns)
                or len(set(columns)) != len(columns)
                or not {"msftcsa_emailtemplate", "msftcsa_manualoutreach"}.issubset(columns)):
            raise ValueError("requiredCampaignColumns must include both manual outreach columns and safe unique names.")
    return value


def unique_fields(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"Duplicate manifest field: {key}.")
        result[key] = value
    return result


def load_manifest(path):
    return validate_manifest(json.loads(path.read_text("utf-8-sig"), object_pairs_hook=unique_fields))


def xml(payload):
    if len(payload) > MAX_XML_BYTES or b"<!DOCTYPE" in payload.upper() or b"<!ENTITY" in payload.upper():
        raise ValueError("Oversized or unsafe solution XML.")
    return ET.fromstring(payload)


def check_identity(root, component, managed=None):
    manifests = root.findall("./SolutionManifest")
    if len(manifests) != 1:
        raise ValueError("Expected one solution manifest.")
    expected = {"UniqueName": component["solution"], "Version": component["version"]}
    if managed is not None:
        expected["Managed"] = managed
    if any(len(manifests[0].findall(field)) != 1 or manifests[0].findtext(field) != value
           for field, value in expected.items()):
        raise ValueError("Unexpected solution identity, version or package type.")


def check_entity_columns(entities, columns, name, label):
    items = [entity for entity in entities if (entity.findtext("Name") or "").lower() == name]
    if len(items) != 1:
        raise ValueError(f"Expected exactly one Attestation {label} entity.")
    definitions = items[0].findall("./EntityInfo/entity")
    if len(definitions) != 1 or definitions[0].get("Name", "").lower() != name:
        raise ValueError(f"Unexpected Attestation {label} entity definition.")
    actual = {
        attribute.findtext("LogicalName")
        for attribute in definitions[0].findall("./attributes/attribute")
    }
    missing = set(columns) - actual
    if missing:
        raise ValueError(f"Attestation {label} is missing required columns: {', '.join(sorted(missing))}.")


def check_item_columns(entities, columns):
    check_entity_columns(entities, columns, ITEM, "Item")


def source_check(manifest, root=ROOT):
    for key, paths in SOURCE_MANIFESTS.items():
        for path in paths:
            check_identity(xml(root.joinpath(*path.split("/")).read_bytes()), manifest[key])
    item = root / "solution" / "maker-attestation" / "src" / "Entities" / "msftcsa_AttestationItem" / "Entity.xml"
    check_item_columns([xml(item.read_bytes())], manifest["requiredItemColumns"])
    if "requiredCampaignColumns" in manifest:
        campaign = item.parent.parent / "msftcsa_AttestationCampaign" / "Entity.xml"
        check_entity_columns([xml(campaign.read_bytes())], manifest["requiredCampaignColumns"], CAMPAIGN, "Campaign")
    if not (root / manifest["cmr"]["sourcePath"]).is_dir():
        raise ValueError("Native CMR source directory is missing.")


def verify_package(payload, component, columns=None, digest=None, campaign_columns=None):
    if digest is not None and digest != "sha256:" + hashlib.sha256(payload).hexdigest():
        raise ValueError("Managed release ZIP does not match GitHub's asset digest.")
    with zipfile.ZipFile(io.BytesIO(payload)) as archive:
        def read_xml(name):
            matches = [info for info in archive.infolist() if info.filename.lower() == name]
            if len(matches) != 1 or matches[0].file_size > MAX_XML_BYTES:
                raise ValueError(f"Expected one bounded {name} in managed ZIP.")
            return xml(archive.read(matches[0]))

        check_identity(read_xml("solution.xml"), component, "1")
        if columns is not None or campaign_columns is not None:
            entities = read_xml("customizations.xml").findall("./Entities/Entity")
            if columns is not None:
                check_item_columns(entities, columns)
            if campaign_columns is not None:
                check_entity_columns(entities, campaign_columns, CAMPAIGN, "Campaign")
    verify_managed_zip(
        payload, component["solution"], component["version"],
        digest or "sha256:" + hashlib.sha256(payload).hexdigest(),
    )


def tag_commit(repo, tag):
    target = github(repo, f"git/ref/tags/{tag}")["object"]
    for _ in range(10):
        sha = target.get("sha", "")
        if not isinstance(sha, str) or not re.fullmatch(r"[a-f0-9]{40}", sha):
            raise ValueError("Invalid backend tag object SHA.")
        if target.get("type") == "commit":
            return sha
        if target.get("type") != "tag":
            break
        target = github(repo, f"git/tags/{sha}")["object"]
    raise ValueError("Backend source tag does not resolve to a commit.")


def check_published_backend(manifest, repo, commit):
    if not isinstance(repo, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*/[A-Za-z0-9][A-Za-z0-9_.-]*", repo):
        raise ValueError("Invalid GitHub repository.")
    if not isinstance(commit, str) or not re.fullmatch(r"[a-f0-9]{40}", commit):
        raise ValueError("Expected a full lowercase commit SHA.")
    backend = manifest["backend"]
    release = github(repo, f"releases/tags/{backend['tag']}")
    if release["tag_name"] != backend["tag"]:
        raise ValueError("Published backend release has an unexpected source tag.")
    asset = managed_asset(release, backend["solution"], backend["version"])
    if tag_commit(repo, backend["tag"]) != commit:
        raise ValueError("Backend source tag must resolve to the same commit as the CoE release.")
    if type(asset.get("id")) is not int or asset["id"] <= 0:
        raise ValueError("Invalid GitHub asset ID.")
    result = subprocess.run(
        ["gh", "api", f"repos/{repo}/releases/assets/{asset['id']}",
         "--header", "Accept: application/octet-stream"],
        capture_output=True, timeout=120,
    )
    if result.returncode:
        raise RuntimeError("Could not download the published backend asset using gh.")
    verify_package(result.stdout, backend, manifest["requiredItemColumns"], asset["digest"],
                   manifest.get("requiredCampaignColumns"))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, default=ROOT / "attestation-release.json")
    parser.add_argument("--source-check", action="store_true")
    parser.add_argument("--backend-zip", type=Path)
    parser.add_argument("--coe-zip", type=Path)
    parser.add_argument("--check-published-backend", action="store_true")
    parser.add_argument("--repo")
    parser.add_argument("--commit")
    args = parser.parse_args(argv)
    if not any((args.source_check, args.backend_zip, args.coe_zip, args.check_published_backend)):
        parser.error("Select a source, local package or published backend check.")
    if args.check_published_backend and (not args.repo or not args.commit):
        parser.error("--check-published-backend requires --repo and --commit.")
    manifest = load_manifest(args.manifest)
    if args.source_check:
        source_check(manifest)
    for key, path in (("backend", args.backend_zip), ("coe", args.coe_zip)):
        if path:
            verify_package(path.read_bytes(), manifest[key],
                           manifest["requiredItemColumns"] if key == "backend" else None,
                           campaign_columns=manifest.get("requiredCampaignColumns") if key == "backend" else None)
    if args.check_published_backend:
        check_published_backend(manifest, args.repo, args.commit)
    print("Attestation release checks passed (no deployment or publication performed).")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, TypeError, OSError, RuntimeError,
            subprocess.TimeoutExpired, zipfile.BadZipFile, ET.ParseError) as error:
        print(f"Attestation release verification failed: {error}", file=sys.stderr)
        sys.exit(1)
