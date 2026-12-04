import { readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { readJsonElement } from "./verify-code-app-export.mjs";

function parseExportJson(text) {
  try { return JSON.parse(text); }
  catch { throw new Error("Export contains invalid JSON; the raw export was not accepted."); }
}

function stripBindings(value) {
  if (Array.isArray(value)) return value.map(stripBindings);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !["sharedConnectionId", "connectionId", "connectionName"].includes(key))
    .map(([key, child]) => [key, stripBindings(child)]));
}

function mapAppReferences(text, transform) {
  return text.replace(/<ConnectionReferences>[\s\S]*?<\/ConnectionReferences>/g, (element) => {
    const references = transform(readJsonElement(element, "ConnectionReferences"));
    const encoded = JSON.stringify(references)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return `<ConnectionReferences>${encoded}</ConnectionReferences>`;
  });
}

function safeJson(value) {
  if (Array.isArray(value)) return value.map(safeJson);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, child]) => {
    if (/^(clientSecret|clientId)$/i.test(key) && typeof child === "string"
      && !/^@environmentVariables\("[A-Za-z0-9_]+"\)$/.test(child)) {
      throw new Error("Export contains literal OAuth client settings. Use solution environment-variable references before capturing source.");
    }
    if (/^(access_token|refresh_token|authorization|password)$/i.test(key)
      && typeof child === "string" && child && !child.startsWith("@")) {
      throw new Error("Export contains credential-like data; the raw export must remain private.");
    }
    return [key, safeJson(child)];
  }));
}

function filesIn(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error("Export must not contain symbolic links.");
    if (entry.isDirectory() && (entry.name.endsWith("_CodeAppPackages")
      || entry.name.toLowerCase() === "environmentvariablevalues")) {
      rmSync(file, { recursive: true, force: true });
      return [];
    }
    if (entry.isFile() && /^environmentvariablevalues\./i.test(entry.name)) {
      rmSync(file);
      return [];
    }
    return entry.isDirectory() ? filesIn(file) : [file];
  });
}

export function sanitizeSolution(directory) {
  for (const file of filesIn(directory)) {
    if (!/\.(json|xml)$/i.test(file)) continue;
    let text = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
    if (file.endsWith(".meta.xml")) {
      text = mapAppReferences(text, (references) => {
        // Connector display icons can contain export-generated, signed asset URLs.
        for (const reference of Object.values(references)) delete reference.iconUri;
        return references;
      });
    }
    if (/[?&](?:amp;)?(?:sig|client_secret|access_token)=/i.test(text)
      || /\bBearer\s+[a-z0-9_.-]+/i.test(text)) {
      throw new Error("Export contains a signed URL or bearer credential; no sanitized source was accepted.");
    }
    if (file.endsWith(".json")) {
      const value = safeJson(parseExportJson(text));
      // Only solution connection-reference objects carry source bindings.
      if (value.properties?.connectionReferences) {
        value.properties.connectionReferences = stripBindings(value.properties.connectionReferences);
      }
      text = `${JSON.stringify(value, null, 2)}\n`;
    } else {
      text = mapAppReferences(text, stripBindings);
      text = text.replace(/<connectionid>[\s\S]*?<\/connectionid>/gi, "");
      if (file.toLowerCase().includes("environmentvariabledefinition")) {
        text = text.replace(/<environmentvariablevalues(?:\s[^>]*)?>[\s\S]*?<\/environmentvariablevalues>/gi, "");
        text = text.replace(/<defaultvalue>[\s\S]*?<\/defaultvalue>/gi, "");
      }
    }
    writeFileSync(file, text, "utf8");
  }
}
