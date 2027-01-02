import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sampleConfig } from "../../../shared/platform/sampleData";
import type { ApiConfig, LlmModelOption } from "../../../shared/platform/types";
import { stubViewport } from "../chat-workspace/viewport";
import { KEY, config, fetchModels, openGuide, ownService, press, save } from "./connectionGuide";

describe("a connection that is left half-filled for another step", () => {
  afterEach(() => vi.unstubAllGlobals());

  beforeEach(() => {
    localStorage.clear();
    save.mockReset().mockImplementation(async (input) => input);
    fetchModels.mockReset().mockReturnValue(new Promise(() => undefined));
    vi.spyOn(config, "get").mockResolvedValue({
      ...structuredClone(sampleConfig),
      api_config: { ...structuredClone(sampleConfig.api_config), llm_api_key: {}, llm_model: {} },
    });
  });

  async function chooseOwnService(provider: string) {
    await openGuide();
    fireEvent.click(await ownService());
    fireEvent.change(screen.getByLabelText("服务商"), { target: { value: provider } });
  }

  async function visitCharactersAndReturn() {
    press("选角色");
    expect(await screen.findByRole("heading", { name: "第一次想和谁聊？" })).toBeInTheDocument();
    press("连上 AI");
    expect(await ownService()).toBeChecked();
  }

  it("is there again, and gets the list of models it was still waiting for", async () => {
    await chooseOwnService("ChatGPT");
    fireEvent.change(screen.getByLabelText("API Key"), { target: { value: KEY } });
    fireEvent.blur(screen.getByLabelText("API Key"));
    expect(fetchModels).toHaveBeenCalledOnce();

    let answer: (models: LlmModelOption[]) => void = () => undefined;
    fetchModels.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await visitCharactersAndReturn();
    expect(screen.getByLabelText("服务商")).toHaveValue("ChatGPT");
    expect(screen.getByLabelText("API Key")).toHaveValue(KEY);
    // The model is still missing, so its field is in sight.
    expect(screen.getByLabelText("模型 ID").closest("details")?.open).toBe(true);
    expect(save).not.toHaveBeenCalled();

    answer([{ id: "gpt-listed", tags: [] }]);
    await waitFor(() => expect(save).toHaveBeenCalled());
    const stored = save.mock.calls.at(-1)?.[0] as ApiConfig;
    expect(stored).toMatchObject({
      llm_api_key: { ChatGPT: KEY },
      llm_model: { ChatGPT: "gpt-listed" },
      llm_provider: "ChatGPT",
    });
  });

  it("keeps the service also when there is no key yet", async () => {
    await chooseOwnService("ChatGPT");
    await visitCharactersAndReturn();
    expect(screen.getByLabelText("服务商")).toHaveValue("ChatGPT");
    expect(screen.getByLabelText("API Key")).toBeEnabled();
  });

  it("is there again on the phone", async () => {
    stubViewport(true);
    fireEvent.change(await openGuide(), { target: { value: KEY } });
    press("下一步");
    const question = await screen.findByRole("dialog", { name: "确定" });
    fireEvent.click(within(question).getByRole("button", { name: "确定" }));
    expect(await screen.findByRole("heading", { name: "常见插件" })).toBeInTheDocument();
    press("上一步");
    expect(await screen.findByLabelText("API Key")).toHaveValue(KEY);
  });
});
