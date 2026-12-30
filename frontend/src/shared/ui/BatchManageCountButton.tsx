import { FolderOpen } from "lucide-react";

import "./BatchManageCountButton.css";

interface BatchManageCountButtonProps {
  busy?: boolean;
  count: number;
  label: string;
  /** Left out where the app cannot open folders; only the number is shown then. */
  onClick?: () => void;
}

export function BatchManageCountButton({ busy = false, count, label, onClick }: BatchManageCountButtonProps) {
  if (!onClick) {
    return <span className="batch-manage-count">{count}</span>;
  }
  return (
    <button
      aria-busy={busy || undefined}
      aria-label={label}
      className="batch-manage-count-btn"
      disabled={busy}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      title={label}
      type="button"
    >
      <span className="batch-manage-count">{count}</span>
      <FolderOpen aria-hidden="true" className="batch-manage-count-btn__icon" size={14} />
    </button>
  );
}
