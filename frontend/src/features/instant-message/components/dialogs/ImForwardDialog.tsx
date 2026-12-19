import { useEffect, useMemo, useState } from "react";
import { Check, Search } from "lucide-react";

import { Portrait, resolveSpritePortraitCrop } from "../../../../shared/components/Portrait";
import { useI18n } from "../../../../shared/i18n";
import type { Character, ImForwardMode, ImThreadSummary } from "../../../../shared/platform/types";
import { Button, Dialog, TextInput } from "../../../../shared/ui";
import "./ImForwardDialog.css";

export interface ImForwardDialogProps {
  characters: readonly Character[];
  messageCount: number;
  mode: ImForwardMode;
  onClose: () => void;
  onConfirm: (targetThreadIds: string[], comment: string) => Promise<void> | void;
  open: boolean;
  submitting?: boolean;
  threads: readonly ImThreadSummary[];
}

export function ImForwardDialog({
  characters,
  messageCount,
  mode,
  onClose,
  onConfirm,
  open,
  submitting = false,
  threads,
}: ImForwardDialogProps) {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [comment, setComment] = useState("");

  useEffect(() => {
    if (!open) return;
    setSearch("");
    setSelectedIds([]);
    setComment("");
  }, [open]);

  const filteredThreads = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter(
      (thread) =>
        (thread.title || "").toLowerCase().includes(q) ||
        thread.characters.some((name) => name.toLowerCase().includes(q)),
    );
  }, [search, threads]);

  const toggleTarget = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const titleKey = mode === "single" ? "im.forward.dialogTitleSingle" : "im.forward.dialogTitleMerged";
  const summaryKey = mode === "single" ? "im.forward.summarySingle" : "im.forward.summaryMerged";

  return (
    <Dialog
      className="im-forward-dialog"
      closeLabel={t("common.close")}
      footer={
        <div className="im-forward-dialog__footer">
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            disabled={selectedIds.length === 0}
            loading={submitting}
            onClick={() => void onConfirm(selectedIds, comment.trim())}
            variant="primary"
          >
            {selectedIds.length > 0
              ? t("im.forward.submitCount", { count: selectedIds.length })
              : t("im.forward.submit")}
          </Button>
        </div>
      }
      onClose={onClose}
      open={open}
      title={t(titleKey)}
    >
      <div className="im-forward-dialog__body">
        <p className="im-forward-dialog__summary">{t(summaryKey, { count: messageCount })}</p>

        <label className="im-forward-dialog__search">
          <Search aria-hidden size={14} />
          <input
            aria-label={t("im.forward.searchPlaceholder")}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("im.forward.searchPlaceholder")}
            type="search"
            value={search}
          />
        </label>

        <div className="im-forward-dialog__list" role="group" aria-label={t(titleKey)}>
          {filteredThreads.length === 0 ? (
            <p className="im-forward-dialog__empty">{t("im.forward.noTargets")}</p>
          ) : (
            filteredThreads.map((thread) => {
              const selected = selectedIds.includes(thread.id);
              const primaryChar = characters.find((c) => thread.characters.includes(c.name));
              const displayTitle = thread.title || thread.characters.join(" · ") || t("conversation.untitled");
              return (
                <button
                  aria-pressed={selected}
                  className="im-forward-dialog__row"
                  data-selected={selected ? "true" : "false"}
                  key={thread.id}
                  onClick={() => toggleTarget(thread.id)}
                  type="button"
                >
                  <Portrait
                    active={false}
                    alt=""
                    ariaHidden
                    crop={resolveSpritePortraitCrop(primaryChar, 0)}
                    name={primaryChar?.name || displayTitle}
                    path={primaryChar?.sprites[0]?.path}
                    shape="circle"
                    size={34}
                  />
                  <span className="im-forward-dialog__row-name">{displayTitle}</span>
                  <span aria-hidden className="im-forward-dialog__check" data-selected={selected ? "true" : "false"}>
                    {selected ? <Check size={12} /> : null}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <TextInput
          aria-label={t("im.forward.commentPlaceholder")}
          maxLength={300}
          onChange={(event) => setComment(event.target.value)}
          placeholder={t("im.forward.commentPlaceholder")}
          value={comment}
        />
      </div>
    </Dialog>
  );
}
