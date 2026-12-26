import type { ReactNode } from "react";

import { useI18n } from "../../../../shared/i18n";
import { DialogLayer, OptionsLayer } from "../../components/StageLayers";
import type { previewSpeakerPortrait } from "./previewSpeaker";

/** The dialogue or the choices of the preview, arranged as the live stage arranges them. */
export function PreviewDialogStack({
  characterName,
  onSelectOption,
  phone,
  showOptions,
  speakerPortrait,
  text,
  toolbar,
  typing,
}: {
  characterName?: string;
  onSelectOption: () => void;
  phone: boolean;
  showOptions: boolean;
  speakerPortrait: ReturnType<typeof previewSpeakerPortrait>;
  text: string;
  /** The toolbar, where the theme keeps it on the dialogue itself. */
  toolbar?: ReactNode;
  typing: boolean;
}) {
  const { t } = useI18n();
  const dialog = (
    <DialogLayer
      canAdvance={!showOptions && !typing}
      characterName={characterName}
      hidden={false}
      onAdvance={showOptions ? undefined : () => undefined}
      readOnly
      speakerPortrait={showOptions ? undefined : speakerPortrait}
      text={text}
      toolbar={showOptions ? undefined : toolbar}
      typing={typing}
    />
  );
  return (
    <div className="dialog-stack">
      {showOptions ? (
        <>
          {/* A phone keeps the line the choices answer in view, in the box under them. */}
          {phone ? dialog : null}
          <OptionsLayer
            hidden={false}
            onSelect={onSelectOption}
            options={[
              t("chat.theme.customizer.previewOptionOne"),
              t("chat.theme.customizer.previewOptionTwo"),
              t("chat.theme.customizer.previewOptionThree"),
            ]}
          />
          {toolbar ? <div className="dialog-layer__toolbar">{toolbar}</div> : null}
        </>
      ) : (
        dialog
      )}
    </div>
  );
}
