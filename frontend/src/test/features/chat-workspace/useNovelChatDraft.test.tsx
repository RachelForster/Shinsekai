import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { chatRuntimeStatusQueryKey } from "../../../entities/chat/repository";
import { useNovelChatDraft } from "../../../features/chat-workspace/useNovelChatDraft";
import { I18nProvider } from "../../../shared/i18n";

const mocks = vi.hoisted(() => ({ deleteNovel: vi.fn(), extractCast: vi.fn(), prepareNovel: vi.fn() }));

vi.mock("../../../entities/novel/repository", () => ({
  deleteNovelDocument: mocks.deleteNovel,
  extractNovelCast: mocks.extractCast,
  getNovelDocument: async (docId: string) => novel(docId),
  importNovelDocument: vi.fn(),
  listNovelDocuments: async () => [novel("doc-mist"), novel("doc-star")],
  novelDocumentsQueryKey: ["novel", "documents"],
  prepareNovelLaunchPayload: mocks.prepareNovel,
}));
vi.mock("../../../entities/character/repository", () => ({
  charactersQueryKey: ["characters"],
  listCharacters: async () => [],
}));
vi.mock("../../../entities/background/repository", () => ({
  backgroundsQueryKey: ["backgrounds"],
  listBackgrounds: async () => [],
}));
vi.mock("../../../entities/template/repository", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listDialogFormats: async () => [],
}));
vi.mock("../../../entities/chat/repository", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getChatRuntimeStatus: async () => ({ state: "idle" }),
  launchChat: async () => ({ chatProcessRunning: true, sessionId: "session-1" }),
}));

function novel(docId: string) {
  return {
    chapters: [],
    manifest: { docId, title: docId, totalChapters: 0, totalChars: 0, totalChunks: 0 },
    sampleChunks: [],
  };
}

const castOf = (docId: string) => ({
  availableCharacters: [],
  characters: [{ aliases: [], name: `Hero of ${docId}`, suggestedCharacter: "Alice" }],
  docId,
});

async function openDraft() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>
      <I18nProvider language="en">{children}</I18nProvider>
    </QueryClientProvider>
  );
  const hook = renderHook(() => useNovelChatDraft({ onTitleSuggest: vi.fn(), title: "" }), { wrapper });
  await waitFor(() => expect(hook.result.current.activeDocId).toBe("doc-mist"));
  return { ...hook, client, parts: () => hook.result.current.castRows.map((row) => row.sourceName) };
}

describe("the parts of a novel chat", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.extractCast.mockImplementation(async (docId: string) => castOf(docId));
    mocks.deleteNovel.mockImplementation(async (docId: string) => ({ docId }));
    mocks.prepareNovel.mockResolvedValue({ characters: [], historyPath: "h" });
  });

  it("stay with their book when another one is chosen", async () => {
    const { parts, result } = await openDraft();
    await act(async () => void (await result.current.extractCast.mutateAsync("doc-mist")));
    expect(parts()).toEqual(["Hero of doc-mist"]);

    act(() => result.current.selectDocument("doc-mist"));
    expect(parts()).toEqual(["Hero of doc-mist"]);

    act(() => result.current.selectDocument("doc-star"));
    expect(parts()).toEqual([]);
    await act(async () => result.current.launch());
    expect(mocks.prepareNovel).toHaveBeenCalledWith(expect.objectContaining({ casting: [], docId: "doc-star" }));
  });

  it("do not come from a book that was left while it was still being read", async () => {
    let finish!: (cast: ReturnType<typeof castOf>) => void;
    mocks.extractCast.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const { parts, result } = await openDraft();
    act(() => result.current.extractCast.mutate("doc-mist"));
    act(() => result.current.selectDocument("doc-star"));

    await act(async () => finish(castOf("doc-mist")));
    expect(parts()).toEqual([]);
  });

  it("go with a book that was only offered and is deleted", async () => {
    const { parts, result } = await openDraft();
    await act(async () => void (await result.current.extractCast.mutateAsync("doc-mist")));
    await act(async () => void (await result.current.deleteDocument.mutateAsync("doc-mist")));
    expect(parts()).toEqual([]);
  });
});

it("a novel chat that was started counts as running at once", async () => {
  mocks.prepareNovel.mockResolvedValue({ characters: [], historyPath: "h" });
  const { client, result } = await openDraft();
  // The list of chats asked before the start, and keeps that answer.
  client.setQueryData(chatRuntimeStatusQueryKey, { state: "idle" });

  await act(async () => result.current.launch());
  expect(client.getQueryData(chatRuntimeStatusQueryKey)).toMatchObject({ state: "running" });
});
