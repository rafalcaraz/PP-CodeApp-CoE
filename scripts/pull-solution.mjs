#!/usr/bin/env node
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { codeApp, readAppConfig, requireProvisioned, solutionSource } from "./code-apps.mjs";
import { runCommand } from "./push-code-app.mjs";
import { sanitizeSolution } from "./solution-snapshot.mjs";
import { verifyBuiltBundle, verifySolutionDirectory } from "./verify-code-app-export.mjs";

export function pullSolution({ app = codeApp(), environment, output, expectedBundle, run = runCommand } = {}) {
  if (!/^https:\/\/[a-z0-9.-]+\/?$/i.test(environment ?? "")) {
    throw new Error("Pass --environment with the explicitly confirmed development organization URL.");
  }
  if (!output || existsSync(output)) {
    throw new Error("Pass a new --output directory. Captures never overwrite tracked solution source automatically.");
  }
  const config = readAppConfig(app);
  requireProvisioned(app, config);
  const working = mkdtempSync(path.join(tmpdir(), "ppcoe-capture-"));
  try {
    run("pac", ["env", "who", "--environment", environment], app.root);
    for (const managed of [false, true]) {
      const type = managed ? "Managed" : "Unmanaged";
      const zip = path.join(working, `${type}.zip`);
      const unpacked = path.join(working, managed ? "managed" : "unmanaged", "src");
      run("pac", ["solution", "export", "--environment", environment, "--name", app.solutionName,
        "--path", zip, "--managed", String(managed)], app.root);
      if (!existsSync(zip)) throw new Error("Export did not create its ZIP.");
      run("pac", ["solution", "unpack", "--zipFile", zip, "--folder", unpacked, "--packageType", type], app.root);
      solutionSource({ ...app, root: unpacked, solutionRoot: ".", managedSolutionRoot: "." }, managed);
      verifySolutionDirectory(unpacked, config);
      if (expectedBundle) verifyBuiltBundle(unpacked, expectedBundle, config.buildEntryPoint);
      sanitizeSolution(unpacked);
      verifySolutionDirectory(unpacked, config);
    }
    cpSync(path.join(working, "unmanaged"), path.join(output, "unmanaged"), { recursive: true });
    cpSync(path.join(working, "managed"), path.join(output, "managed"), { recursive: true });
    return output;
  } finally {
    rmSync(working, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: {
      app: { type: "string", default: "coe" }, environment: { type: "string" }, output: { type: "string" },
    } });
    const output = pullSolution({ app: codeApp(values.app), environment: values.environment, output: values.output });
    console.log(`Verified, sanitized unmanaged/managed source captured at ${output}. Review both trees before replacing source and opening a PR. Raw exports were removed; nothing was committed or published.`);
  } catch (error) {
    console.error(`Capture failed: ${error.message}`);
    process.exitCode = 1;
  }
}
