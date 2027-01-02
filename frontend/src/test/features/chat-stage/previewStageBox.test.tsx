import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { PreviewStageBox } from "../../../features/chat-stage/theme/customizer/PreviewStageBox";

vi.mock("../../../features/chat-stage/theme/ChatThemeProvider", () => ({
  useOptionalChatTheme: () => ({
    style: { "--chat-dialog-overlay": "url(meteors.svg)", "--chat-dialog-color": "red" },
  }),
}));

it("keeps the theme in use out of the previewed stage", () => {
  const { container } = render(
    <PreviewStageBox height={720} scale={0.5} width={1280}>
      <i />
    </PreviewStageBox>,
  );
  const box = container.querySelector<HTMLElement>(".chat-theme-preview__viewport-scaler");
  expect(box?.style.getPropertyValue("--chat-dialog-overlay")).toBe("initial");
  expect(box?.style.getPropertyValue("--chat-dialog-color")).toBe("initial");
  expect(box?.style).toMatchObject({ height: "720px", transform: "scale(0.5)", width: "1280px" });
});
