import SectionSidebar, { type SidebarGroup, type SidebarItem } from "../../components/SectionSidebar";

/** Sub-navigation for the market report: its section anchors and the date archive. */
export default function MarketSidebar({ contents = [], archive = [] }: { contents?: SidebarItem[]; archive?: SidebarItem[] }) {
  const groups: SidebarGroup[] = [
    { title: "목차", items: contents },
    { title: "지난 리포트", items: archive },
  ];
  return <SectionSidebar label="시장" groups={groups} />;
}
