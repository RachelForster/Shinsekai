import { MutationObserver, onlineManager } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import { queryClient } from "../../../shared/async/queryClient";

describe("the app's query client without internet", () => {
  afterEach(() => {
    onlineManager.setOnline(true);
    queryClient.clear();
  });

  it("still saves and deletes, because the data is on this device or in the same network", async () => {
    onlineManager.setOnline(false);
    const remove = vi.fn(async () => "deleted");
    await expect(new MutationObserver(queryClient, { mutationFn: remove }).mutate()).resolves.toBe("deleted");
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("still loads, and reports a real failure instead of waiting", async () => {
    onlineManager.setOnline(false);
    await expect(queryClient.fetchQuery({ queryFn: async () => ["Alpha"], queryKey: ["offline"] })).resolves.toEqual([
      "Alpha",
    ]);
    const unreachable = async () => {
      throw new Error("unreachable");
    };
    await expect(
      new MutationObserver(queryClient, { mutationFn: unreachable as () => Promise<void> }).mutate(),
    ).rejects.toThrow("unreachable");
  });

  it("loads again when the connection returns", () => {
    expect(queryClient.getDefaultOptions().queries?.refetchOnReconnect).toBe(true);
  });
});
