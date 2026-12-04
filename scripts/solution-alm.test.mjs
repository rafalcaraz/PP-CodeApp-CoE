import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { codeApp, requireProvisioned, solutionSource } from "./code-apps.mjs";
import { bundleMetadata, packSolution } from "./pack-solution.mjs";
import { toPacPublishConfig } from "./prepare-code-app-publish.mjs";
import { sanitizeSolution } from "./solution-snapshot.mjs";
import { deploySolution, snapshotFingerprint } from "./deploy-solution.mjs";
import { pullSolution } from "./pull-solution.mjs";
import { readJsonElement } from "./verify-code-app-export.mjs";

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), "ppcoe alm test "));
  const app = codeApp("coe", root);
  const config = {
    appId: "00000000-0000-0000-0000-000000000001",
    environmentId: "00000000-0000-0000-0000-000000000002",
    buildEntryPoint: "index.html",
    connectionReferences: {
      connector: { id: "/apis/shared_test", dataSources: ["test"], xrmConnectionReferenceLogicalName: "test_Ref" },
    },
  };
  mkdirSync(app.appDirectory, { recursive: true });
  writeFileSync(path.join(app.appDirectory, "power.config.json"), JSON.stringify(config));
  const source = path.join(root, app.solutionRoot);
  mkdirSync(path.join(source, "Other"), { recursive: true });
  mkdirSync(path.join(source, "CanvasApps"));
  writeFileSync(path.join(source, "Other", "Solution.xml"),
    "<SolutionManifest><UniqueName>PPCoECodeApp</UniqueName><Version>1.0.0.0</Version><Managed>0</Managed></SolutionManifest>");
  const metadata = `<CanvasApp><ConnectionReferences>${JSON.stringify(toPacPublishConfig(config).connectionReferences)}</ConnectionReferences><CdsDependencies>{"cdsdependencies":[]}</CdsDependencies><CodeAppPackageUris>old</CodeAppPackageUris></CanvasApp>`;
  writeFileSync(path.join(source, "CanvasApps", "test_app.meta.xml"), metadata);
  const calls = [];
  let packed;
  let packedZip;
  let imported = false;
  const run = (tool, args) => {
    calls.push([tool, ...args]);
    if (tool === "npm") {
      mkdirSync(path.join(app.appDirectory, "dist"), { recursive: true });
      writeFileSync(path.join(app.appDirectory, "dist", "index.html"), "fresh source build");
    } else if (args[1] === "pack") {
      packed = path.join(root, "packed-source");
      cpSync(args[args.indexOf("--folder") + 1], packed, { recursive: true });
      packedZip = args[args.indexOf("--zipFile") + 1];
      writeFileSync(packedZip, "packed artifact");
    } else if (args[1] === "unpack") {
      const unpacked = args[args.indexOf("--folder") + 1];
      cpSync(imported || args[args.indexOf("--zipFile") + 1] === packedZip ? packed : source, unpacked, { recursive: true });
      const manifest = path.join(unpacked, "Other", "Solution.xml");
      writeFileSync(manifest, readFileSync(manifest, "utf8").replace(/<Managed>[01]/,
        `<Managed>${args[args.indexOf("--packageType") + 1] === "Managed" ? "1" : "0"}`));
    } else if (args[1] === "export") {
      writeFileSync(args[args.indexOf("--path") + 1], "cloud export");
    } else if (args[1] === "import") {
      imported = true;
    }
  };
  return { root, app, config, source, metadata, calls, run, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test("packs a fresh verified app bundle without modifying the source snapshot", () => {
  const f = fixture();
  try {
    const result = packSolution({ app: f.app, run: f.run });
    assert.ok(existsSync(result.zip));
    assert.equal(result.packageType, "Unmanaged");
    assert.match(result.sha256, /^[a-f0-9]{64}$/);
    assert.equal(readFileSync(path.join(f.source, "CanvasApps", "test_app.meta.xml"), "utf8"), f.metadata);
    assert.deepEqual(f.calls.map(([tool, , command]) => [tool, command]), [
      ["npm", "build"], ["pac", "pack"], ["pac", "unpack"],
    ]);
    assert.equal(JSON.parse(readFileSync(`${result.zip}.provenance.json`)).sha256, result.sha256);
  } finally { f.cleanup(); }
});

test("does not simulate a managed export by flipping the unmanaged flag", () => {
  const f = fixture();
  try {
    assert.throws(() => packSolution({ app: f.app, managed: true, run: f.run }), /no managed exported solution baseline/);
    assert.deepEqual(f.calls, []);
    assert.match(readFileSync(path.join(f.source, "Other", "Solution.xml"), "utf8"), /<Managed>0/);
  } finally { f.cleanup(); }
});

test("packs a matching managed baseline and refuses a mismatched source pair", () => {
  const f = fixture();
  try {
    const managed = path.join(f.root, f.app.managedSolutionRoot);
    cpSync(f.source, managed, { recursive: true });
    const manifest = path.join(managed, "Other", "Solution.xml");
    const xml = readFileSync(manifest, "utf8").replace("<Managed>0", "<Managed>1");
    writeFileSync(manifest, xml.replace("1.0.0.0", "1.0.0.1"));
    assert.throws(() => packSolution({ app: f.app, managed: true, run: f.run }), /same app and solution version/);
    assert.deepEqual(f.calls, []);
    writeFileSync(manifest, xml);
    assert.equal(packSolution({ app: f.app, managed: true, run: f.run }).packageType, "Managed");
    assert.match(readFileSync(manifest, "utf8"), /<Managed>1/);
  } finally { f.cleanup(); }
});

test("refuses an unprovisioned app and unknown app selection before any build or tenant command", () => {
  const f = fixture();
  try {
    assert.throws(() => codeApp("other"), /Unknown app/);
    assert.throws(() => requireProvisioned(f.app, { appId: "", environmentId: "" }), /not provisioned/);
    const other = codeApp("cost-controls", f.root);
    mkdirSync(other.appDirectory, { recursive: true });
    writeFileSync(path.join(other.appDirectory, "power.config.json"), JSON.stringify({ ...f.config, appId: "" }));
    assert.throws(() => packSolution({ app: other, run: f.run }), /not provisioned/);
    assert.deepEqual(f.calls, []);
  } finally { f.cleanup(); }
});

test("rejects mismatched exported solution identities and invalid bundle metadata", () => {
  const f = fixture();
  try {
    writeFileSync(path.join(f.source, "Other", "Solution.xml"), "<UniqueName>OtherApp</UniqueName><Managed>0</Managed>");
    assert.throws(() => solutionSource(f.app), /does not match/);
    assert.throws(() => bundleMetadata("<CanvasApp/>", "app", ["index.html"]), /no CodeAppPackageUris/);
    assert.throws(() => bundleMetadata(f.metadata, "app", ["index.html", "bad.exe"]), /Unsupported bundle/);
    assert.throws(() => bundleMetadata(f.metadata, "app", ["assets/chunk.js"]), /configured HTML entry point/);
    assert.throws(() => bundleMetadata(f.metadata, "app", ["entry.js"], "entry.js"), /configured HTML entry point/);
  } finally { f.cleanup(); }
});

test("places the configured HTML entry first even when assets sort ahead of it", () => {
  const xml = bundleMetadata("<CodeAppPackageUris>old</CodeAppPackageUris>", "app",
    ["assets/chunk.js", "index.html", "start.html"], "start.html");
  assert.deepEqual([...xml.matchAll(/<CodeAppPackageUri>([^<]+)<\/CodeAppPackageUri>/g)].map(([, uri]) => uri), [
    "/CanvasApps/app_CodeAppPackages/start.html_ContentType_text/html",
    "/CanvasApps/app_CodeAppPackages/assets/chunk.js_ContentType_application/javascript",
    "/CanvasApps/app_CodeAppPackages/index.html_ContentType_text/html",
  ]);
});

for (const failure of ["asset-first", "wrong-html-mime"]) {
  test(`rejects a ${failure} packed entry even when bundle hashes and file coverage match`, () => {
    const f = fixture();
    try {
      const output = path.join(f.root, "output");
      assert.throws(() => packSolution({ app: f.app, output, run: (tool, args) => {
        f.run(tool, args);
        if (tool === "npm") {
          const assets = path.join(f.app.appDirectory, "dist", "assets");
          mkdirSync(assets);
          writeFileSync(path.join(assets, "chunk.js"), "export const value = 1;");
        }
        if (args[1] === "unpack") {
          const metadata = path.join(args[args.indexOf("--folder") + 1], "CanvasApps", "test_app.meta.xml");
          const xml = readFileSync(metadata, "utf8");
          writeFileSync(metadata, failure === "asset-first"
            ? xml.replace(/(<CodeAppPackageUri>[^<]+<\/CodeAppPackageUri>)(\s*)(<CodeAppPackageUri>[^<]+<\/CodeAppPackageUri>)/,
              "$3$2$1")
            : xml.replace("index.html_ContentType_text/html", "index.html_ContentType_application/javascript"));
        }
      } }), /HTML entry point must be the first package URI/);
      assert.ok(!existsSync(output));
    } finally { f.cleanup(); }
  });
}

test("failed packed-ZIP verification never promotes an artifact to the output directory", () => {
  const f = fixture();
  try {
    const output = path.join(f.root, "output");
    assert.throws(() => packSolution({ app: f.app, output, run: (tool, args) => {
      if (args[1] === "unpack") throw new Error("failed real artifact verification");
      f.run(tool, args);
    } }), /failed real artifact verification/);
    assert.ok(!existsSync(output));
  } finally { f.cleanup(); }
});

test("refuses stale packed content even if the registration is correct", () => {
  const f = fixture();
  try {
    const output = path.join(f.root, "output");
    assert.throws(() => packSolution({ app: f.app, output, run: (tool, args) => {
      f.run(tool, args);
      if (args[1] === "unpack") {
        writeFileSync(path.join(args[args.indexOf("--folder") + 1], "CanvasApps",
          "test_app_CodeAppPackages", "index.html"), "stale source build");
      }
    } }), /does not match the freshly built source assets/);
    assert.ok(!existsSync(output));
  } finally { f.cleanup(); }
});

test("sanitizes binding values and environment defaults without changing invoker aliases", () => {
  const f = fixture();
  try {
    const flow = path.join(f.source, "workflow.json");
    writeFileSync(flow, JSON.stringify({
      properties: { connectionReferences: {
        alias: { runtimeSource: "invoker", connection: { connectionReferenceLogicalName: "test_Ref", connectionId: "private-binding" } },
      } },
    }));
    const variable = path.join(f.source, "environmentvariabledefinition.xml");
    writeFileSync(variable, "<environmentvariabledefinition><defaultvalue>private-value</defaultvalue><environmentvariablevalues><value>private-value</value></environmentvariablevalues></environmentvariabledefinition>");
    sanitizeSolution(f.source);
    const after = JSON.parse(readFileSync(flow));
    assert.deepEqual(after.properties.connectionReferences.alias,
      { runtimeSource: "invoker", connection: { connectionReferenceLogicalName: "test_Ref" } });
    assert.ok(!readFileSync(variable, "utf8").includes("private-value"));
  } finally { f.cleanup(); }
});

test("refuses signed exports and literal OAuth credentials instead of allowing a public snapshot", () => {
  for (const payload of [
    { url: "https://example.test/download?sig=private" },
    { token: { oAuthSettings: { clientSecret: "private" } } },
  ]) {
    const f = fixture();
    try {
      writeFileSync(path.join(f.source, "connector.json"), JSON.stringify(payload));
      assert.throws(() => sanitizeSolution(f.source), /signed URL|literal OAuth/);
    } finally { f.cleanup(); }
  }
});

test("sanitizes generated connector display icons but rejects signed URLs in functional metadata", () => {
  const f = fixture();
  try {
    const file = path.join(f.source, "CanvasApps", "test_app.meta.xml");
    const references = toPacPublishConfig(f.config).connectionReferences;
    references.connector.iconUri = "https://example.test/connector-icon?sig=private";
    writeFileSync(file, f.metadata.replace(/<ConnectionReferences>[\s\S]*?<\/ConnectionReferences>/,
      `<ConnectionReferences>${JSON.stringify(references)}</ConnectionReferences>`));
    sanitizeSolution(f.source);
    const sanitized = readFileSync(file, "utf8");
    delete references.connector.iconUri;
    assert.deepEqual(readJsonElement(sanitized, "ConnectionReferences"), references);
    assert.ok(!sanitized.includes("private"));
    sanitizeSolution(f.source);
    assert.equal(readFileSync(file, "utf8"), sanitized);
    references.connector.downloadUrl = "https://example.test/download?sig=private";
    writeFileSync(file, f.metadata.replace(/<ConnectionReferences>[\s\S]*?<\/ConnectionReferences>/,
      `<ConnectionReferences>${JSON.stringify(references)}</ConnectionReferences>`));
    assert.throws(() => sanitizeSolution(f.source), /signed URL/);
  } finally { f.cleanup(); }
});

test("captures both package types without automatically overwriting tracked source", () => {
  const f = fixture();
  try {
    const output = path.join(f.root, "capture");
    pullSolution({ app: f.app, environment: "https://example.crm.dynamics.com", output, run: f.run });
    assert.equal(f.calls.filter(([, , action]) => action === "export").length, 2);
    assert.ok(existsSync(path.join(output, "unmanaged", "src", "Other", "Solution.xml")));
    assert.ok(existsSync(path.join(output, "managed", "src", "Other", "Solution.xml")));
    assert.equal(readFileSync(path.join(f.source, "CanvasApps", "test_app.meta.xml"), "utf8"), f.metadata);
    assert.throws(() => pullSolution({ app: f.app, environment: "https://example.crm.dynamics.com", output, run: f.run }), /never overwrite/);
  } finally { f.cleanup(); }
});

test("development import refuses unapproved target/cloud drift without writing to Dataverse", () => {
  const f = fixture();
  try {
    const settings = path.join(f.root, "private-settings.local");
    writeFileSync(settings, JSON.stringify({ ConnectionReferences: [
      { LogicalName: "test_Ref", ConnectionId: "fixture-connection", ConnectorId: "/apis/shared_test" },
    ] }));
    const options = { app: f.app, environment: "https://ralop-prov.crm.dynamics.com", settings,
      expectedCloudSha256: "0".repeat(64), output: path.join(f.root, "verified"), run: f.run };
    assert.throws(() => deploySolution({ ...options, environment: "https://other.crm.dynamics.com" }), /restricted/);
    assert.throws(() => deploySolution(options), /Cloud state differs/);
    assert.ok(!f.calls.some(([, , action]) => action === "import"));
    // The test owns this one explicitly resolved backup folder.
    const backupCall = f.calls.find(([, , action]) => action === "export");
    const backupPath = backupCall[backupCall.indexOf("--path") + 1];
    rmSync(path.dirname(backupPath), { recursive: true, force: true });
  } finally { f.cleanup(); }
});

test("development delivery backs up approved cloud state, imports source and checks both exported bundles", () => {
  const f = fixture();
  let backup;
  try {
    const settings = path.join(f.root, "settings.local");
    writeFileSync(settings, JSON.stringify({ ConnectionReferences: [
      { LogicalName: "test_Ref", ConnectionId: "fixture-connection", ConnectorId: "/apis/shared_test" },
    ] }));
    const result = deploySolution({ app: f.app, environment: "https://ralop-prov.crm.dynamics.com",
      settings, expectedCloudSha256: snapshotFingerprint(f.source), output: path.join(f.root, "verified"), run: f.run });
    backup = result.backup;
    assert.ok(existsSync(backup));
    assert.match(result.fingerprint, /^[a-f0-9]{64}$/);
    assert.equal(f.calls.filter(([, , action]) => action === "import").length, 1);
    assert.equal(f.calls.filter(([, , action]) => action === "export").length, 3);
    assert.ok(!existsSync(path.join(f.root, "verified", "unmanaged", "src", "CanvasApps", "test_app_CodeAppPackages")));
    assert.notEqual(result.fingerprint, snapshotFingerprint(f.source), "Fresh exported package URIs belong to the newly built app.");
  } finally {
    if (backup) rmSync(path.dirname(backup), { recursive: true, force: true });
    f.cleanup();
  }
});

test("snapshot fingerprints change when cloud metadata changes", () => {
  const f = fixture();
  try {
    const before = snapshotFingerprint(f.source);
    writeFileSync(path.join(f.source, "Other", "Solution.xml"), "cloud-only change");
    assert.notEqual(snapshotFingerprint(f.source), before);
  } finally { f.cleanup(); }
});

test("snapshot fingerprints ignore only export-generated flow runtime names with stable identities", () => {
  const f = fixture();
  try {
    const file = path.join(f.source, "CanvasApps", "test_app.meta.xml");
    const flow = {
      id: "/providers/Microsoft.PowerApps/apis/shared_logicflows",
      dependencies: ["connector"], dataSources: ["test_flow"],
      parameterHints: { workflowEntityId: { value: "00000000-0000-0000-0000-000000000003" }, workflowName: { value: "runtime-a" } },
      parameterHintsV2: { workflowEntityId: { value: "00000000-0000-0000-0000-000000000003" }, workflowName: { value: "runtime-a" }, invoker: { value: "connector" } },
    };
    const write = (value) => writeFileSync(file, f.metadata.replace(/<ConnectionReferences>[\s\S]*?<\/ConnectionReferences>/,
      `<ConnectionReferences>${JSON.stringify({ flow: value })}</ConnectionReferences>`));
    write(flow);
    const original = snapshotFingerprint(f.source);
    const regenerated = structuredClone(flow);
    regenerated.parameterHints.workflowName.value = "runtime-b";
    regenerated.parameterHintsV2.workflowName.value = "runtime-b";
    write(regenerated);
    assert.equal(snapshotFingerprint(f.source), original);
    for (const change of [
      (value) => { value.parameterHintsV2.workflowEntityId.value = "00000000-0000-0000-0000-000000000004"; },
      (value) => { value.parameterHintsV2.invoker.value = "different-connector"; },
      (value) => { value.dependencies = ["different-connector"]; },
      (value) => { value.dataSources = ["different_flow"]; },
      (value) => { value.id = "/providers/Microsoft.PowerApps/apis/shared_other"; },
      (value) => { delete value.parameterHintsV2.workflowEntityId; },
    ]) {
      const changed = structuredClone(flow);
      change(changed); write(changed);
      assert.notEqual(snapshotFingerprint(f.source), original);
    }
    const unidentified = structuredClone(flow);
    delete unidentified.parameterHints.workflowEntityId;
    delete unidentified.parameterHintsV2.workflowEntityId;
    write(unidentified);
    const before = snapshotFingerprint(f.source);
    unidentified.parameterHintsV2.workflowName.value = "runtime-c";
    write(unidentified);
    assert.notEqual(snapshotFingerprint(f.source), before);
  } finally { f.cleanup(); }
});
