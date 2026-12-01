"""Verify ZIP-only GitHub releases and retain the newest three per app."""

import argparse
from datetime import datetime
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
import zipfile


def release_app(release, apps):
    matches = set()
    managed_apps = set()
    tag = release["tag_name"]
    for key, app in apps.items():
        if re.fullmatch(re.escape(key) + r"-v\d+(?:\.\d+){3}", tag):
            matches.add(key)
        pattern = re.escape(app["solutionName"]) + r"_v?\d+(?:[._]\d+){3}_managed\.zip"
        if any(re.fullmatch(pattern, asset["name"], re.I) for asset in release.get("assets", [])):
            matches.add(key)
            managed_apps.add(key)
    if len(matches) > 1:
        raise ValueError(f"Release {tag} contains conflicting app identities; refusing cleanup.")
    if matches and not managed_apps:
        raise ValueError(f"Release {tag} has no matching managed ZIP; refusing cleanup.")
    return next(iter(matches), None)


def retention_plan(releases, apps, app):
    if app not in apps:
        raise ValueError("Unknown release app.")
    selected = [
        release for release in releases
        if not release["draft"] and not release["prerelease"] and release_app(release, apps) == app
    ]
    selected.sort(key=lambda release: (
        datetime.fromisoformat(release["published_at"].replace("Z", "+00:00")), release["id"],
    ), reverse=True)
    return selected[:3], selected[3:]


def managed_asset(release, solution, version):
    if not re.fullmatch(r"\d+(?:\.\d+){3}", version):
        raise ValueError("Invalid managed release version.")
    expected = f"{solution}_v{version}_managed.zip"
    packages = [asset for asset in release["assets"] if asset["name"].lower().endswith(".zip")]
    if release["draft"] or release["prerelease"] or len(packages) != 1 or packages[0]["name"] != expected:
        raise ValueError("Expected one published managed ZIP matching the installed app/version.")
    if not re.fullmatch(r"sha256:[a-f0-9]{64}", packages[0].get("digest") or ""):
        raise ValueError("GitHub has no SHA-256 digest for this managed release; recovery cannot be verified.")
    return packages[0]


def verify_managed_zip(payload, solution, version, digest):
    if digest != "sha256:" + hashlib.sha256(payload).hexdigest():
        raise ValueError("Managed release ZIP does not match GitHub's asset digest.")
    with zipfile.ZipFile(io.BytesIO(payload)) as archive:
        names = [name for name in archive.namelist() if name.lower() == "solution.xml"]
        if len(names) != 1:
            raise ValueError("Managed release ZIP must contain one solution manifest.")
        manifest = ET.fromstring(archive.read(names[0])).find("./SolutionManifest")
        if manifest is None or any(
            manifest.findtext(field) != expected
            for field, expected in (("UniqueName", solution), ("Version", version), ("Managed", "1"))
        ):
            raise ValueError("Managed release ZIP has an unexpected solution identity, version or package type.")


def github(repo, endpoint, *, method="GET", payload=None):
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo):
        raise ValueError("Invalid GitHub repository.")
    args = ["gh", "api", f"repos/{repo}/{endpoint}", "--method", method]
    if payload is not None:
        args += ["--input", "-"]
    result = subprocess.run(
        args, input=json.dumps(payload) if payload is not None else None,
        capture_output=True, text=True, encoding="utf-8", timeout=120,
    )
    if result.returncode:
        raise RuntimeError(f"GitHub release request failed: {result.stderr.strip()}")
    return json.loads(result.stdout) if result.stdout.strip() else None


def list_releases(repo):
    releases = []
    for page in range(1, 101):
        batch = github(repo, f"releases?per_page=100&page={page}")
        releases.extend(batch)
        if len(batch) < 100:
            return releases
    raise ValueError("Release history exceeds the bounded pagination window.")


def release_identity(release):
    return (
        release["id"], release["tag_name"], release["published_at"],
        release["draft"], release["prerelease"],
        sorted((asset.get("id"), asset["name"], asset.get("digest"), asset.get("size"))
               for asset in release.get("assets", [])),
    )


def prune(repo, apps, app, *, protected_tag=None):
    retained, obsolete = retention_plan(list_releases(repo), apps, app)
    if protected_tag and protected_tag not in {release["tag_name"] for release in retained}:
        raise ValueError("The newly published release is not among the newest three; refusing cleanup.")
    for candidate in obsolete:
        _, current = retention_plan(list_releases(repo), apps, app)
        if not any(release_identity(candidate) == release_identity(release) for release in current):
            raise ValueError("Release history changed during cleanup; no further releases deleted.")
        # Delete only the release/assets, never its Git tag.
        github(repo, f"releases/{candidate['id']}", method="DELETE")
        print(f"Removed old {app} release: {candidate['tag_name']} (Git tag retained).")
    print(f"{app}: retaining {len(retained)} published releases, up to three per app.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", required=True)
    parser.add_argument("--tag", required=True)
    parser.add_argument("--zip", type=Path, required=True)
    args = parser.parse_args()
    repo = os.environ["GITHUB_REPOSITORY"]
    apps = json.loads((Path(__file__).resolve().parents[1] / "code-apps.json").read_text("utf-8"))
    if args.app not in apps:
        raise ValueError("Unknown release app.")
    provenance = json.loads(Path(str(args.zip) + ".provenance.json").read_text("utf-8"))
    if (provenance["app"] != args.app or provenance["solution"] != apps[args.app]["solutionName"]
            or provenance["packageType"] != "Managed" or provenance["commit"] != os.environ["GITHUB_SHA"]
            or args.tag != f"{args.app}-v{provenance['version']}"):
        raise ValueError("Internal build receipt does not match the selected release.")
    release = github(repo, f"releases/tags/{args.tag}")
    asset = managed_asset(release, provenance["solution"], provenance["version"])
    if [item["name"] for item in release["assets"]] != [args.zip.name]:
        raise ValueError("New releases must contain only the installable managed ZIP.")
    payload = args.zip.read_bytes()
    verify_managed_zip(payload, provenance["solution"], provenance["version"], asset["digest"])
    if hashlib.sha256(payload).hexdigest() != provenance["sha256"]:
        raise ValueError("Uploaded ZIP does not match its internal build receipt.")
    prune(repo, apps, args.app, protected_tag=args.tag)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, RuntimeError, zipfile.BadZipFile, ET.ParseError) as error:
        print(f"Release verification/retention failed: {error}", file=sys.stderr)
        sys.exit(1)
