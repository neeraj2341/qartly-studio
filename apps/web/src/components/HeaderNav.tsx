"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { formatCredits, useAccount } from "@/lib/use-account";

export function HeaderNav() {
  const { account } = useAccount();
  const path = usePathname();
  const link = (href: string, label: string) => (
    <Link
      href={href}
      className={`min-h-9 rounded-lg px-2.5 py-1.5 text-sm transition-colors ${path === href ? "bg-ink-800 text-ink-100" : "text-ink-300 hover:text-ink-100"}`}
    >
      {label}
    </Link>
  );
  return (
    <nav className="ml-auto flex items-center gap-1">
      {link("/", "Projects")}
      {link("/pricing", "Pricing")}
      <Link
        href="/account"
        className={`flex min-h-9 items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm transition-colors ${path === "/account" ? "bg-ink-800 text-ink-100" : "text-ink-300 hover:text-ink-100"}`}
      >
        {account?.signed_in ? (
          <>
            <span className="max-sm:hidden">Account</span>
            {account.balance !== null && (
              <span className="chip bg-brand-500/20 tabular-nums text-brand-200" title="Credit balance">
                {account.founder && account.paywall ? "∞" : formatCredits(account.balance)} cr
              </span>
            )}
          </>
        ) : (
          "Sign in"
        )}
      </Link>
    </nav>
  );
}
