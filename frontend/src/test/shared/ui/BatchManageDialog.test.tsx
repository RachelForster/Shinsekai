import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  BatchManageDialog,
  resolveSafeSwatchColor,
  runBatchSequence,
  type BatchManageColumn,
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

afterEach(() => {
  cleanup();
});

describe("BatchManageDialog", () => {
  it("supports search filtering, select-all on filtered rows, and batch export", async () => {
    const onBatchExport = vi.fn().mockResolvedValue(undefined);
    const onBatchDelete = vi.fn().mockResolvedValue([]);

    render(
      <BatchManageDialog
        cancelLabel="Cancel"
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
      expect(onBatchExport).toHaveBeenCalledWith([sampleRows[2]]);
    });
  });

  it("skips protected items on delete while keeping them exportable", async () => {
    const onBatchExport = vi.fn().mockResolvedValue(undefined);
    const onBatchDelete = vi.fn().mockResolvedValue(["alice"]);

    render(
      <BatchManageDialog
        cancelLabel="Cancel"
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
      expect(onBatchDelete).toHaveBeenCalledWith([sampleRows[1]]);
    });
    await waitFor(() => {
      expect(screen.getByText("1/3")).toBeInTheDocument();
    });
  });

  it("shows empty state when no rows exist and handles row click toggling", () => {
    const { rerender } = render(
      <BatchManageDialog
        cancelLabel="Cancel"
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
});
