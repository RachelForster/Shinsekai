import type { UsagePlatform, UsagePrefilledBalance, UsageRow, UsageSummary, UsageUserPrice } from "./usageTypes";

const NOW = () => Date.now() / 1000;

function row(partial: Partial<UsageRow> & Pick<UsageRow, "kind" | "provider" | "model" | "feature">): UsageRow {
  return {
    tier: "",
    relay: false,
    requests: 1,
    inputTokens: 0,
    cachedInputTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    characters: 0,
    images: 0,
    cost: null,
    currency: "",
    pricedRequests: 0,
    sources: ["none"],
    estimated: false,
    lastAt: NOW(),
    ...partial,
  };
}

/** Sample figures so the cost page can be looked at in the browser preview; nothing is metered there. */
const SAMPLE_ROWS: UsageRow[] = [
  row({
    kind: "llm",
    provider: "Gemini",
    model: "gemini-2.5-flash",
    feature: "chat",
    tier: "flex",
    requests: 42,
    inputTokens: 612_400,
    cachedInputTokens: 401_000,
    outputTokens: 38_200,
    cost: 0.0912,
    currency: "USD",
    pricedRequests: 42,
    sources: ["table"],
    estimated: true,
  }),
  row({
    kind: "llm",
    provider: "Deepseek",
    model: "deepseek-chat",
    feature: "memory",
    requests: 6,
    inputTokens: 48_300,
    outputTokens: 5_100,
    cost: 0.0157,
    currency: "USD",
    pricedRequests: 6,
    sources: ["table"],
    estimated: true,
  }),
  row({
    kind: "vision",
    provider: "Gemini",
    model: "gemini-2.5-flash",
    feature: "vision",
    requests: 3,
    inputTokens: 4_200,
    outputTokens: 610,
    cost: 0.0028,
    currency: "USD",
    pricedRequests: 3,
    sources: ["table"],
    estimated: true,
  }),
  row({
    kind: "tts",
    provider: "fish-audio-cloud",
    model: "s1",
    feature: "speech",
    requests: 40,
    characters: 2_860,
    cost: 0.31,
    currency: "CNY",
    pricedRequests: 40,
    sources: ["user"],
    estimated: true,
  }),
  row({ kind: "t2i", provider: "siliconflow", model: "Qwen/Qwen-Image", feature: "image", requests: 2, images: 2 }),
];

export function createUsagePreviewPlatform(): UsagePlatform {
  const userPrices: Record<string, UsageUserPrice> = {};
  let prefilled: UsagePrefilledBalance[] = [];
  const summary = (since: number): UsageSummary => ({
    rows: SAMPLE_ROWS,
    totals: [
      { currency: "CNY", cost: 0.31 },
      { currency: "USD", cost: 0.1097 },
    ],
    features: [
      { feature: "chat", requests: 42, unpricedRequests: 0, totals: [{ currency: "USD", cost: 0.0912 }] },
      { feature: "speech", requests: 40, unpricedRequests: 0, totals: [{ currency: "CNY", cost: 0.31 }] },
      { feature: "memory", requests: 6, unpricedRequests: 0, totals: [{ currency: "USD", cost: 0.0157 }] },
      { feature: "vision", requests: 3, unpricedRequests: 0, totals: [{ currency: "USD", cost: 0.0028 }] },
      { feature: "image", requests: 2, unpricedRequests: 2, totals: [] },
    ],
    exchangeRates: {
      base: "USD",
      rates: { USD: 1, CNY: 6.7, JPY: 161, HKD: 7.83, EUR: 0.92, GBP: 0.77, KRW: 1325, TWD: 33, SGD: 1.3 },
      fetchedAt: 0,
      fallback: true,
    },
    requests: 93,
    unpricedRequests: 2,
    priceTable: { fetchedAt: 0, sourceUrl: "", models: 0 },
    since,
    userPrices: { ...userPrices },
    billingUrls: {
      Deepseek: "https://platform.deepseek.com/top_up",
      Gemini: "https://aistudio.google.com/billing",
      "fish-audio-cloud": "https://fish.audio/app/developers/billing/",
      siliconflow: "https://cloud.siliconflow.cn/expensebill",
    },
  });

  return {
    summary: async (options) => summary(options?.since ?? 0),
    balances: async () => ({
      balances: [
        { kind: "llm", provider: "Deepseek", relay: false, status: "ok", remaining: 18.4, unit: "CNY" },
        { kind: "llm", provider: "Gemini", relay: false, status: "unsupported" },
      ],
      prefilled,
    }),
    setPrefilledBalance: async (provider, amount, currency) => {
      prefilled = prefilled.filter((item) => item.provider !== provider);
      if (amount != null) {
        prefilled.push({ provider, amount, currency, setAt: NOW(), spent: 0, remaining: amount, unpricedRequests: 0 });
      }
      return { prefilled };
    },
    refreshPrices: async () => ({ ok: false, errorCode: "usage.priceTableUnreachable" }),
    setPrice: async (target, price) => {
      const key = `${target.kind}:${target.provider}:${target.model}`;
      if (price) userPrices[key] = price;
      else delete userPrices[key];
      return { userPrices: { ...userPrices } };
    },
    clear: async () => ({ removed: 0 }),
  };
}
