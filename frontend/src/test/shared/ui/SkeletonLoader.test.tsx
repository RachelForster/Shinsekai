import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { I18nProvider } from "../../../shared/i18n";
import { SkeletonBlock, SkeletonLoader } from "../../../shared/ui";

describe("SkeletonLoader", () => {
  it("renders accessible status semantics with default i18n label and page variant", () => {
    render(
      <I18nProvider language="en">
        <SkeletonLoader minHeight={360} />
      </I18nProvider>,
    );

    const status = screen.getByRole("status", { name: "Loading…" });
    expect(status).toHaveAttribute("aria-busy", "true");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toHaveAttribute("data-skeleton-loader", "page");
    expect(status).toHaveAttribute("data-skeleton-tone", "default");
    expect(status).toHaveStyle({ minHeight: "360px" });
    expect(screen.getByText("Loading…")).toHaveClass("visually-hidden");
    expect(status.querySelectorAll(".skeleton-block").length).toBeGreaterThan(5);
  });

  it("supports section and overlay variants, stage tone, custom labels, and string minHeight", () => {
    const { rerender } = render(
      <I18nProvider language="zh_CN">
        <SkeletonLoader label="正在加载区块" minHeight="12rem" variant="section" />
      </I18nProvider>,
    );

    const sectionStatus = screen.getByRole("status", { name: "正在加载区块" });
    expect(sectionStatus).toHaveAttribute("data-skeleton-loader", "section");
    expect(sectionStatus).toHaveAttribute("data-skeleton-tone", "default");
    expect(sectionStatus).toHaveStyle({ minHeight: "12rem" });

    rerender(
      <I18nProvider language="ja">
        <SkeletonLoader className="custom-overlay-skeleton" label="読み込み中" tone="stage" variant="overlay" />
      </I18nProvider>,
    );

    const overlayStatus = screen.getByRole("status", { name: "読み込み中" });
    expect(overlayStatus).toHaveClass("skeleton-loader", "skeleton-loader--overlay", "custom-overlay-skeleton");
    expect(overlayStatus).toHaveAttribute("data-skeleton-loader", "overlay");
    expect(overlayStatus).toHaveAttribute("data-skeleton-tone", "stage");
  });

  it("works standalone without I18nProvider and renders SkeletonBlock shapes", () => {
    render(
      <div>
        <SkeletonLoader />
        <div data-testid="standalone-blocks">
          <SkeletonBlock height={24} shape="circle" width={24} />
          <SkeletonBlock height="14px" shape="pill" width="50%" />
          <SkeletonBlock shape="text" width={120} />
          <SkeletonBlock height={48} width="100%" />
        </div>
      </div>,
    );

    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
    const blocks = screen.getByTestId("standalone-blocks");
    const circle = blocks.querySelector(".skeleton-block--circle") as HTMLElement;
    const pill = blocks.querySelector(".skeleton-block--pill") as HTMLElement;
    const text = blocks.querySelector(".skeleton-block--text") as HTMLElement;
    const rect = blocks.querySelector(".skeleton-block--rect") as HTMLElement;

    expect(circle).toHaveAttribute("aria-hidden", "true");
    expect(circle).toHaveStyle({ height: "24px", width: "24px" });
    expect(pill).toHaveStyle({ height: "14px", width: "50%" });
    expect(text).toHaveStyle({ width: "120px" });
    expect(rect).toHaveStyle({ height: "48px", width: "100%" });
  });
});
