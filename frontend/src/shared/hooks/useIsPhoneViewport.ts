import { useEffect, useState } from "react";

/** The width below which the app uses its phone layout, the same one as in the `mobile-*.css` files. */
const PHONE_QUERY = "(max-width: 760px)";

function phoneQuery(): MediaQueryList | null {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(PHONE_QUERY)
    : null;
}

/** Whether the window is phone-sized now; updates when it is resized or turned. */
export function useIsPhoneViewport(): boolean {
  const [isPhone, setIsPhone] = useState(() => phoneQuery()?.matches ?? false);

  useEffect(() => {
    const query = phoneQuery();
    if (!query) {
      return;
    }
    const update = () => setIsPhone(query.matches);
    update();
    if (typeof query.addEventListener === "function") {
      query.addEventListener("change", update);
      return () => query.removeEventListener("change", update);
    }
    query.addListener(update);
    return () => query.removeListener(update);
  }, []);

  return isPhone;
}
