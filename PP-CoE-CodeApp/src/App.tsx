import { Suspense, useEffect } from "react";
import {
  FluentProvider,
  webLightTheme,
  makeStyles,
  tokens,
} from "@fluentui/react-components";
import { HashRouter, Route, Routes } from "react-router-dom";
import { ResponsiveNavigation } from "./app/ResponsiveNavigation";
import { WorkspaceBoundary } from "./app/WorkspaceBoundary";
import { TopBar } from "./components/TopBar";
import { UserLookupProvider } from "./components/UserLookupProvider";
import { AdminAccessGate } from "./components/AdminAccessGate";
import { LoadingPane } from "./components/Status";
import { HomeRedirect } from "./app/HomeRedirect";
import { FeatureFlagsProvider } from "./featureFlags";
import { loadCatalog } from "./shared/connector-catalog";

// ---------------------------------------------------------------------------
// Feature-slice routing.
//
// Each feature exports a `<feature>Routes()` function from its own
// `routes.tsx` that returns the `<Route>` elements for that feature
// (lazy-loaded at the feature boundary). Adding a new feature now means
// creating one folder + adding one import + one spread here — no central
// registry to corrupt.
//
// HomeRedirect stays eager — it's tiny and is the landing route, so lazy
// loading would add a Suspense fallback flash on cold boot for no win.
// ---------------------------------------------------------------------------
import { agentsRoutes } from "./features/agents";
import { appsRoutes } from "./features/apps";
import { managedAppsRoutes, ManagedAppsMoveStatus, GroupGovernanceInspector } from "./features/managed-apps";
import { flowsRoutes } from "./features/flows";
import { environmentsRoutes } from "./features/environments";
import { environmentGroupsRoutes } from "./features/environment-groups";
import { dashboardsRoutes } from "./features/dashboards";
import { zonesRoutes } from "./features/zones";
import { securityRoutes } from "./features/security";
import { queriesRoutes } from "./features/queries";
import { attestationsRoutes } from "./features/attestations";
import { connectorsRoutes } from "./features/connectors";
import { deepInventoryRoutes } from "./features/deep-inventory";
import { settingsRoutes } from "./features/settings";
import { configurationRoutes } from "./features/configuration";
import { connectorPlaygroundRoutes } from "./features/connector-playground";
import { powerPlatformApiRoutes } from "./features/power-platform-api";
import { costControlsRoutes } from "./features/cost-controls";

const useStyles = makeStyles({
  app: {
    height: "100vh",
    display: "flex",
    flexDirection: "column",
    backgroundColor: tokens.colorNeutralBackground1,
  },
  body: {
    flex: 1,
    minHeight: 0,
    display: "flex",
    "@media (max-width: 900px)": { flexDirection: "column" },
  },
  content: {
    containerType: "inline-size",
    flex: 1,
    minWidth: 0,
    overflow: "auto",
    padding: tokens.spacingHorizontalXXL,
    "@media (max-width: 900px)": { padding: tokens.spacingHorizontalM },
  },
});

function AppShell() {
  const styles = useStyles();
  // Bootstrap the tenant connector catalog once on mount. QueryResources is
  // primary; the legacy environment probe is retained as a preview/sovereign
  // fallback. Consumers re-render when the cached snapshot lands.
  useEffect(() => {
    void loadCatalog();
  }, []);
  return (
    <div className={styles.app}>
      <TopBar />
      <ManagedAppsMoveStatus />
      <div className={styles.body}>
        <ResponsiveNavigation />
        <main className={styles.content}>
          {/* Single Suspense boundary catches every lazy route. The fallback
              is brief (chunk sizes are small and the browser caches them) so
              one shared spinner reads as a normal page-level loading state. */}
          <WorkspaceBoundary>
          <Suspense fallback={<LoadingPane label="Loading…" />}>
            <Routes>
              <Route path="/" element={<HomeRedirect />} />
              <Route path="/home" element={<HomeRedirect />} />
              {/* Feature routes — see src/features/<name>/routes.tsx */}
              {dashboardsRoutes()}
              {environmentGroupsRoutes(GroupGovernanceInspector)}
              {environmentsRoutes()}
              {appsRoutes()}
              {managedAppsRoutes()}
              {flowsRoutes()}
              {agentsRoutes()}
              {queriesRoutes()}
              {attestationsRoutes()}
              {connectorsRoutes()}
              {deepInventoryRoutes()}
              {settingsRoutes()}
              {configurationRoutes()}
              {connectorPlaygroundRoutes()}
              {powerPlatformApiRoutes()}
              {costControlsRoutes()}
              {securityRoutes()}
              {zonesRoutes()}
              <Route path="*" element={<HomeRedirect />} />
            </Routes>
          </Suspense>
          </WorkspaceBoundary>
        </main>
      </div>
    </div>
  );
}

function App() {
  return (
    <FluentProvider theme={webLightTheme}>
      <FeatureFlagsProvider>
        <HashRouter>
          <UserLookupProvider>
            <AdminAccessGate>
              <AppShell />
            </AdminAccessGate>
          </UserLookupProvider>
        </HashRouter>
      </FeatureFlagsProvider>
    </FluentProvider>
  );
}

export default App;
