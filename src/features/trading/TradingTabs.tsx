import SectionTabs from "../../components/SectionTabs";

const TABS = [
  { id: "report", href: "/trading", label: "매매 리포트" },
  { id: "swing", href: "/trading/swing", label: "스윙 모의계좌" },
] as const;

/** Switches between the day's trading report (four-phase plan, swing candidates) and the swing account that trades it. */
export default function TradingTabs({ current }: { current: (typeof TABS)[number]["id"] }) {
  return <SectionTabs label="매매 리포트" tabs={TABS} current={current} />;
}
