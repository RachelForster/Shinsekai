import { ListTree, PenLine } from "lucide-react";
import { useState } from "react";

import { useI18n } from "../../../shared/i18n";
import type { UsagePriceTarget, UsageRow, UsageSummary, UsageUserPrice } from "../../../shared/platform/types";
import { UsagePriceForm } from "./UsagePriceForm";
import {
  convertAmount,
  formatMoney,
  formatTokenCount,
  groupUsageRows,
  sumInCurrency,
  usagePriceKey,
  usageRowKey,
} from "./usageCostFormat";
import { usageFeatureLabel, usageSourceLabel } from "./usageLabels";

type UsageRowsTableProps = {
  summary: UsageSummary;
  currency: string;
  saving: boolean;
  onSavePrice: (target: UsagePriceTarget, price: UsageUserPrice | null) => Promise<void>;
};

/** Every API that was called, grouped by category, with what each row used and cost. */
export function UsageRowsTable({ summary, currency, saving, onSavePrice }: UsageRowsTableProps) {
  const { t } = useI18n();
  const [editing, setEditing] = useState<string | null>(null);
  const rates = summary.exchangeRates.rates;

  const costCell = (row: UsageRow) => {
    const shown = row.cost == null ? null : convertAmount(row.cost, row.currency, currency, rates);
    const source = usageSourceLabel(
      t,
      row.sources.find((item) => item !== "none"),
    );
    const original =
      row.cost != null && row.currency !== currency
        ? ` · ${t("chat.usage.converted", { original: formatMoney(row.cost, row.currency) })}`
        : "";
    return (
      <button
        className="usage-cost__cost"
        data-unpriced={shown == null ? "true" : "false"}
        onClick={() => setEditing(editing === usageRowKey(row) ? null : usageRowKey(row))}
        title={`${source}${original} · ${t("chat.usage.price.edit")}`}
        type="button"
      >
        {shown == null ? (
          <>
            <PenLine aria-hidden />
            {t("chat.usage.unpriced")}
          </>
        ) : (
          formatMoney(shown, currency)
        )}
        {shown != null && row.estimated ? <small>{t("chat.usage.estimated")}</small> : null}
      </button>
    );
  };

  return (
    <section className="usage-cost__section">
      <h4 className="usage-cost__heading">
        <ListTree aria-hidden />
        {t("chat.usage.rows.title")}
      </h4>
      <table className="usage-cost__table">
        <thead>
          <tr>
            <th>{t("chat.usage.col.model")}</th>
            <th>{t("chat.usage.col.input")}</th>
            <th>{t("chat.usage.col.cached")}</th>
            <th>{t("chat.usage.col.output")}</th>
            <th>{t("chat.usage.col.cost")}</th>
          </tr>
        </thead>
        {groupUsageRows(summary.rows).map((group) => {
          const subtotal = sumInCurrency(group.totals, currency, rates);
          return (
            <tbody key={group.kind}>
              <tr className="usage-cost__group">
                <th colSpan={4} scope="rowgroup">
                  {t(`chat.usage.kind.${group.kind}`)}
                </th>
                <td>{subtotal == null ? "—" : formatMoney(subtotal, currency)}</td>
              </tr>
              {group.rows.map((row) => {
                const key = usageRowKey(row);
                return (
                  <tr key={key}>
                    <td>
                      <span className="usage-cost__model">{row.model || row.provider}</span>
                      <span className="usage-cost__meta">
                        {row.provider} · {usageFeatureLabel(t, row.feature)} ·{" "}
                        {t("chat.usage.requests", { count: row.requests })}
                        {row.tier ? <em className="usage-cost__tag">{row.tier}</em> : null}
                        {row.relay ? (
                          <em className="usage-cost__tag" title={t("chat.usage.relayHint")}>
                            {t("chat.usage.relay")}
                          </em>
                        ) : null}
                      </span>
                      {editing === key ? (
                        <UsagePriceForm
                          busy={saving}
                          onSave={(price) => {
                            void onSavePrice(row, price).then(() => setEditing(null));
                          }}
                          price={summary.userPrices[usagePriceKey(row)]}
                          row={row}
                        />
                      ) : null}
                    </td>
                    {row.kind === "tts" || row.kind === "t2i" ? (
                      <td colSpan={3}>
                        {row.kind === "tts"
                          ? `${formatTokenCount(row.characters)} ${t("chat.usage.col.characters")}`
                          : `${formatTokenCount(row.images)} ${t("chat.usage.col.images")}`}
                      </td>
                    ) : (
                      <>
                        <td>{formatTokenCount(row.inputTokens)}</td>
                        <td>{formatTokenCount(row.cachedInputTokens)}</td>
                        <td>{formatTokenCount(row.outputTokens)}</td>
                      </>
                    )}
                    <td>{costCell(row)}</td>
                  </tr>
                );
              })}
            </tbody>
          );
        })}
      </table>
    </section>
  );
}
