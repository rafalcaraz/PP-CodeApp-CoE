import { Badge, Text, Title2 } from "@fluentui/react-components";
import { PowerPlatformCredits } from "./PowerPlatformCredits";
import { useCostStyles } from "./styles";

export function CostControls() {
  const styles = useCostStyles();
  return <div className={styles.root}>
    <header className={styles.header}>
      <div className={styles.row}><Title2 as="h1">Power Platform credit reports</Title2><Badge color="warning">Power Platform preview</Badge></div>
      <Text>Admins V2 reporting with Power Automate generation. Preview reporting; no MAC/Graph Cost Controls calls.</Text>
    </header>
    <PowerPlatformCredits />
  </div>;
}
