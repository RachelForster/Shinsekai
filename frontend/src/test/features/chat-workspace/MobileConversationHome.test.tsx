import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MobileConversationHome } from "../../../features/chat-workspace/MobileConversationHome";
import type { ActiveConversation } from "../../../features/chat-workspace/useActiveConversation";
import { I18nProvider } from "../../../shared/i18n";
import type { ConversationSummary } from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";
import { MOBILE_TOP_BAR_END_SLOT_ID, MOBILE_TOP_BAR_TITLE_SLOT_ID } from "../../../shared/ui/MobileTopBarSlot";
import { stubViewport } from "./viewport";

function conversation(id: string, title: string, extra: Partial<ConversationSummary> = {}): ConversationSummary {
  return {
    characters: ["Hoshina"],
    hasSettings: true,
    historyPath: `${id}.json`,
    id,
    kind: "normal",
    preview: "Hello there",
    title,
    updatedAt: 1_798_125_818,
    ...extra,
  } as ConversationSummary;
}

function idle(overrides: Partial<ActiveConversation> = {}): ActiveConversation {
  return {
    active: false,
    busy: false,
    conversation: null,
    dialogs: null,
    errorMessage: "",
    mobileAccessEnabled: false,
    openChat: vi.fn(async () => undefined),
    ready: true,
    refresh: null,
    requestEnd: vi.fn(),
    showQr: vi.fn(),
    ...overrides,
  };
}

function renderHome(conversations: ConversationSummary[], active = idle(), launchDisabled = false) {
  const handlers = {
    onDelete: vi.fn(),
    onExport: vi.fn(),
    onOpen: vi.fn(),
    onRename: vi.fn(),
    onSettings: vi.fn(),
  };
  const home = (listed: ConversationSummary[]) => (
    <I18nProvider language="en">
      <MemoryRouter>
        <ToastProvider>
          <MobileConversationHome
            active={active}
            characters={[]}
            conversations={listed}
            launchDisabled={launchDisabled}
            {...handlers}
          />
        </ToastProvider>
      </MemoryRouter>
    </I18nProvider>
  );
  const view = render(home(conversations));
  return { ...handlers, relist: (listed: ConversationSummary[]) => view.rerender(home(listed)) };
}

describe("phone chats home", () => {
  it("offers the latest chat to continue and lists every chat as a row", () => {
    const first = conversation("a", "Rainy night");
    const handlers = renderHome([first, conversation("b", "Star deck")]);

    fireEvent.click(screen.getByRole("button", { name: "Continue chat" }));
    expect(handlers.onOpen).toHaveBeenCalledWith(first);

    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    fireEvent.click(within(rows[1]).getAllByRole("button")[0]);
    expect(handlers.onOpen).toHaveBeenLastCalledWith(expect.objectContaining({ id: "b" }));
  });

  it("opens a sheet from a row with rename, settings, export, and delete last", () => {
    const item = conversation("a", "Rainy night");
    const handlers = renderHome([item]);

    fireEvent.click(screen.getByRole("button", { name: "More actions for Rainy night" }));
    const sheet = screen.getByRole("dialog");
    const labels = within(sheet)
      .getAllByRole("button")
      .map((button) => button.textContent);
    expect(labels.at(-1)).toBe("Delete chat");

    fireEvent.click(within(sheet).getByRole("button", { name: "Rename" }));
    expect(handlers.onRename).toHaveBeenCalledWith(item);

    fireEvent.click(screen.getByRole("button", { name: "More actions for Rainy night" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Chat settings" }));
    expect(handlers.onSettings).toHaveBeenCalledWith(item);

    fireEvent.click(screen.getByRole("button", { name: "More actions for Rainy night" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete chat" }));
    expect(handlers.onDelete).toHaveBeenCalledWith(item);
  });

  it("shows nothing of its own when there are no chats", () => {
    renderHome([]);
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.queryByText("All chats")).toBeNull();
  });

  it("puts the running chat on top and keeps other chats closed until it ends", () => {
    const running = conversation("a", "Rainy night");
    const other = conversation("b", "Star deck");
    const active = idle({ active: true, conversation: running });
    const handlers = renderHome([running, other], active, true);

    expect(screen.getByText("In progress")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Continue chat" }));
    expect(active.openChat).toHaveBeenCalled();

    fireEvent.click(within(screen.getAllByRole("listitem")[1]).getAllByRole("button")[0]);
    expect(handlers.onOpen).not.toHaveBeenCalled();
    expect(screen.getByText("End the current chat to create or continue another chat.")).toBeTruthy();
  });

  it("keeps the running chat reachable when its record cannot be found", () => {
    const active = idle({ active: true, conversation: null, errorMessage: "The chat did not end.", refresh: vi.fn() });
    renderHome([], active, true);

    expect(screen.getByText("In progress")).toBeVisible();
    expect(screen.getByText("Untitled chat")).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("The chat did not end.");
    fireEvent.click(screen.getByRole("button", { name: "Continue chat" }));
    expect(active.openChat).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(active.refresh).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "More actions for Untitled chat" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "End chat" }));
    expect(active.requestEnd).toHaveBeenCalled();
  });

  it("starts story chats through its owner and explains a chat whose story file is missing", () => {
    const story = conversation("a", "The harbour", { kind: "story", storyPath: "story/harbour.json" });
    const lost = conversation("b", "The lost page", { hasSettings: false, kind: "story", storyPath: "" });
    const handlers = renderHome([story, lost]);

    fireEvent.click(screen.getByRole("button", { name: "Continue chat" }));
    expect(handlers.onOpen).toHaveBeenLastCalledWith(story);
    const rows = screen.getAllByRole("listitem");
    fireEvent.click(within(rows[0]).getAllByRole("button")[0]);
    expect(handlers.onOpen).toHaveBeenCalledTimes(2);

    fireEvent.click(within(rows[1]).getAllByRole("button")[0]);
    expect(handlers.onOpen).toHaveBeenCalledTimes(2);
    // Said on the row, and again when it is tapped.
    expect(screen.getAllByText("Story link is missing. Restore this save from the story library.")).toHaveLength(2);
  });
});

describe("search on the phone chats home", () => {
  const slots = [MOBILE_TOP_BAR_TITLE_SLOT_ID, MOBILE_TOP_BAR_END_SLOT_ID].map((id) =>
    Object.assign(document.createElement("div"), { id }),
  );

  beforeEach(() => {
    stubViewport(true);
    document.body.append(...slots);
  });
  afterEach(() => {
    slots.forEach((slot) => slot.remove());
    vi.unstubAllGlobals();
  });

  it("closes with the last chat, so the title is back and a new chat is listed", () => {
    const home = renderHome([conversation("a", "Rainy night")]);
    fireEvent.click(screen.getByRole("button", { name: "Search chats" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "rain" } });
    expect(screen.getAllByRole("listitem")).toHaveLength(1);

    home.relist([]);
    expect(screen.queryByRole("searchbox")).toBeNull();

    home.relist([conversation("b", "Star deck")]);
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });
});
