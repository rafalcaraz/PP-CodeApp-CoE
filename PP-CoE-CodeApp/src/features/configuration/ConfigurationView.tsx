import { useCallback, useEffect, useState } from "react";
import { Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, Select, Text, makeStyles, tokens } from "@fluentui/react-components";
import { useNavigate } from "react-router-dom";
import { ErrorPane, LoadingPane } from "../../components/Status";
import type { Configuration } from "../../shared/saved-configurations";
import { browserConfigurations, configurationHref, configurationStore, importBrowserConfiguration, validConfiguration, type BrowserConfiguration } from "./data";

const useStyles = makeStyles({
  root: { display: "flex", flexDirection: "column", gap: tokens.spacingVerticalL, minWidth: 0 },
  toolbar: { display: "flex", flexWrap: "wrap", alignItems: "end", gap: tokens.spacingHorizontalM },
  row: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: tokens.spacingHorizontalM, paddingBlock: tokens.spacingVerticalM, borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  label: { flex: "1 1 260px", overflowWrap: "anywhere", display: "flex", flexDirection: "column", gap: tokens.spacingVerticalXS },
  muted: { color: tokens.colorNeutralForeground3 },
});
export function ConfigurationView() {
  const styles = useStyles(), navigate = useNavigate();
  const [rows, setRows] = useState<Configuration[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("");
  const [target, setTarget] = useState<Configuration>();
  const [browser, setBrowser] = useState<BrowserConfiguration[]>();
  const [confirmed, setConfirmed] = useState(false);
  const [scope, setScope] = useState("");
  const [notice, setNotice] = useState("");
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [items, identity] = await Promise.all([configurationStore.list(), configurationStore.scope()]);
      setRows(items); setScope(identity.tenantId); setError("");
    } catch (cause) { setError(String(cause)); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void configurationStore.list().then(async (items) => {
    const identity = await configurationStore.scope();
    setRows(items); setScope(identity.tenantId); setLoading(false);
  }).catch((cause) => { setError(String(cause)); setLoading(false); }); }, []);
  const remove = async () => {
    if (!target || busy) return;
    setBusy(true);
    try { await configurationStore.remove(target); setTarget(undefined); await refresh(); }
    catch (cause) { setError(String(cause)); }
    finally { setBusy(false); }
  };
  const importOne = async (item: BrowserConfiguration) => {
    if (!confirmed || busy) return;
    setBusy(true);
    try {
      await importBrowserConfiguration(item);
      setNotice(`Verified ${item.name} in Dataverse. Browser original retained.`);
      await refresh();
    } catch (cause) { setError(String(cause)); }
    finally { setBusy(false); }
  };
  const filtered = rows.filter((r) => (!kind || r.record.kind === kind) && `${r.record.name} ${r.record.key}`.toLowerCase().includes(search.toLowerCase()));
  return <div className={styles.root}>
    <Text as="h1" size={600} weight="semibold">Configuration</Text>
    <Text className={styles.muted}>Manage saved queries, Maker Research templates, dashboards and personal table views in Dataverse. Dataverse roles and record ownership control access; tenant labels are not a security boundary.</Text>
    <div className={styles.toolbar}>
      <Field label="Search configurations"><Input value={search} onChange={(_, data) => setSearch(data.value)} /></Field>
      <Field label="Configuration type"><Select value={kind} onChange={(_, data) => setKind(data.value)}>
        <option value="">All types</option><option value="query">Queries</option><option value="maker-research-query">Maker Research templates</option><option value="dashboard">Dashboards</option><option value="table-view">Table views</option><option value="favorite">Favorites</option>
      </Select></Field>
      <Button disabled={loading || busy} onClick={() => void refresh()}>Refresh</Button>
      <Button disabled={loading || busy || !scope} onClick={() => {
        try { setBrowser(browserConfigurations()); setConfirmed(false); } catch (cause) { setError(String(cause)); }
      }}>Review browser import</Button>
    </div>
    {error && <ErrorPane title="Configuration action failed" message={error} />}
    {notice && <Text role="status">{notice}</Text>}
    {loading ? <LoadingPane label="Loading saved configurations…" /> : !filtered.length ? <Text>No matching saved configurations.</Text> :
      <div aria-label="Saved configurations">{filtered.map((row) => {
        const href = configurationHref(row.record.kind, row.record.key);
        const invalid = row.error || !validConfiguration(row.record.kind, row.envelope?.value);
        return <div className={styles.row} key={row.record.id}>
          <div className={styles.label}><Text weight="semibold">{row.record.name}</Text><Text className={styles.muted}>{row.record.kind} · {row.record.key}</Text>
            {invalid && <Text role="alert">{row.error || "Unsupported payload"} — existing data preserved.</Text>}</div>
          <Button disabled={!href || !!invalid || busy} onClick={() => href && navigate(href)}>Open</Button>
          <Button disabled={busy || !!row.error} onClick={() => setTarget(row)}>Delete</Button>
        </div>;
      })}</div>}
    {browser && <section className={styles.root} aria-label="Browser import">
      <Text as="h2" size={500} weight="semibold">Review browser configurations</Text>
      <Text>Legacy browser records have no trusted tenant scope. Import only records that belong to authenticated tenant {scope}. Import never removes browser originals or replaces a different remote record.</Text>
      <Checkbox label="I verified these browser records belong to this tenant and my account" checked={confirmed} onChange={(_, data) => setConfirmed(data.checked === true)} />
      {!browser.length && <Text>No supported browser configurations found.</Text>}
      {browser.map((item, index) => <div className={styles.row} key={`${item.kind}:${item.key}:${index}`}>
        <div className={styles.label}><Text>{item.name}</Text><Text className={styles.muted}>{item.kind}</Text>{item.error && <Text role="alert">{item.error}</Text>}</div>
        <Button disabled={!confirmed || busy || !!item.error} onClick={() => void importOne(item)}>Import and verify</Button>
      </div>)}
      <Button disabled={busy} onClick={() => setBrowser(undefined)}>Close import review</Button>
    </section>}
    <Dialog open={!!target} onOpenChange={(_, data) => { if (!data.open && !busy) setTarget(undefined); }}>
      <DialogSurface><DialogBody><DialogTitle>Delete saved configuration?</DialogTitle>
        <DialogContent>{target?.record.name} will be removed from active configurations. Existing query snapshots in dashboard tiles are unchanged. Retained revisions remain subject to Dataverse retention.
          {error && <Text role="alert">{error}</Text>}</DialogContent>
        <DialogActions><Button disabled={busy} onClick={() => setTarget(undefined)}>Cancel</Button><Button appearance="primary" disabled={busy} onClick={() => void remove()}>Delete configuration</Button></DialogActions>
      </DialogBody></DialogSurface>
    </Dialog>
  </div>;
}
