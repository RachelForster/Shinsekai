import { act, fireEvent, render as renderBare, screen, within } from "@testing-library/react";
import { useRef, useState, type ComponentProps, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PhoneStageControls } from "../../../features/chat-stage/components/PhoneStageControls";
import { PhoneStageDrawer, PhoneStageDrawerTile } from "../../../features/chat-stage/components/PhoneStageDrawer";
import { TokenUsageLayer } from "../../../features/chat-stage/components/StageHudLayers";
import { I18nProvider } from "../../../shared/i18n";

vi.mock("../../../features/chat-stage/components/UsageCostPanel", () => ({ UsageCostPanel: () => null }));

const render = (ui: ReactElement) =>
  renderBare(ui, { wrapper: ({ children }) => <I18nProvider language="en">{children}</I18nProvider> });

function Stage({ onAdvance, onOther, tiles }: { onAdvance?: () => void; onOther?: () => void; tiles: number }) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <div className="chat-stage">
      <section data-testid="line" onClick={onAdvance}>
        Hello
      </section>
      <button onClick={onOther} type="button">
        Other
      </button>
      <div className="input-layer__field">
        <textarea aria-label="Message" />
      </div>
      <button onClick={() => setOpen(!open)} ref={triggerRef} type="button">
        More
      </button>
      <PhoneStageDrawer label="Everything else" onClose={() => setOpen(false)} open={open} triggerRef={triggerRef}>
        {Array.from({ length: tiles }, (_, index) => (
          <PhoneStageDrawerTile
            icon={null}
            id={`t${index}`}
            key={index}
            label={`Tile ${index + 1}`}
            onClick={vi.fn()}
          />
        ))}
      </PhoneStageDrawer>
    </div>
  );
}

const more = () => screen.getByRole("button", { name: "More" });
const drawer = () => screen.queryByRole("dialog", { name: "Everything else" });

describe("phone stage drawer", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("lays the buttons out in pages of eight, with a dot for each page", () => {
    const { container } = render(<Stage tiles={11} />);
    fireEvent.click(more());
    // Part of the stage, so it has the stage's colours and size.
    expect(drawer()!.parentElement).toBe(container.querySelector(".chat-stage"));
    const pages = [...drawer()!.querySelectorAll<HTMLElement>(".phone-stage-drawer__page")];
    expect(pages.map((page) => within(page).getAllByRole("button").length)).toEqual([8, 3]);
    const current = () =>
      [...drawer()!.querySelectorAll<HTMLElement>(".phone-stage-drawer__dot")].map((dot) => dot.dataset.current);
    expect(current()).toEqual(["true", undefined]);

    const scroller = drawer()!.querySelector<HTMLElement>(".phone-stage-drawer__pages")!;
    Object.defineProperty(scroller, "clientWidth", { configurable: true, value: 390 });
    scroller.scrollLeft = 390;
    fireEvent.scroll(scroller);
    expect(current()).toEqual([undefined, "true"]);
    // A tap on the dots turns the page, round to the first after the last.
    fireEvent.click(drawer()!.querySelector(".phone-stage-drawer__dots")!);
    expect(scroller.scrollLeft).toBe(0);
  });

  it("has no dots for one page, and one row for up to four buttons", () => {
    const { rerender } = render(<Stage tiles={8} />);
    fireEvent.click(more());
    expect(drawer()!.dataset.rows).toBe("2");
    expect(drawer()!.dataset.paged).toBeUndefined();
    expect(drawer()!.querySelector(".phone-stage-drawer__dots")).toBeNull();
    rerender(<Stage tiles={3} />);
    expect(drawer()!.dataset.rows).toBe("1");
  });

  it("closes with its own button and leaves the stage once it has slid away", () => {
    const { container } = render(<Stage tiles={3} />);
    fireEvent.click(more());
    expect(drawer()).toHaveFocus();
    fireEvent.click(more());
    expect(drawer()).toBeNull();
    expect(container.querySelector<HTMLElement>(".phone-stage-drawer")!.dataset.state).toBe("closing");
    expect(more()).toHaveFocus();
    act(() => void vi.advanceTimersByTime(250));
    expect(container.querySelector(".phone-stage-drawer")).toBeNull();
  });

  it("is put away by a tap on the scene without advancing the line, while other buttons still work", () => {
    const onAdvance = vi.fn();
    const onOther = vi.fn();
    render(<Stage onAdvance={onAdvance} onOther={onOther} tiles={3} />);
    fireEvent.click(more());
    fireEvent.click(screen.getByTestId("line"));
    expect(drawer()).toBeNull();
    expect(onAdvance).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("line"));
    expect(onAdvance).toHaveBeenCalledTimes(1);

    fireEvent.click(more());
    fireEvent.click(screen.getByRole("button", { name: "Other" }));
    expect(drawer()).toBeNull();
    expect(onOther).toHaveBeenCalledTimes(1);
  });

  it("makes room for the keyboard, and closes on Escape", () => {
    render(<Stage tiles={3} />);
    fireEvent.click(more());
    act(() => screen.getByRole("textbox", { name: "Message" }).focus());
    expect(drawer()).toBeNull();
    // The focus stays in the field that was tapped.
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
    fireEvent.click(more());
    fireEvent.keyDown(document, { key: "Escape" });
    expect(drawer()).toBeNull();
  });

  it("does not take a tap in itself for a tap on the line it stands under", () => {
    const onAdvance = vi.fn();
    function Line() {
      const triggerRef = useRef<HTMLButtonElement | null>(null);
      return (
        <div className="chat-stage">
          <section onClick={onAdvance}>
            <button ref={triggerRef} type="button" />
            <PhoneStageDrawer label="Everything else" onClose={vi.fn()} open triggerRef={triggerRef}>
              <PhoneStageDrawerTile icon={null} label="Tile" onClick={vi.fn()} />
            </PhoneStageDrawer>
          </section>
        </div>
      );
    }
    render(<Line />);
    fireEvent.click(drawer()!);
    fireEvent.click(screen.getByRole("button", { name: "Tile" }));
    expect(onAdvance).not.toHaveBeenCalled();
  });
});

describe("the phone's action row", () => {
  const onPick = vi.fn();
  const onTakePhoto = vi.fn();
  function Row({
    controls = {},
    disabled = false,
    onCloseMore = vi.fn(),
    slotted,
  }: {
    controls?: ComponentProps<typeof PhoneStageControls>["controls"];
    disabled?: boolean;
    onCloseMore?: () => void;
    slotted: boolean;
  }) {
    const [slot, setSlot] = useState<HTMLElement | null>(null);
    const rootRef = useRef<HTMLDivElement | null>(null);
    return (
      <div className="chat-stage">
        <div ref={setSlot} />
        <PhoneStageControls
          barSlot={slotted ? slot : null}
          controls={controls}
          levelOpen={false}
          moreOpen
          onCloseMore={onCloseMore}
          onOpenPluginPage={vi.fn()}
          onToggleLevel={vi.fn()}
          onToggleMore={vi.fn()}
          phoneBar={{ attachments: { disabled, onPick, onTakePhoto }, onOpenThemes: vi.fn(), voice: false }}
          pluginContext={{}}
          rootRef={rootRef}
        >
          {null}
        </PhoneStageControls>
      </div>
    );
  }

  const icon = (name: string) => screen.queryByRole("button", { name });
  const item = (id: string, label: string, active = false) => ({
    active,
    ariaLabel: label,
    icon: null,
    id,
    label,
    onClick: vi.fn(),
    priority: 0,
  });

  it("attaches from the row and the drawer, and only where there is a message field", () => {
    const { rerender } = render(<Row slotted />);
    fireEvent.click(icon("Image")!);
    fireEvent.click(icon("Take photo")!);
    fireEvent.click(icon("File")!);
    expect(onPick.mock.calls).toEqual([["image"], ["file"]]);
    expect(onTakePhoto).toHaveBeenCalledTimes(1);

    rerender(<Row disabled slotted />);
    for (const name of ["Image", "Take photo", "File"]) {
      expect(icon(name)).toBeDisabled();
    }
    rerender(<Row slotted={false} />);
    for (const name of ["Image", "Take photo", "File"]) {
      expect(icon(name)).toBeNull();
    }
  });

  it("has voice, history and auto-play on the row, marks what is on, and does not repeat them in the drawer", () => {
    const controls = {
      asr: item("asr", "Pause voice input", true),
      auto: item("auto", "Auto-play"),
      history: item("history", "History"),
    };
    const { container } = render(<Row controls={controls} slotted />);
    const row = [...container.querySelectorAll<HTMLElement>(".phone-stage-controls__row button")];
    expect(row.map((button) => button.getAttribute("aria-label"))).toEqual([
      "Pause voice input",
      "Image",
      "Take photo",
      "History",
      "Auto-play",
      "More",
    ]);
    expect(row.map((button) => button.dataset.active)).toEqual(["true", ...Array(5).fill(undefined)]);
    expect(row[5]).toHaveAttribute("aria-expanded", "true");
    for (const id of Object.keys(controls)) {
      expect(container.querySelector(`.phone-stage-drawer [data-tile-id="${id}"]`)).toBeNull();
    }
    fireEvent.click(row[4]);
    expect(controls.auto.onClick).toHaveBeenCalledTimes(1);
  });

  it("keeps the open drawer when the composer it stands in goes away", () => {
    const { container, rerender } = render(<Row onCloseMore={vi.fn()} slotted />);
    const before = container.querySelector(".phone-stage-drawer");
    expect(before).not.toBeNull();
    rerender(<Row onCloseMore={vi.fn()} slotted={false} />);
    expect(container.querySelector(".phone-stage-drawer")).toBe(before);
  });

  it("closes the drawer when the phone layout goes away, so that no menu opens in its place", () => {
    const onCloseMore = vi.fn();
    const { unmount } = render(<Row onCloseMore={onCloseMore} slotted />);
    expect(onCloseMore).not.toHaveBeenCalled();
    unmount();
    expect(onCloseMore).toHaveBeenCalledTimes(1);
  });
});

describe("the usage panel over a phone's stage", () => {
  function Usage({ coversStage, open }: { coversStage: boolean; open: boolean }) {
    const [closed, setClosed] = useState(false);
    return (
      <>
        <button type="button">Before</button>
        <TokenUsageLayer coversStage={coversStage} hidden={!open || closed} onClose={() => setClosed(true)} />
      </>
    );
  }
  const before = () => screen.getByRole("button", { name: "Before" });

  it("takes the focus, closes on Escape and gives the focus back", () => {
    const { container, rerender } = render(<Usage coversStage open={false} />);
    before().focus();
    rerender(<Usage coversStage open />);
    expect(screen.getByRole("dialog", { name: "Actual usage and cost" })).toContainElement(
      screen.getByRole("button", { name: "Back" }),
    );
    expect(screen.getByRole("button", { name: "Back" })).toHaveFocus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(container.querySelector(".token-usage-layer")).toBeNull();
    expect(before()).toHaveFocus();
  });

  it("leaves the focus and Escape alone where it is a small window", () => {
    const { container, rerender } = render(<Usage coversStage={false} open={false} />);
    before().focus();
    rerender(<Usage coversStage={false} open />);
    expect(before()).toHaveFocus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(container.querySelector(".token-usage-layer")).not.toBeNull();
  });
});
