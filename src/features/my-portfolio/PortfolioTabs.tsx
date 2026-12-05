import SectionTabs from "../../components/SectionTabs";

const TABS = [
  { id: "mine", href: "/portfolio-report/mine", label: "내 포트폴리오" },
  { id: "strategies", href: "/portfolio-report", label: "전략 모의계좌" },
] as const;

/** Switches between the reader's own holdings and the strategy mock accounts. */
export default function PortfolioTabs({ current }: { current: (typeof TABS)[number]["id"] }) {
  return <SectionTabs label="포트폴리오 리포트" tabs={TABS} current={current} />;
}
