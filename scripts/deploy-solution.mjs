import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { codeApp, readAppConfig, requireProvisioned, solutionSource } from "./code-apps.mjs";
import { packSolution } from "./pack-solution.mjs";
import { pullSolution } from "./pull-solution.mjs";
import { runCommand } from "./push-code-app.mjs";
import { sanitizeSolution } from "./solution-snapshot.mjs";
import { readJsonElement, verifySolutionDirectory } from "./verify-code-app-export.mjs";

function fingerprintText(file, text) {
  const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  if (!file.endsWith(".meta.xml")) return normalized;
  return normalized.replace(/<ConnectionReferences>[\s\S]*?<\/ConnectionReferences>/g, (element) => {
    const references = readJsonElement(element, "ConnectionReferences");
    for (const reference of Object.values(references)) {
      if (reference.id?.toLowerCase() !== "/providers/microsoft.powerapps/apis/shared_logicflows") continue;
      for (const hints of [reference.parameterHints, reference.parameterHintsV2]) {
        if (/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(hints?.workflowEntityId?.value ?? "")
          && typeof hints?.workflowName?.value === "string") {
          // Exports regenerate runtime names; the stable workflow identity and graph remain hashed.
          hints.workflowName.value = "<export-runtime-name>";
        }
      }
    }
    const encoded = JSON.stringify(references).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return `<ConnectionReferences>${encoded}</ConnectionReferences>`;
  });
}

export function snapshotFingerprint(directory) {
  const hash = createHash("sha256");
  function walk(folder) {
    for (const entry of readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en"))) {
      const file = path.join(folder, entry.name);
      if (entry.isSymbolicLink()) throw new Error("Source snapshots cannot contain symbolic links.");
      if (entry.isDirectory()) walk(file);
      else {
        hash.update(path.relative(directory, file).split(path.sep).join("/")).update("\0");
        const content = readFileSync(file);
        hash.update(/\.(json|xml|txt)$/i.test(file)
          ? fingerprintText(file, content.toString("utf8"))
          : content);
        hash.update("\0");
      }
    }
  }
  walk(directory);
  return hash.digest("hex");
}

export function deploySolution({ app, environment, settings, expectedCloudSha256, output, run = runCommand }) {
  const config = readAppConfig(app);
  requireProvisioned(app, config);
  solutionSource(app);
  if (environment?.replace(/\/$/, "").toLowerCase() !== "https://ralop-prov.crm.dynamics.com") {
    throw new Error("Development deployment is restricted to the confirmed ralop-prov organization URL.");
  }
  if (!settings || !existsSync(settings) || !/^[a-f0-9]{64}$/.test(expectedCloudSha256 ?? "")) {
    throw new Error("Private deployment settings and an explicitly approved current-cloud snapshot SHA-256 are required.");
  }
  const settingsText = readFileSync(settings, "utf8");
  let deployment;
  try { deployment = JSON.parse(settingsText); }
  catch { throw new Error("Private deployment settings contain invalid JSON. No cloud operation was started."); }
  const references = deployment?.ConnectionReferences;
  if (!Array.isArray(references) || references.some((ref) => !ref || typeof ref.LogicalName !== "string")
    || new Set(references.map((ref) => ref.LogicalName)).size !== references.length) {
    throw new Error("Deployment settings must contain unambiguous logical connection-reference bindings.");
  }
  const httpBindings = [];
  for (const reference of Object.values(config.connectionReferences).filter((ref) => ref.xrmConnectionReferenceLogicalName)) {
    const binding = references.find((ref) => ref.LogicalName === reference.xrmConnectionReferenceLogicalName);
    if (!binding || typeof binding.ConnectionId !== "string" || !binding.ConnectionId.trim()
      || /[<>]/.test(binding.ConnectionId) || binding.ConnectorId?.toLowerCase() !== reference.id.toLowerCase()) {
      throw new Error("Deployment settings have a missing, placeholder or wrong-connector binding. No cloud operation was started.");
    }
    if (reference.id.toLowerCase().endsWith("/shared_webcontents")) httpBindings.push(binding.ConnectionId.toLowerCase());
  }
  if (new Set(httpBindings).size !== httpBindings.length) {
    throw new Error("Graph, licensing and Power Platform API require distinct HTTP audience bindings.");
  }
  if (!output || existsSync(output)) throw new Error("Choose a fresh output directory for verified sanitized snapshots.");
  // Retain the raw backup even on failure. It is never uploaded as an artifact.
  const backupDirectory = mkdtempSync(path.join(tmpdir(), `ppcoe-${app.key}-before-deploy-`));
  const backup = path.join(backupDirectory, "before-deploy.zip");
  const working = mkdtempSync(path.join(tmpdir(), "ppcoe-deploy-"));
  let attempted = false;
  try {
    run("pac", ["env", "who", "--environment", environment], app.root);
    const artifact = packSolution({ app, output: path.join(working, "artifacts"), run });
    run("pac", ["solution", "export", "--environment", environment, "--name", app.solutionName,
      "--path", backup, "--managed", "false"], app.root);
    if (!existsSync(backup)) throw new Error("Backup export did not create its ZIP.");
    const before = path.join(working, "before");
    run("pac", ["solution", "unpack", "--zipFile", backup, "--folder", before, "--packageType", "Unmanaged"], app.root);
    const privateSnapshot = path.join(working, "before-sanitized");
    cpSync(before, privateSnapshot, { recursive: true });
    sanitizeSolution(privateSnapshot);
    if (snapshotFingerprint(privateSnapshot) !== expectedCloudSha256) {
      throw new Error("Cloud state differs from the approved snapshot. Another publisher or maker may have changed it. Capture/review newer work; no import was attempted.");
    }
    attempted = true;
    run("pac", ["solution", "import", "--environment", environment, "--path", artifact.zip,
      "--settings-file", settings, "--publish-changes"], app.root);
    pullSolution({ app, environment, output, expectedBundle: path.join(app.appDirectory, "dist"), run });
    verifySolutionDirectory(path.join(output, "unmanaged", "src"), config);
    const fingerprint = snapshotFingerprint(path.join(output, "unmanaged", "src"));
    console.log(`Development import and fresh registration exports verified. Next approved-cloud snapshot SHA-256: ${fingerprint}`);
    return { fingerprint, backup };
  } catch (error) {
    const backupStatus = existsSync(backup) ? `Private backup retained: ${backup}` : "No backup ZIP was created.";
    throw new Error(`${attempted ? "Import was attempted; cloud state may have changed. No rollback was attempted. " : ""}${error.message} ${backupStatus}`);
  } finally {
    rmSync(working, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: {
      app: { type: "string" }, environment: { type: "string" }, settings: { type: "string" },
      "expected-cloud-sha256": { type: "string" }, output: { type: "string" }, fingerprint: { type: "string" },
    } });
    if (values.fingerprint) {
      console.log(snapshotFingerprint(values.fingerprint));
    } else {
      if (!values.app) throw new Error("--app is required.");
      deploySolution({ app: codeApp(values.app), environment: values.environment, settings: values.settings,
        expectedCloudSha256: values["expected-cloud-sha256"], output: values.output });
    }
  } catch (error) {
    console.error(`Development deployment failed: ${error.message}`);
    process.exitCode = 1;
  }
}
