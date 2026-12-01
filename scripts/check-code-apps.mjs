import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { codeApp, readAppConfig, solutionSource } from "./code-apps.mjs";
import { verifySolutionDirectory } from "./verify-code-app-export.mjs";

const coe = codeApp("coe");
const cost = codeApp("cost-controls");
const coeConfig = readAppConfig(coe);
const costConfig = readAppConfig(cost);
const costReference = "msftcsa_MACCostControlsConnRef";
assert.ok(!Object.values(coeConfig.connectionReferences).some((ref) => ref.xrmConnectionReferenceLogicalName === costReference),
  "CoE must not register the Cost Controls connector.");
const costReferences = Object.values(costConfig.connectionReferences);
assert.equal(costReferences.length, 1, "CostControls must register only its own custom connector.");
assert.equal(costReferences[0].xrmConnectionReferenceLogicalName, costReference);
assert.deepEqual(costConfig.databaseReferences ?? {}, {}, "CostControls must not register CoE's Dataverse dependency.");
assert.ok(!costConfig.appId || costConfig.appId !== coeConfig.appId, "The apps must not share a cloud identity.");

for (const app of [coe, cost]) {
  for (const managed of [false, true]) {
    const root = path.join(app.root, managed ? app.managedSolutionRoot : app.solutionRoot);
    if (!existsSync(path.join(root, "Other", "Solution.xml"))) {
      console.log(`${app.key}: ${managed ? "managed" : "unmanaged"} baseline not captured; packaging that type is blocked.`);
      continue;
    }
    const source = solutionSource(app, managed);
    verifySolutionDirectory(source.directory, readAppConfig(app));
    if (app.key === "coe") {
      for (const file of ["Other/Customizations.xml", "Other/Solution.xml"]) {
        assert.ok(!readFileSync(path.join(root, file), "utf8").includes("costcontrosl"),
          "CoE solution must not include the Cost Controls connector.");
      }
    }
  }
}
console.log("App registrations and available solution sources are isolated.");
