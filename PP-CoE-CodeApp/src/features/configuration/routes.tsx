import { lazy } from "react";
import { Route } from "react-router-dom";
const ConfigurationView = lazy(() => import("./ConfigurationView").then((m) => ({ default: m.ConfigurationView })));
export function configurationRoutes() { return <Route path="/configuration" element={<ConfigurationView />} />; }
