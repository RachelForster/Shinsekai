import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { FirstChatPanel } from "../../../features/onboarding/steps/FirstChatPanel";
import { I18nProvider } from "../../../shared/i18n";
import { getPlatform } from "../../../shared/platform/platform";
import type { Character, ChatSnapshot } from "../../../shared/platform/types";
import { ToastProvider } from "../../../shared/ui";

const desktop = vi.hoisted(() => ({ isTauri: vi.fn(() => false), show: vi.fn() }));
vi.mock("../../../shared/desktop/desktopApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../shared/desktop/desktopApi")>()),
  isTauriDesktop: desktop.isTauri,
}));
vi.mock("../../../shared/desktop/chatWindow", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../shared/desktop/chatWindow")>()),
  showChatSurface: desktop.show,
}));

const { characters, chat } = getPlatform();
const launch = vi.spyOn(chat, "launch");
const command = vi.spyOn(chat, "command");
const SEEN = "shinsekai-onboarding-seen";

function Page({ onJumpToStep, people }: { onJumpToStep: () => void; people: Character[] }) {
  const [sentence, setSentence] = useState("");
  return (
    <FirstChatPanel
      aiReady
      backgroundCount={2}
      characters={people}
      installedPluginCount={0}
      onJumpToStep={onJumpToStep}
      onPick={vi.fn()}
      onSentenceChange={setSentence}
      picked="Nanami"
      sentence={sentence}
    />
  );
}

async function show() {
  const people: Character[] = await characters.list();
  const onJumpToStep = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <I18nProvider language="en">
        <MemoryRouter initialEntries={["/guide"]}>
          <ToastProvider>
            <Routes>
              <Route element={<Page onJumpToStep={onJumpToStep} people={people} />} path="/guide" />
              <Route element={<p>Chat home</p>} path="/settings/templates" />
            </Routes>
          </ToastProvider>
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
  return onJumpToStep;
}

function say(sentence: string) {
  fireEvent.change(screen.getByRole("textbox", { name: "First message" }), { target: { value: sentence } });
  fireEvent.click(screen.getByRole("button", { name: "Start talking" }));
}

describe("the guide's first chat", () => {
  beforeEach(() => {
    localStorage.clear();
    desktop.isTauri.mockReturnValue(false);
    desktop.show.mockReset().mockResolvedValue(undefined);
    vi.spyOn(chat, "getRuntimeStatus").mockResolvedValue({
      chatProcessRunning: false,
      chatRuntimeClosing: false,
      state: "idle",
    });
    launch.mockReset().mockResolvedValue({ runtimeMode: "react", sessionId: "s1" } as ChatSnapshot);
    command.mockReset().mockResolvedValue({} as Awaited<ReturnType<typeof chat.command>>);
  });

  it("is done with the guide once the chat runs", async () => {
    await show();
    expect(localStorage.getItem(SEEN)).toBeNull();
    say("Hello");
    await waitFor(() => expect(desktop.show).toHaveBeenCalledOnce());
    expect(launch.mock.calls[0][0]).toMatchObject({ characters: ["Nanami"] });
    expect(command).toHaveBeenCalledWith({ payload: "Hello", type: "send-message" });
    expect(localStorage.getItem(SEEN)).toBe("true");
    expect(screen.queryByText("Chat home")).toBeNull();
  });

  it("leaves the chat home behind the desktop's chat window", async () => {
    desktop.isTauri.mockReturnValue(true);
    await show();
    say("Hello");
    expect(await screen.findByText("Chat home")).toBeInTheDocument();
    expect(desktop.show).toHaveBeenCalledOnce();
  });

  it("does not count as done when the chat fails to start", async () => {
    launch.mockRejectedValue(new Error("no runtime"));
    await show();
    say("Hello");
    expect(await screen.findByText(/no runtime/)).toBeInTheDocument();
    expect(localStorage.getItem(SEEN)).toBeNull();
    expect(desktop.show).not.toHaveBeenCalled();
  });

  it("says what the extras are for, or how many there are", async () => {
    const onJumpToStep = await show();
    expect(screen.getByText("Let characters talk to you first, or browse the web for you.")).toBeInTheDocument();
    expect(screen.getByText("2 background(s) imported")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open Plugins" }));
    fireEvent.click(screen.getByRole("button", { name: "Open Backgrounds" }));
    expect(onJumpToStep.mock.calls).toEqual([["plugins"], ["backgrounds"]]);
  });
});
