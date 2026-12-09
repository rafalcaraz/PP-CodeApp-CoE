import { lazy } from "react";
import { Route } from "react-router-dom";

const AttestationRoute = lazy(() => import("./AttestationsView").then((module) => ({ default: module.AttestationRoute })));

export function attestationsRoutes() {
  return [
    <Route key="attestations" path="/attestations" element={<AttestationRoute />} />,
    <Route key="attestation-detail" path="/attestations/:campaignId" element={<AttestationRoute />} />,
  ];
}
