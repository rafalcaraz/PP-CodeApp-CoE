#!/usr/bin/env node
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { codeApp, readAppConfig, requireProvisioned, solutionSource } from "./code-apps.mjs";
import { runCommand } from "./push-code-app.mjs";
import { verifyBuiltBundle, verifySolutionDirectory } from "./verify-code-app-export.mjs";
import { sanitizeSolution } from "./solution-snapshot.mjs";

const mimeTypes = {
  ".html": "text/html", ".js": "application/javascript", ".css": "text/css",
  ".svg": "image/svg+xml", ".json": "application/json", ".map": "application/json",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".gif": "image/gif", ".webp": "image/webp", ".woff": "font/woff",
  ".woff2": "font/woff2", ".ico": "image/x-icon", ".txt": "text/plain",
};

function filesIn(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error("Solution inputs must not contain symbolic links.");
    return entry.isDirectory() ? filesIn(file) : [file];
  });
}

export function bundleMetadata(xml, appName, files, entryPoint = "index.html") {
  if (!/<CodeAppPackageUris>[\s\S]*?<\/CodeAppPackageUris>/.test(xml)) {
    throw new Error("Exported app metadata has no CodeAppPackageUris block.");
  }
  if (!files.includes(entryPoint) || path.extname(entryPoint).toLowerCase() !== ".html") {
    throw new Error("Bundle must contain the configured HTML entry point.");
  }
  // The player opens the first package URI, not the alphabetically first asset.
  const entries = [entryPoint, ...files.filter((file) => file !== entryPoint).sort()].map((file) => {
    const mime = mimeTypes[path.extname(file).toLowerCase()];
    if (!mime || /[<>&"']/.test(file)) throw new Error(`Unsupported bundle filename: ${file}`);
    return `    <CodeAppPackageUri>/CanvasApps/${appName}_CodeAppPackages/${file}_ContentType_${mime}</CodeAppPackageUri>`;
  });
  return xml.replace(/<CodeAppPackageUris>[\s\S]*?<\/CodeAppPackageUris>/,
    `<CodeAppPackageUris>\n${entries.join("\n")}\n  </CodeAppPackageUris>`);
}

export function packSolution({ app = codeApp(), managed = false, output, run = runCommand } = {}) {
  const config = readAppConfig(app);
  requireProvisioned(app, config);
  const source = solutionSource(app, managed);
  verifySolutionDirectory(source.directory, config);
  if (managed) {
    const unmanaged = solutionSource(app);
    if (unmanaged.version !== source.version || unmanaged.appName !== source.appName) {
      throw new Error("Managed and unmanaged baselines must describe the same app and solution version.");
    }
    verifySolutionDirectory(unmanaged.directory, config);
  }
  const outputDirectory = path.resolve(output ?? path.join(app.root, "solution", "out", app.key));
  const type = managed ? "Managed" : "Unmanaged";
  const filename = `${app.solutionName}_v${source.version}_${type.toLowerCase()}.zip`;
  const zip = path.join(outputDirectory, filename);
  if (existsSync(zip) || existsSync(`${zip}.provenance.json`)) {
    throw new Error("Output already exists; choose a fresh output directory instead of overwriting an earlier artifact.");
  }
  const working = mkdtempSync(path.join(tmpdir(), "ppcoe-pack-"));
  try {
    const stage = path.join(working, "source");
    cpSync(source.directory, stage, { recursive: true });
    sanitizeSolution(stage);
    const dist = path.join(app.appDirectory, "dist");
    rmSync(dist, { recursive: true, force: true });
    run("npm", ["run", "build"], app.appDirectory);
    if (!existsSync(path.join(dist, config.buildEntryPoint))) throw new Error("Fresh build has no entry point.");
    const bundle = path.join(stage, "CanvasApps", `${source.appName}_CodeAppPackages`);
    rmSync(bundle, { recursive: true, force: true });
    cpSync(dist, bundle, { recursive: true });
    const metadata = path.join(stage, "CanvasApps", `${source.appName}.meta.xml`);
    writeFileSync(metadata, bundleMetadata(readFileSync(metadata, "utf8"), source.appName,
      filesIn(dist).map((file) => path.relative(dist, file).split(path.sep).join("/")), config.buildEntryPoint));
    const stagedZip = path.join(working, filename);
    run("pac", ["solution", "pack", "--folder", stage, "--zipFile", stagedZip, "--packageType", type], app.root);
    if (!existsSync(stagedZip)) throw new Error("PAC did not produce the requested solution ZIP.");
    const check = path.join(working, "verified");
    run("pac", ["solution", "unpack", "--zipFile", stagedZip, "--folder", check, "--packageType", type], app.root);
    verifySolutionDirectory(check, config);
    verifyBuiltBundle(check, dist, config.buildEntryPoint);
    mkdirSync(outputDirectory, { recursive: true });
    const provenance = {
      app: app.key, solution: app.solutionName, version: source.version, packageType: type,
      commit: process.env.GITHUB_SHA ?? null,
      sha256: createHash("sha256").update(readFileSync(stagedZip)).digest("hex"),
    };
    cpSync(stagedZip, zip);
    writeFileSync(`${zip}.provenance.json`, `${JSON.stringify(provenance, null, 2)}\n`);
    return { zip, ...provenance };
  } finally {
    rmSync(working, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: {
      app: { type: "string", default: "coe" }, managed: { type: "boolean" }, output: { type: "string" },
    } });
    const result = packSolution({ app: codeApp(values.app), managed: values.managed, output: values.output });
    console.log(`Verified source-built artifact: ${result.zip}\nDestination import, binding and consent remain unverified.`);
  } catch (error) {
    console.error(`Pack failed: ${error.message}`);
    process.exitCode = 1;
  }
}
