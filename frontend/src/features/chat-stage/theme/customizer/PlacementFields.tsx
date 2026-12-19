import { useI18n } from "../../../../shared/i18n";
import {
  CHAT_THEME_ANCHORS,
  LAYOUT_OFFSET_BOUNDS,
  MOTION_DISTANCE_BOUNDS,
  MOTION_DURATION_BOUNDS,
} from "../../../../shared/theme/chat-theme/resolveLayout";
import type { ChatThemeElementBlock, ElementLayout, ElementMotion } from "../../../../shared/theme/chatTheme";
import type { EditorSectionContextProps } from "./EditorSectionsGeneral";
import { RangeField, SelectField } from "./SurfaceFields";

const ANCHOR_BLOCKS: readonly ChatThemeElementBlock[] = ["topTools"];

/** Where an element sits and how it arrives: tokens.<block>.dock and tokens.<block>.motion. */
export function PlacementFields({
  block,
  draft,
  onClearBlockFields,
  onPatchBlock,
}: Pick<EditorSectionContextProps, "draft" | "onClearBlockFields" | "onPatchBlock"> & {
  block: ChatThemeElementBlock;
}) {
  const { t } = useI18n();
  const tokens = draft.tokens[block] ?? {};
  const dock: ElementLayout = tokens.dock ?? {};
  const motion: ElementMotion = tokens.motion ?? {};

  const setGroup = (group: "dock" | "motion", current: object, patch: Record<string, unknown>) => {
    const next: Record<string, unknown> = { ...current, ...patch };
    for (const key of Object.keys(next)) {
      if (next[key] === undefined) {
        delete next[key];
      }
    }
    if (Object.keys(next).length > 0) {
      onPatchBlock(block, { [group]: next });
    } else {
      onClearBlockFields(block, [group]);
    }
  };
  const patchDock = (patch: Partial<ElementLayout>) => setGroup("dock", dock, patch);
  const patchMotion = (patch: Partial<ElementMotion>) => setGroup("motion", motion, patch);

  return (
    <div className="chat-theme-customizer__placement" data-placement-block={block}>
      <h3>{t("chat.theme.customizer.placementTitle")}</h3>
      <div className="chat-theme-customizer__field-grid">
        {ANCHOR_BLOCKS.includes(block) ? (
          <div className="chat-theme-customizer__field">
            <span>{t("chat.theme.customizer.placementAnchor")}</span>
            <div className="chat-theme-customizer__anchor-grid" role="group">
              {CHAT_THEME_ANCHORS.map((anchor) => (
                <button
                  aria-label={t(`chat.theme.customizer.anchor.${anchor}`)}
                  aria-pressed={dock.anchor === anchor}
                  className="chat-theme-customizer__anchor-cell"
                  key={anchor}
                  onClick={() => patchDock({ anchor: dock.anchor === anchor ? undefined : anchor })}
                  title={t(`chat.theme.customizer.anchor.${anchor}`)}
                  type="button"
                />
              ))}
            </div>
          </div>
        ) : null}
        <RangeField
          isOverridden={typeof dock.offsetX === "number"}
          label={t("chat.theme.customizer.placementOffsetX")}
          max={LAYOUT_OFFSET_BOUNDS[1]}
          min={LAYOUT_OFFSET_BOUNDS[0]}
          onChange={(offsetX) => patchDock({ offsetX })}
          onClear={() => patchDock({ offsetX: undefined })}
          suffix="px"
          value={dock.offsetX ?? 0}
        />
        <RangeField
          isOverridden={typeof dock.offsetY === "number"}
          label={t("chat.theme.customizer.placementOffsetY")}
          max={LAYOUT_OFFSET_BOUNDS[1]}
          min={LAYOUT_OFFSET_BOUNDS[0]}
          onChange={(offsetY) => patchDock({ offsetY })}
          onClear={() => patchDock({ offsetY: undefined })}
          suffix="px"
          value={dock.offsetY ?? 0}
        />
        <SelectField
          label={t("chat.theme.customizer.motionEnter")}
          onChange={(enter) => patchMotion({ enter: enter as ElementMotion["enter"] })}
          onClear={() => patchMotion({ enter: undefined })}
          showClear={motion.enter !== undefined}
          value={motion.enter ?? "edge"}
        >
          <option value="edge">{t("chat.theme.customizer.motionEnterEdge")}</option>
          <option value="fade">{t("chat.theme.customizer.motionEnterFade")}</option>
          <option value="none">{t("chat.theme.customizer.motionEnterNone")}</option>
        </SelectField>
        <RangeField
          isOverridden={typeof motion.durationMs === "number"}
          label={t("chat.theme.customizer.motionDuration")}
          max={MOTION_DURATION_BOUNDS[1]}
          min={MOTION_DURATION_BOUNDS[0]}
          onChange={(durationMs) => patchMotion({ durationMs })}
          onClear={() => patchMotion({ durationMs: undefined })}
          step={10}
          suffix="ms"
          value={motion.durationMs ?? 220}
        />
        <RangeField
          isOverridden={typeof motion.distancePx === "number"}
          label={t("chat.theme.customizer.motionDistance")}
          max={MOTION_DISTANCE_BOUNDS[1]}
          min={MOTION_DISTANCE_BOUNDS[0]}
          onChange={(distancePx) => patchMotion({ distancePx })}
          onClear={() => patchMotion({ distancePx: undefined })}
          suffix="px"
          value={motion.distancePx ?? 10}
        />
      </div>
    </div>
  );
}
