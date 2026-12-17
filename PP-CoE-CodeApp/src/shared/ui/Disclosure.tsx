import type { ComponentProps, ReactNode } from "react";
import { makeStyles, mergeClasses, tokens } from "@fluentui/react-components";

const useStyles = makeStyles({
  root: {
    minWidth: 0,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    padding: tokens.spacingHorizontalM,
    color: tokens.colorNeutralForeground1,
  },
  summary: {
    boxSizing: "border-box",
    minHeight: "44px",
    padding: tokens.spacingHorizontalS,
    cursor: "pointer",
    fontSize: tokens.fontSizeBase300,
    fontWeight: tokens.fontWeightSemibold,
    lineHeight: tokens.lineHeightBase300,
    overflowWrap: "anywhere",
    borderRadius: tokens.borderRadiusSmall,
    ":hover": { backgroundColor: tokens.colorNeutralBackground1Hover },
    ":focus-visible": { outline: `2px solid ${tokens.colorStrokeFocus2}`, outlineOffset: "2px" },
    "::marker": { color: tokens.colorBrandForeground1 },
  },
  content: { minWidth: 0, paddingBlock: tokens.spacingVerticalS, overflowWrap: "anywhere" },
});

export function Disclosure({ summary, children, className, ...props }: ComponentProps<"details"> & { summary: ReactNode }) {
  const styles = useStyles();
  return <details {...props} className={mergeClasses(styles.root, className)}>
    <summary className={styles.summary}>{summary}</summary>
    <div className={styles.content}>{children}</div>
  </details>;
}
