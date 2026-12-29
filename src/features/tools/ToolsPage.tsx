import { Link } from "../../app/navigation";
import { CALCULATOR_META, type CalculatorKind } from "../../app/routes";
import AppShell, { PageHeader } from "../../components/AppShell";
import PageNotes from "../../components/PageNotes";
import SceneArt, { type SceneName } from "../../components/SceneArt";
import SectionSidebar from "../../components/SectionSidebar";

const CALCULATOR_SCENES: Record<CalculatorKind, SceneName> = { dca: "steps", dividend: "orchard", "fx-return": "bridge" };

export const TOOL_LIST: Array<{ href: string; name: string; description: string; scene: SceneName; guide?: string }> = [
  { href: "/vr", name: "VR 적립식 계산기", description: "2주 사이클의 목표 평가금 V, ±15% 밴드, 1주 단위 예약 매수·매도 주문표를 계산하고 브라우저에 원장을 이어서 기록합니다.", scene: "channel", guide: "/guide/vr-method" },
  ...(["dca", "dividend", "fx-return"] as CalculatorKind[]).map((kind) => ({
    href: `/tools/${kind}`, name: CALCULATOR_META[kind].name, description: CALCULATOR_META[kind].description, scene: CALCULATOR_SCENES[kind],
    guide: kind === "dca" ? "/guide/dca-basics" : "/guide/us-stock-tax-fx",
  })),
];

/** Scene of a tool by its address. */
export const toolScene = (href: string): SceneName => TOOL_LIST.find((tool) => tool.href === href)?.scene ?? "survey";

/** Sub-navigation shared by every page in the tools section. */
export function ToolsSidebar() {
  return <SectionSidebar label="투자 도구" groups={[
    { items: [{ href: "/tools", label: "전체 도구" }, ...TOOL_LIST.slice(0, 1).map(({ href, name }) => ({ href, label: name }))] },
    { title: "계산기", items: TOOL_LIST.slice(1).map(({ href, name }) => ({ href, label: name })) },
  ]} />;
}

export default function ToolsPage() {
  return (
    <AppShell current="tools" footerNote="투자 계산 도구" sidebar={<ToolsSidebar />}>
      <PageHeader scene="survey" title="투자 도구" description="계산 결과는 입력한 가정에 따른 참고값이며, 기록은 모두 이 브라우저에만 저장됩니다. 실제 주문은 실행하지 않습니다." />
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {TOOL_LIST.map(({ href, name, description, scene, guide }) => (
          <div key={href} className="flex flex-col gap-2 overflow-hidden rounded-lg border bg-card px-4 pb-4 md:px-5 md:pb-5">
            <SceneArt name={scene} className="tile-art -mx-4 mb-1 aspect-[5/2] w-[calc(100%+2rem)] md:-mx-5 md:w-[calc(100%+2.5rem)]" />
            <Link href={href} className="text-md font-bold text-foreground no-underline hover:text-primary">{name}</Link>
            <p className="m-0 text-sm text-muted-foreground">{description}</p>
            <div className="mt-auto flex gap-4 pt-1 text-sm font-semibold"><Link href={href}>열기</Link>{guide && <Link href={guide} className="text-subtle-foreground">원리 알아보기</Link>}</div>
          </div>
        ))}
      </div>
      <PageNotes kind="tools" />
    </AppShell>
  );
}
