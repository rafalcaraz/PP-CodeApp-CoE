import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { codeApp } from "./code-apps.mjs";
import { packSolution } from "./pack-solution.mjs";
import { pullSolution } from "./pull-solution.mjs";
import { toPacPublishConfig } from "./prepare-code-app-publish.mjs";
import { verifyCodeAppExport, verifySolutionDirectory } from "./verify-code-app-export.mjs";

function fixture() {
  const config = {
    connectionReferences: {
      http: {
        id: "/providers/Microsoft.PowerApps/apis/shared_webcontents",
        xrmConnectionReferenceLogicalName: "test_HTTP",
        sharedConnectionId: "/connections/test",
      },
      flow: {
        id: "/providers/Microsoft.PowerApps/apis/shared_logicflows",
        dataSources: ["wrapper"],
        workflowDetails: {
          workflowEntityId: "test-flow",
          workflowName: "test-flow",
          workflowDisplayName: "Wrapper",
          dependencies: { "shared_webcontents-1": "http" },
        },
      },
    },
  };
  return {
    config,
    refs: toPacPublishConfig(config).connectionReferences,
    cds: { cdsdependencies: [{ logicalname: "test_HTTP", componenttype: 10156 }] },
  };
}

function xml({ refs, cds, databases = {} }) {
  return `<ConnectionReferences>${JSON.stringify(refs)}</ConnectionReferences><CdsDependencies>${JSON.stringify(cds)}</CdsDependencies><DatabaseReferences>${JSON.stringify(databases)}</DatabaseReferences>`;
}

test("accepts valid exported metadata despite export-generated runtime IDs", () => {
  const f = fixture();
  f.refs.http.sharedConnectionId = "/connections/export-specific";
  f.refs.flow.parameterHints.workflowName.value = "export-specific-flow";
  f.refs.flow.parameterHintsV2.workflowName.value = "export-specific-flow";
  verifyCodeAppExport(xml(f), f.config);
  verifyCodeAppExport(xml(f).replaceAll('"', "&quot;"), f.config);
});

test("accepts environment-specific connection-reference component codes with their platform identity", () => {
  const f = fixture();
  f.cds.cdsdependencies[0].componenttype = 10163;
  for (const name of ["ConnectionReference", "connectionreference"]) {
    f.cds.cdsdependencies[0].componenttypeplatformname = name;
    verifyCodeAppExport(xml(f), f.config);
  }
});

for (const [name, breakExport] of [
  ["dropped logical reference", (f) => { delete f.refs.http.xrmConnectionReferenceLogicalName; }],
  ["missing solution dependency", (f) => { f.cds.cdsdependencies = []; }],
  ["wrong solution dependency component type", (f) => { f.cds.cdsdependencies[0].componenttype = 29; }],
  ["conflicting solution dependency platform type", (f) => { f.cds.cdsdependencies[0].componenttypeplatformname = "Workflow"; }],
  ["missing flow dependency", (f) => { f.refs.flow.dependencies = []; }],
  ["incorrect invoker alias", (f) => { f.refs.flow.parameterHintsV2["shared_webcontents-1"].value = "flow"; }],
  ["extra invoker alias", (f) => { f.refs.flow.parameterHintsV2.unexpected = { value: "http" }; }],
  ["lost reverse dependency", (f) => { f.refs.http.dependents = []; }],
  ["changed connector", (f) => { f.refs.http.id = "/apis/shared_other"; }],
  ["changed data source", (f) => { f.refs.flow.dataSources = ["different"]; }],
  ["changed workflow identity", (f) => { f.refs.flow.parameterHintsV2.workflowEntityId.value = "other"; }],
  ["placeholder connection", (f) => { f.refs.http.sharedConnectionId = "/connections/<connection-id>"; }],
  ["missing app connection", (f) => { delete f.refs.http; }],
]) {
  test(`rejects ${name}`, () => {
    const f = fixture();
    breakExport(f);
    assert.throws(() => verifyCodeAppExport(xml(f), f.config));
  });
}

test("rejects ambiguous or missing app metadata instead of passing another app", () => {
  const f = fixture();
  assert.throws(() => verifyCodeAppExport(xml(f) + xml(f), f.config), /exactly one/);
  assert.throws(() => verifyCodeAppExport("<Customizations />", f.config), /exactly one/);
});

function fullFixture() {
  const config = JSON.parse(readFileSync(new URL("../PP-CoE-CodeApp/power.config.json", import.meta.url), "utf8"));
  const resolved = structuredClone(config);
  for (const [key, ref] of Object.entries(resolved.connectionReferences)) {
    if (ref.sharedConnectionId) ref.sharedConnectionId = `/connections/fixture-${key}`;
  }
  return {
    config,
    databases: config.databaseReferences,
    refs: toPacPublishConfig(resolved).connectionReferences,
    cds: {
      cdsdependencies: Object.values(resolved.connectionReferences)
        .filter((ref) => ref.xrmConnectionReferenceLogicalName)
        .map((ref) => ({ logicalname: ref.xrmConnectionReferenceLogicalName, componenttype: 10156 }))
        .concat(Object.values(config.databaseReferences ?? {}).flatMap((database) =>
          Object.values(database.dataSources ?? {}).map((source) => ({ logicalname: source.logicalName, componenttype: 1 })))),
    },
  };
}

test("requires every registered Dataverse table in both app metadata and solution dependencies", () => {
  const f = fullFixture();
  verifyCodeAppExport(xml(f), f.config);
  const missingSource = structuredClone(f);
  delete missingSource.databases["default.cds"].dataSources.savedconfigurations;
  assert.throws(() => verifyCodeAppExport(xml(missingSource), f.config), /Dataverse data sources changed/);
  const missingDependency = structuredClone(f);
  missingDependency.cds.cdsdependencies = missingDependency.cds.cdsdependencies
    .filter((dependency) => dependency.logicalname !== "msftcsa_savedconfiguration");
  assert.throws(() => verifyCodeAppExport(xml(missingDependency), f.config), /Dataverse table dependency missing/);
});

test("reports all configured missing names and HTTP dependencies together", () => {
  const f = fullFixture();
  verifyCodeAppExport(xml(f), f.config);
  for (const ref of Object.values(f.refs)) delete ref.xrmConnectionReferenceLogicalName;
  const httpNames = Object.values(f.config.connectionReferences)
    .filter((ref) => ref.id.toLowerCase().endsWith("/shared_webcontents"))
    .map((ref) => ref.xrmConnectionReferenceLogicalName);
  f.cds.cdsdependencies = f.cds.cdsdependencies.filter((ref) => !httpNames.includes(ref.logicalname));
  const count = Object.values(f.config.connectionReferences).filter((ref) => ref.xrmConnectionReferenceLogicalName).length;
  assert.throws(() => verifyCodeAppExport(xml(f), f.config),
    new RegExp(`${count} missing/changed logical references.*3 missing HTTP solution dependencies`));
});

test("every logical reference is required, not just HTTP references", () => {
  const f = fullFixture();
  for (const [key, ref] of Object.entries(f.config.connectionReferences)) {
    if (!ref.xrmConnectionReferenceLogicalName) continue;
    const broken = structuredClone(f);
    delete broken.refs[key].xrmConnectionReferenceLogicalName;
    assert.throws(() => verifyCodeAppExport(xml(broken), broken.config), /1 missing\/changed logical references/);
  }
});

test("solution-directory gate validates exported metadata, not the tracked baseline", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "ppcoe-export-test-"));
  try {
    mkdirSync(path.join(directory, "CanvasApps"));
    const metadata = path.join(directory, "CanvasApps", "fixture.meta.xml");
    const f = fullFixture();
    writeFileSync(metadata, xml(f));
    verifySolutionDirectory(directory, f.config);
    f.cds.cdsdependencies = [];
    writeFileSync(metadata, xml(f));
    assert.throws(() => verifySolutionDirectory(directory, f.config), /3 missing HTTP solution dependencies/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("CostControls rejects an older solution connector even when the app registration is correct", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "cost-controls-contract-"));
  try {
    mkdirSync(path.join(directory, "CanvasApps"));
    mkdirSync(path.join(directory, "Connectors"));
    const config = { connectionReferences: {
      cost: { id: "/apis/shared_cost", dataSources: ["cost"], xrmConnectionReferenceLogicalName: "msftcsa_MACCostControlsConnRef" },
    } };
    const refs = toPacPublishConfig(config).connectionReferences;
    writeFileSync(path.join(directory, "CanvasApps", "cost.meta.xml"),
      xml({ refs, cds: { cdsdependencies: [] } }));
    const definition = path.join(directory, "Connectors", "cost_openapidefinition.json");
    writeFileSync(definition, JSON.stringify({ paths: {} }));
    assert.throws(() => verifySolutionDirectory(directory, config), /stale or incomplete/);
    writeFileSync(definition, readFileSync(new URL("../connectors/CostControlsCustomConnector/apiDefinition.swagger.json", import.meta.url)));
    verifySolutionDirectory(directory, config);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("pack rejects broken source metadata before building or producing a ZIP", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "ppcoe-pack-test-"));
  try {
    mkdirSync(path.join(directory, "PP-CoE-CodeApp"));
    mkdirSync(path.join(directory, "solution", "src", "CanvasApps"), { recursive: true });
    mkdirSync(path.join(directory, "solution", "src", "Other"));
    writeFileSync(path.join(directory, "solution", "src", "Other", "Solution.xml"),
      "<UniqueName>PPCoECodeApp</UniqueName><Version>1.0.0.0</Version><Managed>0</Managed>");
    const f = fullFixture();
    writeFileSync(path.join(directory, "PP-CoE-CodeApp", "power.config.json"), JSON.stringify(f.config));
    for (const ref of Object.values(f.refs)) delete ref.xrmConnectionReferenceLogicalName;
    writeFileSync(path.join(directory, "solution", "src", "CanvasApps", "fixture.meta.xml"), xml(f));
    const calls = [];
    assert.throws(() => packSolution({ app: codeApp("coe", directory), run: (...args) => calls.push(args) }),
      /missing\/changed logical references/);
    assert.deepEqual(calls, [], "The source gate must run before the build");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

for (const pipeline of ["pull", "pack"]) {
  test(`${pipeline} gates the actual PAC-unpacked artifact before accepting it (simulated CLI)`, () => {
    const directory = mkdtempSync(path.join(tmpdir(), `ppcoe-${pipeline}-gate-`));
    try {
      for (const folder of [["PP-CoE-CodeApp"], ["solution", "src", "CanvasApps"], ["solution", "src", "Other"]]) {
        mkdirSync(path.join(directory, ...folder), { recursive: true });
      }
      const f = fullFixture();
      const goodXml = xml(f) + "<CodeAppPackageUris>old-bundle</CodeAppPackageUris>";
      const sourceMetadata = path.join(directory, "solution", "src", "CanvasApps", "fixture.meta.xml");
      writeFileSync(sourceMetadata, goodXml);
      const manifest = "<UniqueName>PPCoECodeApp</UniqueName><Version>1.0.0.0</Version><Managed>0</Managed>";
      writeFileSync(path.join(directory, "solution", "src", "Other", "Solution.xml"), manifest);
      writeFileSync(path.join(directory, "PP-CoE-CodeApp", "power.config.json"), JSON.stringify(f.config));
      for (const ref of Object.values(f.refs)) delete ref.xrmConnectionReferenceLogicalName;
      f.cds.cdsdependencies = [];
      const events = [];
      const run = (tool, args, cwd) => {
        events.push(`${tool} ${args.join(" ")}`);
        const option = (name) => args[args.indexOf(name) + 1];
        if (tool === "npm") {
          mkdirSync(path.join(cwd, "dist"), { recursive: true });
          writeFileSync(path.join(cwd, "dist", "index.html"), "fixture build");
        } else if (args[1] === "export" || args[1] === "pack") {
          writeFileSync(option(args[1] === "export" ? "--path" : "--zipFile"), "simulated ZIP");
        } else if (args[1] === "unpack") {
          const target = path.join(option("--folder"), "CanvasApps");
          mkdirSync(target, { recursive: true });
          mkdirSync(path.join(option("--folder"), "Other"));
          writeFileSync(path.join(option("--folder"), "Other", "Solution.xml"), manifest);
          writeFileSync(path.join(target, "fixture.meta.xml"), xml(f));
        }
      };
      const output = path.join(directory, "output");
      assert.throws(() => pipeline === "pull"
        ? pullSolution({ app: codeApp("coe", directory), environment: "https://example.crm.dynamics.com", output, run })
        : packSolution({ app: codeApp("coe", directory), output, run }),
      /missing\/changed logical references.*3 missing HTTP solution dependencies/);
      assert.ok(events.some((event) => event.startsWith("pac solution unpack")));
      assert.ok(!existsSync(output), "Broken exported artifacts must never be accepted as output");
      if (pipeline === "pull") {
        assert.equal(readFileSync(sourceMetadata, "utf8"), goodXml);
        assert.ok(!events.some((event) => event.includes("--allowDelete")), "Broken exports must never overwrite tracked solution source");
      } else {
        assert.ok(events.some((event) => event.startsWith("pac solution pack")));
        assert.equal(readFileSync(path.join(directory, "solution", "src", "Other", "Solution.xml"), "utf8"), manifest);
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
}
