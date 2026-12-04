import { Navigate } from "react-router-dom";
import { listDashboards } from "../data/dashboards";
import { useEffect, useState } from "react";
import { ErrorPane, LoadingPane } from "../components/Status";

/** Resolves Home to the user's first dashboard (Tenant overview is seeded
 *  on first run). If they've deleted everything, fall back to the
 *  Dashboards list so they can create one. */
export function HomeRedirect() {
  const [target, setTarget] = useState<string>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    listDashboards().then((items) => { if (active) setTarget(items.length ? `/dashboards/${items[0].id}` : "/dashboards"); })
      .catch((cause) => { if (active) setError(String(cause)); });
    return () => { active = false; };
  }, []);
  if (error) return <ErrorPane title="Dashboards could not be loaded" message={error} />;
  return target ? <Navigate to={target} replace /> : <LoadingPane label="Loading saved dashboards…" />;
}
