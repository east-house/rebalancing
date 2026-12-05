import { Link } from "../app/navigation";
import { cn } from "../lib/utils";

interface SiteFooterProps {
  className?: string;
  note?: string;
  wide?: boolean;
}

const FOOTER_LINKS = [
  { href: "/market", label: "시장 리포트" },
  { href: "/trading", label: "매매 리포트" },
  { href: "/portfolio-report/mine", label: "포트폴리오 리포트" },
  { href: "/stocks", label: "테마 및 섹터" },
  { href: "/calendar", label: "경제 일정" },
  { href: "/tools", label: "투자 도구" },
  { href: "/guide", label: "투자 가이드" },
  { href: "/guide/glossary", label: "용어사전" },
  { href: "/about", label: "사이트 소개" },
  { href: "/privacy", label: "개인정보처리방침" },
  { href: "/terms", label: "이용약관·투자 유의사항" },
  { href: "/contact", label: "문의" },
] as const;

export default function SiteFooter({ className, note, wide = false }: SiteFooterProps) {
  return (
    <footer className={cn("site-footer border-t bg-card", className)}>
      <div className={cn("mx-auto flex flex-col gap-3 px-4 py-6 text-xs text-muted-foreground md:px-6", wide ? "max-w-page-wide" : "max-w-page")}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <Link href="/" aria-label="TM Reports 홈" className="text-sm font-bold text-foreground no-underline">TM Reports</Link>
          <p className="m-0">{note ?? "시장을 이해하기 위한 정보와 계산 도구를 제공합니다."}</p>
        </div>
        <nav aria-label="사이트 하단 메뉴" className="flex flex-wrap gap-x-4 gap-y-1">
          {FOOTER_LINKS.map((link) => (
            <Link href={link.href} key={link.href} className="font-semibold text-subtle-foreground no-underline hover:text-primary">{link.label}</Link>
          ))}
        </nav>
        <p className="m-0">
          모든 자료는 일반적인 정보 제공 목적이며 특정 금융상품의 매수·매도를 권유하지 않습니다.
          투자 판단과 결과에 대한 책임은 이용자에게 있습니다.
        </p>
        <small>© {new Date().getFullYear()} TM Reports. All rights reserved.</small>
      </div>
    </footer>
  );
}
