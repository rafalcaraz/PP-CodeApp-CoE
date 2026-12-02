import { makeStyles, tokens } from "@fluentui/react-components";
import { CopyTextButton } from "@ppcoe/api-explorer/CopyTextButton";

const useStyles = makeStyles({
  root: {
    display: "inline-flex",
    alignItems: "center",
    flexWrap: "wrap",
    gap: tokens.spacingHorizontalXS,
    minWidth: 0,
    maxWidth: "100%",
  },
  label: {
    color: tokens.colorNeutralForeground2,
  },
  identifier: {
    display: "inline-flex",
    alignItems: "center",
    gap: tokens.spacingHorizontalXS,
    minWidth: 0,
    maxWidth: "100%",
  },
  value: {
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    overflowWrap: "anywhere",
    minWidth: 0,
    userSelect: "text",
  },
});

export function CopyableIdentifier({
  label,
  value,
  showLabel = false,
}: {
  label: string;
  value: string;
  showLabel?: boolean;
}) {
  const styles = useStyles();
  const hasValue = value.trim().length > 0;
  return (
    <span className={styles.root}>
      {showLabel && <span className={styles.label}>{label}:</span>}
      <span className={styles.identifier}>
        <span className={styles.value}>{hasValue ? value : "\u2014"}</span>
        {hasValue && <CopyTextButton key={value} text={value} label={`Copy ${label}`} iconOnly />}
      </span>
    </span>
  );
}
