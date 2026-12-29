import type { SceneName } from "../components/SceneArt";

const SCENES: Record<string, SceneName> = { "시장 읽기": "lookout", "지표와 차트": "contours", "투자 방법": "steps", "세금과 환율": "bridge" };

/** Scene of a guide category. */
export const guideScene = (category: string): SceneName => SCENES[category] ?? "map";
