import type { MessageKey } from "../../../shared/i18n/messages";
import {
  BUNDLED_HOSHINA_SPRITES,
  BUNDLED_STARTER_BG_URL,
} from "../../../shared/platform/standalone/packages/presetLoader";

export { BUNDLED_STARTER_BG_URL };

export interface StarterExpressionOption {
  id: string;
  labelKey: MessageKey;
  spriteKey: string;
}

export interface StarterPrologueChoice {
  affinityDelta: number;
  id: string;
  labelKey: MessageKey;
  nextId: string;
  syncDelta: number;
}

export interface StarterPrologueNode {
  choices: readonly StarterPrologueChoice[];
  id: string;
  lineKey: MessageKey;
  spriteKey: string;
}

export const STARTER_EXPRESSIONS: readonly StarterExpressionOption[] = [
  { id: "greeting", labelKey: "onboarding.preview.expr.greeting", spriteKey: "hoshina_01_greeting" },
  { id: "happy", labelKey: "onboarding.preview.expr.happy", spriteKey: "hoshina_02_happy" },
  { id: "shy", labelKey: "onboarding.preview.expr.shy", spriteKey: "hoshina_03_shy" },
  { id: "curious", labelKey: "onboarding.preview.expr.curious", spriteKey: "hoshina_04_curious" },
  { id: "thoughtful", labelKey: "onboarding.preview.expr.thoughtful", spriteKey: "hoshina_05_thoughtful" },
  { id: "surprised", labelKey: "onboarding.preview.expr.surprised", spriteKey: "hoshina_06_surprised" },
  { id: "gentle", labelKey: "onboarding.preview.expr.gentle", spriteKey: "hoshina_07_gentle" },
  { id: "wink", labelKey: "onboarding.preview.expr.wink", spriteKey: "hoshina_08_wink" },
  { id: "pout", labelKey: "onboarding.preview.expr.pout", spriteKey: "hoshina_09_pout" },
  { id: "serious", labelKey: "onboarding.preview.expr.serious", spriteKey: "hoshina_10_serious" },
] as const;

export const INITIAL_STARTER_NODE_ID = "step1_welcome";
export const INITIAL_STARTER_AFFINITY = 24;
export const INITIAL_STARTER_SYNC = 38;

export const STARTER_PROLOGUE_NODES: Record<string, StarterPrologueNode> = {
  step1_welcome: {
    choices: [
      {
        affinityDelta: 8,
        id: "admire",
        labelKey: "onboarding.preview.choice.admire",
        nextId: "step2_observatory",
        syncDelta: 10,
      },
      {
        affinityDelta: 6,
        id: "curious",
        labelKey: "onboarding.preview.choice.curious",
        nextId: "step2_calibration",
        syncDelta: 14,
      },
    ],
    id: "step1_welcome",
    lineKey: "onboarding.preview.line.welcome",
    spriteKey: "hoshina_01_greeting",
  },
  step2_observatory: {
    choices: [
      {
        affinityDelta: 7,
        id: "petMode",
        labelKey: "onboarding.preview.choice.petMode",
        nextId: "step3_finale_wink",
        syncDelta: 12,
      },
      {
        affinityDelta: 10,
        id: "storyMode",
        labelKey: "onboarding.preview.choice.storyMode",
        nextId: "step3_finale_gentle",
        syncDelta: 10,
      },
    ],
    id: "step2_observatory",
    lineKey: "onboarding.preview.line.observatory",
    spriteKey: "hoshina_02_happy",
  },
  step2_calibration: {
    choices: [
      {
        affinityDelta: 7,
        id: "petMode",
        labelKey: "onboarding.preview.choice.petMode",
        nextId: "step3_finale_wink",
        syncDelta: 12,
      },
      {
        affinityDelta: 10,
        id: "storyMode",
        labelKey: "onboarding.preview.choice.storyMode",
        nextId: "step3_finale_gentle",
        syncDelta: 10,
      },
    ],
    id: "step2_calibration",
    lineKey: "onboarding.preview.line.calibration",
    spriteKey: "hoshina_04_curious",
  },
  step3_finale_wink: {
    choices: [],
    id: "step3_finale_wink",
    lineKey: "onboarding.preview.line.finaleWink",
    spriteKey: "hoshina_08_wink",
  },
  step3_finale_gentle: {
    choices: [],
    id: "step3_finale_gentle",
    lineKey: "onboarding.preview.line.finaleGentle",
    spriteKey: "hoshina_07_gentle",
  },
};

export function resolveStarterSpriteUrl(spriteKey: string): string {
  return BUNDLED_HOSHINA_SPRITES.find((item) => item.key === spriteKey)?.url ?? BUNDLED_HOSHINA_SPRITES[0].url;
}
