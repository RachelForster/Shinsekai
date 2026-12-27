import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiLanguageSection } from "../../../features/api-settings/ApiLanguageSection";
import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import type { SystemConfig } from "../../../entities/config/types";

function systemConfig(overrides: Partial<SystemConfig> = {}): SystemConfig {
  return {
    ui_language: "en",
    ...overrides,
  } as SystemConfig;
}

function renderSection(overrides: Partial<Parameters<typeof ApiLanguageSection>[0]> = {}) {
  const props: Parameters<typeof ApiLanguageSection>[0] = {
    disabled: false,
    onChange: vi.fn(),
    systemDraft: systemConfig(),
    ...overrides,
  };

  const result = render(
    <I18nProvider language="en">
      <ApiLanguageSection {...props} />
    </I18nProvider>,
  );

  return { props, ...result };
}

describe("ApiLanguageSection", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-color-scheme");
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn().mockReturnValue({ matches: false }),
    });
  });

  it("normalizes language selection and displays native language names", () => {
    const { props } = renderSection();

    fireEvent.click(screen.getByRole("combobox"));
    expect(screen.getByRole("option", { name: "简体中文" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "English" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "日本語" }));

    expect(props.onChange).toHaveBeenCalledWith("ja");
  });

  it("persists color scheme changes outside the API draft", () => {
    const { props } = renderSection();

    fireEvent.click(screen.getByRole("radio", { name: "Dark" }));

    expect(document.documentElement).toHaveAttribute("data-color-scheme", "dark");
    expect(localStorage.getItem("shinsekai-color-scheme")).toBe("dark");
    expect(props.onChange).not.toHaveBeenCalled();
  });

  it("saves a colour scheme only when one is picked", () => {
    renderSection();

    expect(screen.getByRole("radio", { name: /^Follow the system/ })).toBeChecked();
    expect(localStorage.getItem("shinsekai-color-scheme")).toBeNull();
    expect(document.documentElement).not.toHaveAttribute("data-color-scheme");
  });
});
