import { Briefcase, Calculator, Scale, WalletCards } from "lucide-react";

import { Link } from "../../app/navigation";
import { CALCULATOR_META, type CalculatorKind } from "../../app/routes";
import AppShell, { PageHeader } from "../../components/AppShell";
import SectionSidebar from "../../components/SectionSidebar";

export const TOOL_LIST: Array<{ href: string; name: string; description: string; icon: typeof Scale; guide?: string }> = [
  { href: "/vr", name: "VR 적립식 계산기", description: "2주 사이클의 목표 평가금 V, ±15% 밴드, 1주 단위 예약 매수·매도 주문표를 계산하고 브라우저에 원장을 이어서 기록합니다.", icon: Scale, guide: "/guide/vr-method" },
  { href: "/portfolio-report", name: "매매법 모의투자", description: "I1·I2·C1·H2b 매매법을 같은 시작일·투자금의 가상계좌로 운용하며 매수·매도와 손익을 비교합니다.", icon: WalletCards, guide: "/guide/strategy-mock-portfolio" },
  { href: "/portfolio-report/mine", name: "내 포트폴리오 점검", description: "보유 종목을 직접 입력하거나 CSV로 가져와 최신 종가로 평가하고, 추세·실적 일정·비중·시장 국면을 점검합니다. 보유 내역은 이 브라우저에만 저장됩니다.", icon: Briefcase },
  ...(["dca", "dividend", "fx-return"] as CalculatorKind[]).map((kind) => ({
    href: `/tools/${kind}`, name: CALCULATOR_META[kind].name, description: CALCULATOR_META[kind].description, icon: Calculator,
    guide: kind === "dca" ? "/guide/dca-basics" : "/guide/us-stock-tax-fx",
  })),
];

/** Sub-navigation shared by every page in the tools section. */
export function ToolsSidebar() {
  return <SectionSidebar label="투자 도구" groups={[
    { items: [{ href: "/tools", label: "전체 도구" }, ...TOOL_LIST.slice(0, 3).map(({ href, name }) => ({ href, label: name }))] },
    { title: "계산기", items: TOOL_LIST.slice(3).map(({ href, name }) => ({ href, label: name })) },
  ]} />;
}

export default function ToolsPage() {
  return (
    <AppShell current="tools" footerNote="투자 계산 도구" sidebar={<ToolsSidebar />}>
      <PageHeader eyebrow="투자 도구" title="투자 도구" description="계산 결과는 입력한 가정에 따른 참고값이며, 기록은 모두 이 브라우저에만 저장됩니다. 실제 주문은 실행하지 않습니다." />
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {TOOL_LIST.map(({ href, name, description, icon: Icon, guide }) => (
          <div key={href} className="flex flex-col gap-2 rounded-lg border bg-card p-4 md:p-5">
            <Link href={href} className="flex items-center gap-2 text-md font-bold text-foreground no-underline hover:text-primary"><Icon className="size-5 text-primary" />{name}</Link>
            <p className="m-0 text-sm text-muted-foreground">{description}</p>
            <div className="mt-auto flex gap-4 pt-1 text-sm font-semibold"><Link href={href}>열기</Link>{guide && <Link href={guide} className="text-subtle-foreground">원리 알아보기</Link>}</div>
          </div>
        ))}
      </div>
    </AppShell>
  );
}
