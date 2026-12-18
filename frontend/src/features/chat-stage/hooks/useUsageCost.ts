import { useCallback, useEffect, useRef, useState } from "react";

import { getPlatform } from "../../../shared/platform/platform";
import type {
  UsageBalance,
  UsagePrefilledBalance,
  UsagePriceTarget,
  UsageSummary,
  UsageUserPrice,
} from "../../../shared/platform/types";
import { DEFAULT_DISPLAY_CURRENCY, startOfToday } from "../components/usageCostFormat";

export type UsageRange = "session" | "today" | "all";

/** When this window loaded: the start of "this session". */
const SESSION_STARTED_AT = Date.now() / 1000;
/** How often the open panel asks for new figures: any feature may have used an API meanwhile. */
const REFRESH_INTERVAL_MS = 5000;
const CURRENCY_STORAGE_KEY = "shinsekai.usage.displayCurrency";

function storedCurrency(): string {
  try {
    return window.localStorage.getItem(CURRENCY_STORAGE_KEY) || DEFAULT_DISPLAY_CURRENCY;
  } catch {
    return DEFAULT_DISPLAY_CURRENCY;
  }
}

function rangeStart(range: UsageRange): number {
  if (range === "session") return SESSION_STARTED_AT;
  return range === "today" ? startOfToday() : 0;
}

/** Usage and cost for the open panel, kept up to date for as long as it is on screen. */
export function useUsageCost() {
  const [range, setRange] = useState<UsageRange>("session");
  const [summary, setSummary] = useState<UsageSummary | null>(null);
  const [balances, setBalances] = useState<UsageBalance[] | null>(null);
  const [prefilled, setPrefilled] = useState<UsagePrefilledBalance[]>([]);
  const [currency, setCurrencyState] = useState(storedCurrency);
  const [balancesLoading, setBalancesLoading] = useState(false);
  const [pricesRefreshing, setPricesRefreshing] = useState(false);
  const [pricesUnreachable, setPricesUnreachable] = useState(false);
  const [saving, setSaving] = useState(false);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    try {
      const next = await getPlatform().usage.summary({ since: rangeStart(range) });
      if (id === requestId.current) setSummary(next);
    } catch {
      // The panel keeps its last figures; the bridge may be restarting.
    }
  }, [range]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (!document.hidden) void load();
    }, REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const loadBalances = useCallback(async () => {
    setBalancesLoading(true);
    try {
      const result = await getPlatform().usage.balances();
      setBalances(result.balances);
      setPrefilled(result.prefilled ?? []);
    } catch {
      setBalances([]);
    } finally {
      setBalancesLoading(false);
    }
  }, []);

  const refreshPrices = useCallback(async () => {
    setPricesRefreshing(true);
    setPricesUnreachable(false);
    try {
      const result = await getPlatform().usage.refreshPrices();
      setPricesUnreachable(!result.ok);
      if (result.ok) await load();
    } catch {
      setPricesUnreachable(true);
    } finally {
      setPricesRefreshing(false);
    }
  }, [load]);

  const savePrice = useCallback(
    async (target: UsagePriceTarget, price: UsageUserPrice | null) => {
      setSaving(true);
      try {
        await getPlatform().usage.setPrice(target, price);
        await load();
      } finally {
        setSaving(false);
      }
    },
    [load],
  );

  const setCurrency = useCallback((next: string) => {
    setCurrencyState(next);
    try {
      window.localStorage.setItem(CURRENCY_STORAGE_KEY, next);
    } catch {
      // Private mode: the choice just lasts for this window.
    }
  }, []);

  const savePrefilled = useCallback(async (provider: string, amount: number | null, unit: string) => {
    setSaving(true);
    try {
      setPrefilled((await getPlatform().usage.setPrefilledBalance(provider, amount, unit)).prefilled);
    } finally {
      setSaving(false);
    }
  }, []);

  return {
    balances,
    balancesLoading,
    currency,
    loadBalances,
    prefilled,
    pricesRefreshing,
    pricesUnreachable,
    range,
    refreshPrices,
    savePrefilled,
    savePrice,
    saving,
    setCurrency,
    setRange,
    summary,
  };
}
