import type { SpendSnapshot } from "@/lib/types";

export function CreditMeter({ spend, compact = false }: { spend: SpendSnapshot; compact?: boolean }) {
  const pct = Math.min(100, (spend.monthly_spent_usd / spend.monthly_cap_usd) * 100);
  const blocked = spend.monthly_spent_usd >= spend.monthly_cap_usd;
  const tone = blocked ? "bg-rose-500" : pct > 80 ? "bg-amber-400" : "bg-motion-400";
  const month = new Date(spend.month + "T00:00:00Z").toLocaleString("en", { month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <div className={compact ? "" : "card p-4"}>
      <div className="flex items-baseline justify-between gap-3">
        <div>
          <div className="label">Monthly Modal credit · {month}</div>
          <div className="text-2xl font-semibold tabular-nums">
            ${spend.monthly_spent_usd.toFixed(2)} <span className="text-base text-ink-400">/ ${spend.monthly_cap_usd.toFixed(2)} cap</span>
          </div>
        </div>
        <div className="text-right text-xs text-ink-400">
          ${spend.monthly_credit_usd.toFixed(2)} Starter credit
          <br />${Math.max(0, spend.monthly_cap_usd - spend.monthly_spent_usd).toFixed(2)} left before GPU block
        </div>
      </div>
      <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-ink-700" role="meter" aria-valuemin={0} aria-valuemax={spend.monthly_cap_usd} aria-valuenow={spend.monthly_spent_usd}>
        <div className={`h-full ${tone} transition-all`} style={{ width: `${pct}%` }} />
      </div>
      {blocked && <p className="mt-2 text-sm text-rose-400">GPU dispatches are blocked until next month. CPU stitching still works.</p>}
    </div>
  );
}
