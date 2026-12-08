import { lazy } from "react";
import { Route } from "react-router-dom";

const AttestationsView = lazy(() => import("./AttestationsView").then((module) => ({ default: module.AttestationsView })));

export function attestationsRoutes() {
  return [<Route key="attestations" path="/attestations" element={<AttestationsView />} />];
}
