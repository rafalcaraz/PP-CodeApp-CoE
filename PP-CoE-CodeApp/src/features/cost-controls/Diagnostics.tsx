import { Disclosure } from "../../shared/ui/Disclosure";
import { ResponseViewer } from "../../shared/api-explorer/ResponseViewer";

export function Diagnostics({ label, data }: { label: string; data: unknown }) {
  return <Disclosure summary={label}>
    <ResponseViewer sources={[{ label: "SDK response", ariaLabel: label, text: JSON.stringify(data, null, 2) ?? "No response body exposed." }]} />
  </Disclosure>;
}
