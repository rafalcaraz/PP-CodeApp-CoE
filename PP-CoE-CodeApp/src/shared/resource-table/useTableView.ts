import { useEffect, useMemo, useRef, useState } from "react";
import { defaultView, isTableView, reconcileView, type TableView, type ViewColumn } from "./model";
import { readRowProperty } from "../record-properties";
import { configurationStore, type Configuration } from "../saved-configurations";

export interface ViewPersistence {
  key: string;
  storage?: "local" | "session";
}
export function useTableView<T>(columns: ViewColumn<T>[], persistence?: ViewPersistence, getCustomValue: (row: T, path: string) => unknown = readRowProperty,
  options?: { initialView?: TableView; onViewChange?: (view: TableView) => void }) {
  const [restored] = useState(() => {
    try {
      if (!persistence && options?.initialView) return { view: options.initialView, error: "" };
      const raw = persistence?.storage === "session" && sessionStorage.getItem(persistence.key);
      if (!raw) return { view: defaultView(columns), error: "" };
      const parsed: unknown = JSON.parse(raw);
      if (!isTableView(parsed)) throw new Error("Unsupported table preferences");
      return { view: parsed, error: "" };
    } catch (error) {
      return { view: defaultView(columns), error: `View preferences could not be restored: ${error instanceof Error ? error.message : String(error)}. Reset view to replace them.` };
    }
  });
  const [stored, setStored] = useState(restored.view);
  const [error, setError] = useState(restored.error);
  const [blocked, setBlocked] = useState(!!restored.error);
  const [loading, setLoading] = useState(!!persistence && persistence.storage !== "session");
  const [saving, setSaving] = useState(false);
  const previous = useRef<Configuration | undefined>(undefined);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const pending = useRef(0);
  const failed = useRef(false);
  const edited = useRef(false);
  const key = persistence?.key;
  const session = persistence?.storage === "session";
  useEffect(() => {
    let active = true;
    if (!key || session) return;
    queue.current = configurationStore.find("table-view", key).then((record) => {
      if (!active) return;
      previous.current = record;
      if (record && !record.envelope?.deleted) {
        if (record.error || !isTableView(record.envelope?.value)) throw new Error("Unsupported remote table preferences. Review Configuration; existing data is unchanged.");
        if (!edited.current) setStored(record.envelope.value);
      }
      setLoading(false);
    }).catch((cause) => {
      failed.current = true;
      if (active) { setBlocked(true); setLoading(false); setError(`View preferences could not be restored: ${String(cause)}`); }
    });
    return () => { active = false; };
  }, [key, session]);
  const effectiveColumns = useMemo(() => [
    ...columns,
    ...(stored.customColumns ?? []).map((column): ViewColumn<T> => ({
      id: column.id, label: column.label, kind: column.kind,
      value: (row) => getCustomValue(row, column.path),
    })),
  ], [columns, stored.customColumns, getCustomValue]);
  const view = useMemo(() => reconcileView(stored, effectiveColumns), [stored, effectiveColumns]);
  const change = (next: TableView, reset = false, persist = true) => {
    edited.current = true;
    setStored(next);
    options?.onViewChange?.(next);
    if (!persist) return;
    if (blocked && !session) { setError("View is active but not saved. Reload after resolving the configuration load error."); return; }
    if (blocked && !reset) return;
    if (reset) setBlocked(false);
    try {
      if (persistence && !session) {
        setSaving(true);
        pending.current += 1;
        queue.current = queue.current.then(async () => {
          if (failed.current) throw new Error("A previous save failed. Keep your view open and reload before retrying.");
          previous.current = await configurationStore.save("table-view", persistence.key, persistence.key, next, previous.current);
          setError("");
        }).catch((cause) => {
          failed.current = true;
          setError(`View is active but could not be saved: ${String(cause)}`);
        }).finally(() => { pending.current -= 1; if (pending.current === 0) setSaving(false); });
        return;
      }
      if (persistence) sessionStorage.setItem(persistence.key, JSON.stringify(next));
      setError("");
    } catch (cause) {
      setError(`View is active but could not be saved: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  };
  return { view, change, error, loading, saving, columns: effectiveColumns };
}
