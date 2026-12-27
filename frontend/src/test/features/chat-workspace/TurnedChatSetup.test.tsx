// @ts-ignore -- Vitest runs in Node; Node types may or may not be visible to the app tsconfig.
import { readFileSync } from "node:fs";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatWorkspacePage } from "../../../features/chat-workspace/ChatWorkspacePage";
import { I18nProvider } from "../../../shared/i18n";
import { ToastProvider } from "../../../shared/ui";
import { stubViewport } from "./viewport";

const mistHarbor = {
  chapters: [],
  manifest: { docId: "doc-mist", title: "Mist Harbor", totalChapters: 0, totalChars: 900, totalChunks: 2 },
  sampleChunks: [],
};
vi.mock("../../../entities/plugin/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../entities/plugin/repository")>()),
  listPluginSessionBehaviors: async () => [],
}));
vi.mock("../../../entities/chat/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../entities/chat/repository")>()),
  listConversations: async () => [{ castEntries: [], id: "conv-1", kind: "novel", title: "Star Deck" }],
  prepareConversation: async () => ({}),
}));
vi.mock("../../../entities/character/repository", () => ({
  charactersQueryKey: ["characters"],
  listCharacters: async () => [],
}));
vi.mock("../../../entities/story/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../entities/story/repository")>()),
  listStories: async () => [],
}));
vi.mock("../../../features/story-generator/components/StoryFeatureGate", () => ({
  StoryFeatureGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../../entities/novel/repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../entities/novel/repository")>()),
  getNovelDocument: async () => mistHarbor,
  listNovelDocuments: async () => [mistHarbor],
}));
vi.mock("../../../features/template-editor/TemplateEditorPage", () => ({
  TemplateEditorPage: ({ conversationTitle }: { conversationTitle?: string }) => (
    <div data-testid="normal-editor">
      {conversationTitle}
      <span className="template-status-pill is-auto">Synced</span>
      <span className="template-summary-pill">JSON</span>
      <span className="template-summary-chip__badge">Player</span>
    </div>
  ),
}));

const PHONE_QUERY = "(max-width: 760px)";
const STYLE_SHEETS = [
  "src/shared/theme/settings-base.css",
  "src/shared/ui/SegmentedRadio.css",
  "src/features/template-editor/TemplateSummaryBars.css",
  "src/features/story-generator/StoryGeneratorPage.css",
  "src/features/novel-theater/NovelNameModeField.css",
  "src/app/shell/mobile-surfaces-adapt.css",
  "src/app/shell/mobile-pages-adapt.css",
  "src/features/chat-workspace/ChatWorkspacePage.css",
];
const styles: HTMLStyleElement[] = [];

function addStyles(css: string) {
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  styles.push(style);
  return [...(style.sheet?.cssRules ?? [])];
}

/**
 * The app's own rules at a phone's width. jsdom knows no window width and lets the last rule win, whatever the
 * selectors weigh, so the phone's rules, which weigh more than the general ones, are added after them.
 */
function applyPhoneStyles() {
  const rules = STYLE_SHEETS.flatMap((path) => addStyles(String(readFileSync(path, "utf8"))));
  const phoneRules = rules
    .filter((rule): rule is CSSMediaRule => "media" in rule)
    .filter((rule) => rule.media.mediaText === PHONE_QUERY)
    .flatMap((rule) => [...rule.cssRules].map((inner) => inner.cssText));
  expect(phoneRules.length).toBeGreaterThan(0);
  addStyles(phoneRules.join("\n"));
}

/** Opens a chat setup with the phone held sideways, which is wide enough for the desktop's screens, and turns it. */
async function openAndTurn(search: string, ready: () => Promise<HTMLElement>) {
  const viewport = stubViewport(false);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <I18nProvider language="en">
        <ToastProvider>
          <MemoryRouter initialEntries={[`/settings/templates${search}`]}>
            <div className="app-shell">
              <ChatWorkspacePage />
            </div>
          </MemoryRouter>
        </ToastProvider>
      </I18nProvider>
    </QueryClientProvider>,
  );
  await ready();
  expect(screen.getByRole("button", { name: "Chats" })).toBeVisible();
  viewport.turnTo("phone");
  applyPhoneStyles();
}

const nameField = () => screen.queryByLabelText("Chat title (optional)");

describe("a chat setup opened sideways on a phone that is then turned upright", () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    styles.splice(0).forEach((style) => style.remove());
    vi.unstubAllGlobals();
  });

  it("still lets a new chat be named, and leaves the way back to the title bar", async () => {
    await openAndTurn("?tab=new", () => screen.findByTestId("normal-editor"));

    expect(nameField()).toBeVisible();
    fireEvent.change(nameField() as HTMLElement, { target: { value: "Evening walk" } });
    expect(screen.getByTestId("normal-editor")).toHaveTextContent("Evening walk");
    expect(screen.getByText("Chats").closest("button")).not.toBeVisible();
    expect(screen.getByText("Normal chat")).not.toBeVisible();
  });

  it("shows no text under 12px in the normal editor", async () => {
    await openAndTurn("?tab=new", () => screen.findByTestId("normal-editor"));

    for (const label of ["Synced", "JSON", "Player"]) {
      expect(getComputedStyle(screen.getByText(label)).fontSize, label).toBe("12px");
    }
  });

  it("starts the story screens with the chat's name and not with an empty card", async () => {
    await openAndTurn("?tab=new&mode=story", () => screen.findByRole("tab", { name: "Saved stories" }));

    expect(nameField()).toBeVisible();
    expect(getComputedStyle(screen.getByRole("button", { name: "Refresh" })).minHeight).toBe("44px");
    expect(document.querySelector(".story-generator-page > .page__header")).not.toBeVisible();
  });

  it("leaves the name of a novel chat to the novel's own screens", async () => {
    const book = () => screen.findByRole("button", { name: "Mist Harbor" });
    await openAndTurn("?tab=new&mode=novel", book);

    expect(parseFloat(getComputedStyle(await book()).minHeight)).toBeGreaterThanOrEqual(44);
    expect(nameField()).toBeNull();
    expect(document.querySelector(".conversation-setup__header")).not.toBeVisible();
  });

  it("makes the naming choices of a novel chat's settings large enough to tap and keeps their help on screen", async () => {
    await openAndTurn("?tab=new&kind=novel&conversation=conv-1", () =>
      screen.findByRole("button", { name: "About character naming modes" }),
    );

    const help = getComputedStyle(screen.getByRole("button", { name: "About character naming modes" }));
    expect(parseFloat(help.width)).toBeGreaterThanOrEqual(44);
    expect(parseFloat(help.height)).toBeGreaterThanOrEqual(44);
    const choice = screen.getByText("Use actor names").closest(".segmented-radio__surface") as HTMLElement;
    expect(getComputedStyle(choice).minHeight).toBe("44px");
    // The help takes the width of the whole field, because from its button it would run off the edge.
    const anchor = screen.getByRole("tooltip", { hidden: true }).parentElement as HTMLElement;
    expect(getComputedStyle(anchor).position).toBe("static");
    expect(getComputedStyle(anchor.closest(".novel-name-mode__bar") as HTMLElement).position).toBe("relative");
    expect(readFileSync("src/features/novel-theater/NovelNameModeField.css", "utf8")).toMatch(
      /\.novel-name-mode \.novel-name-mode__tooltip \{\s*right: 0;\s*left: 0;\s*width: auto;/,
    );
    expect(document.querySelector(".conversation-setup__header")).not.toBeVisible();
  });
});
