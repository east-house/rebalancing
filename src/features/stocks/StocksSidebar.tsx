import SectionSidebar, { type SidebarItem } from "../../components/SectionSidebar";
import type { GroupRecord, SiteSnapshot } from "./siteSnapshot";
import { useSiteSnapshot } from "./useSiteSnapshot";

/** Groups in the latest report's rank order; groups missing from it go last, by name. */
function groupItems(snapshot: SiteSnapshot | null, kind: GroupRecord["kind"]): SidebarItem[] {
  const base = kind === "sector" ? "/sectors" : "/themes";
  const rankOf = (group: GroupRecord) => group.history[0]?.date === snapshot?.latestReportDate ? group.history[0]?.rank ?? Infinity : Infinity;
  return (snapshot?.groups ?? [])
    .filter((group) => group.kind === kind)
    .sort((a, b) => rankOf(a) - rankOf(b) || a.name.localeCompare(b.name, "ko"))
    .map((group) => ({ href: `${base}/${encodeURIComponent(group.slug)}`, label: group.name }));
}

/** Sub-navigation for 테마 및 섹터: the merged page's parts, then every sector and theme page. */
export default function StocksSidebar() {
  const { snapshot } = useSiteSnapshot();
  return <SectionSidebar label="테마 및 섹터" groups={[
    { items: [
      { href: "/stocks", label: "섹터·테마 순위" },
      { href: "/stocks#news", label: "테마별 뉴스" },
      { href: "/stocks#issues", label: "시장 이슈 뉴스" },
      { href: "/stocks#instruments", label: "종목·ETF 목록" },
      { href: "/watchlist", label: "관심 종목" },
    ] },
    { title: "섹터", items: groupItems(snapshot, "sector") },
    { title: "테마", items: groupItems(snapshot, "theme") },
  ]} />;
}
