// Spend-cap enforcement: per-video cap + monthly credit ledger.
import { MONTHLY_CREDIT_USD, MONTHLY_GPU_CAP_USD, type CapCheck } from "./pricing";

export function currentMonth(d = new Date()): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

export interface CapInput {
  estimateUsd: number;
  usesGpu: boolean;
  projectSpentUsd: number;
  monthlySpentUsd: number;
  perVideoCapUsd: number;
}

export function evaluateCaps(i: CapInput): CapCheck {
  const reasons: string[] = [];
  const after = i.monthlySpentUsd + i.estimateUsd;

  if (i.usesGpu) {
    if (i.monthlySpentUsd >= MONTHLY_GPU_CAP_USD) {
      reasons.push(
        `Monthly GPU cap reached: $${i.monthlySpentUsd.toFixed(2)} of $${MONTHLY_GPU_CAP_USD.toFixed(2)} spent. New GPU dispatches are blocked until next month.`,
      );
    } else if (after > MONTHLY_GPU_CAP_USD) {
      reasons.push(
        `This dispatch ($${i.estimateUsd.toFixed(4)}) would push monthly spend to $${after.toFixed(2)}, above the $${MONTHLY_GPU_CAP_USD.toFixed(2)} cap.`,
      );
    }
  } else if (after > MONTHLY_CREDIT_USD) {
    reasons.push(`Monthly Modal credit ($${MONTHLY_CREDIT_USD.toFixed(2)}) would be exceeded.`);
  }

  const projectAfter = i.projectSpentUsd + i.estimateUsd;
  if (projectAfter > i.perVideoCapUsd) {
    reasons.push(
      `Per-video cap exceeded: $${i.projectSpentUsd.toFixed(2)} spent + $${i.estimateUsd.toFixed(4)} estimated = $${projectAfter.toFixed(2)} > $${i.perVideoCapUsd.toFixed(2)} cap.`,
    );
  }

  return {
    per_video_cap_usd: i.perVideoCapUsd,
    project_spent_usd: i.projectSpentUsd,
    monthly_spent_usd: i.monthlySpentUsd,
    monthly_cap_usd: MONTHLY_GPU_CAP_USD,
    monthly_credit_usd: MONTHLY_CREDIT_USD,
    allowed: reasons.length === 0,
    reasons,
  };
}
