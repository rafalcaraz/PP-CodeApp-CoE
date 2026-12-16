import { makeStyles, tokens } from "@fluentui/react-components";

const useStyles = makeStyles({
  preview: {
    width: "100%", height: "420px", boxSizing: "border-box",
    border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground1,
  },
});

export function OutreachEmailPreview({ html }: { html: string }) {
  const styles = useStyles();
  const document = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Email preview</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<style>body{font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#242424;background:#fff;margin:20px;overflow-wrap:anywhere}table{border-collapse:collapse;max-width:100%}td,th{padding:8px;border:1px solid #d1d1d1;text-align:left}a{color:#005a9e}mark{background:#fff100;color:#242424}</style>
</head><body>${html}</body></html>`;
  return <iframe className={styles.preview} title="Prepared email preview" sandbox="" srcDoc={document} />;
}
