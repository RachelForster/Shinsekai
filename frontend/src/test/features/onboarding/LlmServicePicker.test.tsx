import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as files from "../../../entities/files/repository";
import { ApiSetupPanel } from "../../../features/onboarding/steps/ApiSetupPanel";
import { I18nProvider } from "../../../shared/i18n";
import { getPlatform } from "../../../shared/platform/platform";
import { sampleConfig } from "../../../shared/platform/sampleData";
import type { ApiConfig } from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";

const { config } = getPlatform();
const save = vi.spyOn(config, "saveApi");
const test = vi.spyOn(config, "testLlmConnection");
const fetchModels = vi.spyOn(config, "fetchLlmModels");
const openExternal = vi.spyOn(files, "openExternal");

function show(saved: Partial<ApiConfig> = {}) {
  vi.spyOn(config, "get").mockResolvedValue({
    ...structuredClone(sampleConfig),
    api_config: { ...structuredClone(sampleConfig.api_config), llm_api_key: {}, llm_model: {}, ...saved },
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <I18nProvider language="zh_CN">
          <ApiSetupPanel />
        </I18nProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return screen.findByLabelText("API Key");
}

const service = (name: RegExp) => screen.getByRole("radio", { name });
const details = () => screen.queryByText("地址和模型")?.closest("details");
const choose = (provider: string) => {
  fireEvent.change(screen.getByLabelText("服务商"), { target: { value: provider } });
};

describe("choosing an AI service on a wide screen", () => {
  beforeEach(() => {
    save.mockReset().mockImplementation(async (input) => input);
    test.mockReset().mockResolvedValue(undefined as never);
    openExternal.mockReset();
    fetchModels.mockReset().mockResolvedValue([]);
  });

  it("waits for a service before it takes a key", async () => {
    const key = await show();
    expect(key).toBeDisabled();
    expect(screen.getByText("先在上面选一个服务。")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "连通检测" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /去领 Key/ })).toBeNull();
    expect(details()).toBeUndefined();
    expect(screen.getAllByRole("radio").every((radio) => !(radio as HTMLInputElement).checked)).toBe(true);
  });

  it("brings the address and model with the service, and files the key under it", async () => {
    const key = await show();
    fireEvent.click(service(/智谱/));
    expect(service(/智谱/)).toBeChecked();
    expect(key).toBeEnabled();
    expect(details()?.open).toBe(false);
    expect(screen.getByLabelText("基础地址")).toHaveValue("https://open.bigmodel.cn/api/paas/v4");
    expect(screen.getByLabelText("模型 ID")).toHaveValue("glm-4-flash");

    fireEvent.click(screen.getByRole("button", { name: /去领 Key：智谱/ }));
    expect(openExternal).toHaveBeenCalledOnce();

    fireEvent.change(key, { target: { value: "sk-zhipu" } });
    fireEvent.blur(key);
    await waitFor(() => expect(save).toHaveBeenCalled());
    const stored = save.mock.calls.at(-1)?.[0] as ApiConfig;
    expect(stored.llm_provider).toBe("智谱");
    expect(stored.llm_api_key).toMatchObject({ 智谱: "sk-zhipu" });
    expect(screen.getByRole("button", { name: "连通检测" })).toBeEnabled();
  });

  it("does not carry one service's key over to another", async () => {
    const key = await show();
    fireEvent.click(service(/智谱/));
    fireEvent.change(key, { target: { value: "sk-zhipu" } });
    fireEvent.click(service(/魔搭/));
    expect(service(/魔搭/)).toBeChecked();
    expect(screen.getByLabelText("API Key")).toHaveValue("");
    fireEvent.click(service(/智谱/));
    expect(screen.getByLabelText("API Key")).toHaveValue("sk-zhipu");
  });

  it("asks whose key it is before it takes one for a service that is not on the list", async () => {
    await show();
    fireEvent.click(service(/我用别的服务/));
    expect(service(/我用别的服务/)).toBeChecked();
    expect(screen.getByLabelText("API Key")).toBeDisabled();
    expect(screen.getByText("先选服务商，再粘 Key。")).toBeInTheDocument();

    choose("ChatGPT");
    const key = screen.getByLabelText("API Key");
    expect(key).toBeEnabled();
    expect(details()?.open).toBe(true);
    fireEvent.change(key, { target: { value: "sk-openai" } });
    fireEvent.blur(key);
    await waitFor(() => expect(fetchModels).toHaveBeenCalled());
    expect(fetchModels.mock.calls.map(([input]) => input.provider)).toEqual(["ChatGPT"]);
  });

  it("leaves a listed service's key alone when someone turns to their own", async () => {
    const key = await show({ llm_api_key: { 智谱: "sk-zhipu" } });
    fireEvent.click(service(/智谱/));
    await waitFor(() => expect(key).toHaveValue("sk-zhipu"));
    fireEvent.click(service(/我用别的服务/));
    expect(screen.getByLabelText("API Key")).toBeDisabled();
    expect(screen.getByLabelText("API Key")).toHaveValue("");
    expect(screen.getByRole("button", { name: "连通检测" })).toBeDisabled();
    choose("ChatGPT");
    fireEvent.change(screen.getByLabelText("API Key"), { target: { value: "sk-openai" } });
    fireEvent.change(screen.getByLabelText("模型 ID"), { target: { value: "gpt-5" } });
    fireEvent.blur(screen.getByLabelText("模型 ID"));
    await waitFor(() => expect((save.mock.calls.at(-1)?.[0] as ApiConfig | undefined)?.llm_provider).toBe("ChatGPT"));
    expect((save.mock.calls.at(-1)?.[0] as ApiConfig).llm_api_key).toMatchObject({
      ChatGPT: "sk-openai",
      智谱: "sk-zhipu",
    });
  });

  it("keeps the key box open while the provider, address or model is changed", async () => {
    await show({ llm_api_key: { Deepseek: "sk-own" }, llm_model: { Deepseek: "deepseek-chat" } });
    choose("ChatGPT");
    expect(service(/我用别的服务/)).toBeChecked();
    expect(screen.getByLabelText("API Key")).toBeEnabled();

    fireEvent.click(service(/智谱/));
    fireEvent.change(screen.getByLabelText("模型 ID"), { target: { value: "" } });
    expect(service(/我用别的服务/)).toBeChecked();
    expect(screen.getByLabelText("API Key")).toBeEnabled();
  });

  it("shows someone's own service as chosen when one is already set up", async () => {
    const key = await show({ llm_api_key: { Deepseek: "sk-own" }, llm_model: { Deepseek: "deepseek-chat" } });
    expect(service(/我用别的服务/)).toBeChecked();
    expect(key).toBeEnabled();
    expect(screen.getByText("已保存配置：Deepseek · deepseek-chat")).toBeInTheDocument();
  });
});
