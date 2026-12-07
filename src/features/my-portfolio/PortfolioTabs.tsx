import SectionTabs from "../../components/SectionTabs";

const TABS = [
  { id: "strategies", href: "/portfolio-report", label: "장기 매매" },
  { id: "swing", href: "/portfolio-report/swing", label: "스윙 매매" },
  { id: "mine", href: "/portfolio-report/mine", label: "내 포트폴리오" },
] as const;

/** Switches between the long-term strategy accounts, the swing account and the reader's own holdings. */
export default function PortfolioTabs({ current }: { current: (typeof TABS)[number]["id"] }) {
  return <SectionTabs label="포트폴리오 리포트" tabs={TABS} current={current} />;
}
