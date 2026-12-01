import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = fileURLToPath(new URL("../", import.meta.url));

export function codeApp(name = "coe", root = repoRoot) {
  const registry = JSON.parse(readFileSync(new URL("../code-apps.json", import.meta.url), "utf8"));
  const app = registry[name];
  if (!app) throw new Error(`Unknown app "${name}". Choose ${Object.keys(registry).join(" or ")}.`);
  return { ...app, key: name, root, appDirectory: path.join(root, app.appRoot) };
}

export function readAppConfig(app) {
  return JSON.parse(readFileSync(path.join(app.appDirectory, "power.config.json"), "utf8"));
}

export function requireProvisioned(app, config = readAppConfig(app)) {
  const guid = /^(?!0{8}-0{4}-0{4}-0{4}-0{12}$)[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  if (!guid.test(config.appId ?? "") || !guid.test(config.environmentId ?? "")) {
    throw new Error(`${app.key} is not provisioned. Register its own Code App in the confirmed development environment, then capture its real configuration and solution baseline. No cloud operation was started.`);
  }
}

export function solutionSource(app, managed = false) {
  const directory = path.join(app.root, managed ? app.managedSolutionRoot : app.solutionRoot);
  const manifest = path.join(directory, "Other", "Solution.xml");
  if (!existsSync(manifest)) {
    throw new Error(`${app.key} has no ${managed ? "managed" : "unmanaged"} exported solution baseline. Capture and review a real export before packaging; package types cannot be manufactured by changing the Managed flag.`);
  }
  const xml = readFileSync(manifest, "utf8");
  if (xml.match(/<UniqueName>([^<]+)<\/UniqueName>/)?.[1] !== app.solutionName
    || xml.match(/<Managed>([01])<\/Managed>/)?.[1] !== (managed ? "1" : "0")) {
    throw new Error(`${app.key} solution name or exported package type does not match the requested package.`);
  }
  const version = xml.match(/<Version>([^<]+)<\/Version>/)?.[1];
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(version ?? "")) throw new Error("Expected a four-part exported solution version.");
  const canvasApps = path.join(directory, "CanvasApps");
  const files = existsSync(canvasApps) ? readdirSync(canvasApps).filter((file) => file.endsWith(".meta.xml")) : [];
  if (files.length !== 1) throw new Error(`${app.key} must contain exactly one exported app metadata file.`);
  return { directory, version, appName: files[0].slice(0, -".meta.xml".length) };
}
