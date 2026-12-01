import { Suspense } from "react";
import { FluentProvider, Link, MessageBar, MessageBarBody, Text, makeStyles, tokens, webLightTheme } from "@fluentui/react-components";
import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import { LoadingPane } from "@ppcoe/api-explorer/Status";
import { costControlsRoutes } from "./features/cost-controls";
import { costManagementApiRoutes } from "./features/cost-management-api";
import config from "../power.config.json";

const useStyles = makeStyles({
  app: { minHeight: "100%", backgroundColor: tokens.colorNeutralBackground1 },
  navigation: {
    display: "flex", flexWrap: "wrap", gap: tokens.spacingHorizontalL,
    padding: tokens.spacingHorizontalL, borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  playgrounds: { display: "flex", alignItems: "baseline", gap: tokens.spacingHorizontalS },
  content: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalL, padding: tokens.spacingHorizontalL, minWidth: 0 },
});

export function AppRoutes() {
  return <Suspense fallback={<LoadingPane />}>
    <Routes>
      <Route path="/" element={<Navigate to="/cost-controls/reporting" replace />} />
      {costControlsRoutes()}
      {costManagementApiRoutes()}
      <Route path="*" element={<Navigate to="/cost-controls/reporting" replace />} />
    </Routes>
  </Suspense>;
}

export default function App() {
  const styles = useStyles();
  return <FluentProvider theme={webLightTheme} className={styles.app}>
    <HashRouter>
      <nav className={styles.navigation} aria-label="Cost Controls navigation">
        <Link href="#/cost-controls/reporting">Reporting</Link>
        <Link href="#/cost-controls/management">Management</Link>
        <div role="group" aria-label="Playgrounds" className={styles.playgrounds}>
          <Text size={200}>Playgrounds</Text>
          <Link href="#/cost-management-api">Cost Management API</Link>
        </div>
      </nav>
      <main className={styles.content}>
        {(!config.appId || !config.environmentId) && <MessageBar intent="warning"><MessageBarBody>
          Local source preview — this separate Code App has not been provisioned. Connector calls require its own app/environment registration, imported solution and delegated consent.
        </MessageBarBody></MessageBar>}
        <AppRoutes />
      </main>
    </HashRouter>
  </FluentProvider>;
}
