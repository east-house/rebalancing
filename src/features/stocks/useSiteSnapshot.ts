import { useEffect, useState } from "react";

import { loadSiteSnapshot, peekSiteSnapshot, type SiteSnapshot } from "./siteSnapshot";

export function useSiteSnapshot() {
  const [snapshot, setSnapshot] = useState<SiteSnapshot | null>(peekSiteSnapshot);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    loadSiteSnapshot()
      .then((value) => { if (active) setSnapshot(value); })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : "종목 자료를 불러오지 못했습니다."); });
    return () => { active = false; };
  }, []);
  return { snapshot, error };
}
