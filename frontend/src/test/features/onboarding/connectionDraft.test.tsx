import { StrictMode, type ReactNode } from "react";
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetPlatformForModeSwitch } from "../../../shared/platform/platform";
import {
  KEY,
  config,
  fetchModels,
  mine,
  openGuide,
  ownService,
  platform,
  press,
  save,
  stored,
  theirs,
  turnTo,
} from "./connectionGuide";

describe("a connection that is stored by another device while the guide is open", () => {
  let client: QueryClient;

  beforeEach(() => {
    localStorage.clear();
    window.__SHINSEKAI_IPC__ = platform;
    resetPlatformForModeSwitch();
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    save.mockReset().mockImplementation(async (input) => input);
    fetchModels.mockReset().mockResolvedValue([]);
    vi.spyOn(config, "get").mockResolvedValue(mine);
  });

  afterEach(() => {
    delete window.__SHINSEKAI_IPC__;
  });

  /** The other connection is in place, and the guide has loaded it. */
  async function storeTheirs({ switchDevice = false } = {}) {
    vi.mocked(config.get).mockResolvedValue(theirs);
    await act(async () => {
      if (switchDevice) turnTo("computer");
      // The app itself resets the queries when the phone reaches or loses its computer.
      await (switchDevice ? client.resetQueries() : client.invalidateQueries());
    });
  }

  const openCharacters = async () => {
    press("选角色");
    expect(await screen.findByRole("heading", { name: "第一次想和谁聊？" })).toBeInTheDocument();
  };

  /** Longer than the pause after which a typed connection is saved. */
  const wait = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 600))));

  it.each([false, true])("stays when nothing was typed before the step was left (new device: %s)", async (isNew) => {
    await openGuide(client);
    await openCharacters();
    await storeTheirs({ switchDevice: isNew });
    press("连上 AI");
    expect(await screen.findByLabelText("API Key")).toHaveValue("computer-key");
    await wait();
    expect(save).not.toHaveBeenCalled();
  });

  it("stays when what was typed had been saved long ago", async () => {
    fireEvent.change(await openGuide(client), { target: { value: KEY } });
    await openCharacters();
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    await storeTheirs();
    press("连上 AI");
    expect(await screen.findByLabelText("API Key")).toHaveValue("computer-key");
    await wait();
    expect(save).toHaveBeenCalledOnce();
  });

  it("does not get a key that was half-filled for the other device", async () => {
    await openGuide(client);
    fireEvent.click(await ownService());
    fireEvent.change(screen.getByLabelText("服务商"), { target: { value: "Gemini" } });
    fireEvent.change(screen.getByLabelText("API Key"), { target: { value: KEY } });
    await openCharacters();
    await storeTheirs({ switchDevice: true });
    press("连上 AI");
    expect(await screen.findByLabelText("API Key")).toHaveValue("computer-key");
    await wait();
    expect(save).not.toHaveBeenCalled();
  });

  it.each([false, true])("shows up in the open step and stays on the way on (new device: %s)", async (isNew) => {
    await openGuide(client);
    await storeTheirs({ switchDevice: isNew });
    await waitFor(() => expect(screen.getByLabelText("API Key")).toHaveValue("computer-key"));
    press("下一步");
    expect(await screen.findByRole("heading", { name: "第一次想和谁聊？" })).toBeInTheDocument();
    await wait();
    expect(save).not.toHaveBeenCalled();
  });

  /** The phone has reached its computer, whose connection is still being loaded until the returned call. */
  async function switchToSlowComputer() {
    let answer = () => undefined as void;
    vi.mocked(config.get).mockReturnValue(new Promise((resolve) => (answer = () => resolve(theirs))));
    act(() => {
      turnTo("computer");
      void client.resetQueries();
    });
    return () => act(async () => answer());
  }

  it("stays when an untouched step is left and opened again while it is still loading", async () => {
    await openGuide(client);
    const loaded = await switchToSlowComputer();
    await openCharacters();
    await loaded();
    press("连上 AI");
    expect(await screen.findByLabelText("API Key")).toHaveValue("computer-key");
    await wait();
    expect(save).not.toHaveBeenCalled();
  });

  it("stays when the way on is pressed while it is still loading", async () => {
    await openGuide(client);
    const loaded = await switchToSlowComputer();
    press("下一步");
    await loaded();
    await wait();
    expect(save).not.toHaveBeenCalled();
  });

  it.each(["the way on is pressed", "it is waited for"])(
    "is not touched by what was typed for the other device when %s",
    async (how) => {
      fireEvent.change(await openGuide(client), { target: { value: KEY } });
      const loaded = await switchToSlowComputer();
      if (how === "the way on is pressed") press("下一步");
      await loaded();
      await wait();
      press("连上 AI");
      expect(await screen.findByLabelText("API Key")).toHaveValue("computer-key");
      await openCharacters();
      await wait();
      expect(save).not.toHaveBeenCalled();
    },
  );

  it("does not get a half-filled connection from a step that was open when the device changed", async () => {
    fetchModels.mockResolvedValue([{ id: "gemini-listed", tags: [] }]);
    await openGuide(client);
    fireEvent.click(await ownService());
    fireEvent.change(screen.getByLabelText("服务商"), { target: { value: "Gemini" } });
    fireEvent.change(screen.getByLabelText("API Key"), { target: { value: KEY } });
    await storeTheirs({ switchDevice: true });
    await waitFor(() => expect(screen.getByLabelText("API Key")).toHaveValue("computer-key"));
    await openCharacters();
    press("连上 AI");
    expect(await screen.findByLabelText("API Key")).toHaveValue("computer-key");
    await wait();
    expect(save).not.toHaveBeenCalled();
  });

  it("does not get a save that was still waiting for an earlier one when the device changed", async () => {
    let fail: () => void = () => undefined;
    save.mockReturnValueOnce(new Promise((_, reject) => (fail = () => reject(new Error("connection lost")))));
    fireEvent.change(await openGuide(client), { target: { value: KEY } });
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    fireEvent.change(screen.getByLabelText("API Key"), { target: { value: `${KEY}-longer` } });
    await wait();
    await storeTheirs({ switchDevice: true });
    await act(async () => fail());
    await wait();
    expect(save).toHaveBeenCalledOnce();
    expect(screen.getByLabelText("API Key")).toHaveValue("computer-key");
    expect(client.getQueryData<typeof theirs>(["config"])?.api_config.llm_api_key).toEqual({ ChatGPT: "computer-key" });
  });

  describe("and that is a computer whose link is lost for a while", () => {
    async function turnToAndLoad(computer: string, connection: typeof mine) {
      vi.mocked(config.get).mockResolvedValue(connection);
      await act(async () => {
        turnTo(computer);
        await client.resetQueries();
      });
    }

    it("has what was typed for it again when the link is back", async () => {
      turnTo("computer");
      vi.mocked(config.get).mockResolvedValue(theirs);
      await openGuide(client);
      fireEvent.click(await ownService());
      fireEvent.change(screen.getByLabelText("服务商"), { target: { value: "Gemini" } });
      fireEvent.change(screen.getByLabelText("API Key"), { target: { value: KEY } });
      await turnToAndLoad("", mine);
      await waitFor(() => expect(screen.getByLabelText("API Key")).toHaveValue("phone-key"));
      await wait();
      await turnToAndLoad("computer", theirs);
      await waitFor(() => expect(screen.getByLabelText("API Key")).toHaveValue(KEY));
      expect(screen.getByLabelText("服务商")).toHaveValue("Gemini");
      expect(save).not.toHaveBeenCalled();
    });

    it("gets a key that could not be saved before the link was lost", async () => {
      turnTo("computer");
      vi.mocked(config.get).mockResolvedValue(theirs);
      save.mockRejectedValueOnce(new Error("connection lost"));
      fireEvent.change(await openGuide(client), { target: { value: KEY } });
      await waitFor(() => expect(save).toHaveBeenCalledOnce());
      await turnToAndLoad("", mine);
      await wait();
      expect(save).toHaveBeenCalledOnce();
      await turnToAndLoad("computer", theirs);
      await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
      expect(save.mock.calls[1][0].llm_api_key).toEqual({ ChatGPT: KEY });
      await waitFor(() => expect(screen.getByLabelText("API Key")).toHaveValue(KEY));
    });

    it("keeps a key that is the same as the phone's own", async () => {
      turnTo("computer");
      vi.mocked(config.get).mockResolvedValue(theirs);
      await openGuide(client);
      fireEvent.click(await ownService());
      fireEvent.change(screen.getByLabelText("服务商"), { target: { value: "Deepseek" } });
      fireEvent.change(screen.getByLabelText("API Key"), { target: { value: "phone-key" } });
      fireEvent.change(screen.getByLabelText("模型 ID"), { target: { value: "deepseek-chat" } });
      await turnToAndLoad("", mine);
      await wait();
      expect(save).not.toHaveBeenCalled();
      await turnToAndLoad("computer", theirs);
      await waitFor(() => expect(save).toHaveBeenCalledOnce());
      expect(save.mock.calls[0][0].llm_api_key).toEqual({ ChatGPT: "computer-key", Deepseek: "phone-key" });
    });
  });

  it("is followed again once it has caught up with what was typed", async () => {
    await openGuide(client);
    fireEvent.click(await ownService());
    fireEvent.change(screen.getByLabelText("服务商"), { target: { value: "ChatGPT" } });
    fireEvent.change(screen.getByLabelText("API Key"), { target: { value: "computer-key" } });
    await storeTheirs();
    await waitFor(() => expect(screen.getByLabelText("模型 ID")).toHaveValue("gpt-computer"));
    const newer = stored("ChatGPT", "newer-key", "gpt-computer", "https://api.openai.com/v1");
    vi.mocked(config.get).mockResolvedValue(newer);
    await act(() => client.invalidateQueries());
    await waitFor(() => expect(screen.getByLabelText("API Key")).toHaveValue("newer-key"));
    await openCharacters();
    await wait();
    expect(save).not.toHaveBeenCalled();
  });

  it("is not replaced by the half of a key that was given up", async () => {
    await openGuide(client);
    fireEvent.click(await ownService());
    fireEvent.change(screen.getByLabelText("服务商"), { target: { value: "ChatGPT" } });
    fireEvent.change(screen.getByLabelText("API Key"), { target: { value: "half" } });
    await storeTheirs();
    await waitFor(() => expect(screen.getByLabelText("API Key")).toHaveValue("computer-key"));
    await openCharacters();
    await wait();
    expect(save).not.toHaveBeenCalled();
  });

  it("stays in use when it brings what the form for another service was still missing", async () => {
    await openGuide(client);
    fireEvent.click(await ownService());
    fireEvent.change(screen.getByLabelText("服务商"), { target: { value: "Gemini" } });
    const both = structuredClone(theirs);
    both.api_config.llm_api_key.Gemini = "gemini-key";
    both.api_config.llm_model.Gemini = "gemini-model";
    vi.mocked(config.get).mockResolvedValue(both);
    await act(() => client.invalidateQueries());
    await waitFor(() => expect(screen.getByLabelText("API Key")).toHaveValue("gemini-key"));
    await wait();
    await openCharacters();
    await wait();
    expect(save).not.toHaveBeenCalled();
  });

  it("stays in use until the form for another service is touched again", async () => {
    let answer: (models: { id: string; tags: string[] }[]) => void = () => undefined;
    await openGuide(client);
    fireEvent.click(await ownService());
    fireEvent.change(screen.getByLabelText("服务商"), { target: { value: "Gemini" } });
    fireEvent.change(screen.getByLabelText("API Key"), { target: { value: KEY } });
    await openCharacters();
    await storeTheirs();
    fetchModels.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    press("连上 AI");
    expect(await screen.findByLabelText("API Key")).toHaveValue(KEY);
    await act(async () => answer([{ id: "gemini-listed", tags: [] }]));
    await wait();
    press("下一步");
    expect(await screen.findByRole("heading", { name: "第一次想和谁聊？" })).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();

    press("连上 AI");
    fireEvent.change(await screen.findByLabelText("模型 ID"), { target: { value: "gemini-typed" } });
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0][0]).toMatchObject({ llm_api_key: { Gemini: KEY }, llm_provider: "Gemini" });
  });

  it("gets the first model also when the list came while another service was looked at", async () => {
    let answer: (models: { id: string; tags: string[] }[]) => void = () => undefined;
    fetchModels.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await openGuide(client);
    fireEvent.click(await ownService());
    const choose = (value: string) => fireEvent.change(screen.getByLabelText("服务商"), { target: { value } });
    choose("ChatGPT");
    fireEvent.change(screen.getByLabelText("API Key"), { target: { value: KEY } });
    fireEvent.blur(screen.getByLabelText("API Key"));
    choose("Gemini");
    await act(async () => answer([{ id: "gpt-listed", tags: [] }]));
    expect(screen.getByLabelText("模型 ID")).toHaveValue("");
    choose("ChatGPT");
    await waitFor(() => expect(screen.getByLabelText("模型 ID")).toHaveValue("gpt-listed"));
  });

  it("is saved without a space at the end of the model, which stays while it is typed", async () => {
    await openGuide(client);
    fireEvent.click(await ownService());
    fireEvent.change(screen.getByLabelText("模型 ID"), { target: { value: "deepseek-chat " } });
    expect(screen.getByLabelText("模型 ID")).toHaveValue("deepseek-chat ");
    fireEvent.change(screen.getByLabelText("模型 ID"), { target: { value: "deepseek-new " } });
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0][0].llm_model).toEqual({ Deepseek: "deepseek-new" });
    await wait();
    expect(screen.getByLabelText("模型 ID")).toHaveValue("deepseek-new ");
    expect(save).toHaveBeenCalledOnce();
  });

  it("does not bring back the settings from before a save when it was asked for them earlier", async () => {
    fireEvent.change(await openGuide(client), { target: { value: KEY } });
    let answer = () => undefined as void;
    vi.mocked(config.get).mockReturnValue(new Promise((resolve) => (answer = () => resolve(mine))));
    act(() => void client.invalidateQueries());
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    await act(async () => answer());
    await wait();
    expect(screen.getByLabelText("API Key")).toHaveValue(KEY);
    expect(client.getQueryData<typeof mine>(["config"])?.api_config.llm_api_key).toEqual({ Deepseek: KEY });
  });

  it("keeps its new key when a half-filled connection to another service is completed", async () => {
    await openGuide(client);
    fireEvent.click(await ownService());
    fireEvent.change(screen.getByLabelText("服务商"), { target: { value: "Gemini" } });
    fireEvent.change(screen.getByLabelText("API Key"), { target: { value: KEY } });
    await openCharacters();
    vi.mocked(config.get).mockResolvedValue(
      stored("Deepseek", "newer-key", "deepseek-chat", "https://api.deepseek.com/v1"),
    );
    await act(() => client.invalidateQueries());
    press("连上 AI");
    fireEvent.change(await screen.findByLabelText("模型 ID"), { target: { value: "gemini-typed" } });
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0][0]).toMatchObject({
      llm_api_key: { Deepseek: "newer-key", Gemini: KEY },
      llm_provider: "Gemini",
    });
  });

  it("is not shown with the models of the connection before it", async () => {
    fetchModels.mockResolvedValue([{ id: "deepseek-listed", tags: [] }]);
    fireEvent.change(await openGuide(client), { target: { value: KEY } });
    fireEvent.blur(screen.getByLabelText("API Key"));
    expect(await screen.findByText("已获取 1 个可用模型")).toBeInTheDocument();
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    await storeTheirs();
    await waitFor(() => expect(screen.getByLabelText("API Key")).toHaveValue("computer-key"));
    expect(screen.queryByText("已获取 1 个可用模型")).not.toBeInTheDocument();
    fetchModels.mockResolvedValue([
      { id: "gpt-a", tags: [] },
      { id: "gpt-b", tags: [] },
    ]);
    fireEvent.blur(screen.getByLabelText("API Key"));
    expect(await screen.findByText("已获取 2 个可用模型")).toBeInTheDocument();
    expect(screen.getByLabelText("模型 ID")).toHaveValue("gpt-computer");
  });

  it("shows up in the open step after what was typed there has been saved", async () => {
    fireEvent.change(await openGuide(client), { target: { value: KEY } });
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    await wait();
    await storeTheirs();
    await waitFor(() => expect(screen.getByLabelText("API Key")).toHaveValue("computer-key"));
    await wait();
    expect(save).toHaveBeenCalledOnce();
  });

  it("shows up in a step that was opened again, also when React runs its effects twice", async () => {
    await openGuide(client, StrictMode as unknown as (props: { children: ReactNode }) => JSX.Element);
    await openCharacters();
    press("连上 AI");
    await screen.findByLabelText("API Key");
    await storeTheirs({ switchDevice: true });
    await waitFor(() => expect(screen.getByLabelText("API Key")).toHaveValue("computer-key"));
    await wait();
    expect(save).not.toHaveBeenCalled();
  });

  it("does not replace what is being typed", async () => {
    await openGuide(client);
    fireEvent.click(await ownService());
    fireEvent.change(screen.getByLabelText("服务商"), { target: { value: "Gemini" } });
    fireEvent.change(screen.getByLabelText("API Key"), { target: { value: KEY } });
    await storeTheirs();
    expect(screen.getByLabelText("服务商")).toHaveValue("Gemini");
    expect(screen.getByLabelText("API Key")).toHaveValue(KEY);
  });
});

describe("a change that is taken back while it is being saved", () => {
  it.each([100, 700])("is taken back for good when the save answers after %s ms", async (delay) => {
    localStorage.clear();
    let onDevice = mine.api_config;
    vi.spyOn(config, "get").mockResolvedValue(mine);
    fetchModels.mockReset().mockResolvedValue([]);
    save.mockReset().mockImplementation(async (input) => {
      await new Promise((resolve) => setTimeout(resolve, delay));
      return (onDevice = input);
    });
    const key = await openGuide();
    fireEvent.change(key, { target: { value: KEY } });
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    fireEvent.change(key, { target: { value: "phone-key" } });

    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));
      seen.add((screen.getByLabelText("API Key") as HTMLInputElement).value);
    }
    expect([...seen]).toEqual(["phone-key"]);
    expect(save).toHaveBeenCalledTimes(2);
    expect(onDevice.llm_api_key).toEqual({ Deepseek: "phone-key" });
  });

  it.each(["another step is opened", "the guide is left"])("is taken back for good when %s meanwhile", async (how) => {
    localStorage.clear();
    let onDevice = mine.api_config;
    vi.spyOn(config, "get").mockResolvedValue(mine);
    fetchModels.mockReset().mockResolvedValue([]);
    save.mockReset().mockImplementation(async (input) => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      return (onDevice = input);
    });
    const key = await openGuide();
    fireEvent.change(key, { target: { value: KEY } });
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    fireEvent.change(key, { target: { value: "phone-key" } });
    if (how === "the guide is left") cleanup();
    else press("选角色");
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(onDevice.llm_api_key).toEqual({ Deepseek: "phone-key" }));
  });
});
