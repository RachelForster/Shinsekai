import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BottomSheet, BottomSheetAction } from "../../../shared/ui";

function SheetWithField({ onClosed }: { onClosed?: () => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  return (
    <>
      <button onClick={() => setOpen(true)} type="button">
        Open
      </button>
      <BottomSheet
        closeLabel="Close"
        onClose={() => {
          setOpen(false);
          onClosed?.();
        }}
        open={open}
        title="Opening scene"
      >
        <input aria-label="Scene" onChange={(event) => setText(event.target.value)} value={text} />
      </BottomSheet>
    </>
  );
}

function openSheet() {
  screen.getByRole("button", { name: "Open" }).focus();
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  act(() => vi.runAllTimers());
}

describe("BottomSheet", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps the focus in a field while its parent re-renders with every letter", () => {
    render(<SheetWithField />);
    openSheet();
    const field = screen.getByRole("textbox", { name: "Scene" });
    field.focus();

    for (const value of ["r", "ra", "rai"]) {
      fireEvent.change(field, { target: { value } });
      act(() => vi.runAllTimers());
      expect(field).toHaveFocus();
    }
  });

  it("takes the focus when it opens and gives it back when Escape closes it", () => {
    const onClosed = vi.fn();
    render(<SheetWithField onClosed={onClosed} />);
    openSheet();
    expect(screen.getByRole("dialog", { name: "Opening scene" })).toHaveFocus();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(onClosed).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open" })).toHaveFocus();
  });

  it("closes when the browser goes back to another screen", () => {
    const onClosed = vi.fn();
    render(<SheetWithField onClosed={onClosed} />);
    openSheet();

    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });

    expect(onClosed).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("says which row is the current choice", () => {
    render(
      <BottomSheet closeLabel="Close" onClose={() => undefined} open title="Language">
        <BottomSheetAction label="English" onClick={() => undefined} selected />
        <BottomSheetAction label="Japanese" onClick={() => undefined} selected={false} />
      </BottomSheet>,
    );

    expect(screen.getByRole("button", { name: "English" })).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("button", { name: "Japanese" })).not.toHaveAttribute("aria-current");
  });
});
