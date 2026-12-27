import { useEffect, useState, type RefObject } from "react";

/** The relation table keeps its rows to itself; its save button can be pressed exactly while there is something new. */
const RELATION_SAVE_BUTTON = "#character-relations .relation-action-slot .button--primary";

/** Whether the relation table inside `rootRef` holds rows that have not been saved. */
export function useUnsavedRelationRows(rootRef: RefObject<HTMLElement | null>): boolean {
  const [unsaved, setUnsaved] = useState(false);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) {
      return;
    }
    const update = () => {
      const button = root.querySelector<HTMLButtonElement>(RELATION_SAVE_BUTTON);
      // While the rows are being saved the button is off as well, and it is not known yet whether that works out.
      setUnsaved((current) => Boolean(button) && (!button!.disabled || (current && isLoading(button!))));
    };
    const observer = new MutationObserver(update);
    observer.observe(root, { attributeFilter: ["disabled"], attributes: true, childList: true, subtree: true });
    update();
    return () => observer.disconnect();
  }, [rootRef]);

  return unsaved;
}

function isLoading(button: HTMLButtonElement): boolean {
  return button.querySelector(".button__spinner") !== null;
}
