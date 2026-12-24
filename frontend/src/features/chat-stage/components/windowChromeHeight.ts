/**
 * Height, in CSS pixels, of the fixed window chrome above the stage (the standalone window's top
 * bar). It keeps its size while the window is resized, so a proportional resize has to leave it
 * out to keep the stage itself in proportion.
 */
export function measureWindowChromeHeight(from: Element): number {
  const windowRoot = from.closest(".chat-stage-window");
  const topBar = Array.from(windowRoot?.children ?? []).find((child) =>
    child.classList.contains("chat-stage-window__topbar"),
  );
  return topBar ? topBar.getBoundingClientRect().height : 0;
}
