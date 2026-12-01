import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { powerApps } from "@microsoft/power-apps-vite/plugin";
import { readFileSync } from "node:fs";

const config = JSON.parse(readFileSync(new URL("./power.config.json", import.meta.url), "utf8"));
const provisioned = Boolean(config.appId && config.environmentId);
export default defineConfig({
  // An unprovisioned app still builds and can be previewed entirely locally.
  plugins: [react(), ...(provisioned ? [powerApps()] : [])],
  server: { port: 3001, strictPort: true },
});
