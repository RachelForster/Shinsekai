import { useState } from "react";

import { openExternal } from "../../../entities/files/repository";

/** Opens a provider's own billing page; where the app cannot, `copiedLink` is the address to show instead. */
export function useBillingPage() {
  const [copiedLink, setCopiedLink] = useState("");
  const openBillingPage = (url: string) => {
    setCopiedLink("");
    openExternal(url).catch(() => setCopiedLink(url));
  };
  return { copiedLink, openBillingPage };
}
