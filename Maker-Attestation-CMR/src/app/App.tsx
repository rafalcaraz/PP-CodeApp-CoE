import { FluentProvider, makeStyles, tokens, webLightTheme } from "@fluentui/react-components";
import { TaskListSquareLtr24Regular } from "@fluentui/react-icons";
import { AttestationsView } from "../features/attestations";

const useStyles = makeStyles({
  app: { minHeight: "100dvh", backgroundColor: tokens.colorNeutralBackground2 },
  header: {
    display: "flex", alignItems: "center", gap: tokens.spacingHorizontalM,
    padding: `${tokens.spacingVerticalL} ${tokens.spacingHorizontalXXL}`,
    backgroundColor: tokens.colorNeutralBackground1,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    fontSize: tokens.fontSizeBase400, fontWeight: tokens.fontWeightSemibold,
  },
  icon: { color: tokens.colorBrandForeground1 },
  main: {
    maxWidth: "1280px", margin: "0 auto", padding: tokens.spacingHorizontalXXL,
    "@media (max-width: 600px)": { padding: tokens.spacingHorizontalL },
  },
});

export function App() {
  const styles = useStyles();
  return <FluentProvider theme={webLightTheme} className={styles.app}>
    <header className={styles.header}><TaskListSquareLtr24Regular className={styles.icon} aria-hidden />Maker attestation</header>
    <main className={styles.main}><AttestationsView /></main>
  </FluentProvider>;
}
