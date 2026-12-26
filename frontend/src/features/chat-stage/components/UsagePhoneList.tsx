import { ChevronDown } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useI18n } from "../../../shared/i18n";

const SHOWN_AT_FIRST = 5;

/** The first entries of a list, and a button for the rest, so that a long one does not bury what follows it. */
export function UsagePhoneList<T>({ children, items }: { children: (item: T) => ReactNode; items: T[] }) {
  const { t } = useI18n();
  const [showAll, setShowAll] = useState(false);
  // A single hidden entry would take as much room as the button that shows it.
  const folds = items.length > SHOWN_AT_FIRST + 1;
  return (
    <>
      <ul className="usage-phone__list">
        {(folds && !showAll ? items.slice(0, SHOWN_AT_FIRST) : items).map(children)}
      </ul>
      {folds ? (
        <button
          aria-expanded={showAll}
          className="usage-phone__more"
          onClick={() => setShowAll(!showAll)}
          type="button"
        >
          {showAll ? t("chat.usage.showLess") : t("chat.usage.showAll", { count: items.length })}
          <ChevronDown aria-hidden />
        </button>
      ) : null}
    </>
  );
}
