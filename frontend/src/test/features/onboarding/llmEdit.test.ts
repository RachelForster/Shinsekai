import { describe, expect, it } from "vitest";

import { overtakenLlmEdit, typedLlmEdit, unstoredLlmEdit, withLlmEdit } from "../../../features/onboarding/llmEdit";
import { sampleConfig } from "../../../shared/platform/sampleData";
import type { ApiConfig } from "../../../shared/platform/types";

const stored: ApiConfig = {
  ...sampleConfig.api_config,
  llm_api_key: { ChatGPT: "chat-key", Deepseek: "deep-key" },
  llm_base_url: "https://deep/v1",
  llm_base_urls: { ChatGPT: "https://chat/v1", Deepseek: "https://deep/v1" },
  llm_model: { ChatGPT: "gpt", Deepseek: "deep" },
  llm_provider: "Deepseek",
};
const typeKey = (config: ApiConfig, key: string): ApiConfig => ({
  ...config,
  llm_api_key: { ...config.llm_api_key, [config.llm_provider]: key },
});

describe("what was typed for a connection", () => {
  it("goes on top of what is stored by then, and holds nothing else", () => {
    const edit = typedLlmEdit(null, stored, typeKey(stored, "typed"));
    expect(edit).toEqual({
      active: { llm_base_url: "https://deep/v1", llm_provider: "Deepseek" },
      llm_api_key: { Deepseek: "typed" },
      llm_base_urls: {},
      llm_model: {},
    });
    const later: ApiConfig = {
      ...stored,
      llm_api_key: { ChatGPT: "newer", Deepseek: "newer" },
      llm_provider: "ChatGPT",
    };
    expect(withLlmEdit(later, edit)).toMatchObject({
      llm_api_key: { ChatGPT: "newer", Deepseek: "typed" },
      llm_base_url: "https://deep/v1",
      llm_provider: "Deepseek",
    });
  });

  it("still counts when it is typed back, until that is known to be stored", () => {
    const first = typedLlmEdit(null, stored, typeKey(stored, "typed"));
    const back = typedLlmEdit(first, withLlmEdit(stored, first), stored);
    expect(back.llm_api_key).toEqual({ Deepseek: "deep-key" });
    expect(withLlmEdit(typeKey(stored, "typed"), back).llm_api_key.Deepseek).toBe("deep-key");
    expect(unstoredLlmEdit(back, typeKey(stored, "typed"))).toMatchObject({ llm_api_key: { Deepseek: "deep-key" } });
    expect(unstoredLlmEdit(back, stored)).toBeNull();
  });

  it("does not hold on to the service when only another one's field is left", () => {
    const other = typedLlmEdit(null, stored, { ...stored, llm_api_key: { ...stored.llm_api_key, Gemini: "half" } });
    const left = unstoredLlmEdit(other, stored);
    expect(left).toMatchObject({ active: null, llm_api_key: { Gemini: "half" } });
    expect(withLlmEdit({ ...stored, llm_provider: "ChatGPT" }, left).llm_provider).toBe("ChatGPT");
    expect(withLlmEdit(stored, left).llm_api_key.Gemini).toBe("half");
  });

  it("is void when somebody else has stored the service that was only tried", () => {
    const tried = typedLlmEdit(null, stored, { ...stored, llm_api_key: { ...stored.llm_api_key, Gemini: "half" } });
    const left = unstoredLlmEdit(tried, stored);
    const theirs: ApiConfig = { ...stored, llm_api_key: { Gemini: "good" }, llm_provider: "Gemini" };
    expect(overtakenLlmEdit(left, stored, theirs)).toBeNull();
    expect(overtakenLlmEdit(left, stored, { ...stored, llm_provider: "ChatGPT" })).toMatchObject({ ...left });
  });

  it("stays when somebody else stores another connection, but not what of it was no news", () => {
    const theirs: ApiConfig = { ...stored, llm_provider: "ChatGPT" };
    const typed = typedLlmEdit(null, stored, typeKey(stored, "typed"));
    expect(withLlmEdit(theirs, overtakenLlmEdit(typed, stored, theirs))).toMatchObject({
      llm_api_key: { Deepseek: "typed" },
      llm_provider: "Deepseek",
    });
    const space = typedLlmEdit(null, stored, { ...stored, llm_model: { ...stored.llm_model, Deepseek: "deep " } });
    expect(withLlmEdit(stored, unstoredLlmEdit(space, stored)).llm_model.Deepseek).toBe("deep ");
    expect(overtakenLlmEdit(space, stored, theirs)).toBeNull();
  });

  it("gives way to what somebody else has stored for the same service since", () => {
    const half = typedLlmEdit(null, stored, {
      ...stored,
      llm_api_key: { ...stored.llm_api_key, Gemini: "half" },
      llm_base_url: "https://gemini/v1",
      llm_base_urls: { ...stored.llm_base_urls, Gemini: "https://gemini/v1" },
      llm_model: { ...stored.llm_model, Gemini: "typed" },
      llm_provider: "Gemini",
    });
    const theirs: ApiConfig = { ...stored, llm_api_key: { ...stored.llm_api_key, Gemini: "good" } };
    expect(overtakenLlmEdit(half, stored, theirs)).toMatchObject({
      active: { llm_provider: "Gemini" },
      isOvertaken: true,
      llm_api_key: {},
      llm_model: { Gemini: "typed" },
    });
    // Also when it was only tried, and they are back to their former service.
    const tried = unstoredLlmEdit({ ...half, active: null }, stored);
    expect(withLlmEdit(theirs, overtakenLlmEdit(tried, stored, theirs)).llm_api_key.Gemini).toBe("good");
    // Whatever is typed after that counts again.
    const shown = withLlmEdit(theirs, overtakenLlmEdit(half, stored, theirs));
    expect(
      typedLlmEdit(overtakenLlmEdit(half, stored, theirs), shown, typeKey(shown, "new")).isOvertaken,
    ).toBeUndefined();
  });

  it("can leave the address empty, and takes one without the spaces around it", () => {
    const address = (url: string) =>
      typedLlmEdit(null, stored, {
        ...stored,
        llm_base_url: url,
        llm_base_urls: { ...stored.llm_base_urls, Deepseek: url },
      });
    expect(withLlmEdit(stored, address(""))).toMatchObject({ llm_base_url: "", llm_base_urls: { Deepseek: "" } });
    expect(withLlmEdit(stored, address(" https://new/v1 "))).toMatchObject({
      llm_base_url: "https://new/v1",
      llm_base_urls: { ChatGPT: "https://chat/v1", Deepseek: "https://new/v1" },
    });
    expect(unstoredLlmEdit(address(" https://deep/v1 "), stored)).toBeNull();
  });
});
