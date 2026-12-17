import type { ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { MessageBar, MessageBarBody, MessageBarTitle, makeStyles } from "@fluentui/react-components";

const useStyles = makeStyles({
  notice: { display: "none", "@container (max-width: 719px)": { display: "flex" } },
  workspace: { minWidth: 0, "@container (max-width: 719px)": { display: "none" } },
});

export function WorkspaceBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const styles = useStyles();
  const complex = /^\/(managed-apps|zones|security|cost-controls|tenant-scans|queries|maker-research|connector-playground|power-platform-api)(\/|$)/.test(pathname)
    || /^\/dashboards\/[^/]+/.test(pathname);
  if (!complex) return children;
  return <>
    <MessageBar className={styles.notice}>
      <MessageBarBody><MessageBarTitle>Use a wider window for this workspace</MessageBarTitle>
        This administration workspace needs at least 720 pixels of content width. Widen the Power Apps player or continue on a desktop.
        Navigation remains available to open lists, resource details and Settings.
      </MessageBarBody>
    </MessageBar>
    <div className={styles.workspace}>{children}</div>
  </>;
}
