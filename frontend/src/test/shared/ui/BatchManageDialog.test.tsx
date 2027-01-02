import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "../../../shared/i18n/I18nProvider";
import {
  BatchManageDialog,
  resolveSafeSwatchColor,
  runBatchSequence,
  type BatchManageColumn,
  type BatchManageDialogProps,
} from "../../../shared/ui";

interface DemoRow {
  id: string;
  name: string;
  prefix: string;
  count: number;
  protected?: boolean;
}

const sampleRows: DemoRow[] = [
  { id: "self", name: "Self", prefix: "__self__", count: 2, protected: true },
  { id: "alice", name: "Alice", prefix: "alice", count: 8 },
  { id: "bob", name: "Bob", prefix: "bob_bg", count: 5 },
];

const columns: BatchManageColumn<DemoRow>[] = [
  { key: "name", header: "Name", primary: true, render: (row) => row.name },
  { key: "prefix", header: "Prefix", render: (row) => row.prefix },
  { key: "count", header: "Count", align: "center", render: (row) => row.count },
];

const demoCard = (row: DemoRow) => ({
  lockedLabel: row.protected ? "Locked" : undefined,
  name: row.name,
  summary: `${row.count} items`,
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("BatchManageDialog", () => {
  it("supports search filtering, select-all on filtered rows, and batch export", async () => {
    const onBatchExport = vi.fn().mockResolvedValue(undefined);
    const onBatchDelete = vi.fn().mockResolvedValue([]);

    render(
      <BatchManageDialog
        cancelLabel="Cancel"
        card={demoCard}
        clearSelectionLabel="Clear"
        closeLabel="Close"
        columns={columns}
        deleteConfirmBody={(rows) => `Delete ${rows.length}`}
        deleteConfirmLabel="Delete"
        deleteConfirmTitle={(count) => `Confirm ${count}`}
        deleteLabel={(count) => `Delete (${count})`}
        emptyTitle="Empty"
        exportLabel={(count) => `Export (${count})`}
        getRowKey={(row) => row.id}
        getRowSearchText={(row) => `${row.name} ${row.prefix}`}
        isRowDeleteDisabled={(row) => Boolean(row.protected)}
        noResultsTitle="No matches"
        onBatchDelete={onBatchDelete}
        onBatchExport={onBatchExport}
        onClose={vi.fn()}
        open
        protectedNote={(count) => `${count} protected skipped`}
        rowSelectLabel={(row) => `Select ${row.name}`}
        rows={sampleRows}
        searchPlaceholder="Search..."
        selectAllLabel="Select all"
        selectedCountLabel={(count, total) => `${count}/${total}`}
        title="Batch manage"
      />,
    );

    const search = screen.getByPlaceholderText("Search...");
    fireEvent.change(search, { target: { value: "bob" } });
    expect(screen.queryByText("Alice")).toBeNull();
    expect(screen.getByText("Bob")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    expect(screen.getByText("1/3")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Export (1)" }));
    await waitFor(() => {
      expect(onBatchExport).toHaveBeenCalledWith([sampleRows[2]], expect.anything());
    });
  });

  it("skips protected items on delete while keeping them exportable", async () => {
    const onBatchExport = vi.fn().mockResolvedValue(undefined);
    const onBatchDelete = vi.fn().mockResolvedValue(["alice"]);

    render(
      <BatchManageDialog
        cancelLabel="Cancel"
        card={demoCard}
        clearSelectionLabel="Clear"
        closeLabel="Close"
        columns={columns}
        deleteConfirmBody={(rows) => `Delete ${rows.map((row) => row.name).join(", ")}`}
        deleteConfirmLabel="Confirm delete"
        deleteConfirmTitle={(count) => `Confirm ${count}`}
        deleteLabel={(count) => `Delete (${count})`}
        emptyTitle="Empty"
        exportLabel={(count) => `Export (${count})`}
        getRowKey={(row) => row.id}
        getRowSearchText={(row) => row.name}
        isRowDeleteDisabled={(row) => Boolean(row.protected)}
        onBatchDelete={onBatchDelete}
        onBatchExport={onBatchExport}
        onClose={vi.fn()}
        open
        protectedNote={(count) => `${count} protected skipped`}
        rowSelectLabel={(row) => `Select ${row.name}`}
        rows={sampleRows}
        selectAllLabel="Select all"
        selectedCountLabel={(count, total) => `${count}/${total}`}
        title="Batch manage"
      />,
    );

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Self" }));
    expect(screen.getByText("1 protected skipped")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export (1)" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Delete (0)" })).toBeDisabled();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Alice" }));
    expect(screen.getByRole("button", { name: "Delete (1)" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Delete (1)" }));
    const confirmDialog = screen.getByRole("dialog", { name: "Confirm 1" });
    expect(within(confirmDialog).getByText("Delete Alice")).toBeInTheDocument();
    fireEvent.click(within(confirmDialog).getByRole("button", { name: "Confirm delete" }));

    await waitFor(() => {
      expect(onBatchDelete).toHaveBeenCalledWith([sampleRows[1]], expect.anything());
    });
    await waitFor(() => {
      expect(screen.getByText("1/3")).toBeInTheDocument();
    });
  });

  it("shows empty state when no rows exist and handles row click toggling", () => {
    const { rerender } = render(
      <BatchManageDialog
        cancelLabel="Cancel"
        card={demoCard}
        clearSelectionLabel="Clear"
        closeLabel="Close"
        columns={columns}
        deleteConfirmBody={() => ""}
        deleteConfirmLabel="Delete"
        deleteConfirmTitle={() => ""}
        deleteLabel={(count) => `Delete (${count})`}
        emptyBody="Add items first"
        emptyTitle="Nothing here"
        exportLabel={(count) => `Export (${count})`}
        getRowKey={(row) => row.id}
        onBatchDelete={vi.fn()}
        onBatchExport={vi.fn()}
        onClose={vi.fn()}
        open
        rowSelectLabel={(row) => `Select ${row.name}`}
        rows={[]}
        selectAllLabel="Select all"
        selectedCountLabel={(count, total) => `${count}/${total}`}
        title="Batch manage"
      />,
    );

    expect(screen.getByText("Nothing here")).toBeInTheDocument();

    rerender(
      <BatchManageDialog
        cancelLabel="Cancel"
        card={demoCard}
        clearSelectionLabel="Clear"
        closeLabel="Close"
        columns={columns}
        deleteConfirmBody={() => ""}
        deleteConfirmLabel="Delete"
        deleteConfirmTitle={() => ""}
        deleteLabel={(count) => `Delete (${count})`}
        emptyTitle="Nothing here"
        exportLabel={(count) => `Export (${count})`}
        getRowKey={(row) => row.id}
        onBatchDelete={vi.fn()}
        onBatchExport={vi.fn()}
        onClose={vi.fn()}
        open
        rowSelectLabel={(row) => `Select ${row.name}`}
        rows={sampleRows}
        selectAllLabel="Select all"
        selectedCountLabel={(count, total) => `${count}/${total}`}
        title="Batch manage"
      />,
    );

    fireEvent.click(screen.getByText("Bob"));
    expect(screen.getByText("1/3")).toBeInTheDocument();
  });

  it("releases parent focus trap while delete confirmation dialog is open", () => {
    render(
      <BatchManageDialog
        cancelLabel="Cancel"
        card={demoCard}
        clearSelectionLabel="Clear"
        closeLabel="Close"
        columns={columns}
        deleteConfirmBody={() => "Delete Alice?"}
        deleteConfirmLabel="Confirm delete"
        deleteConfirmTitle={() => "Confirm delete"}
        deleteLabel={(count) => `Delete (${count})`}
        emptyTitle="Empty"
        exportLabel={(count) => `Export (${count})`}
        getRowKey={(row) => row.id}
        onBatchDelete={vi.fn()}
        onBatchExport={vi.fn()}
        onClose={vi.fn()}
        open
        rowSelectLabel={(row) => `Select ${row.name}`}
        rows={sampleRows}
        selectAllLabel="Select all"
        selectedCountLabel={(count, total) => `${count}/${total}`}
        title="Batch manage"
      />,
    );

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Alice" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete (1)" }));

    const confirmDialog = screen.getByRole("dialog", { name: "Confirm delete" });
    const confirmButton = within(confirmDialog).getByRole("button", { name: "Confirm delete" });
    confirmButton.focus();
    fireEvent.focusIn(confirmButton);
    expect(document.activeElement).toBe(confirmButton);
  });
});

/** The window with everything a run needs; each test gives what it looks at. */
function renderBatch(props: Partial<BatchManageDialogProps<DemoRow>> = {}) {
  return render(
    <I18nProvider language="en">
      <BatchManageDialog
        cancelLabel="Cancel"
        card={demoCard}
        clearSelectionLabel="Clear"
        closeLabel="Close"
        columns={columns}
        deleteConfirmBody={(rows) => rows.map((row) => row.name).join(", ")}
        deleteConfirmLabel="Confirm delete"
        deleteConfirmTitle={(count) => `Confirm ${count}`}
        deleteLabel={(count) => `Delete (${count})`}
        emptyTitle="Empty"
        exportLabel={(count) => `Export (${count})`}
        getRowKey={(row) => row.id}
        getRowSearchText={(row) => row.name}
        onBatchDelete={vi.fn()}
        onBatchExport={vi.fn()}
        onClose={vi.fn()}
        open
        rowSelectLabel={(row) => `Select ${row.name}`}
        rows={sampleRows}
        searchPlaceholder="Search"
        selectAllLabel="Select all"
        selectedCountLabel={(count, total) => `${count}/${total}`}
        title="Batch manage"
        {...props}
      />
    </I18nProvider>,
  );
}

describe("BatchManageDialog runs", () => {
  it("leaves the rows named by skipInSelectAll out of select all, but not out of reach", () => {
    renderBatch({ skipInSelectAll: (row) => row.id === "self" });

    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    expect(screen.getByRole("checkbox", { name: "Select Self" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Select all" })).toBeChecked();
    expect(screen.getByText("2/3")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Self" }));
    expect(screen.getByText("3/3")).toBeInTheDocument();
  });

  it("shows how far a run is, stops it after the current item and unticks what was not exported", async () => {
    const finish: Array<() => void> = [];
    const exported: string[] = [];
    renderBatch({
      onBatchExport: async (rows, control) => {
        const { succeeded } = await runBatchSequence(
          rows,
          (row) =>
            new Promise<void>((resolve) => {
              exported.push(row.id);
              finish.push(resolve);
            }),
          control,
        );
        return succeeded.map((row) => row.id);
      },
    });

    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    fireEvent.click(screen.getByRole("button", { name: "Export (3)" }));
    expect(await screen.findByText("Exporting 0 / 3")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();

    await act(async () => finish[0]());
    expect(screen.getByText("Exporting 1 / 3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(screen.getByRole("button", { name: "Stopping" })).toBeDisabled();

    await act(async () => finish[1]());
    expect(await screen.findByText("2/3")).toBeInTheDocument();
    expect(exported).toEqual(["self", "alice"]);
    expect(screen.getByRole("checkbox", { name: "Select Bob" })).not.toBeChecked();
  });

  it("marks a row that failed, and does not leave it ticked for a delete after an export", async () => {
    renderBatch({
      onBatchExport: async (rows, control) => {
        const { succeeded } = await runBatchSequence(
          rows,
          async (row) => {
            if (row.id === "alice") {
              throw new Error("disk full");
            }
          },
          control,
        );
        return succeeded.map((row) => row.id);
      },
    });

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Alice" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Bob" }));
    fireEvent.click(screen.getByRole("button", { name: "Export (2)" }));

    const failed = await screen.findByText("Not done");
    expect(failed.closest("tr")).toHaveTextContent("Alice");
    expect(screen.getByRole("checkbox", { name: "Select Alice" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Select Bob" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Delete (1)" })).toBeEnabled();
  });

  it("has no export button where files cannot be written", () => {
    renderBatch({ onBatchExport: undefined });
    expect(screen.queryByRole("button", { name: /^Export/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Delete (0)" })).toBeInTheDocument();
  });

  it("shows cards on a phone, with search and select all in the title bar", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      addEventListener: vi.fn(),
      matches: true,
      media: query,
      removeEventListener: vi.fn(),
    }));
    renderBatch({ isRowDeleteDisabled: (row) => Boolean(row.protected) });

    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("img", { name: "Locked", hidden: true })).toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Select all" }));
    expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Delete (2)" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "bob" } });
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Bob" }));
    expect(screen.getByText("2/3")).toBeInTheDocument();
  });
});

describe("resolveSafeSwatchColor", () => {
  it("accepts hex colors and rejects CSS shorthand or url() payloads", () => {
    expect(resolveSafeSwatchColor("#5b8def")).toBe("#5b8def");
    expect(resolveSafeSwatchColor("#abc")).toBe("#abc");
    expect(resolveSafeSwatchColor("url(https://evil.example/pixel.png)", "#123456")).toBe("#123456");
    expect(resolveSafeSwatchColor("red; background-image: url(https://evil.example)", "#123456")).toBe("#123456");
    expect(resolveSafeSwatchColor("", "#123456")).toBe("#123456");
  });
});

describe("runBatchSequence", () => {
  it("continues after failures and reports both succeeded and failed items", async () => {
    const result = await runBatchSequence(["a", "b", "c"], async (item) => {
      if (item === "b") {
        throw new Error("boom");
      }
    });

    expect(result.succeeded).toEqual(["a", "c"]);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0]?.item).toBe("b");
  });

  it("counts every item tried and ends after the one it was stopped on", async () => {
    const stop = new AbortController();
    const onProgress = vi.fn();
    const result = await runBatchSequence(
      ["a", "b", "c"],
      async (_item, index) => {
        if (index === 1) {
          stop.abort();
          throw new Error("boom");
        }
      },
      { onProgress, signal: stop.signal },
    );

    expect(result.succeeded).toEqual(["a"]);
    expect(result.failed.map(({ item }) => item)).toEqual(["b"]);
    expect(onProgress.mock.calls).toEqual([[1], [2]]);
  });
});
