import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";
import {
  Button, DrawerBody, DrawerHeader, DrawerHeaderTitle, OverlayDrawer, makeStyles, tokens, useRestoreFocusTarget,
} from "@fluentui/react-components";
import { DismissRegular, NavigationRegular } from "@fluentui/react-icons";
import { SideNav } from "../components/SideNav";

const useStyles = makeStyles({
  desktop: { display: "flex", minHeight: 0 },
  mobile: { padding: tokens.spacingHorizontalS },
  drawer: { width: "min(320px, 100vw)", maxWidth: "100vw" },
  body: { padding: 0, "& nav": { width: "100%", minWidth: 0, boxSizing: "border-box", overflowY: "visible" } },
});

function subscribeWidth(listener: () => void) {
  const query = window.matchMedia("(max-width: 900px)");
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}
const isNarrow = () => window.matchMedia("(max-width: 900px)").matches;

export function ResponsiveNavigation() {
  const styles = useStyles();
  const location = useLocation();
  const restoreFocusTarget = useRestoreFocusTarget();
  const narrow = useSyncExternalStore(subscribeWidth, isNarrow, () => false);
  const desktopNav = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState({ locationKey: location.key, narrow, open: false, restoreDesktopFocus: false });
  if (menu.locationKey !== location.key || menu.narrow !== narrow) {
    setMenu({ locationKey: location.key, narrow, open: false, restoreDesktopFocus: menu.open && !narrow });
  }
  useEffect(() => {
    if (menu.restoreDesktopFocus) {
      const nav = desktopNav.current;
      (nav?.querySelector<HTMLElement>('[aria-selected="true"]') ?? nav?.querySelector<HTMLElement>("button, a[href]"))?.focus();
    }
  }, [menu.restoreDesktopFocus]);
  const open = narrow && menu.locationKey === location.key && menu.narrow === narrow && menu.open;
  const close = () => setMenu((current) => ({ ...current, open: false }));
  return <>
    <div ref={desktopNav} className={styles.desktop}>{!narrow && <SideNav />}</div>
    {narrow && <div className={styles.mobile}>
      <Button {...restoreFocusTarget} icon={<NavigationRegular />} aria-expanded={open} onClick={() => setMenu({ locationKey: location.key, narrow, open: true, restoreDesktopFocus: false })}>Navigation</Button>
    </div>}
    {narrow && <OverlayDrawer open={open} aria-label="Primary navigation" position="start" className={styles.drawer} onOpenChange={(_, data) => {
      if (!data.open) close();
    }}>
      <DrawerHeader><DrawerHeaderTitle action={<Button appearance="subtle" icon={<DismissRegular />}
        aria-label="Close navigation" onClick={close} />}>Navigation</DrawerHeaderTitle></DrawerHeader>
      <DrawerBody className={styles.body}>{open && <SideNav />}</DrawerBody>
    </OverlayDrawer>}
  </>;
}
