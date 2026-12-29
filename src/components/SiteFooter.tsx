import { Link } from "../app/navigation";
import { cn } from "../lib/utils";

interface SiteFooterProps {
  className?: string;
  note?: string;
  wide?: boolean;
}

const FOOTER_GROUPS = [
  { title: "리포트", links: [
    { href: "/market", label: "시장 리포트" },
    { href: "/trading", label: "매매 리포트" },
    { href: "/portfolio-report", label: "포트폴리오 리포트" },
    { href: "/stocks", label: "테마 및 섹터" },
    { href: "/calendar", label: "경제 일정" },
  ] },
  { title: "도구와 가이드", links: [
    { href: "/tools", label: "투자 도구" },
    { href: "/guide", label: "투자 가이드" },
    { href: "/guide/glossary", label: "용어사전" },
  ] },
  { title: "사이트", links: [
    { href: "/about", label: "사이트 소개" },
    { href: "/privacy", label: "개인정보처리방침" },
    { href: "/terms", label: "이용약관·투자 유의사항" },
    { href: "/contact", label: "문의" },
  ] },
] as const;

export default function SiteFooter({ className, note, wide = false }: SiteFooterProps) {
  return (
    <footer className={cn("site-footer bg-[var(--tm-footer)] text-white/75", className)}>
      <div className={cn("mx-auto flex flex-col gap-8 px-4 py-10 text-xs md:px-6 md:py-14", wide ? "max-w-page-wide" : "max-w-page")}>
        <div className="flex flex-col gap-8 md:flex-row md:justify-between">
          <div className="flex max-w-xs flex-col gap-2">
            <Link href="/" aria-label="TM Reports 홈" className="text-lg font-extrabold tracking-tight text-white no-underline">TM Reports</Link>
            <p className="m-0 text-sm">{note ?? "시장을 이해하기 위한 정보와 계산 도구를 제공합니다."}</p>
          </div>
          <nav aria-label="사이트 하단 메뉴" className="grid grid-cols-2 gap-x-10 gap-y-6 sm:grid-cols-3">
            {FOOTER_GROUPS.map((group) => (
              <div key={group.title} className="flex flex-col gap-1">
                <p className="m-0 text-xs font-bold text-white/70">{group.title}</p>
                <ul aria-label={group.title} className="m-0 flex list-none flex-col gap-1 p-0">
                  {group.links.map((link) => (
                    <li key={link.href}><Link href={link.href} className="inline-block py-1 text-sm font-semibold text-white no-underline hover:underline">{link.label}</Link></li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
        <p className="m-0 border-t border-white/20 pt-6">
          모든 자료는 일반적인 정보 제공 목적이며 특정 금융상품의 매수·매도를 권유하지 않습니다.
          투자 판단과 결과에 대한 책임은 이용자에게 있습니다.
        </p>
        <small>© {new Date().getFullYear()} TM Reports. All rights reserved.</small>
      </div>
    </footer>
  );
}
