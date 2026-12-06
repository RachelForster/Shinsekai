import { useCallback, useEffect, useState } from "react";
import { Layers, RotateCcw, Sparkles } from "lucide-react";

import { useI18n } from "../../../shared/i18n";
import { Button, Dialog } from "../../../shared/ui";
import {
  BUNDLED_STARTER_BG_URL,
  INITIAL_STARTER_AFFINITY,
  INITIAL_STARTER_NODE_ID,
  INITIAL_STARTER_SYNC,
  resolveStarterSpriteUrl,
  STARTER_EXPRESSIONS,
  STARTER_PROLOGUE_NODES,
  type StarterPrologueChoice,
} from "./starterPrologueData";
import "./StarterStagePreviewModal.css";

interface StarterStagePreviewModalProps {
  onClose: () => void;
  onConfigureApi: () => void;
  open: boolean;
}

export function StarterStagePreviewModal({ onClose, onConfigureApi, open }: StarterStagePreviewModalProps) {
  const { t } = useI18n();
  const [nodeId, setNodeId] = useState(INITIAL_STARTER_NODE_ID);
  const [spriteKey, setSpriteKey] = useState(STARTER_PROLOGUE_NODES[INITIAL_STARTER_NODE_ID].spriteKey);
  const [affinity, setAffinity] = useState(INITIAL_STARTER_AFFINITY);
  const [sync, setSync] = useState(INITIAL_STARTER_SYNC);
  const [transparentMode, setTransparentMode] = useState(false);

  const resetPreview = useCallback(() => {
    setNodeId(INITIAL_STARTER_NODE_ID);
    setSpriteKey(STARTER_PROLOGUE_NODES[INITIAL_STARTER_NODE_ID].spriteKey);
    setAffinity(INITIAL_STARTER_AFFINITY);
    setSync(INITIAL_STARTER_SYNC);
    setTransparentMode(false);
  }, []);

  useEffect(() => {
    if (open) {
      resetPreview();
    }
  }, [open, resetPreview]);

  const currentNode = STARTER_PROLOGUE_NODES[nodeId] ?? STARTER_PROLOGUE_NODES[INITIAL_STARTER_NODE_ID];
  const spriteUrl = resolveStarterSpriteUrl(spriteKey);

  const handleChoice = (choice: StarterPrologueChoice) => {
    const nextNode = STARTER_PROLOGUE_NODES[choice.nextId];
    if (!nextNode) {
      return;
    }
    setNodeId(nextNode.id);
    setSpriteKey(nextNode.spriteKey);
    setAffinity((value) => Math.min(100, value + choice.affinityDelta));
    setSync((value) => Math.min(100, value + choice.syncDelta));
  };

  return (
    <Dialog
      bodyClassName="starter-preview-dialog__body"
      className="starter-preview-dialog"
      closeLabel={t("common.close")}
      closeOnBackdrop
      footer={
        <div className="starter-preview__footer">
          <Button icon={<RotateCcw aria-hidden size={14} />} onClick={resetPreview} variant="ghost">
            {t("onboarding.preview.replay")}
          </Button>
          <Button icon={<Sparkles aria-hidden size={14} />} onClick={onConfigureApi} variant="primary">
            {t("onboarding.preview.configureApi")}
          </Button>
        </div>
      }
      onClose={onClose}
      open={open}
      title={t("onboarding.preview.title")}
    >
      <div
        className="starter-preview__stage"
        data-testid="starter-preview-stage"
        data-transparent={transparentMode ? "true" : undefined}
        style={transparentMode ? undefined : { backgroundImage: `url("${BUNDLED_STARTER_BG_URL}")` }}
      >
        <div className="starter-preview__topbar">
          <div className="starter-preview__badges">
            <span className="starter-preview__pill">{t("onboarding.preview.noApiKeyBadge")}</span>
            <span className="starter-preview__pill">{t("onboarding.preview.statAffinity", { value: affinity })}</span>
            <span className="starter-preview__pill">{t("onboarding.preview.statSync", { value: sync })}</span>
          </div>

          <Button
            className="onboarding-compact-button"
            icon={<Layers aria-hidden size={14} />}
            onClick={() => setTransparentMode((value) => !value)}
            variant="default"
          >
            {t(transparentMode ? "onboarding.preview.useObservatoryBg" : "onboarding.preview.useTransparentPet")}
          </Button>
        </div>

        <div className="starter-preview__sprite-layer">
          <img alt={t("onboarding.preview.speaker")} className="starter-preview__sprite" src={spriteUrl} />
        </div>

        <div className="starter-preview__dialogue-card">
          <div className="starter-preview__speaker-row">
            <span className="starter-preview__speaker">{t("onboarding.preview.speaker")}</span>
          </div>
          <p className="starter-preview__line">{t(currentNode.lineKey)}</p>
          {currentNode.choices.length > 0 ? (
            <div className="starter-preview__choices">
              {currentNode.choices.map((choice) => (
                <Button key={choice.id} onClick={() => handleChoice(choice)} variant="primary">
                  {t(choice.labelKey)}
                </Button>
              ))}
            </div>
          ) : (
            <div className="starter-preview__choices">
              <Button onClick={onConfigureApi} variant="primary">
                {t("onboarding.preview.configureApiNext")}
              </Button>
            </div>
          )}
        </div>
      </div>

      <div className="starter-preview__expressions">
        <span className="starter-preview__expressions-label">{t("onboarding.preview.expressionsLabel")}</span>
        <div
          className="starter-preview__expressions-list"
          role="group"
          aria-label={t("onboarding.preview.expressionsLabel")}
        >
          {STARTER_EXPRESSIONS.map((expression) => (
            <button
              aria-pressed={spriteKey === expression.spriteKey}
              className="starter-preview__expr-chip"
              key={expression.id}
              onClick={() => setSpriteKey(expression.spriteKey)}
              type="button"
            >
              {t(expression.labelKey)}
            </button>
          ))}
        </div>
      </div>
    </Dialog>
  );
}
