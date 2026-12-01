import { lazy } from "react";
import { Navigate, Route } from "react-router-dom";

const CostControls = lazy(() => import("./CostControls").then((module) => ({ default: module.CostControls })));

export function costControlsRoutes() {
  return [
    <Route key="cost-controls" path="/cost-controls" element={<Navigate to="/cost-controls/power-platform" replace />} />,
    <Route key="cost-power-platform" path="/cost-controls/power-platform" element={<CostControls />} />,
  ];
}
