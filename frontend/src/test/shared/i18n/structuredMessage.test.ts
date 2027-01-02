import { describe, expect, it } from "vitest";

import { resolveStructuredMessage, sanitizeMessageValues, translateMessage } from "../../../shared/i18n";

describe("structuredMessage i18n resolver", () => {
  it("sanitizes param records and strips invalid values", () => {
    expect(
      sanitizeMessageValues({
        count: 3,
        flag: true,
        ignoredArray: ["x"],
        ignoredNaN: Number.NaN,
        ignoredNull: null,
        ignoredObject: { nested: 1 },
        provider: "OpenAI",
        "   ": "blank-key",
      }),
    ).toEqual({
      count: 3,
      flag: "true",
      provider: "OpenAI",
    });
    expect(sanitizeMessageValues(null)).toBeUndefined();
    expect(sanitizeMessageValues({})).toBeUndefined();
  });

  it("translates messageKey, errorCode, and nested error detail across zh_CN, en, and ja", () => {
    expect(
      resolveStructuredMessage({ messageKey: "chat.cg.unavailable" }, (key, values) =>
        translateMessage("zh_CN", key, values),
      ),
    ).toBe("图像生成（T2I）未就绪，已跳过本次 CG 生成，请检查 API 设置。");

    expect(
      resolveStructuredMessage(
        {
          errorCode: "t2i_auth_failed",
          errorParams: { provider: "OpenAI", status: 401 },
          messageKey: "chat.cg.generateFailedDetail",
        },
        (key, values) => translateMessage("zh_CN", key, values),
      ),
    ).toBe("CG 生成失败：OpenAI 图像生成鉴权失败（HTTP 401），请检查 API Key。");

    expect(
      resolveStructuredMessage(
        {
          errorCode: "t2i_auth_failed",
          errorParams: { provider: "OpenAI", status: 401 },
          messageKey: "chat.cg.generateFailedDetail",
        },
        (key, values) => translateMessage("en", key, values),
      ),
    ).toBe("Failed to generate CG: OpenAI image generation authentication failed (HTTP 401). Check your API key.");

    expect(
      resolveStructuredMessage(
        {
          errorCode: "t2i_auth_failed",
          errorParams: { provider: "OpenAI", status: 401 },
          messageKey: "chat.cg.generateFailedDetail",
        },
        (key, values) => translateMessage("ja", key, values),
      ),
    ).toBe("CG の生成に失敗しました：OpenAI 画像生成の認証に失敗しました（HTTP 401）。API キーを確認してください。");
  });

  it("never renders literal {detail} placeholders when errorCode is unknown", () => {
    expect(
      resolveStructuredMessage(
        {
          errorCode: "unknown_future_error",
          fallback: "Fallback error text",
          messageKey: "chat.cg.generateFailedDetail",
        },
        (key, values) => translateMessage("en", key, values),
      ),
    ).toBe("Fallback error text");

    expect(
      resolveStructuredMessage(
        {
          errorCode: "t2i_cloud_api_key_required",
          fallback: "Fallback error text",
        },
        (key, values) => translateMessage("en", key, values),
      ),
    ).toBe("Cloud image generation requires an API key (or a matching configured LLM API key).");
  });
});
