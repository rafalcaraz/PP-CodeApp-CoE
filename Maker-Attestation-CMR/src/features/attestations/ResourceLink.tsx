import { Link, Text } from "@fluentui/react-components";
import { Open16Regular } from "@fluentui/react-icons";
import { resolveAttestationResourceLink, type AttestationItemView } from "@ppcoe/attestation-contract";

export function ResourceLink({ item }: { item: AttestationItemView }) {
  const link = resolveAttestationResourceLink(item);
  if (link.kind === "unavailable") return <Text size={200}>{link.reason}</Text>;
  return <>
    <Link href={link.url} target="_blank" rel="noopener noreferrer"
      aria-label={`${link.label}: ${item.resourceName} in ${item.environmentName} (opens in a new tab)`}
      title={link.description}>
      {link.label} <Open16Regular aria-hidden="true" />
    </Link>
    {link.kind === "portal" && <Text size={200}>{link.description}</Text>}
  </>;
}
