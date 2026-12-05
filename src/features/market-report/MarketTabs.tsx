import SectionTabs from "../../components/SectionTabs";

const TABS = [
  { id: "market", href: "/market", label: "시장 리포트" },
  { id: "trading", href: "/trading", label: "매매 리포트" },
  { id: "calendar", href: "/calendar", label: "경제 일정" },
] as const;

/** Switches between the market report, the trading report and the release calendar. */
export default function MarketTabs({ current, className }: { current: (typeof TABS)[number]["id"]; className?: string }) {
  return <SectionTabs label="시장 리포트 종류" tabs={TABS} current={current} className={className} />;
}
