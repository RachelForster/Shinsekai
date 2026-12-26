import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GuidedFlow } from "../../../shared/ui";
import { stubViewport } from "../../features/chat-workspace/viewport";

function renderFlow(props: Partial<Parameters<typeof GuidedFlow>[0]> = {}) {
  return render(
    <GuidedFlow
      backLabel="Back"
      finishLabel="Finish"
      headerExtra={<span>Wide tools</span>}
      mobile={{ lead: <span>Phone lead</span> }}
      nextLabel="Next"
      optionalLabel="Optional"
      requiredLabel="Required"
      stepLabel={(current, total) => `Step ${current} of ${total}`}
      steps={[
        { content: <input aria-label="Name" />, id: "one", title: "One" },
        { content: <p>Second step</p>, id: "two", title: "Two" },
      ]}
      title="Guide"
      {...props}
    />,
  );
}

describe("GuidedFlow", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows a progress bar and a bottom bar on the phone instead of the step list", () => {
    stubViewport(true);
    const onFinish = vi.fn();
    renderFlow({ onFinish });
    expect(screen.getByRole("progressbar", { name: "Step 1 of 2" })).toHaveAttribute("aria-valuenow", "1");
    expect(screen.getByText("Phone lead")).toBeInTheDocument();
    expect(screen.queryByText("Wide tools")).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Second step")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    expect(onFinish).toHaveBeenCalledOnce();
  });

  it("shows an extra in place of the wide screen's step until it is closed", () => {
    stubViewport(false);
    const onClose = vi.fn();
    const onActiveChange = vi.fn();
    renderFlow({
      activeId: "two",
      aside: { closeLabel: "Close extra", content: <p>An extra</p>, onClose },
      onActiveChange,
    });
    expect(screen.getByText("An extra")).toBeInTheDocument();
    expect(screen.queryByText("Second step")).toBeNull();
    expect(screen.queryByRole("button", { name: "Finish" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Close extra" }));
    fireEvent.click(screen.getByRole("button", { name: /Two/ }));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onActiveChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /One/ }));
    expect(onActiveChange).toHaveBeenCalledWith("one");
  });

  it("lets a step with a main button of its own have the only one", () => {
    stubViewport(false);
    renderFlow({
      steps: [
        { content: <p>First step</p>, id: "one", title: "One" },
        { content: <button type="button">Go</button>, id: "two", ownsPrimaryAction: true, title: "Two" },
      ],
    });
    expect(screen.getByRole("button", { name: "Next" })).toHaveClass("button--primary");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("button", { name: "Finish" })).not.toHaveClass("button--primary");
  });

  it("asks before leaving a step on the phone too", async () => {
    stubViewport(true);
    const beforeNext = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    renderFlow({ beforeNext });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(beforeNext).toHaveBeenCalledOnce());
    expect(screen.getByLabelText("Name")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Second step")).toBeInTheDocument();
  });

  it("keeps what was typed when the phone is turned", () => {
    const viewport = stubViewport(true);
    renderFlow();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "typed" } });
    viewport.turnTo("wide");
    expect(screen.getByText("Wide tools")).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("typed");
    viewport.turnTo("phone");
    expect(screen.getByLabelText("Name")).toHaveValue("typed");
  });
});
