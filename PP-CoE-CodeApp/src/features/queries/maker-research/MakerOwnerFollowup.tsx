import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Card, Text } from "@fluentui/react-components";
import type { ResearchFollowupDefaults } from "../../../data/savedQueries";
import { groupMakerResources, resolveMakerIds, type IdentityOutcome } from "./discovery";
import { normalizeGuid, type ResearchResource } from "./model";
import { OutreachQueue } from "./OutreachQueue";
import type { ResearchViews } from "./resourceColumns";

export function MakerOwnerFollowup({ resources, makerId, columnViews, defaultDraft, environmentScope, runId, onNotice, onError }: {
  resources: ResearchResource[]; makerId: string; columnViews: ResearchViews; defaultDraft: ResearchFollowupDefaults;
  environmentScope: string; runId: string; onNotice: (text: string) => void; onError: (text: string) => void;
}) {
  const groups = useMemo(() => groupMakerResources(resources).filter((group) => group.id === normalizeGuid(makerId) && group.owned.length), [resources, makerId]);
  const [results, setResults] = useState(new Map<string, IdentityOutcome>());
  const [prepared, setPrepared] = useState(false), [busy, setBusy] = useState(false);
  const generation = useRef(0), busyRef = useRef(false);
  useEffect(() => () => { generation.current++; }, []);
  const prepare = async () => {
    if (busyRef.current) return;
    const id = normalizeGuid(makerId), version = ++generation.current;
    busyRef.current = true; setBusy(true); setPrepared(true);
    setResults(new Map([[id, { status: "pending" }]]));
    try {
      await resolveMakerIds([id], (key, outcome) => setResults(new Map([[key, outcome]])), () => version !== generation.current);
    } finally { if (version === generation.current) { busyRef.current = false; setBusy(false); } }
  };
  return <Card>
    <Text as="h2" size={500} weight="semibold">Owner follow-up - simulation only</Text>
    <Text>This is separate from the investigation draft. Only matching resources currently owned by this maker are included, never resources now owned by somebody else.</Text>
    {!groups.length ? <Text>No matching resources are currently owned by this maker. There is no eligible owner follow-up.</Text> : <>
      <Text>{groups[0].owned.length} of {resources.length} matching resources are currently owned by this maker.</Text>
      {busy ? <Button onClick={() => { generation.current++; busyRef.current = false; setBusy(false); }}>Cancel owner lookup</Button> :
        <Button onClick={() => void prepare()}>{prepared ? "Retry owner lookup" : "Prepare owner follow-up"}</Button>}
      {prepared && <OutreachQueue groups={groups} results={results} busy={busy} columnViews={columnViews}
        defaultDraft={defaultDraft} environmentScope={environmentScope} runId={runId} activeId={normalizeGuid(makerId)}
        onActiveChange={() => {}} onNotice={onNotice} onError={onError} />}
    </>}
  </Card>;
}
