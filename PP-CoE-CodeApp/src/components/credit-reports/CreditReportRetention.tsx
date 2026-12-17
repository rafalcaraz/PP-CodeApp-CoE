import { Disclosure } from "../../shared/ui/Disclosure";
import { useEffect, useState } from "react";
import { Badge, Button, Checkbox, Text } from "@fluentui/react-components";
import {
  initializeCreditReportRetention, setCreditReportRetention, useCreditReportRetention,
} from "../../shared/credit-reports";
import { ErrorPane } from "../Status";
import { useCreditStyles } from "./styles";

export function CreditReportRetention() {
  const styles = useCreditStyles(), state = useCreditReportRetention();
  const [consent, setConsent] = useState(false);
  useEffect(() => { void initializeCreditReportRetention(); }, []);
  const status = !state.ready ? "Checking saved reports" : state.error ? "Report storage needs attention"
    : state.busy ? "Saving reports..." : state.enabled ? "Reports saved in this browser" : "Session only - reports are lost on reload";
  return <section className={styles.list} aria-label="Report storage">
    <Disclosure className={styles.list} summary={<>Report storage · <Badge appearance="outline">{status}</Badge></>}>
    <Text>Retention is opt-in. Saved originals and capture provenance contain tenant data and stay in this browser profile on this app origin. They are not encrypted by this app, synced across devices, or stored in Dataverse. Do not enable on a shared browser profile. Browser cleanup or eviction can remove history; keep ZIP backups.</Text>
    {!state.enabled && <Checkbox label="I consent to keeping these tenant reports in this browser profile" checked={consent} onChange={(_, data) => setConsent(data.checked === true)} />}
    <div className={styles.row}>
      <Button disabled={!state.ready || state.busy || (!state.enabled && !consent)} onClick={() => void setCreditReportRetention(true)}>
        {state.enabled ? "Save browser history again" : "Enable browser retention"}
      </Button>
      <Button disabled={!state.ready || state.busy} onClick={() => { setConsent(false); void setCreditReportRetention(false); }}>Disable and delete saved browser reports</Button>
    </div>
    {state.savedAt && <Text size={200}>Last browser save: {state.savedAt}. Limit: 100 MiB of originals. No automatic eviction by this app.</Text>}
    </Disclosure>
    {state.error && <ErrorPane title="Browser retention needs attention" message={state.error} />}
  </section>;
}
