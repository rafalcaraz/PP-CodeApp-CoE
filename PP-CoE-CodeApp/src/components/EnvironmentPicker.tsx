import { useEffect, useState } from "react";
import {
  Button,
  Combobox,
  Field,
  Option,
  makeStyles,
  tokens,
  type ComboboxProps,
} from "@fluentui/react-components";
import { listEnvironments, type EnvironmentRow } from "../data/inventory";

const useStyles = makeStyles({
  root: {
    minWidth: "min(240px, 100%)",
    maxWidth: "100%",
  },
  hint: {
    color: tokens.colorNeutralForeground3,
    fontSize: tokens.fontSizeBase200,
  },
});

interface EnvironmentPickerProps {
  /** Selected environment id, or `undefined` for "All environments". */
  value: string | undefined;
  onChange: (envId: string | undefined) => void;
  placeholder?: string;
  /** Forwarded to the searchable environment control. */
  dropdownProps?: Partial<ComboboxProps>;
}

const ALL_OPTION = "__all__";

/** Loads all environment pages; filters by display name or ID without changing scope. */
export function EnvironmentPicker({
  value,
  onChange,
  placeholder = "All environments",
  dropdownProps,
}: EnvironmentPickerProps) {
  const styles = useStyles();
  const [envs, setEnvs] = useState<EnvironmentRow[]>([]);
  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState<string>();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await listEnvironments();
        if (cancelled) return;
        if (res.ok) {
          setEnvs(res.data);
          setPhase("ready");
        } else {
          setError(res.error);
          setPhase("error");
        }
      } catch (cause) {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : String(cause));
          setPhase("error");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const selectedValue = value ?? ALL_OPTION;
  const selectedText =
    !value
      ? placeholder
      : envs.find((e) => e.id === value)?.displayName || value;

  return (
    <Field label="Environment" validationState={phase === "error" ? "error" : "none"}
      validationMessage={error ? `Couldn't load environments. ${error}` : undefined}
      hint={phase === "loading" ? "Loading all environments..." : undefined}>
    <Combobox
      className={styles.root}
      placeholder={selectedText}
      value={search ?? selectedText}
      selectedOptions={[selectedValue]}
      onChange={(event) => setSearch(event.target.value)}
      onOpenChange={(_, data) => setSearch(data.open ? "" : undefined)}
      onBlur={() => setSearch(undefined)}
      onOptionSelect={(_e, data) => {
        const opt = data.optionValue;
        if (!opt) return;
        if (opt === ALL_OPTION) onChange(undefined);
        else onChange(opt);
        setSearch(undefined);
      }}
      disabled={phase === "loading"}
      {...dropdownProps}
    >
      <Option value={ALL_OPTION} text={placeholder}>
        {placeholder}
      </Option>
      {envs.filter((env) => `${env.displayName} ${env.id}`.toLowerCase().includes((search ?? "").toLowerCase())).map((env) => (
        <Option key={env.id} value={env.id} text={env.displayName || env.id}>
          {env.displayName || env.id}
          <span className={styles.hint}> ({env.id})</span>
        </Option>
      ))}
      {phase === "ready" && search && !envs.some((env) => `${env.displayName} ${env.id}`.toLowerCase().includes(search.toLowerCase())) &&
        <Option disabled text="No matching environments">No matching environments</Option>}
    </Combobox>
    {phase === "error" && <Button onClick={() => {
      setPhase("loading"); setError(""); setAttempt((value) => value + 1);
    }}>Retry environments</Button>}
    </Field>
  );
}
