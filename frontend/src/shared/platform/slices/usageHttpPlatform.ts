import type { HttpTransport } from "../httpTransport";
import type {
  UsageBalance,
  UsagePlatform,
  UsagePrefilledBalance,
  UsagePriceTableInfo,
  UsageSummary,
  UsageUserPrice,
} from "./usageTypes";

export function createUsageHttpPlatform(transport: HttpTransport): UsagePlatform {
  const { requestJson } = transport;

  return {
    summary: (options) => {
      const params = new URLSearchParams();
      if (options?.since) params.set("since", String(options.since));
      if (options?.until) params.set("until", String(options.until));
      if (options?.scope) params.set("scope", options.scope);
      if (options?.cast) params.set("cast", options.cast);
      const query = params.toString();
      return requestJson<UsageSummary>(query ? `/api/usage/summary?${query}` : "/api/usage/summary");
    },
    balances: () =>
      requestJson<{ balances: UsageBalance[]; prefilled: UsagePrefilledBalance[] }>("/api/usage/balances"),
    setPrefilledBalance: (provider, amount, currency) =>
      requestJson<{ prefilled: UsagePrefilledBalance[] }>("/api/usage/balances/prefilled", {
        body: JSON.stringify({ provider, amount, currency }),
        method: "POST",
      }),
    refreshPrices: () =>
      requestJson<{ ok: boolean; priceTable?: UsagePriceTableInfo; errorCode?: string }>("/api/usage/prices/refresh", {
        body: "{}",
        method: "POST",
      }),
    setPrice: (target, price) =>
      requestJson<{ userPrices: Record<string, UsageUserPrice> }>("/api/usage/prices", {
        body: JSON.stringify({ ...target, price }),
        method: "POST",
      }),
    clear: () => requestJson<{ removed: number }>("/api/usage/clear", { body: "{}", method: "POST" }),
  };
}
