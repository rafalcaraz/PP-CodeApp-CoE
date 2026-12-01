import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registeredSources } from "./fixup-generated-app-metadata.mjs";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const json = (file) => JSON.parse(read(file));
const mac = "msftcsa_5fcostcontrosl_2dcustomconn_5f55e4fbc80e016c41";

test("registrations isolate the MAC connector and preserve CoE's independent Graph enrichment", () => {
  const coe = json("PP-CoE-CodeApp/power.config.json");
  const cost = json("CostControls-CodeApp/power.config.json");
  assert.equal(registeredSources(coe).has(mac), false);
  assert.equal(registeredSources(coe).has("webcontents"), true);
  assert.equal(registeredSources(coe).has("powerplatformadminv2"), true);
  assert.deepEqual([...registeredSources(cost)], [mac]);
  assert.equal(Object.values(cost.connectionReferences)[0].xrmConnectionReferenceLogicalName, "msftcsa_MACCostControlsConnRef");
  assert.notEqual(cost.appId, coe.appId);
  assert.deepEqual(cost.databaseReferences, {});
});

for (const app of ["PP-CoE-CodeApp", "CostControls-CodeApp"]) {
  test(`${app} generated registry exactly matches its local registrations`, () => {
    const config = json(`${app}/power.config.json`);
    const registry = JSON.parse(read(`${app}/.power/schemas/appschemas/dataSourcesInfo.ts`).match(/export const dataSourcesInfo = ([\s\S]*);\s*$/)[1]);
    assert.deepEqual(Object.keys(registry).sort(), [...registeredSources(config)].sort());
    const barrel = read(`${app}/src/generated/index.ts`);
    assert.equal(barrel.includes("CostControsl_CustomConn"), app === "CostControls-CodeApp");
    if (app === "CostControls-CodeApp") assert.doesNotMatch(barrel, /Aadusers|PowerPlatform|HTTPwith|logicflows/i);
  });
}
