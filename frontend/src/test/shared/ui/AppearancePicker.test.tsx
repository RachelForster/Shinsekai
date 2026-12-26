import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { I18nProvider } from "../../../shared/i18n";
import { applyColorScheme, readColorSchemeChoice } from "../../../shared/theme/colorScheme";
import { AppearancePicker, Mascot } from "../../../shared/ui";

const root = document.documentElement;

function renderPicker() {
  return render(
    <I18nProvider language="en">
      <AppearancePicker />
      <Mascot mood="waiting" />
    </I18nProvider>,
  );
}

describe("AppearancePicker", () => {
  beforeEach(() => applyColorScheme("system"));
  afterEach(() => applyColorScheme("system"));

  it("follows the system until something is picked", () => {
    renderPicker();
    expect(screen.getByRole("radiogroup", { name: "Appearance" })).toBeInTheDocument();
    expect(screen.getAllByRole("radio")).toHaveLength(5);
    expect(screen.getByRole("radio", { name: /^Follow the system/ })).toBeChecked();
  });

  it.each([
    ["Light", "light", "light", null],
    ["Dusk", "dusk", "dark", "dusk"],
    ["Dark", "dark", "dark", null],
  ])("puts %s on at once and keeps it", (label, choice, scheme, palette) => {
    renderPicker();
    fireEvent.click(screen.getByRole("radio", { name: label }));

    expect(screen.getByRole("radio", { name: label })).toBeChecked();
    expect(readColorSchemeChoice()).toBe(choice);
    expect(root.getAttribute("data-color-scheme")).toBe(scheme);
    expect(root.getAttribute("data-color-palette")).toBe(palette);
  });

  it("goes back to following the system, or the time of day", () => {
    applyColorScheme("dusk");
    renderPicker();
    fireEvent.click(screen.getByRole("radio", { name: /^By time of day/ }));
    expect(readColorSchemeChoice()).toBe("clock");

    fireEvent.click(screen.getByRole("radio", { name: /^Follow the system/ }));
    expect(readColorSchemeChoice()).toBe("system");
    expect(root).not.toHaveAttribute("data-color-scheme");
    expect(root).not.toHaveAttribute("data-color-palette");
  });

  it("brings dusk's own catgirl along, and takes her away with it", () => {
    const { container } = renderPicker();
    const mascot = () => container.querySelector("img")?.getAttribute("src");
    expect(mascot()).toBe("/chat-empty-catgirl.png");

    fireEvent.click(screen.getByRole("radio", { name: "Dusk" }));
    expect(mascot()).toBe("/dusk-catgirl.png");

    fireEvent.click(screen.getByRole("radio", { name: "Dark" }));
    expect(mascot()).toBe("/chat-empty-catgirl.png");
  });
});
