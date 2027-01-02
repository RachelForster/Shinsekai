import { useId } from "react";

import { BRAND_MARKS } from "./brandMarks";
import { subscriptionName } from "./contracts";

export function BrandMark({ kind }: { kind: string }) {
  const id = useId().replace(/[^\w-]/g, "");
  const mark = BRAND_MARKS[kind];
  if (!mark) {
    return (
      <span aria-hidden className="subscription-brand">
        {subscriptionName(kind).charAt(0)}
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className="subscription-brand"
      dangerouslySetInnerHTML={{ __html: mark.replaceAll("__ID__", id) }}
    />
  );
}
