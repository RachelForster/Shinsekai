import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import type { ApiConfig } from "../../../entities/config/types";
import { LlmSecondaryModelsEditor } from "../../../features/api-settings/LlmSecondaryModelsEditor";
import type { LlmSecondaryModel } from "../../../shared/config/generatedConfigTypes";
import { I18nProvider } from "../../../shared/i18n";
import { sampleConfig } from "../../../shared/platform/sampleData";
import { ToastProvider } from "../../../shared/ui";

vi.mock("../../../entities/config/repository", () => ({ fetchLlmModels: vi.fn().mockResolvedValue([]) }));

const providers = [
  { label: "ChatGPT", value: "ChatGPT" },
  { label: "Deepseek", value: "Deepseek" },
];

function Harness({
  initial = [],
  onSaved,
}: {
  initial?: LlmSecondaryModel[];
  onSaved?: (m: LlmSecondaryModel[]) => void;
}) {
  const [models, setModels] = useState(initial);
  const draft = { ...sampleConfig.api_config, llm_provider: "Deepseek", llm_secondary_models: models } as ApiConfig;
  return (
    <I18nProvider language="en">
      <ToastProvider>
        <LlmSecondaryModelsEditor
          disabled={false}
          draft={draft}
          onChange={(next) => {
            setModels(next);
            onSaved?.(next);
          }}
          providerOptions={providers}
        />
      </ToastProvider>
    </I18nProvider>
  );
}

/** The provider field is the app's custom select: open it, then pick an option from its list. */
function chooseProvider(card: HTMLElement, name: string) {
  fireEvent.click(within(card).getByRole("combobox", { name: "Provider" }));
  fireEvent.click(screen.getByRole("option", { name }));
}

const cards = () => screen.getAllByRole("group").filter((node) => node.tagName === "FIELDSET");

describe("LlmSecondaryModelsEditor", () => {
  it("starts empty and adds a model that reuses the main chat model", () => {
    const onSaved = vi.fn();
    render(<Harness onSaved={onSaved} />);

    expect(screen.getByText(/every feature uses the main chat model/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "New secondary model" }));

    expect(cards()).toHaveLength(1);
    const card = within(cards()[0]);
    expect(card.getByRole("combobox", { name: "Provider" })).toHaveTextContent("Reuse the main chat model");
    // No own provider yet: no key, endpoint or model fields.
    expect(card.queryByLabelText("API key")).toBeNull();
    for (const name of [
      "Memory extraction",
      "History compaction / summary",
      "Proactive speech (heartbeat / perception)",
      "Screen perception summary",
    ]) {
      expect(card.getByRole("checkbox", { name })).not.toBeChecked();
    }
    expect(onSaved).toHaveBeenLastCalledWith([expect.objectContaining({ features: [], id: "secondary-1" })]);
  });

  it("is filled in once: provider, key, endpoint, model and Flex", () => {
    const onSaved = vi.fn();
    render(<Harness onSaved={onSaved} />);
    fireEvent.click(screen.getByRole("button", { name: "New secondary model" }));
    const card = within(cards()[0]);

    // The main model (Deepseek) has no Flex tier, so the switch is off until another provider is chosen.
    expect(card.getByLabelText("Flex saving mode")).toBeDisabled();
    fireEvent.change(card.getByLabelText("Secondary model name"), { target: { value: "Cheap" } });
    chooseProvider(cards()[0], "ChatGPT");
    fireEvent.change(card.getByLabelText("API key"), { target: { value: "own-key" } });
    fireEvent.change(card.getByLabelText("Endpoint URL"), { target: { value: "https://proxy.example/v1" } });
    fireEvent.change(card.getByPlaceholderText("Empty = the provider's default model"), {
      target: { value: "gpt-5-nano" },
    });
    expect(card.getByRole("button", { name: "Fetch available models" })).toBeInTheDocument();
    expect(card.getByLabelText("Flex saving mode")).toBeEnabled();
    fireEvent.click(card.getByLabelText("Flex saving mode"));
    fireEvent.click(card.getByLabelText("Allow standard price when capacity is short"));
    fireEvent.click(card.getByRole("checkbox", { name: "Memory extraction" }));

    expect(onSaved).toHaveBeenLastCalledWith([
      {
        api_key: "own-key",
        base_url: "https://proxy.example/v1",
        features: ["memory"],
        flex: true,
        flex_standard_fallback: true,
        id: "secondary-1",
        model: "gpt-5-nano",
        name: "Cheap",
        provider: "ChatGPT",
      },
    ]);
  });

  it("locks a feature that another model already serves and frees it when unticked or removed", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "New secondary model" }));
    fireEvent.click(screen.getByRole("button", { name: "New secondary model" }));
    const [first, second] = cards().map((card) => within(card));
    fireEvent.change(first.getByLabelText("Secondary model name"), { target: { value: "Cheap" } });

    fireEvent.click(first.getByRole("checkbox", { name: "Memory extraction" }));
    const locked = second.getByRole("checkbox", { name: /Memory extraction/ });
    expect(locked).toBeDisabled();
    expect(locked).not.toBeChecked();
    expect(second.getByText('(used by "Cheap")')).toBeInTheDocument();
    expect(second.getByRole("checkbox", { name: "History compaction / summary" })).toBeEnabled();

    fireEvent.click(first.getByRole("checkbox", { name: "Memory extraction" }));
    expect(second.getByRole("checkbox", { name: "Memory extraction" })).toBeEnabled();

    fireEvent.click(first.getByRole("checkbox", { name: "Memory extraction" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Cheap" }));
    expect(cards()).toHaveLength(1);
    expect(within(cards()[0]).getByRole("checkbox", { name: "Memory extraction" })).toBeEnabled();
  });

  it("keeps a saved provider that is no longer in the catalog selectable", () => {
    const saved: LlmSecondaryModel = {
      api_key: "k",
      base_url: "",
      features: ["compact"],
      flex: false,
      flex_standard_fallback: false,
      id: "secondary-1",
      model: "m",
      name: "Old",
      provider: "retired-plugin",
    };
    render(<Harness initial={[saved]} />);

    const provider = within(cards()[0]).getByRole("combobox", { name: "Provider" });
    expect(provider).toHaveTextContent("retired-plugin");
    fireEvent.click(provider);
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Reuse the main chat model",
      "ChatGPT",
      "Deepseek",
      "retired-plugin",
    ]);
    expect(within(cards()[0]).getByRole("checkbox", { name: "History compaction / summary" })).toBeChecked();
  });
});
