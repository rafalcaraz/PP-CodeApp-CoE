import { MessageBar, MessageBarBody, MessageBarTitle, Spinner } from "@fluentui/react-components";

export function ErrorPane({ error }: { error: unknown }) {
  const message = error instanceof Error ? error.message :
    error && typeof error === "object" && "message" in error && typeof error.message === "string" ?
      error.message : "The request could not be completed. Refresh and try again.";
  return <MessageBar intent="error"><MessageBarBody><MessageBarTitle>Request not completed</MessageBarTitle>{message}</MessageBarBody></MessageBar>;
}

export function LoadingPane({ label = "Loading your resource reviews..." }: { label?: string }) {
  return <Spinner label={label} />;
}
