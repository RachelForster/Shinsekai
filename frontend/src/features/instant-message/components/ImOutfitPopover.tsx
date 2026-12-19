import { X } from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import { IconButton } from "../../../shared/ui";

export interface ImOutfitPopoverProps {
  onClose: () => void;
  onSelectGroup: (characterName: string, group: string) => void;
  outfitCatalog: Record<string, { defaultGroup: string; groups: string[] }>;
  selections: Record<string, string>;
}

export function ImOutfitPopover({ onClose, onSelectGroup, outfitCatalog, selections }: ImOutfitPopoverProps) {
  const { t } = useI18n();
  const switchableEntries = Object.entries(outfitCatalog).filter(([, entry]) => entry.groups.length > 1);

  return (
    <section
      aria-label={t("chat.outfit.title")}
      className="im-popover im-outfit-popover"
      id="im-outfit-popover"
      role="dialog"
    >
      <header className="im-popover__header">
        <strong className="im-popover__title">{t("chat.outfit.title")}</strong>
        <IconButton className="im-popover__close" label={t("common.close")} onClick={onClose}>
          <X aria-hidden size={14} />
        </IconButton>
      </header>

      {switchableEntries.length === 0 ? (
        <p className="im-popover__hint">{t("chat.outfit.empty")}</p>
      ) : (
        <div className="im-outfit-popover__list">
          {switchableEntries.map(([characterName, catalog]) => {
            const activeGroup = selections[characterName] || catalog.defaultGroup || catalog.groups[0] || "";
            return (
              <div className="im-outfit-popover__card" key={characterName}>
                <div className="im-outfit-popover__card-head">
                  <span className="im-outfit-popover__name">{characterName}</span>
                </div>
                <div className="im-outfit-popover__pills" role="group" aria-label={characterName}>
                  {catalog.groups.map((group) => {
                    const active = group === activeGroup;
                    return (
                      <button
                        aria-pressed={active}
                        className="im-outfit-popover__pill"
                        data-active={active ? "true" : "false"}
                        key={group}
                        onClick={() => onSelectGroup(characterName, group)}
                        type="button"
                      >
                        {group}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
