import { useI18n } from "../../shared/i18n";
import type { PluginSessionBehaviorContribution } from "../../shared/platform/types";
import { Button } from "../../shared/ui";
import { MobileSetupChoice, MobileSetupFooter, MobileSetupProgress } from "./MobileSetupChrome";

export type ChatKind = "normal" | "story" | "novel";

/** What a new chat is: one of the app's own kinds, or a plugin's kind, which is a normal chat with a behavior. */
export interface ChatKindChoice {
  /** The plugin behavior's id; empty for the app's own kinds. */
  behaviorId: string;
  kind: ChatKind;
}

export function sameChatKind(left: ChatKindChoice, right: ChatKindChoice): boolean {
  return left.kind === right.kind && left.behaviorId === right.behaviorId;
}

interface MobileChatKindStepProps {
  choice: ChatKindChoice;
  onChange: (choice: ChatKindChoice) => void;
  onNext: () => void;
  sessionBehaviors: PluginSessionBehaviorContribution[];
}

/** Step 1 of the phone's "New chat": which kind of chat. */
export function MobileChatKindStep({ choice, onChange, onNext, sessionBehaviors }: MobileChatKindStepProps) {
  const { t } = useI18n();
  const kinds: Array<ChatKindChoice & { description: string; label: string }> = [
    { behaviorId: "", description: t("conversation.normalHint"), kind: "normal", label: t("conversation.normal") },
    { behaviorId: "", description: t("conversation.mobile.storyDesc"), kind: "story", label: t("conversation.story") },
    { behaviorId: "", description: t("conversation.mobile.novelDesc"), kind: "novel", label: t("conversation.novel") },
    ...sessionBehaviors.map((item) => ({
      behaviorId: item.behaviorId,
      description: item.description || t("launch.sessionBehaviorHint"),
      kind: "normal" as const,
      label: item.name,
    })),
  ];
  const chosenBehavior = sessionBehaviors.find((item) => item.behaviorId === choice.behaviorId);

  return (
    <>
      <MobileSetupProgress step={1} total={chosenBehavior?.setup?.mode === "custom_page" ? 2 : 3} />
      <div className="chat-setup">
        <h2 className="chat-setup__title" id="chat-setup-kind">
          {t("conversation.mobile.kindTitle")}
        </h2>
        <div aria-labelledby="chat-setup-kind" className="chat-setup__choices" role="radiogroup">
          {kinds.map(({ behaviorId, description, kind, label }) => (
            <MobileSetupChoice
              checked={sameChatKind({ behaviorId, kind }, choice)}
              description={description}
              key={`${kind}:${behaviorId}`}
              label={label}
              onSelect={() => onChange({ behaviorId, kind })}
            />
          ))}
        </div>
        <MobileSetupFooter>
          <Button onClick={onNext} variant="primary">
            {t("conversation.next")}
          </Button>
        </MobileSetupFooter>
      </div>
    </>
  );
}
