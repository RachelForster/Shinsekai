import { describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

const { mountSpy, unmountSpy } = vi.hoisted(() => ({
  mountSpy: vi.fn(),
  unmountSpy: vi.fn(),
}));

vi.mock("../../../features/plugin-manager/PluginStandalonePage", async () => {
  const React = await import("react");
  return {
    PluginStandalonePage({ pageIdOverride, pluginIdOverride }: { pageIdOverride?: string; pluginIdOverride?: string }) {
      const [counter, setCounter] = React.useState(0);
      const id = `${pluginIdOverride ?? ""}:${pageIdOverride ?? ""}`;
      React.useEffect(() => {
        mountSpy(id);
        return () => unmountSpy(id);
      }, [id]);
      return (
        <div data-testid={`page-${id}`}>
          <span>{id}</span>
          <span data-testid={`counter-${id}`}>{counter}</span>
          <button onClick={() => setCounter((n) => n + 1)} type="button">
            inc-{id}
          </button>
        </div>
      );
    },
  };
});

import { PluginStandaloneKeepAliveHost } from "../../../features/plugin-manager/PluginStandaloneKeepAliveHost";
import { notifyPluginServiceReloaded } from "../../../features/plugin-manager/pluginReload";

function TestHarness() {
  const navigate = useNavigate();
  return (
    <div>
      <button onClick={() => navigate("/settings/plugins")} type="button">
        go-plugins
      </button>
      {[1, 2, 3, 4, 5, 6, 7].map((idx) => (
        <button key={idx} onClick={() => navigate(`/settings/plugins/p${idx}/page${idx}`)} type="button">
          go-p{idx}
        </button>
      ))}
      <Routes>
        <Route element={<div data-testid="plugins-index">plugins index</div>} path="/settings/plugins" />
        <Route element={null} path="/settings/plugins/:pluginId/:pageId" />
      </Routes>
      <PluginStandaloneKeepAliveHost />
    </div>
  );
}

describe("PluginStandaloneKeepAliveHost", () => {
  it("keeps visited plugin standalone pages mounted and preserves state across route transitions", async () => {
    mountSpy.mockClear();
    unmountSpy.mockClear();

    render(
      <MemoryRouter initialEntries={["/settings/plugins/p1/page1"]}>
        <TestHarness />
      </MemoryRouter>,
    );

    const pageEl = await screen.findByTestId("page-p1:page1");
    // The page reports its mount from an effect, which can run just after the page appears.
    await waitFor(() => expect(mountSpy).toHaveBeenCalledTimes(1));
    expect(unmountSpy).toHaveBeenCalledTimes(0);

    fireEvent.click(screen.getByText("inc-p1:page1"));
    expect(screen.getByTestId("counter-p1:page1")).toHaveTextContent("1");

    const slot = pageEl.parentElement!;
    expect(slot).toHaveAttribute("data-keepalive-active", "true");
    expect(slot).toHaveStyle({ display: "contents" });

    fireEvent.click(screen.getByText("go-plugins"));
    expect(screen.getByTestId("plugins-index")).toBeInTheDocument();
    expect(slot).toHaveAttribute("data-keepalive-active", "false");
    expect(slot).toHaveStyle({ display: "none" });
    expect(unmountSpy).toHaveBeenCalledTimes(0);

    fireEvent.click(screen.getByText("go-p1"));
    await waitFor(() => {
      expect(slot).toHaveAttribute("data-keepalive-active", "true");
    });
    expect(slot).toHaveStyle({ display: "contents" });
    expect(screen.getByTestId("counter-p1:page1")).toHaveTextContent("1");
    expect(mountSpy).toHaveBeenCalledTimes(1);
    expect(unmountSpy).toHaveBeenCalledTimes(0);
  });

  it("evicts only the least recently used entry when exceeding 6 cached pages", async () => {
    mountSpy.mockClear();
    unmountSpy.mockClear();

    render(
      <MemoryRouter initialEntries={["/settings/plugins/p1/page1"]}>
        <TestHarness />
      </MemoryRouter>,
    );

    await screen.findByTestId("page-p1:page1");
    for (const idx of [2, 3, 4, 5, 6]) {
      fireEvent.click(screen.getByText(`go-p${idx}`));
      await screen.findByTestId(`page-p${idx}:page${idx}`);
    }

    // Revisit p1 so p2 becomes least recently used.
    fireEvent.click(screen.getByText("go-p1"));
    expect(screen.getByTestId("page-p1:page1").parentElement).toHaveAttribute("data-keepalive-active", "true");

    // Visiting p7 should evict p2 while keeping p1 and p3..p6 alive.
    fireEvent.click(screen.getByText("go-p7"));
    await screen.findByTestId("page-p7:page7");

    await waitFor(() => expect(unmountSpy).toHaveBeenCalledTimes(1));
    expect(unmountSpy).toHaveBeenCalledWith("p2:page2");
    expect(screen.queryByTestId("page-p2:page2")).toBeNull();
    expect(screen.getByTestId("page-p1:page1")).toBeInTheDocument();
  });

  it("evicts inactive cached pages and remounts the active page after plugin service reload", async () => {
    mountSpy.mockClear();
    unmountSpy.mockClear();

    render(
      <MemoryRouter initialEntries={["/settings/plugins/p1/page1"]}>
        <TestHarness />
      </MemoryRouter>,
    );

    await screen.findByTestId("page-p1:page1");
    await waitFor(() => expect(mountSpy).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByText("inc-p1:page1"));
    expect(screen.getByTestId("counter-p1:page1")).toHaveTextContent("1");

    // Leave to /settings/plugins and trigger plugin reload -> inactive page should evict.
    fireEvent.click(screen.getByText("go-plugins"));
    expect(unmountSpy).toHaveBeenCalledTimes(0);

    act(() => {
      notifyPluginServiceReloaded();
    });
    await waitFor(() => {
      expect(unmountSpy).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByTestId("page-p1:page1")).toBeNull();

    // Revisiting mounts a fresh instance with clean counter state.
    fireEvent.click(screen.getByText("go-p1"));
    await screen.findByTestId("page-p1:page1");
    await waitFor(() => expect(mountSpy).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId("counter-p1:page1")).toHaveTextContent("0");

    // Reloading while actively viewing remounts in place with a fresh revision key.
    fireEvent.click(screen.getByText("inc-p1:page1"));
    expect(screen.getByTestId("counter-p1:page1")).toHaveTextContent("1");
    act(() => {
      notifyPluginServiceReloaded();
    });
    await waitFor(() => {
      expect(mountSpy).toHaveBeenCalledTimes(3);
      expect(screen.getByTestId("counter-p1:page1")).toHaveTextContent("0");
    });
    expect(unmountSpy).toHaveBeenCalledTimes(2);
  });
});
