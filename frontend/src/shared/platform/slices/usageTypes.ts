export type UsageKind = "llm" | "tts" | "t2i" | "vision";

/** Where a row's cost came from: the provider itself, the user's price, or the public price table. */
export type UsageCostSource = "reported" | "user" | "table" | "none";

export type UsageRow = {
  kind: UsageKind;
  provider: string;
  model: string;
  /** `"flex"` and the like; empty for the standard tier. */
  tier: string;
  feature: string;
  /** The request went to a host other than the provider's own, so list prices may not apply. */
  relay: boolean;
  requests: number;
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  characters: number;
  images: number;
  /** `null` when no request of the row could be priced. */
  cost: number | null;
  currency: string;
  pricedRequests: number;
  sources: UsageCostSource[];
  estimated: boolean;
  lastAt: number;
};

export type UsagePriceTableInfo = {
  fetchedAt: number;
  sourceUrl: string;
  models: number;
  refreshing?: boolean;
};

/** Per million tokens for text and vision, per ten thousand characters for speech, per picture for images. */
export type UsageUserPrice = {
  input?: number;
  output?: number;
  cached_input?: number;
  cache_write?: number;
  per_10k_characters?: number;
  per_image?: number;
  currency?: string;
};

export type UsageMoney = { currency: string; cost: number };

/** What one feature (chat, memory, speech ...) consumed, in each currency it was billed in. */
export type UsageFeatureTotal = {
  feature: string;
  requests: number;
  unpricedRequests: number;
  totals: UsageMoney[];
};

/** Units of each currency per one USD. */
export type UsageExchangeRates = {
  base: string;
  rates: Record<string, number>;
  fetchedAt: number;
  /** Built-in rates are in use because none have been downloaded yet. */
  fallback: boolean;
};

/** A balance the user typed in, less what was spent since. */
export type UsagePrefilledBalance = {
  provider: string;
  amount: number;
  currency: string;
  setAt: number;
  spent: number;
  totalSpent?: number;
  totalUnpricedRequests?: number;
  remaining: number;
  unpricedRequests: number;
};

export type UsageSummary = {
  castKey?: string | null;
  castLabel?: string;
  casts?: { key: string; label: string }[];
  prefilled?: UsagePrefilledBalance[];
  rows: UsageRow[];
  totals: UsageMoney[];
  features: UsageFeatureTotal[];
  exchangeRates: UsageExchangeRates;
  requests: number;
  unpricedRequests: number;
  priceTable: UsagePriceTableInfo;
  since: number;
  userPrices: Record<string, UsageUserPrice>;
  /** Each provider's own balance or billing page, by the provider name usage is filed under. */
  billingUrls: Record<string, string>;
};

export type UsageBalance = {
  kind: UsageKind;
  provider: string;
  relay: boolean;
  status: "ok" | "unsupported" | "failed";
  remaining?: number | null;
  used?: number | null;
  limit?: number | null;
  /** Currency code, `"characters"`, or empty when the relay does not say. */
  unit?: string;
  unlimited?: boolean;
};

export type UsagePriceTarget = { kind: UsageKind; provider: string; model: string };

export interface UsagePlatform {
  summary: (options?: { since?: number; until?: number; scope?: "chat"; cast?: string }) => Promise<UsageSummary>;
  balances: () => Promise<{ balances: UsageBalance[]; prefilled: UsagePrefilledBalance[] }>;
  /** `amount: null` removes the prefilled balance. */
  setPrefilledBalance: (
    provider: string,
    amount: number | null,
    currency: string,
  ) => Promise<{ prefilled: UsagePrefilledBalance[] }>;
  refreshPrices: () => Promise<{ ok: boolean; priceTable?: UsagePriceTableInfo; errorCode?: string }>;
  setPrice: (
    target: UsagePriceTarget,
    price: UsageUserPrice | null,
  ) => Promise<{ userPrices: Record<string, UsageUserPrice> }>;
  clear: () => Promise<{ removed: number }>;
}
