import type { ThreadContextWindowUsage } from "@bb/server-contract";
import { formatContextWindowTokens } from "@bb/thread-view";

export { formatContextWindowReadout } from "@bb/thread-view";

export function calculateContextWindowUsagePercent(
  usage: ThreadContextWindowUsage,
): number {
  if (usage.modelContextWindow <= 0) return 0;
  const ratio = usage.usedTokens / usage.modelContextWindow;
  const clampedRatio = Math.min(Math.max(ratio, 0), 1);
  return Math.round(clampedRatio * 100);
}

export function formatCompactTokenCount(value: number): string {
  return formatContextWindowTokens(value);
}

const costFormatters = new Map<
  number,
  { currency: string; formatter: Intl.NumberFormat }
>();

export function formatUsageCost(cost: {
  amount: number;
  currency: string;
}): string {
  try {
    const precision = cost.amount < 1 ? 4 : 2;
    const cached = costFormatters.get(precision);
    if (cached?.currency === cost.currency)
      return cached.formatter.format(cost.amount);
    const formatter = new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: cost.currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: precision,
    });
    costFormatters.set(precision, { currency: cost.currency, formatter });
    return formatter.format(cost.amount);
  } catch {
    return `${cost.amount} ${cost.currency}`;
  }
}
