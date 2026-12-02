import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export function readJsonElement(xml, name) {
  const matches = [...xml.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, "g"))];
  assert.equal(matches.length, 1, `Expected exactly one app ${name} element; use a single-app metadata file.`);
  const json = matches[0][1]
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#x([0-9a-f]+);/gi, (_, value) => String.fromCodePoint(Number.parseInt(value, 16)))
    .replace(/&#([0-9]+);/g, (_, value) => String.fromCodePoint(Number.parseInt(value, 10)))
    .replace(/&amp;/g, "&");
  try { return JSON.parse(json); }
  catch { throw new Error(`Exported app ${name} contains invalid JSON; raw metadata is not logged.`); }
}

export function verifyCodeAppExport(xml, config) {
  const actual = readJsonElement(xml, "ConnectionReferences");
  const cds = readJsonElement(xml, "CdsDependencies");
  const expected = config.connectionReferences;
  assert.ok(expected && Object.keys(expected).length > 0, "Expected configuration must contain app connections.");
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), "App connection keys changed.");
  const reverseDependencies = Object.fromEntries(Object.keys(expected).map((key) => [key, []]));
  const cdsNames = new Set(cds.cdsdependencies
    .filter((dependency) => dependency.componenttypeplatformname == null
      ? Number(dependency.componenttype) === 10156
      : typeof dependency.componenttypeplatformname === "string"
        && dependency.componenttypeplatformname.toLowerCase() === "connectionreference")
    .map((dependency) => dependency.logicalname));
  const missingLogical = Object.entries(expected)
    .filter(([key, ref]) => ref.xrmConnectionReferenceLogicalName
      && actual[key]?.xrmConnectionReferenceLogicalName !== ref.xrmConnectionReferenceLogicalName)
    .map(([, ref]) => ref.xrmConnectionReferenceLogicalName);
  const missingHttpDependencies = Object.values(expected)
    .filter((ref) => ref.id.toLowerCase().endsWith("/shared_webcontents")
      && !cdsNames.has(ref.xrmConnectionReferenceLogicalName))
    .map((ref) => ref.xrmConnectionReferenceLogicalName);
  assert.ok(missingLogical.length === 0 && missingHttpDependencies.length === 0,
    `Nonportable app registration: ${missingLogical.length} missing/changed logical references [${missingLogical.join(", ")}]; `
    + `${missingHttpDependencies.length} missing HTTP solution dependencies [${missingHttpDependencies.join(", ")}]. `
    + "Republish the source app with the connection-safe adapter and export again; do not repair the ZIP by hand.");
  for (const [key, reference] of Object.entries(expected)) {
    const exported = actual[key];
    assert.equal(exported.id.toLowerCase(), reference.id.toLowerCase(), `Connector identity changed for ${key}.`);
    assert.deepEqual(
      [...(exported.dataSources ?? [])].sort(),
      [...(reference.dataSources ?? [])].sort(),
      `Data sources changed for ${key}.`,
    );
    if (reference.xrmConnectionReferenceLogicalName) {
      assert.equal(
        exported.xrmConnectionReferenceLogicalName,
        reference.xrmConnectionReferenceLogicalName,
        `Logical reference missing or changed for ${key}.`,
      );
    }
    if (reference.id.toLowerCase().endsWith("/shared_webcontents")) {
      assert.ok(reference.xrmConnectionReferenceLogicalName, `Expected HTTP reference missing for ${key}.`);
      assert.ok(cdsNames.has(reference.xrmConnectionReferenceLogicalName), `HTTP solution dependency missing for ${key}.`);
      assert.ok(!exported.sharedConnectionId?.includes("<"), `Export contains a placeholder HTTP binding for ${key}.`);
    }
    const dependencies = reference.workflowDetails?.dependencies ?? {};
    const targets = [...new Set(Object.values(dependencies))];
    assert.deepEqual([...(exported.dependencies ?? [])].sort(), targets.sort(), `Flow dependencies changed for ${key}.`);
    if (reference.workflowDetails) {
      assert.equal(
        exported.parameterHintsV2?.workflowEntityId?.value,
        reference.workflowDetails.workflowEntityId,
        `Workflow identity changed for ${key}.`,
      );
      const aliases = Object.keys(exported.parameterHintsV2 ?? {})
        .filter((name) => !["workflowEntityId", "workflowDisplayName", "workflowName"].includes(name));
      assert.deepEqual(aliases.sort(), Object.keys(dependencies).sort(), `Invoker aliases changed for ${key}.`);
    }
    for (const [alias, target] of Object.entries(dependencies)) {
      assert.ok(expected[target] && !expected[target].workflowDetails, `Invalid expected connector dependency for ${key}.`);
      assert.equal(exported.parameterHintsV2?.[alias]?.value, target, `Invoker mapping changed for ${key}.`);
    }
    for (const target of targets) reverseDependencies[target].push(key);
  }
  for (const [key, dependents] of Object.entries(reverseDependencies)) {
    assert.deepEqual([...(actual[key].dependents ?? [])].sort(), dependents.sort(), `Reverse dependencies changed for ${key}.`);
  }
  if (Object.keys(config.databaseReferences ?? {}).length) {
    const databases = readJsonElement(xml, "DatabaseReferences");
    const entities = new Set(cds.cdsdependencies
      .filter((dependency) => dependency.componenttypeplatformname == null
        ? Number(dependency.componenttype) === 1
        : typeof dependency.componenttypeplatformname === "string"
          && dependency.componenttypeplatformname.toLowerCase() === "entity")
      .map((dependency) => dependency.logicalname?.toLowerCase()));
    assert.deepEqual(Object.keys(databases).sort(), Object.keys(config.databaseReferences).sort(),
      "App Dataverse database references changed.");
    for (const [key, database] of Object.entries(config.databaseReferences)) {
      assert.deepEqual(databases[key]?.dataSources, database.dataSources,
        `Dataverse data sources changed for ${key}.`);
      for (const source of Object.values(database.dataSources ?? {})) {
        assert.ok(entities.has(source.logicalName.toLowerCase()),
          `Dataverse table dependency missing for ${source.logicalName}.`);
      }
    }
  }
}

export function verifySolutionDirectory(directory, config) {
  const appDirectory = path.join(directory, "CanvasApps");
  const files = readdirSync(appDirectory).filter((name) => name.endsWith(".meta.xml"));
  assert.equal(files.length, 1, "Expected exactly one exported Code App metadata file.");
  verifyCodeAppExport(readFileSync(path.join(appDirectory, files[0]), "utf8"), config);
  if (Object.values(config.connectionReferences).some((ref) =>
    ref.xrmConnectionReferenceLogicalName === "msftcsa_MACCostControlsConnRef")) {
    const workflows = path.join(directory, "Workflows");
    assert.ok(!existsSync(workflows) || readdirSync(workflows).length === 0,
      "CostControls must not package CoE flows.");
    const customizations = path.join(directory, "Other", "Customizations.xml");
    if (existsSync(customizations)) {
      const logicalNames = [...readFileSync(customizations, "utf8")
        .matchAll(/<connectionreference\s+connectionreferencelogicalname="([^"]+)"/g)].map(([, name]) => name);
      assert.deepEqual(logicalNames, ["msftcsa_MACCostControlsConnRef"],
        "CostControls must package only its custom-connector connection reference.");
    }
    const connectorDirectory = path.join(directory, "Connectors");
    const definitions = readdirSync(connectorDirectory).filter((name) => name.endsWith("_openapidefinition.json"));
    assert.equal(definitions.length, 1, "CostControls must package exactly its own connector definition.");
    const operationIds = (definition) => new Set(Object.values(definition.paths ?? {})
      .flatMap((route) => Object.values(route)).filter((operation) => operation?.operationId)
      .map((operation) => operation.operationId));
    const required = operationIds(JSON.parse(readFileSync(new URL("../connectors/CostControlsCustomConnector/apiDefinition.swagger.json", import.meta.url), "utf8")));
    const actual = operationIds(JSON.parse(readFileSync(path.join(connectorDirectory, definitions[0]), "utf8")));
    assert.ok([...required].every((id) => actual.has(id)),
      "CostControls solution connector is stale or incomplete. Capture the updated real connector; do not distribute the earlier snapshot.");
  } else {
    const connectorDirectory = path.join(directory, "Connectors");
    assert.ok(!existsSync(connectorDirectory)
      || !readdirSync(connectorDirectory).some((file) => file.toLowerCase().includes("costcontrosl")),
    "CoE solution still owns CostControls connector components. Remove them from the CoE solution during authorized cutover; importing unmanaged source does not delete old components.");
    for (const file of ["Customizations.xml", "Solution.xml"]) {
      const source = path.join(directory, "Other", file);
      assert.ok(!existsSync(source) || !/msftcsa_(?:MACCostControls|5Fcostcontrosl)/i.test(readFileSync(source, "utf8")),
        "CoE solution still includes CostControls references or component ownership.");
    }
  }

}

export function verifyBuiltBundle(directory, dist, entryPoint = "index.html") {
  const appDirectory = path.join(directory, "CanvasApps");
  const metadata = readdirSync(appDirectory).filter((name) => name.endsWith(".meta.xml"));
  assert.equal(metadata.length, 1, "Expected exactly one app when verifying its built bundle.");
  const bundleName = `${metadata[0].slice(0, -".meta.xml".length)}_CodeAppPackages`;
  const bundle = path.join(appDirectory, bundleName);
  function hashes(root, folder = root) {
    return readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en")).flatMap((entry) => {
      const file = path.join(folder, entry.name);
      assert.ok(!entry.isSymbolicLink(), "Built bundles cannot contain symbolic links.");
      return entry.isDirectory() ? hashes(root, file)
        : [[path.relative(root, file).split(path.sep).join("/"), createHash("sha256").update(readFileSync(file)).digest("hex")]];
    });
  }
  const expected = hashes(dist);
  assert.deepEqual(hashes(bundle), expected, "Exported Code App bundle does not match the freshly built source assets.");
  const xml = readFileSync(path.join(appDirectory, metadata[0]), "utf8");
  const prefix = `/CanvasApps/${bundleName}/`;
  const packageUris = [...xml.matchAll(/<CodeAppPackageUri>([^<]+)<\/CodeAppPackageUri>/g)].map(([, uri]) => uri);
  assert.equal(packageUris[0], `${prefix}${entryPoint}_ContentType_text/html`,
    "Configured HTML entry point must be the first package URI with text/html content type.");
  const uris = packageUris.map((uri) => {
    assert.ok(uri.startsWith(prefix) && uri.includes("_ContentType_"), "Invalid Code App package URI.");
    return uri.slice(prefix.length).split("_ContentType_")[0];
  });
  assert.deepEqual(uris.sort(), expected.map(([file]) => file).sort(), "Exported package URIs do not reference the complete built bundle.");
}

function main() {
  const { values } = parseArgs({
    options: { xml: { type: "string" }, config: { type: "string" } },
  });
  if (!values.xml) {
    throw new Error("Usage: node scripts/verify-code-app-export.mjs --xml <exported-customizations-or-app-meta.xml> [--config <modern-power.config.json>]");
  }
  const configPath = values.config ?? fileURLToPath(new URL("../PP-CoE-CodeApp/power.config.json", import.meta.url));
  verifyCodeAppExport(readFileSync(values.xml, "utf8"), JSON.parse(readFileSync(configPath, "utf8")));
  console.log("Export verified: logical references, HTTP solution dependencies and complete flow dependency graph match the app configuration.");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`Export verification failed: ${error.message}`);
    process.exitCode = 1;
  }
}
