import { Check, RefreshCw, Sparkles } from "lucide-react";
import { useEffect, useState, type KeyboardEvent } from "react";

import { generateChatTheme } from "../../../../entities/chat/repository";
import { useI18n } from "../../../../shared/i18n";
import { formatPlatformError } from "../../../../shared/platform/errors";
import {
  chatThemeDisplayName,
  type ChatThemeAiMode,
  type ChatThemeManifest,
  type GenerateChatThemeResult,
} from "../../../../shared/theme/chatTheme";
import { Button, Dialog, TextArea, useToast } from "../../../../shared/ui";

const AI_PRESETS = [
  {
    labelKey: "chat.theme.customizer.aiPreset1Label",
    promptKey: "chat.theme.customizer.aiPreset1Prompt",
  },
  {
    labelKey: "chat.theme.customizer.aiPreset2Label",
    promptKey: "chat.theme.customizer.aiPreset2Prompt",
  },
  {
    labelKey: "chat.theme.customizer.aiPreset3Label",
    promptKey: "chat.theme.customizer.aiPreset3Prompt",
  },
  {
    labelKey: "chat.theme.customizer.aiPreset4Label",
    promptKey: "chat.theme.customizer.aiPreset4Prompt",
  },
  {
    labelKey: "chat.theme.customizer.aiPreset5Label",
    promptKey: "chat.theme.customizer.aiPreset5Prompt",
  },
] as const;

export function AiThemeDialog({
  draft,
  isNewTheme,
  onApplyManifest,
  onClose,
  open,
}: {
  draft: ChatThemeManifest | null;
  isNewTheme: boolean;
  onApplyManifest: (manifest: ChatThemeManifest) => void;
  onClose: () => void;
  open: boolean;
}) {
  const { language, t } = useI18n();
  const { showToast } = useToast();
  const [mode, setMode] = useState<ChatThemeAiMode>("refine");
  const [prompt, setPrompt] = useState("");
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<GenerateChatThemeResult | null>(null);
  const draftId = draft?.id;

  useEffect(() => {
    setResult(null);
    setError("");
  }, [draftId]);

  const handleGenerate = async () => {
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) {
      setError(t("error.chat_theme_ai_prompt_required"));
      return;
    }
    setGenerating(true);
    setError("");
    try {
      const response = await generateChatTheme({
        currentManifest: draft ?? undefined,
        mode,
        prompt: cleanPrompt,
      });
      setResult(response);
    } catch (err) {
      setError(formatPlatformError(err, t) || t("chat.theme.customizer.aiErrorFallback"));
    } finally {
      setGenerating(false);
    }
  };

  const handleApply = () => {
    if (!result) {
      return;
    }
    const nextManifest: ChatThemeManifest =
      !isNewTheme && draft?.id ? { ...result.manifest, id: draft.id } : result.manifest;
    onApplyManifest(nextManifest);
    showToast({
      kind: "success",
      message: result.summary,
      title: t("chat.theme.customizer.aiAppliedToast"),
    });
    onClose();
  };

  const handlePromptKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !generating) {
      event.preventDefault();
      void handleGenerate();
    }
  };

  const previewTokens = result?.manifest.tokens;
  const swatches = previewTokens
    ? [
        previewTokens.global?.themeColor,
        previewTokens.dialog?.background,
        previewTokens.dialog?.color,
        previewTokens.name?.background,
        previewTokens.options?.background,
      ].filter((item): item is string => Boolean(item))
    : [];

  return (
    <Dialog
      className="chat-theme-customizer__ai-dialog"
      onClose={onClose}
      open={open}
      title={t("chat.theme.customizer.aiTitle")}
    >
      <div className="chat-theme-customizer__ai-body">
        <p className="chat-theme-customizer__muted-copy">{t("chat.theme.customizer.aiHint")}</p>

        <div className="chat-theme-customizer__ai-mode-row">
          <span>{t("chat.theme.customizer.aiModeLabel")}</span>
          <div className="chat-theme-customizer__mode-pills" role="group">
            <button
              aria-pressed={mode === "refine"}
              className={`chat-theme-customizer__pill-btn${mode === "refine" ? " is-active" : ""}`}
              onClick={() => setMode("refine")}
              type="button"
            >
              {t("chat.theme.customizer.aiModeRefine")}
            </button>
            <button
              aria-pressed={mode === "fresh"}
              className={`chat-theme-customizer__pill-btn${mode === "fresh" ? " is-active" : ""}`}
              onClick={() => setMode("fresh")}
              type="button"
            >
              {t("chat.theme.customizer.aiModeFresh")}
            </button>
          </div>
        </div>

        <div className="chat-theme-customizer__field">
          <span>{t("chat.theme.customizer.aiPresetsLabel")}</span>
          <div className="chat-theme-customizer__preset-row">
            {AI_PRESETS.map((preset) => (
              <button
                className="chat-theme-customizer__preset-chip"
                key={preset.labelKey}
                onClick={() => {
                  setPrompt(t(preset.promptKey));
                  setError("");
                }}
                type="button"
              >
                {t(preset.labelKey)}
              </button>
            ))}
          </div>
        </div>

        <label className="chat-theme-customizer__field">
          <span>{t("chat.theme.customizer.aiPromptLabel")}</span>
          <TextArea
            aria-label={t("chat.theme.customizer.aiPromptLabel")}
            onChange={(event) => {
              setPrompt(event.target.value);
              if (error) {
                setError("");
              }
            }}
            onKeyDown={handlePromptKeyDown}
            placeholder={t("chat.theme.customizer.aiPromptPlaceholder")}
            rows={4}
            value={prompt}
          />
        </label>

        {error ? (
          <small className="field-error" role="alert">
            {error}
          </small>
        ) : null}

        {result ? (
          <div className="chat-theme-customizer__ai-result">
            <div className="chat-theme-customizer__ai-result-head">
              <strong>
                {t("chat.theme.customizer.aiResultTitle")} · {chatThemeDisplayName(result.manifest, language)}
              </strong>
              <span
                aria-label={t("chat.theme.customizer.aiPalettePreview")}
                className="chat-theme-customizer__ai-swatches"
              >
                {swatches.map((bg, idx) => (
                  <span
                    className="chat-theme-customizer__ai-swatch"
                    key={`${idx}-${bg}`}
                    style={{ background: bg }}
                    title={bg}
                  />
                ))}
              </span>
            </div>
            <p className="chat-theme-customizer__muted-copy">{result.summary}</p>
          </div>
        ) : null}

        <div className="inline-actions">
          <Button
            className="chat-theme-customizer__compact-btn"
            disabled={generating || !prompt.trim()}
            icon={
              result ? (
                <RefreshCw aria-hidden className="button__icon" />
              ) : (
                <Sparkles aria-hidden className="button__icon" />
              )
            }
            loading={generating}
            onClick={() => void handleGenerate()}
            variant={result ? "default" : "primary"}
          >
            {generating
              ? t("chat.theme.customizer.aiGenerating")
              : result
                ? t("chat.theme.customizer.aiRegenerate")
                : t("chat.theme.customizer.aiGenerate")}
          </Button>
          {result ? (
            <Button
              className="chat-theme-customizer__compact-btn"
              icon={<Check aria-hidden className="button__icon" />}
              onClick={handleApply}
              variant="primary"
            >
              {t("chat.theme.customizer.aiApply")}
            </Button>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
