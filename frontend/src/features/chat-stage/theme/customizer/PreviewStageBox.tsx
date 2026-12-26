import { useMemo, type CSSProperties, type ReactNode } from "react";

import { useOptionalChatTheme } from "../ChatThemeProvider";

/**
 * The preview stage at its real size, scaled down to fit. The theme in use sets its variables on the whole
 * page, so the stage would inherit what the previewed theme leaves out (another theme's pictures over the
 * dialog, for example). They are cleared here, around the stage, where its own defaults still apply.
 */
export function PreviewStageBox({
  children,
  height,
  scale,
  width,
}: {
  children: ReactNode;
  height: number;
  scale: number;
  width: number;
}) {
  const inUse = useOptionalChatTheme()?.style;
  const cleared = useMemo(
    () =>
      Object.fromEntries(
        Object.keys(inUse ?? {}).flatMap((name) => (name.startsWith("--") ? [[name, "initial"]] : [])),
      ),
    [inUse],
  );
  const style: CSSProperties = {
    ...cleared,
    height: `${height}px`,
    transform: `scale(${scale})`,
    transformOrigin: "top left",
    width: `${width}px`,
  };
  return (
    <div className="chat-theme-preview__viewport-scaler" style={style}>
      {children}
    </div>
  );
}
