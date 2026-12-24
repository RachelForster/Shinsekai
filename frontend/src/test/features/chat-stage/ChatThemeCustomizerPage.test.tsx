import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ChatThemeCustomizerPage } from "../../../features/chat-stage/theme/ChatThemeCustomizerPage";
import { configQueryKey } from "../../../entities/config/repository";
import { I18nProvider } from "../../../shared/i18n";
import type { ChatThemeManifest, ChatThemeSummary } from "../../../shared/theme/chatTheme";
import { ToastProvider } from "../../../shared/ui";

const baseManifest: ChatThemeManifest = {
  schema: 1,
  id: "windborne-adventure",
  name: { en: "Windborne Adventure", zh_CN: "风旅冒险" },
  author: "Shinsekai",
  version: "1.0.0",
  tokens: {
    global: { fontFamily: "Georgia, serif", themeColor: "#f3cf57" },
    dialog: {
      background: "rgba(0,0,0,0.7)",
      borderColor: "#f3cf57",
      borderRadius: "8px",
      color: "#ffffff",
      heightPx: 166,
      padding: 20,
      textSizePx: 24,
      widthPct: 72,
    },
    input: { background: "#303744", color: "#ffffff", layout: "pill", maxWidthPx: 640 },
    name: { color: "#f3cf57", overlapPx: 12, textSizePx: 20 },
    options: { background: "#303744", color: "#ffffff", placement: "right", textSizePx: 18 },
    typewriter: { cps: 34 },
  },
};

const themeContext = vi.hoisted(() => ({
  activeId: "windborne-adventure" as string | null,
  deleteThemeAsset: vi.fn(),
  exportTheme: vi.fn(),
  listThemeAssets: vi.fn(),
  loading: false,
  refresh: vi.fn(),
  removeTheme: vi.fn(),
  resolved: null,
  saveTheme: vi.fn(),
  style: {},
  switchTheme: vi.fn(),
  themes: [] as ChatThemeSummary[],
  uploadTheme: vi.fn(),
  uploadThemeAsset: vi.fn(),
}));

const repository = vi.hoisted(() => ({
  generateChatTheme: vi.fn(),
  getChatThemeManifest: vi.fn(),
}));

/** Resolves one level of `var(--x, fallback)` against the preview stage's inline custom properties. */
function resolvedStageVar(stage: HTMLElement, name: `--${string}`) {
  const raw = stage.style.getPropertyValue(name).trim();
  const match = raw.match(/^var\((--[\w-]+),\s*(.+)\)$/);
  if (!match) {
    return raw;
  }
  return stage.style.getPropertyValue(match[1] ?? "").trim() || (match[2] ?? "").trim();
}

function previewStage(container: HTMLElement) {
  const stage = container.querySelector<HTMLElement>(".chat-theme-customizer__preview-stage");
  expect(stage).not.toBeNull();
  return stage!;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

vi.mock("../../../features/chat-stage/theme/ChatThemeProvider", () => ({
  chatThemeAssetUrl: (themeId: string, rel: string) => `/theme-assets/${themeId}/${rel}`,
  useOptionalChatTheme: () => themeContext,
}));

vi.mock("../../../entities/chat/repository", () => ({
  chatThemeQueryKey: ["chat", "themes"],
  generateChatTheme: repository.generateChatTheme,
  getChatThemeManifest: repository.getChatThemeManifest,
}));

function renderPage(initialEntry = "/settings/system/chat-themes/customize") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(configQueryKey, { system_config: { chat_ui_theme_id: "windborne-adventure" } });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <I18nProvider language="zh_CN">
          <MemoryRouter initialEntries={[initialEntry]}>
            <Routes>
              <Route element={<ChatThemeCustomizerPage />} path="/settings/system/chat-themes/customize" />
              <Route element={<h1>Theme management destination</h1>} path="/settings/system/chat-themes" />
            </Routes>
          </MemoryRouter>
        </I18nProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { ...result, queryClient };
}

describe("ChatThemeCustomizerPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    themeContext.activeId = "windborne-adventure";
    themeContext.loading = false;
    themeContext.listThemeAssets.mockResolvedValue([]);
    themeContext.uploadThemeAsset.mockImplementation(async (_id: string, file: File, targetPath?: string) => ({
      kind: "image",
      path: targetPath || `assets/${file.name}`,
      size: file.size,
      url: `/theme-assets/custom/${targetPath || file.name}`,
    }));
    themeContext.themes = [
      {
        author: "Shinsekai",
        id: "windborne-adventure",
        name: { en: "Windborne Adventure", zh_CN: "风旅冒险" },
        source: "builtin",
        version: "1.0.0",
      },
    ];
    repository.getChatThemeManifest.mockImplementation(async (id: string) => ({
      ...structuredClone(baseManifest),
      id,
    }));
    repository.generateChatTheme.mockImplementation(
      async ({ mode, currentManifest }: { mode: string; currentManifest?: ChatThemeManifest }) => ({
        manifest: {
          schema: 1,
          id: currentManifest?.id ?? "ai-hoshina",
          name: { zh_CN: "星海观测台 · 星奈", en: "Observatory · Hoshina" },
          tokens: {
            ...(mode === "refine" && currentManifest?.tokens ? currentManifest.tokens : {}),
            global: { themeColor: "#f472b6", scrimOpacity: 0.72 },
            dialog: { background: "rgba(16, 17, 38, 0.9)", color: "#fdf4fb", lineHeight: 1.9 },
            name: { background: "#f472b6", color: "#ffffff", decoration: "line-dots" },
          },
        },
        summary: "星海观测台夜靛磨砂面板与星奈粉紫高亮配色。",
      }),
    );
    themeContext.saveTheme.mockImplementation(async ({ manifest }: { manifest: ChatThemeManifest }) => ({
      id: manifest.id,
      name: manifest.name,
      source: "user" as const,
    }));
    themeContext.switchTheme.mockResolvedValue(undefined);
  });

  it("uses Hoshina as default preview character, icon-only back button, and live color updates", async () => {
    const { container } = renderPage();

    expect(await screen.findByRole("heading", { name: "Chat UI 自定义" })).toBeInTheDocument();
    expect(await screen.findByDisplayValue("windborne-adventure-custom")).toBeInTheDocument();
    const backBtn = screen.getByRole("button", { name: "返回主题管理" });
    expect(backBtn.textContent?.trim()).toBe("");
    expect(screen.getByText("实时预览")).toBeInTheDocument();
    expect(screen.getByText("星奈")).toBeInTheDocument();
    expect(
      screen.getByText("星海观测台的晚风好温柔呢。一起调整好对话框和配色，今晚就可以开始新的故事啦！"),
    ).toBeInTheDocument();
    expect(container.querySelector('img[data-preview-character="hoshina"]')).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "打开 主题色 取色盘" }));
    const popover = await screen.findByRole("dialog", { name: "取色盘 · 主题色" });
    fireEvent.click(popover.querySelector('button[aria-label="#00f5ff"]')!);

    await waitFor(() => {
      const preview = container.querySelector<HTMLElement>(".chat-theme-customizer__preview-stage");
      expect(preview?.style.getPropertyValue("--chat-theme-color")).toBe("#00f5ff");
    });

    fireEvent.change(screen.getByLabelText("主题色", { selector: "input.input" }), {
      target: { value: "#ff66aa" },
    });

    await waitFor(() => {
      const preview = container.querySelector<HTMLElement>(".chat-theme-customizer__preview-stage");
      expect(preview?.style.getPropertyValue("--chat-theme-color")).toBe("#ff66aa");
    });
  });

  it("saves, applies, and synchronizes the config cache", async () => {
    const { queryClient } = renderPage();
    await screen.findByDisplayValue("windborne-adventure-custom");

    fireEvent.change(screen.getByLabelText("主题色", { selector: "input.input" }), {
      target: { value: "#ff66aa" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存并应用" }));

    await waitFor(() =>
      expect(themeContext.saveTheme).toHaveBeenCalledWith(
        expect.objectContaining({
          baseId: "windborne-adventure",
          manifest: expect.objectContaining({
            id: "windborne-adventure-custom",
            tokens: expect.objectContaining({ global: expect.objectContaining({ themeColor: "#ff66aa" }) }),
          }),
        }),
      ),
    );
    expect(themeContext.switchTheme).toHaveBeenCalledWith("windborne-adventure-custom");
    expect(queryClient.getQueryData<{ system_config: { chat_ui_theme_id: string } }>(configQueryKey)).toEqual({
      system_config: { chat_ui_theme_id: "windborne-adventure-custom" },
    });
  });

  it("ignores an obsolete theme load and cannot save it under the newly selected source", async () => {
    const firstLoad = deferred<ChatThemeManifest>();
    const secondLoad = deferred<ChatThemeManifest>();
    themeContext.activeId = "theme-a";
    themeContext.themes = [
      { id: "theme-a", name: { en: "Theme A" }, source: "builtin" },
      { id: "theme-b", name: { en: "Theme B" }, source: "builtin" },
    ];
    repository.getChatThemeManifest.mockImplementation((id: string) =>
      id === "theme-a" ? firstLoad.promise : secondLoad.promise,
    );

    const { container } = renderPage();

    await waitFor(() => expect(repository.getChatThemeManifest).toHaveBeenCalledWith("theme-a"));
    const sourceSelect = container.querySelector<HTMLSelectElement>("select.custom-select__native");
    expect(sourceSelect).not.toBeNull();
    fireEvent.change(sourceSelect!, { target: { value: "theme-b" } });
    await waitFor(() => expect(repository.getChatThemeManifest).toHaveBeenCalledWith("theme-b"));

    await act(async () => {
      firstLoad.resolve({ ...structuredClone(baseManifest), id: "theme-a" });
      await Promise.resolve();
    });

    expect(screen.queryByDisplayValue("theme-a-custom")).not.toBeInTheDocument();
    const saveButton = container.querySelector<HTMLButtonElement>(
      ".chat-theme-customizer-page__actions .button--primary",
    );
    expect(saveButton).toBeDisabled();

    await act(async () => {
      secondLoad.resolve({ ...structuredClone(baseManifest), id: "theme-b" });
      await Promise.resolve();
    });
    await screen.findByDisplayValue("theme-b-custom");

    const colorInput = container.querySelector<HTMLInputElement>('input[type="color"]');
    expect(colorInput).not.toBeNull();
    fireEvent.change(colorInput!, { target: { value: "#33aaff" } });
    fireEvent.click(saveButton!);

    await waitFor(() =>
      expect(themeContext.saveTheme).toHaveBeenCalledWith(
        expect.objectContaining({
          baseId: "theme-b",
          manifest: expect.objectContaining({ id: "theme-b-custom" }),
        }),
      ),
    );
  });

  it("supports section switching, Group B controls, undo/redo, JSON stripping logs, and staged thumbnail save", async () => {
    themeContext.themes = [
      { id: "windborne-adventure", name: { en: "Windborne Adventure" }, source: "builtin" },
      { id: "neon-night-city", name: { en: "Neon Night City" }, source: "builtin" },
    ];
    const { container } = renderPage("/settings/system/chat-themes/customize?theme=neon-night-city");

    await waitFor(() => expect(repository.getChatThemeManifest).toHaveBeenCalledWith("neon-night-city"));
    expect(await screen.findByDisplayValue("neon-night-city-custom")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "对话框" }));
    fireEvent.change(screen.getByLabelText("继续箭头 (CTC) 颜色", { selector: "input.input" }), {
      target: { value: "#33ddff" },
    });
    await waitFor(() => {
      const preview = container.querySelector<HTMLElement>(".chat-theme-customizer__preview-stage");
      expect(preview?.style.getPropertyValue("--chat-ctc-color")).toBe("#33ddff");
    });

    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    await waitFor(() => {
      const preview = container.querySelector<HTMLElement>(".chat-theme-customizer__preview-stage");
      expect(preview?.style.getPropertyValue("--chat-ctc-color")).toBe("");
    });
    fireEvent.click(screen.getByRole("button", { name: "重做" }));
    await waitFor(() => {
      const preview = container.querySelector<HTMLElement>(".chat-theme-customizer__preview-stage");
      expect(preview?.style.getPropertyValue("--chat-ctc-color")).toBe("#33ddff");
    });

    fireEvent.click(screen.getByRole("button", { name: "JSON" }));
    const jsonBox = await screen.findByRole("textbox", { name: "主题清单 JSON（theme.json）" });
    const parsed = JSON.parse((jsonBox as HTMLTextAreaElement).value);
    parsed.tokens.logs = { panel: { background: "#000000" } };
    parsed.tokens.global = { ...(parsed.tokens.global ?? {}), scrimOpacity: 0.45 };
    fireEvent.change(jsonBox, { target: { value: JSON.stringify(parsed, null, 2) } });
    fireEvent.click(screen.getByRole("button", { name: "解析并应用到草稿" }));

    await waitFor(() => {
      const preview = container.querySelector<HTMLElement>(".chat-theme-customizer__preview-stage");
      expect(preview?.style.getPropertyValue("--chat-stage-scrim-opacity")).toBe("0.45");
    });

    fireEvent.click(screen.getByRole("tab", { name: "主题信息" }));
    fireEvent.click(screen.getByRole("button", { name: "一键生成封面图" }));
    fireEvent.click(screen.getByRole("button", { name: "保存并应用" }));

    await waitFor(() =>
      expect(themeContext.uploadThemeAsset).toHaveBeenCalledWith(
        "neon-night-city-custom",
        expect.objectContaining({ name: "preview.svg" }),
        "preview.svg",
      ),
    );
  });

  it("opens AI Theme Designer, generates a scheme, applies it onto the Undo stack, and supports Undo", async () => {
    const { container } = renderPage();
    await screen.findByDisplayValue("windborne-adventure-custom");

    fireEvent.click(screen.getByRole("button", { name: "AI 生成" }));
    expect(await screen.findByRole("dialog", { name: "AI 主题设计师" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "星海观测台 · 星奈" }));
    fireEvent.click(screen.getByRole("button", { name: "生成方案" }));

    await waitFor(() =>
      expect(repository.generateChatTheme).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: "refine",
          prompt: expect.stringContaining("星奈"),
        }),
      ),
    );
    expect(await screen.findByText("星海观测台夜靛磨砂面板与星奈粉紫高亮配色。")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "应用到画布" }));
    await waitFor(() => {
      const preview = container.querySelector<HTMLElement>(".chat-theme-customizer__preview-stage");
      expect(preview?.style.getPropertyValue("--chat-theme-color")).toBe("#f472b6");
    });

    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    await waitFor(() => {
      const preview = container.querySelector<HTMLElement>(".chat-theme-customizer__preview-stage");
      expect(preview?.style.getPropertyValue("--chat-theme-color")).toBe("#f3cf57");
    });
  });

  it("updates normal, hover, and active option colors and preview state in Options tab", async () => {
    const { container } = renderPage();
    await screen.findByDisplayValue("windborne-adventure-custom");

    fireEvent.click(screen.getByRole("tab", { name: "选项按钮" }));
    fireEvent.change(screen.getByLabelText("文字颜色", { selector: "input.input" }), {
      target: { value: "#ffe4f2" },
    });
    fireEvent.change(screen.getByLabelText("边框颜色", { selector: "input.input" }), {
      target: { value: "#f472b6" },
    });

    await waitFor(() => {
      const preview = container.querySelector<HTMLElement>(".chat-theme-customizer__preview-stage");
      expect(preview?.style.getPropertyValue("--chat-option-color")).toBe("#ffe4f2");
      expect(preview?.style.getPropertyValue("--chat-option-border-color")).toBe("#f472b6");
      expect(container.querySelector(".options-layer__button")).toBeInTheDocument();
    });

    const hoverButtons = screen.getAllByRole("button", { name: "悬停 (Hover)" });
    fireEvent.click(hoverButtons[0]);
    fireEvent.change(screen.getByLabelText("文字颜色", { selector: "input.input" }), {
      target: { value: "#181024" },
    });
    await waitFor(() => {
      const preview = container.querySelector<HTMLElement>(".chat-theme-customizer__preview-stage");
      expect(preview?.getAttribute("data-option-preview-state")).toBe("hover");
      expect(preview?.style.getPropertyValue("--chat-option-hover-color")).toBe("#181024");
    });

    const activeButtons = screen.getAllByRole("button", { name: "激活 / 聚焦 (Active)" });
    fireEvent.click(activeButtons[0]);
    await waitFor(() => {
      const preview = container.querySelector<HTMLElement>(".chat-theme-customizer__preview-stage");
      expect(preview?.getAttribute("data-option-preview-state")).toBe("active");
    });
  });

  it("reflects dialog and name alignment choices in the preview like the live stage", async () => {
    const { container } = renderPage();
    await screen.findByDisplayValue("windborne-adventure-custom");

    // Theme text tokens must be bound through the same runtime text layer as the live stage.
    await waitFor(() => {
      const stage = previewStage(container);
      expect(resolvedStageVar(stage, "--chat-dialog-text-align")).toBe("center");
      expect(resolvedStageVar(stage, "--chat-dialog-text-runtime-font-size")).toBe("24px");
      expect(resolvedStageVar(stage, "--chat-name-runtime-font-size")).toBe("20px");
    });

    fireEvent.click(screen.getByRole("tab", { name: "对话框" }));
    fireEvent.click(screen.getByRole("combobox", { name: "对齐方式" }));
    fireEvent.click(screen.getByRole("option", { name: "右对齐" }));
    await waitFor(() => expect(resolvedStageVar(previewStage(container), "--chat-dialog-text-align")).toBe("right"));

    fireEvent.click(screen.getByRole("combobox", { name: "对齐方式" }));
    fireEvent.click(screen.getByRole("option", { name: "左对齐" }));
    await waitFor(() => expect(resolvedStageVar(previewStage(container), "--chat-dialog-text-align")).toBe("left"));

    fireEvent.click(screen.getByRole("tab", { name: "角色名牌" }));
    fireEvent.click(screen.getByRole("combobox", { name: "对齐方式" }));
    fireEvent.click(screen.getByRole("option", { name: "居中" }));
    await waitFor(() => {
      const stage = previewStage(container);
      expect(stage.style.getPropertyValue("--chat-name-text-align")).toBe("center");
      expect(stage.style.getPropertyValue("--chat-name-transform")).toBe("translateX(-50%)");
    });
  });

  it("edits a tier, the panel and the dialog decoration, tracks the tier edit, and saves them all", async () => {
    repository.getChatThemeManifest.mockImplementation(async (id: string) => ({
      ...structuredClone(baseManifest),
      id,
      tokens: {
        ...structuredClone(baseManifest.tokens),
        panel: { background: "#101018" },
        tiers: { compact: { input: { layout: "default" } } },
      },
    }));
    const { container } = renderPage();
    await screen.findByDisplayValue("windborne-adventure-custom");

    fireEvent.click(screen.getByRole("tab", { name: "弹出面板" }));
    expect(screen.getByLabelText("边框颜色", { selector: "input.input" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "对话框" }));
    for (const label of ["叠加图案", "第二层叠加图案", "叠加图案不透明度", "继续箭头图案"]) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }

    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-edit-tier="phone"]')!);
    fireEvent.change(screen.getByLabelText("继续箭头 (CTC) 颜色", { selector: "input.input" }), {
      target: { value: "#33ddff" },
    });
    const dialogTab = screen.getByRole("tab", { name: /^对话框/ });
    await waitFor(() => expect(dialogTab.querySelector(".chat-theme-customizer__tab-dot")).not.toBeNull());
    expect(screen.getByRole("button", { name: "还原此分区" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "保存并应用" }));
    await waitFor(() => expect(themeContext.saveTheme).toHaveBeenCalled());
    const saved = themeContext.saveTheme.mock.calls[0]?.[0] as { manifest: ChatThemeManifest };
    expect(saved.manifest.tokens.panel).toEqual({ background: "#101018" });
    expect(saved.manifest.tokens.tiers).toEqual({
      compact: { input: { layout: "default" } },
      phone: { dialog: { ctcColor: "#33ddff" } },
    });
    expect(saved.manifest.tokens.dialog?.ctcColor).toBeUndefined();
  });
});
