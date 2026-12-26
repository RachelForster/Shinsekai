import { ChevronRight } from "lucide-react";
import { useState, type ReactNode } from "react";

import { BottomSheet } from "./BottomSheet";
import { EmptyState } from "./EmptyState";
import { MobileAddButton, type MobileAddKind } from "./MobileAddButton";
import "./MobileGroupList.css";

export interface MobileGroupListItem {
  /** A small round colour mark, for items that have a colour and no pictures. */
  color?: string;
  name: string;
  summary: string;
  /** Up to three picture addresses, shown as a strip across the top of the card. */
  thumbnails?: readonly string[];
}

interface MobileGroupListProps {
  /** What the add button adds; it picks the button's picture. */
  addKind: MobileAddKind;
  addLabel: string;
  /** `BottomSheetAction` rows for the sheet behind the add button. */
  addSheet: (close: () => void) => ReactNode;
  /** Read out for the add button, which then spins, while something it started still runs, such as an import. */
  busyLabel?: string;
  closeLabel: string;
  emptyBody: string;
  emptyTitle: string;
  items: readonly MobileGroupListItem[];
  listLabel: string;
  onOpen: (name: string) => void;
}

/** The phone's first screen for a kind of asset: one card per group, and a floating add button. */
export function MobileGroupList({
  addKind,
  addLabel,
  addSheet,
  busyLabel,
  closeLabel,
  emptyBody,
  emptyTitle,
  items,
  listLabel,
  onOpen,
}: MobileGroupListProps) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const closeSheet = () => setSheetOpen(false);

  return (
    <>
      {items.length ? (
        <ul aria-label={listLabel} className="mobile-group-list">
          {items.map((item) => (
            <li key={item.name}>
              <button className="mobile-group-list__card" onClick={() => onOpen(item.name)} type="button">
                {item.thumbnails?.length ? (
                  <span aria-hidden className="mobile-group-list__strip">
                    {item.thumbnails.slice(0, 3).map((src) => (
                      <img alt="" className="mobile-group-list__thumb" key={src} loading="lazy" src={src} />
                    ))}
                  </span>
                ) : null}
                <span className="mobile-group-list__row">
                  {item.color ? (
                    <span aria-hidden className="mobile-group-list__dot" style={{ background: item.color }} />
                  ) : null}
                  <span className="mobile-group-list__text">
                    <strong className="mobile-group-list__name">{item.name}</strong>
                    <span className="mobile-group-list__summary">{item.summary}</span>
                  </span>
                  <ChevronRight aria-hidden className="mobile-group-list__chevron" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState body={emptyBody} title={emptyTitle} />
      )}
      <MobileAddButton
        busy={Boolean(busyLabel)}
        kind={addKind}
        label={busyLabel ?? addLabel}
        onClick={() => setSheetOpen(true)}
        opensSheet
      />
      <BottomSheet closeLabel={closeLabel} onClose={closeSheet} open={sheetOpen} title={addLabel}>
        {addSheet(closeSheet)}
      </BottomSheet>
    </>
  );
}
