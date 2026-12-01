"""Local safety helpers for managed validation; no cloud or SDK operations."""

from contextlib import contextmanager
import base64
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
from xml.parsers import expat


__all__ = [
    "app_fingerprint", "next_version", "validate_settings",
    "stamped_versions", "encrypt_backup",
]


def _build_input(path: str) -> bool:
    parts = PurePosixPath(path.lower()).parts
    name = parts[-1]
    excluded = {
        "docs", "screenshots", "test", "tests", "__tests__", "__mocks__",
        "fixtures", "__fixtures__", "e2e", "coverage", "test-results",
        "playwright-report", "node_modules", "dist",
    }
    return not (
        excluded.intersection(parts[:-1])
        or name.endswith((".md", ".mdx", ".rst", ".snap"))
        or re.search(r"(?:^|[._-])(?:test|tests|spec|mock|mocks)(?:[._-]|$)", name)
        or name.startswith(("vitest.", "playwright.", "jest.", "testing."))
        or name in {"setuptests.ts", "setuptests.tsx", "testsetup.ts"}
        or name.startswith(("capture-fixtures.", "capture-screenshots."))
    )


def app_fingerprint(root: Path, app: dict) -> str:
    """SHA-256 of relevant HEAD tree entries, ignoring index/worktree changes."""
    roots = [
        str(app[key]).replace("\\", "/").strip("/") + "/"
        for key in ("appRoot", "solutionRoot", "managedSolutionRoot")
    ]
    roots.extend(("packages/", "scripts/"))
    if app.get("key") == "cost-controls" or app.get("solutionName") == "CostControlsCodeApp":
        roots.append("connectors/CostControlsCustomConnector/")
    try:
        tree = subprocess.run(
            ["git", "ls-tree", "-r", "-z", "--full-tree", "HEAD"],
            cwd=root, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        ).stdout
    except (OSError, subprocess.CalledProcessError):
        raise RuntimeError("Cannot read the checked-out Git tree.") from None
    entries = []
    for entry in tree.split(b"\0"):
        if not entry:
            continue
        metadata, raw_path = entry.split(b"\t", 1)
        path = raw_path.decode("utf-8", errors="surrogateescape")
        if _build_input(path) and (
            path == "code-apps.json"
            or path in {"package.json", "package-lock.json", "npm-shrinkwrap.json",
                        ".npmrc", ".nvmrc", ".node-version"}
            or any(path.startswith(prefix) for prefix in roots)
        ):
            entries.append(raw_path + b"\0" + metadata + b"\0")
    # Paths as well as object IDs make additions, renames and deletions visible.
    return hashlib.sha256(b"".join(sorted(entries))).hexdigest()


def _version(value: str) -> tuple[int, ...]:
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]+(?:\.[0-9]+){3}", value):
        raise ValueError("Version must contain four numeric components.")
    components = tuple(int(part) for part in value.split("."))
    if any(part > 65535 for part in components):
        raise ValueError("Version components must be in the range 0..65535.")
    return components


def next_version(baseline: str, installed: str) -> str:
    """Use a newer baseline, otherwise increment the installed version with carry."""
    tracked, current = _version(baseline), _version(installed)
    if tracked > current:
        return ".".join(map(str, tracked))
    result = list(current)
    for index in range(3, -1, -1):
        if result[index] < 65535:
            result[index] += 1
            return ".".join(map(str, result))
        result[index] = 0
    raise ValueError("Installed version cannot be incremented.")


def _text(value) -> str:
    if (
        not isinstance(value, str) or not value.strip() or value != value.strip()
        or re.search(r"[<>{}$\s]", value)
        or re.search(r"(?:placeholder|replace[-_ ]?me|your[-_]|change[-_]?me)", value, re.I)
        or value.lower() in {"todo", "tbd", "none", "null", "connection-id", "connection-name"}
        or re.fullmatch(r"0{8}-0{4}-0{4}-0{4}-0{12}", value)
    ):
        raise ValueError("Settings contain a blank, placeholder or invalid binding.")
    return value


def _connector(value) -> str:
    identity = _text(value).lower()
    if not re.fullmatch(r"/providers/microsoft\.powerapps/apis/[a-z0-9_.-]+", identity):
        raise ValueError("Settings contain an invalid connector identity.")
    return identity


def validate_settings(config: dict, settings: dict) -> None:
    """Validate PAC import bindings without mutating source wiring or OAuth values."""
    if (
        not isinstance(settings, dict)
        or set(settings) != {"ConnectionReferences", "EnvironmentVariables"}
        or settings["EnvironmentVariables"] != []
        or not isinstance(settings["ConnectionReferences"], list)
    ):
        raise ValueError("Settings require connection bindings and empty EnvironmentVariables.")
    if not isinstance(config, dict) or not isinstance(config.get("connectionReferences"), dict):
        raise ValueError("Source connection references are invalid.")
    expected = {}
    for reference in config["connectionReferences"].values():
        if not isinstance(reference, dict):
            raise ValueError("Source connection references are invalid.")
        if "xrmConnectionReferenceLogicalName" not in reference:
            continue  # Workflow entries retain their original invoker aliases.
        logical = _text(reference["xrmConnectionReferenceLogicalName"]).lower()
        if logical in expected:
            raise ValueError("Source connection references are ambiguous.")
        expected[logical] = _connector(reference.get("id"))
    seen, http = set(), set()
    for binding in settings["ConnectionReferences"]:
        if not isinstance(binding, dict) or set(binding) != {"LogicalName", "ConnectionId", "ConnectorId"}:
            raise ValueError("Settings contain an invalid connection binding.")
        logical = _text(binding["LogicalName"]).lower()
        if logical in seen or logical not in expected:
            raise ValueError("Settings contain duplicate or unexpected connection bindings.")
        seen.add(logical)
        connector = _connector(binding["ConnectorId"])
        if connector != expected[logical]:
            raise ValueError("Settings contain a wrong-connector binding.")
        connection = _text(binding["ConnectionId"]).lower()
        if connection.startswith("/"):
            prefix = connector + "/connections/"
            if not connection.startswith(prefix):
                raise ValueError("Connection path does not match its connector.")
            connection = connection[len(prefix):]
        _text(connection)
        if not re.fullmatch(r"[a-z0-9][a-z0-9_.-]*", connection):
            raise ValueError("Settings contain an invalid connection identity.")
        if connector.endswith("/shared_webcontents"):
            if connection in http:
                raise ValueError("HTTP audiences require distinct connection bindings.")
            http.add(connection)
    if seen != set(expected):
        raise ValueError("Settings are missing required connection bindings.")


def _manifest_stamp(original: bytes, version: str, managed: str) -> tuple[str, bytes]:
    """Locate only direct manifest fields; retain all other XML bytes verbatim."""
    parser = expat.ParserCreate(namespace_separator="|")
    stack, fields = [], {}
    manifests = 0

    def start(name, _attributes):
        nonlocal manifests
        stack.append(name.rsplit("|", 1)[-1])
        if len(stack) == 2 and stack[-1] == "SolutionManifest":
            manifests += 1
        if len(stack) == 3 and stack[-2] == "SolutionManifest" and stack[-1] in {"Version", "Managed"}:
            if stack[-1] in fields:
                raise ValueError("Solution manifest fields are ambiguous.")
            fields[stack[-1]] = [parser.CurrentByteIndex, None]

    def end(_name):
        if len(stack) == 3 and stack[-2] == "SolutionManifest" and stack[-1] in fields:
            fields[stack[-1]][1] = parser.CurrentByteIndex
        stack.pop()

    parser.StartElementHandler, parser.EndElementHandler = start, end
    parser.StartDoctypeDeclHandler = lambda *_: (_ for _ in ()).throw(
        ValueError("Solution manifests must not contain a DTD.")
    )
    try:
        parser.Parse(original, True)
    except expat.ExpatError:
        raise ValueError("Solution manifest XML is invalid.") from None
    if manifests != 1 or set(fields) != {"Version", "Managed"}:
        raise ValueError("Solution manifest fields are missing or ambiguous.")
    encoding = "utf-8"
    if original.startswith((b"\xff\xfe", b"<\x00")):
        encoding = "utf-16-le"
    elif original.startswith((b"\xfe\xff", b"\x00<")):
        encoding = "utf-16-be"
    values, spans = {}, {}
    for field, (start_index, end_index) in fields.items():
        content_start = original.index(">".encode(encoding), start_index) + len(">".encode(encoding))
        try:
            text = original[content_start:end_index].decode(encoding)
        except UnicodeError:
            raise ValueError("Solution manifest encoding is unsupported.") from None
        if not re.fullmatch(r"\s*[0-9.]+\s*", text):
            raise ValueError("Solution manifest fields are invalid.")
        values[field] = text.strip()
        spans[field] = (content_start, end_index, text)
    _version(values["Version"])
    if values["Managed"] != managed:
        raise ValueError("Solution source has an unexpected Managed flag.")
    start_index, end_index, text = spans["Version"]
    replacement = re.sub(r"[0-9.]+", version, text, count=1).encode(encoding)
    return values["Version"], original[:start_index] + replacement + original[end_index:]


@contextmanager
def stamped_versions(root: Path, app: dict, version: str):
    """Temporarily stamp genuine matching solution trees; restore exact originals."""
    _version(version)
    originals, replacements, versions = {}, {}, []
    for key, managed in (("solutionRoot", "0"), ("managedSolutionRoot", "1")):
        path = root / app[key] / "Other" / "Solution.xml"
        if path in originals:
            raise ValueError("Managed and unmanaged source paths must be distinct.")
        original = path.read_bytes()
        baseline, replacement = _manifest_stamp(original, version, managed)
        originals[path], replacements[path] = original, replacement
        versions.append(baseline)
    if versions[0] != versions[1]:
        raise ValueError("Managed and unmanaged solution versions must match.")
    try:
        for path, replacement in replacements.items():
            path.write_bytes(replacement)
        yield
    finally:
        for path, original in originals.items():
            path.write_bytes(original)


def encrypt_backup(payload: bytes, public_key_pem: bytes, context: dict) -> bytes:
    """Encrypt in memory using RSA-OAEP-SHA256 + AES-256-GCM and bound context."""
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding, rsa
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    try:
        public_key = serialization.load_pem_public_key(public_key_pem)
    except (ValueError, TypeError):
        raise ValueError("Backup encryption requires a valid RSA public key.") from None
    if not isinstance(public_key, rsa.RSAPublicKey) or public_key.key_size < 3072:
        raise ValueError("Backup encryption requires an RSA public key of at least 3072 bits.")
    if not isinstance(context, dict) or not isinstance(payload, bytes):
        raise ValueError("Backup payload or context is invalid.")
    try:
        aad = json.dumps(context, sort_keys=True, separators=(",", ":"), ensure_ascii=False,
                         allow_nan=False).encode("utf-8")
    except (ValueError, TypeError, UnicodeError):
        raise ValueError("Backup context must be JSON serializable.") from None
    key, nonce = os.urandom(32), os.urandom(12)
    wrapped = public_key.encrypt(
        key, padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None),
    )
    envelope = {
        "schema": 1, "algorithm": "RSA-OAEP-256+A256GCM", "context": json.loads(aad),
        "wrappedKey": base64.b64encode(wrapped).decode("ascii"),
        "nonce": base64.b64encode(nonce).decode("ascii"),
        "ciphertext": base64.b64encode(AESGCM(key).encrypt(nonce, payload, aad)).decode("ascii"),
    }
    return json.dumps(envelope, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
