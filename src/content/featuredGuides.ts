import type { Guide } from "./guides";

/**
 * Card text for the guides shown on the home page. Kept apart from guides.ts so the home page does
 * not download every article's full text. guides.test.ts checks these match the first GUIDES entries.
 */
export type GuideSummary = Pick<Guide, "slug" | "category" | "title" | "description">;

export const FEATURED_GUIDES: GuideSummary[] = [
  {
    slug: "read-market-report",
    category: "시장 읽기",
    title: "미국 시장 데일리 리포트 읽는 법",
    description: "시장 국면과 위험 수준, 지수·위험자산, 시장 폭, 섹터·테마 순위를 어떤 순서로 읽으면 좋은지 설명합니다.",
  },
  {
    slug: "sector-theme-strength",
    category: "시장 읽기",
    title: "섹터·테마 상대강도 읽기 — 점수, 순위, 상승 확산",
    description: "리포트의 섹터·테마 점수가 어떻게 계산되는지, 순위 변화와 상승 확산·집중을 어떻게 해석하는지 설명합니다.",
  },
  {
    slug: "vix-volatility",
    category: "시장 읽기",
    title: "VIX(변동성 지수) 읽는 법 — 숫자가 말해 주는 것과 말하지 않는 것",
    description: "VIX가 무엇을 재는지, 20·25 같은 숫자를 하루·한 달 변동폭으로 바꿔 읽는 법, 리포트의 위험 수준과의 관계를 설명합니다.",
  },
];
