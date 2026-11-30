import { useEffect, useState } from "react";

import { loadNewsDigest, peekNewsDigest, type NewsDigest } from "./newsDigest";

export function useNewsDigest() {
  const [digest, setDigest] = useState<NewsDigest | null>(peekNewsDigest);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    loadNewsDigest()
      .then((value) => { if (active) setDigest(value); })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : "뉴스 자료를 불러오지 못했습니다."); });
    return () => { active = false; };
  }, []);
  return { digest, error };
}
