import path from "node:path";

import { expect, test, type APIRequestContext } from "@playwright/test";

import { apiBase, fieldControl, hasLiveBridge, LIVE_BRIDGE_HINT, projectRoot, requestJson } from "./liveBridge";

const liveBridgeWorkflowPath = "test/e2e/live_bridge_runtime.yaml";

async function launchControlledLiveChat(request: APIRequestContext) {
  const characters = await requestJson<Array<{ name: string }>>(request, "get", "/api/characters");
  expect(characters.length).toBeGreaterThan(0);

  await requestJson(request, "post", "/api/chat/close", {});

  const historyPath = path.join(projectRoot, "data/chat_history", `playwright-live-${Date.now()}.json`);
  return requestJson<{
    runtimeMode?: string;
    sessionId?: string;
    wsUrl?: string;
  }>(request, "post", "/api/chat/launch", {
    backgroundName: "透明场景",
    characters: [characters[0].name],
    historyPath,
    resetHistory: false,
    scenario: "这是一个用于验证 React chat browser live interaction 的受控测试场景。",
    system: "你是一个简短回应的测试角色。",
    templateId: "playwright-live-controlled",
    templateName: "playwright-live-controlled",
    useCg: false,
    workflowPath: liveBridgeWorkflowPath,
  });
}

test.describe.serial("live chat stage smoke", () => {
  test.skip(!hasLiveBridge, LIVE_BRIDGE_HINT);

  test("launch page opens the React chat stage on the live stream path", async ({ page, request }) => {
    test.setTimeout(60_000);

    const config = await requestJson<{
      system_config: { chat_ui_runtime_mode?: string };
    }>(request, "get", "/api/config");
    test.skip(
      String(config.system_config.chat_ui_runtime_mode ?? "")
        .trim()
        .toLowerCase() !== "react",
      "Live bridge config is not in react mode.",
    );

    await page.goto("/#/settings/launch");
    await expect(page.getByRole("heading", { name: "启动聊天" })).toBeVisible();

    await fieldControl(page, "背景", "[role='combobox']").click();
    await page.getByRole("option", { name: "透明场景" }).click();
    await fieldControl(page, "角色", "select").selectOption({ index: 0 });

    await page.getByRole("button", { name: "启动" }).click();

    await expect(page).toHaveURL(/#\/chat$/);
    await expect(page.locator(".dialog-layer")).toBeVisible();
    await expect(page.locator(".floating-toolbar")).toBeVisible();
    await expect(page.locator(".input-layer")).toBeVisible();
    await expect(page.locator(".floating-toolbar__transport")).not.toHaveText("");

    const snapshot = await requestJson<{
      runtimeMode?: string;
      sessionId?: string;
      wsUrl?: string;
    }>(request, "get", "/api/chat/snapshot");
    expect(snapshot.runtimeMode).toBe("react");
    expect(snapshot.sessionId).toBeTruthy();
    expect(snapshot.wsUrl).toBeTruthy();

    await page.getByRole("button", { name: "主题管理" }).click();
    const themeDialog = page.getByRole("dialog", { name: "聊天主题" });
    await expect(themeDialog).toBeVisible();
    await expect(themeDialog).toContainText("经典暗色");
    await expect(themeDialog).toContainText("浅色纸张");
    await themeDialog.locator(".dialog__header").getByRole("button", { name: "关闭" }).click();
    await expect(themeDialog).toBeHidden();
  });

  test("chat stage dedicated live route stays interactive without the settings shell", async ({ page, request }) => {
    test.setTimeout(60_000);

    const config = await requestJson<{
      system_config: { chat_ui_runtime_mode?: string };
    }>(request, "get", "/api/config");
    test.skip(
      String(config.system_config.chat_ui_runtime_mode ?? "")
        .trim()
        .toLowerCase() !== "react",
      "Live bridge config is not in react mode.",
    );

    const launchSnapshot = await launchControlledLiveChat(request);
    expect(launchSnapshot.runtimeMode).toBe("react");
    expect(launchSnapshot.sessionId).toBeTruthy();
    expect(launchSnapshot.wsUrl).toBeTruthy();

    try {
      await page.goto(`/?shinsekai_bridge=${encodeURIComponent(apiBase)}#/chat-stage`);

      await expect(page).toHaveURL(/#\/chat-stage$/);
      await expect(page.locator(".dialog-layer")).toContainText("欢迎来到新世界程序");
      await expect(page.locator(".floating-toolbar")).toBeVisible();
      await expect(page.getByRole("navigation", { name: "设置中心导航" })).toHaveCount(0);

      const input = page.getByRole("textbox", { name: "输入对白" });
      await input.fill("独立路由验证");
      await page.getByRole("button", { name: "发送" }).click();

      await expect(page.locator(".dialog-layer")).toContainText("收到消息：独立路由验证");
      await expect(page.getByRole("button", { name: "继续剧情" })).toBeVisible();

      await expect
        .poll(async () => {
          const snapshot = await requestJson<{
            historyEntries?: Array<{ text?: string }>;
            sessionId?: string;
            wsUrl?: string;
          }>(request, "get", "/api/chat/snapshot");
          const hasMessage = snapshot.historyEntries?.some((entry) =>
            String(entry.text ?? "").includes("独立路由验证"),
          );
          return `${snapshot.sessionId ?? ""}|${snapshot.wsUrl ?? ""}|${hasMessage ? "1" : "0"}`;
        })
        .toBe(`${launchSnapshot.sessionId}|${launchSnapshot.wsUrl}|1`);
    } finally {
      await requestJson(request, "post", "/api/chat/close", {});
    }
  });

  test("chat stage live bridge interaction flow stays state-driven in the browser", async ({ page, request }) => {
    test.setTimeout(60_000);

    const config = await requestJson<{
      system_config: { chat_ui_runtime_mode?: string };
    }>(request, "get", "/api/config");
    test.skip(
      String(config.system_config.chat_ui_runtime_mode ?? "")
        .trim()
        .toLowerCase() !== "react",
      "Live bridge config is not in react mode.",
    );

    const launchSnapshot = await launchControlledLiveChat(request);
    expect(launchSnapshot.runtimeMode).toBe("react");
    expect(launchSnapshot.sessionId).toBeTruthy();
    expect(launchSnapshot.wsUrl).toBeTruthy();

    try {
      await page.goto("/#/chat");

      await expect
        .poll(async () => {
          const value = (await page.locator(".floating-toolbar__transport").textContent())?.trim() ?? "";
          return value === "实时连接" || value === "轮询回退" ? value : "";
        })
        .not.toBe("");
      await expect(page.locator(".input-layer")).toBeVisible();
      await expect(page.locator(".options-layer")).toHaveCount(0);
      await expect(page.locator(".dialog-layer")).toContainText("欢迎来到新世界程序");

      const input = page.getByRole("textbox", { name: "输入对白" });
      await input.fill("第一句测试消息");
      await page.getByRole("button", { name: "发送" }).click();

      await expect(page.locator(".dialog-layer")).toContainText("收到消息：第一句测试消息");
      await expect(page.getByRole("button", { name: "继续剧情" })).toBeVisible();
      await expect(page.locator(".options-layer")).toBeVisible();

      await page.getByRole("button", { name: "继续剧情" }).click();
      await expect(page.locator(".dialog-layer")).toContainText("已选择：继续剧情");
      await expect(page.locator(".dialog-layer")).toContainText("已选择：继续剧情");
      await expect(page.locator(".options-layer")).toHaveCount(0);

      await page.locator(".dialog-layer").click();
      await expect(page.locator(".dialog-layer")).toContainText("下一段已展开。");

      await input.fill("触发打断测试");
      await page.getByRole("button", { name: "发送" }).click();
      await page.getByRole("button", { name: "跳过" }).click();
      await expect(page.locator(".dialog-layer")).toContainText("语音已打断：触发打断测试");

      await page.getByRole("button", { name: "打开历史" }).click();
      const historyDialog = page.getByRole("dialog", { name: "对话历史记录" });
      await expect(historyDialog).toBeVisible();
      await expect(historyDialog).toContainText("你: 第一句测试消息");
      await expect(historyDialog).toContainText("直播桥接测试：收到消息：第一句测试消息");
      await expect(historyDialog).toContainText("直播桥接测试：已选择：继续剧情");
      await historyDialog.locator(".dialog__header").getByRole("button", { name: "关闭" }).click();
      await expect(historyDialog).toBeHidden();

      await page.getByRole("button", { name: "暂停识别" }).click();
      await expect(page.getByRole("button", { name: "恢复识别" })).toBeVisible();
      await page.getByRole("button", { name: "恢复识别" }).click();
      await expect(page.getByRole("button", { name: "暂停识别" })).toBeVisible();

      const voiceLanguageSelect = page.locator(".floating-toolbar__voice-select [role='combobox']");
      await voiceLanguageSelect.click();
      await page.getByRole("option", { name: "English" }).click();
      await expect(voiceLanguageSelect).toContainText("English");
      await expect
        .poll(async () => {
          const snapshot = await requestJson<{ voiceLanguage?: string }>(request, "get", "/api/chat/snapshot");
          return snapshot.voiceLanguage;
        })
        .toBe("en");

      await page.getByRole("button", { name: "清空历史" }).click();
      const clearDialog = page.getByRole("dialog", { name: "清空历史" });
      await expect(clearDialog).toBeVisible();
      await clearDialog.getByRole("button", { name: "清空" }).click();
      await expect
        .poll(async () => {
          const history = await requestJson<Array<{ text: string }>>(request, "get", "/api/chat/history");
          return history.length;
        })
        .toBe(0);

      await page.getByRole("button", { name: "打开历史" }).click();
      const clearedHistoryDialog = page.getByRole("dialog", { name: "对话历史记录" });
      await expect(clearedHistoryDialog).toContainText("当前还没有历史记录。");
      await clearedHistoryDialog.locator(".dialog__header").getByRole("button", { name: "关闭" }).click();
      await expect(page.locator(".options-layer")).toHaveCount(0);

      await requestJson(request, "post", "/api/chat/close", {});
      await expect(page.locator(".chat-stage__notification")).toContainText("聊天会话已结束。");
      await expect(page.locator(".input-layer")).toHaveCount(0);
    } finally {
      await requestJson(request, "post", "/api/chat/close", {});
    }
  });

  test("chat stage live bridge reload restores snapshot state and keeps the session interactive", async ({
    page,
    request,
  }) => {
    test.setTimeout(60_000);

    const config = await requestJson<{
      system_config: { chat_ui_runtime_mode?: string };
    }>(request, "get", "/api/config");
    test.skip(
      String(config.system_config.chat_ui_runtime_mode ?? "")
        .trim()
        .toLowerCase() !== "react",
      "Live bridge config is not in react mode.",
    );

    const launchSnapshot = await launchControlledLiveChat(request);
    expect(launchSnapshot.runtimeMode).toBe("react");
    expect(launchSnapshot.sessionId).toBeTruthy();
    expect(launchSnapshot.wsUrl).toBeTruthy();

    try {
      await page.goto("/#/chat");

      await expect(page.locator(".input-layer")).toBeVisible();
      await expect(page.locator(".dialog-layer")).toContainText("欢迎来到新世界程序");

      const input = page.getByRole("textbox", { name: "输入对白" });
      await input.fill("刷新恢复测试");
      await page.getByRole("button", { name: "发送" }).click();

      await expect(page.locator(".dialog-layer")).toContainText("收到消息：刷新恢复测试");
      await expect(page.getByRole("button", { name: "继续剧情" })).toBeVisible();
      await expect(page.locator(".options-layer")).toBeVisible();

      await page.reload();

      await expect(page).toHaveURL(/#\/chat$/);
      await expect(page.locator(".input-layer")).toBeVisible();
      await expect(page.locator(".dialog-layer")).toContainText("收到消息：刷新恢复测试");
      await expect(page.getByRole("button", { name: "继续剧情" })).toBeVisible();
      await expect
        .poll(async () => {
          const value = (await page.locator(".floating-toolbar__transport").textContent())?.trim() ?? "";
          return value === "实时连接" || value === "轮询回退" ? value : "";
        })
        .not.toBe("");

      const recoveredSnapshot = await requestJson<{
        dialogText?: string;
        historyEntries?: Array<{ text?: string }>;
        sessionId?: string;
        wsUrl?: string;
      }>(request, "get", "/api/chat/snapshot");
      expect(recoveredSnapshot.sessionId).toBe(launchSnapshot.sessionId);
      expect(recoveredSnapshot.wsUrl).toBe(launchSnapshot.wsUrl);
      expect(recoveredSnapshot.dialogText).toContain("刷新恢复测试");
      expect(recoveredSnapshot.historyEntries?.some((entry) => String(entry.text ?? "").includes("刷新恢复测试"))).toBe(
        true,
      );

      await page.getByRole("button", { name: "继续剧情" }).click();
      await expect(page.locator(".dialog-layer")).toContainText("已选择：继续剧情");
      await expect(page.locator(".options-layer")).toHaveCount(0);

      await page.locator(".dialog-layer").click();
      await expect(page.locator(".dialog-layer")).toContainText("下一段已展开。");
    } finally {
      await requestJson(request, "post", "/api/chat/close", {});
    }
  });

  test("chat stage live bridge clears closed markers and restores input when runtime stays online", async ({
    page,
    request,
  }) => {
    test.setTimeout(60_000);

    const config = await requestJson<{
      system_config: { chat_ui_runtime_mode?: string };
    }>(request, "get", "/api/config");
    test.skip(
      String(config.system_config.chat_ui_runtime_mode ?? "")
        .trim()
        .toLowerCase() !== "react",
      "Live bridge config is not in react mode.",
    );

    const launchSnapshot = await launchControlledLiveChat(request);
    expect(launchSnapshot.runtimeMode).toBe("react");
    expect(launchSnapshot.sessionId).toBeTruthy();
    expect(launchSnapshot.wsUrl).toBeTruthy();

    try {
      await page.goto(`/?shinsekai_bridge=${encodeURIComponent(apiBase)}#/chat`);

      await expect(page.locator(".input-layer")).toBeVisible();
      const input = page.getByRole("textbox", { name: "输入对白" });
      await input.fill("触发关闭恢复测试");
      await page.getByRole("button", { name: "发送" }).click();

      await expect(page.locator(".chat-stage__notification")).toContainText("聊天会话已结束。");
      await expect(page.locator(".input-layer")).toHaveCount(0);

      await expect
        .poll(async () => {
          const snapshot = await requestJson<{ notificationText?: string; sessionClosedReason?: string }>(
            request,
            "get",
            "/api/chat/snapshot",
          );
          return `${snapshot.sessionClosedReason ?? ""}|${snapshot.notificationText ?? ""}`;
        })
        .toBe("聊天会话已结束。|聊天会话已结束。");

      await page.getByRole("button", { name: "暂停识别" }).click();
      await expect(page.locator(".input-layer")).toBeVisible();
      await expect(page.locator(".chat-stage__notification")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "恢复识别" })).toBeVisible();

      const recoveredInput = page.getByRole("textbox", { name: "输入对白" });
      await recoveredInput.fill("恢复后继续");
      await page.getByRole("button", { name: "发送" }).click();
      await expect(page.locator(".dialog-layer")).toContainText("收到消息：恢复后继续");

      await expect
        .poll(async () => {
          const snapshot = await requestJson<{
            historyEntries?: Array<{ text?: string }>;
            notificationText?: string;
            sessionClosedReason?: string;
          }>(request, "get", "/api/chat/snapshot");
          const hasRecoveredText = snapshot.historyEntries?.some((entry) =>
            String(entry.text ?? "").includes("恢复后继续"),
          );
          return `${snapshot.sessionClosedReason ?? ""}|${snapshot.notificationText ?? ""}|${hasRecoveredText ? "1" : "0"}`;
        })
        .toBe("||1");
    } finally {
      await requestJson(request, "post", "/api/chat/close", {});
    }
  });
});
