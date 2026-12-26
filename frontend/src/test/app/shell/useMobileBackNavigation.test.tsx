import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { HashRouter, useLocation, useNavigate } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useMobileBackNavigation } from "../../../app/shell/useMobileBackNavigation";

const LIST = "/settings/characters";
const DETAIL = "/settings/characters?character=a";

function wrapper({ children }: { children: ReactNode }) {
  return <HashRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>{children}</HashRouter>;
}

/** The hook as the title bar uses it: only addresses with a query are detail screens, under the character list. */
function renderBackNavigation() {
  return renderHook(
    () => {
      const location = useLocation();
      return {
        address: `${location.pathname}${location.search}`,
        goBack: useMobileBackNavigation(location.search ? LIST : undefined),
        navigate: useNavigate(),
      };
    },
    { wrapper },
  );
}

type Rendered = ReturnType<typeof renderBackNavigation>["result"];

async function expectAddress(result: Rendered, address: string) {
  await vi.waitFor(() => expect(result.current.address).toBe(address));
}

async function open(result: Rendered, address: string) {
  act(() => result.current.navigate(address));
  await expectAddress(result, address);
}

describe("useMobileBackNavigation", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/#/start");
  });

  it("steps back to the list it came from, leaving nothing to reopen", async () => {
    const { result } = renderBackNavigation();
    await open(result, LIST);
    await open(result, DETAIL);
    const listIndex = window.history.state.idx - 1;

    act(() => result.current.goBack());

    await expectAddress(result, LIST);
    expect(window.history.state.idx).toBe(listIndex);
    act(() => window.history.back());
    await expectAddress(result, "/start");
  });

  it("skips over several detail screens to the list behind them", async () => {
    const { result } = renderBackNavigation();
    await open(result, LIST);
    await open(result, DETAIL);
    await open(result, `${DETAIL}&step=2`);

    act(() => result.current.goBack());

    await expectAddress(result, LIST);
    act(() => window.history.back());
    await expectAddress(result, "/start");
  });

  it("puts the list in this screen's place when the list was never opened", async () => {
    const { result } = renderBackNavigation();
    await open(result, DETAIL);
    const detailIndex = window.history.state.idx;

    act(() => result.current.goBack());

    await expectAddress(result, LIST);
    expect(window.history.state.idx).toBe(detailIndex);
    act(() => window.history.back());
    await expectAddress(result, "/start");
  });

  it("does not jump past another screen to an older visit of the list", async () => {
    const { result } = renderBackNavigation();
    await open(result, LIST);
    await open(result, "/settings/more");
    await open(result, DETAIL);

    act(() => result.current.goBack());

    await expectAddress(result, LIST);
    act(() => window.history.back());
    await expectAddress(result, "/settings/more");
  });
});
