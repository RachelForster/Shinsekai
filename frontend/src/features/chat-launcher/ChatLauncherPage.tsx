import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Play, RotateCw } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { backgroundsQueryKey, listBackgrounds } from "../../entities/background/repository";
import { charactersQueryKey, listCharacters } from "../../entities/character/repository";
import { effectsQueryKey, listEffects } from "../../entities/effect/repository";
import { installMissingRuntimeDependency, launchChat } from "../../entities/chat/repository";
import { configQueryKey, getAppConfig } from "../../entities/config/repository";
import {
  getTemplateSession,
  listTemplates,
  saveTemplateSession,
  templatesQueryKey,
} from "../../entities/template/repository";
import { ChatInitializationDialog } from "../chat-startup/ChatInitializationDialog";
import { MobileAccessDialog } from "../mobile-access/MobileAccessDialog";
import { useChatInitialization } from "../chat-startup/useChatInitialization";
import { compatibleInitialSpritePath } from "../chat-startup/initialSpriteSelection";
import { useChatLaunchGuard } from "../chat-startup/useChatLaunchGuard";
import {
  synchronizeChatLaunchPayloadWithSession,
  synchronizeTemplateLaunchSessionWithSnapshot,
} from "../template-editor/templateFlow";
import { TRANSPARENT_BACKGROUND_NAME } from "../../shared/constants";
import { showChatSurface } from "../../shared/desktop/chatWindow";
import { useI18n } from "../../shared/i18n";
import type {
  ChatLaunchPayload,
  ChatSnapshot,
  MobileAccessInfo,
  TemplateLaunchSession,
} from "../../shared/platform/types";
import {
  AlertDialog,
  AsyncButton,
  Button,
  EmptyState,
  FieldHelpTooltip,
  FilePicker,
  QueryErrorState,
  Select,
  Switch,
  TextInput,
  useToast,
} from "../../shared/ui";
// Shared page layout classes (.page, .section, .form-grid, .field-row) come from shared/theme/settings-base.css (imported in main.tsx)
import "./ChatLauncherPage.css";

export function ChatLauncherPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { t } = useI18n();
  const charactersQuery = useQuery({ queryFn: listCharacters, queryKey: charactersQueryKey });
  const backgroundsQuery = useQuery({ queryFn: listBackgrounds, queryKey: backgroundsQueryKey });
  const templatesQuery = useQuery({ queryFn: listTemplates, queryKey: templatesQueryKey });
  const effectsQuery = useQuery({ queryFn: listEffects, queryKey: effectsQueryKey });
  const sessionQuery = useQuery({
    queryFn: getTemplateSession,
    queryKey: [...templatesQueryKey, "session"],
  });
  const configQuery = useQuery({ queryFn: getAppConfig, queryKey: configQueryKey });
  const { refreshRuntimeStatus, runtimeLaunchDisabled, updateRuntimeStatusFromSnapshot } = useChatLaunchGuard();
  const {
    closeInitialization,
    initializationError,
    initializationOpen,
    initializationPending,
    initializationTask,
    runChatInitialization,
  } = useChatInitialization();
  const characters = charactersQuery.data ?? [];
  const backgrounds = backgroundsQuery.data ?? [];
  const effects = Array.isArray(effectsQuery.data) ? effectsQuery.data : [];
  const templates = templatesQuery.data ?? [];
  const launchSession = sessionQuery.data;
  const sessionFetched = sessionQuery.isFetched;
  const appConfig = configQuery.data;
  const [templateId, setTemplateId] = useState("");
  const [backgroundNames, setBackgroundNames] = useState<string[]>([TRANSPARENT_BACKGROUND_NAME]);
  const backgroundName = backgroundNames[0] || TRANSPARENT_BACKGROUND_NAME;
  const toggleBackgroundName = (name: string) => {
    if (name === TRANSPARENT_BACKGROUND_NAME) {
      setBackgroundNames([TRANSPARENT_BACKGROUND_NAME]);
      return;
    }
    setBackgroundNames((current) => {
      const next = current.includes(name) ? current.filter((item) => item !== name) : [...current, name];
      const unique = [...new Set(next)];
      const opaque = unique.filter((item) => item !== TRANSPARENT_BACKGROUND_NAME);
      return opaque.length ? opaque : [TRANSPARENT_BACKGROUND_NAME];
    });
  };
  const [selectedEffects, setSelectedEffects] = useState<string[]>([]);
  const [selectedCharacters, setSelectedCharacters] = useState<string[]>([]);
  const [historyPath, setHistoryPath] = useState("");
  const [initSpritePath, setInitSpritePath] = useState("");
  const [showInitialSprite, setShowInitialSprite] = useState(true);
  const [useCg, setUseCg] = useState(false);
  const [mobileAccessInfo, setMobileAccessInfo] = useState<MobileAccessInfo | null>(null);
  const [quickRestartOpen, setQuickRestartOpen] = useState(false);
  const [sessionRestored, setSessionRestored] = useState(false);

  const selectedTemplate = templates.find((template) => template.id === templateId) ?? templates[0];
  const activeTemplateId = selectedTemplate?.id ?? "";
  const backgroundsLoaded = backgroundsQuery.isFetched;
  const backgroundOptions = useMemo(() => {
    const names = backgrounds.map((background) => background.name);
    const withTransparent = names.includes(TRANSPARENT_BACKGROUND_NAME)
      ? names
      : [...names, TRANSPARENT_BACKGROUND_NAME];
    if (!backgroundsLoaded) {
      const missing = backgroundNames.filter((name) => name && !withTransparent.includes(name));
      if (missing.length) {
        return [...missing, ...withTransparent];
      }
    }
    return withTransparent;
  }, [backgroundNames, backgrounds, backgroundsLoaded]);
  const failedQuery = [charactersQuery, backgroundsQuery, templatesQuery, sessionQuery, configQuery].find(
    (query) => query.isError,
  );
  const isLoadingLaunchData = [charactersQuery, backgroundsQuery, templatesQuery, sessionQuery, configQuery].some(
    (query) => query.isLoading,
  );

  useEffect(() => {
    if (!templateId && templates[0]) {
      setTemplateId(templates[0].id);
    }
    if (backgroundsLoaded) {
      setBackgroundNames((current) => {
        const next = current.filter((name) => backgroundOptions.includes(name));
        if (next.length === current.length) {
          return current;
        }
        return next.length ? next : [TRANSPARENT_BACKGROUND_NAME];
      });
    }
    if (!sessionRestored && !selectedCharacters.length && characters[0]) {
      setSelectedCharacters([characters[0].name]);
    }
  }, [
    backgroundOptions,
    backgroundsLoaded,
    characters,
    selectedCharacters.length,
    sessionRestored,
    templateId,
    templates,
  ]);

  useEffect(() => {
    if (!sessionFetched || sessionRestored) {
      return;
    }
    if (launchSession?.templateFileDropdown && !templates.length) {
      return;
    }
    setSessionRestored(true);
    if (!launchSession) {
      return;
    }
    const restoredTemplate =
      templates.find((template) => template.id === launchSession.templateFileDropdown) ??
      templates.find((template) => template.name === launchSession.filenameStub);
    if (restoredTemplate) {
      setTemplateId(restoredTemplate.id);
    }
    const restoredBackgrounds =
      Array.isArray(launchSession.backgroundNames) && launchSession.backgroundNames.length
        ? launchSession.backgroundNames
        : [launchSession.background || TRANSPARENT_BACKGROUND_NAME];
    setBackgroundNames(restoredBackgrounds);
    setSelectedEffects(Array.isArray(launchSession.effectNames) ? launchSession.effectNames : []);
    setSelectedCharacters(Array.isArray(launchSession.selectedCharacters) ? launchSession.selectedCharacters : []);
    setHistoryPath(launchSession.historyPath || "");
    setInitSpritePath(launchSession.initSpritePath || "");
    setShowInitialSprite(launchSession.showInitialSprite ?? true);
    setUseCg(launchSession.useCg ?? false);
  }, [launchSession, sessionFetched, sessionRestored, templates]);

  useEffect(() => {
    if (!sessionRestored) {
      return;
    }
    setInitSpritePath((current) => compatibleInitialSpritePath({ characters, path: current, selectedCharacters }));
  }, [characters, selectedCharacters, sessionRestored]);

  const updateSelectedCharacters = (nextCharacters: string[]) => {
    setSelectedCharacters(nextCharacters);
    setInitSpritePath((current) =>
      compatibleInitialSpritePath({
        characters,
        path: current,
        preserveUnknown: false,
        selectedCharacters: nextCharacters,
      }),
    );
  };

  const buildSession = (): TemplateLaunchSession => ({
    background: backgroundName,
    backgroundNames: backgroundNames.length ? backgroundNames : [backgroundName],
    characterPromptMode: launchSession?.characterPromptMode,
    enableMobileAccess: launchSession?.enableMobileAccess ?? false,
    effectNames: selectedEffects,
    filenameStub: selectedTemplate?.name ?? "",
    historyPath: historyPath.trim(),
    initSpritePath: initSpritePath.trim(),
    showInitialSprite,
    maxDialogItems: launchSession?.maxDialogItems ?? 0,
    maxSpeechChars: launchSession?.maxSpeechChars ?? 0,
    mediaSelectionMode: selectedTemplate?.mediaSelectionMode ?? "indexed",
    primaryCharacters: launchSession?.primaryCharacters,
    roomId: launchSession?.roomId ?? "",
    scenario: selectedTemplate?.scenario ?? "",
    selectedCharacters,
    system: selectedTemplate?.system ?? "",
    templateFileDropdown: activeTemplateId,
    useCg,
    useChoice: launchSession?.useChoice ?? true,
    useCot: launchSession?.useCot ?? false,
    useEffect: launchSession?.useEffect ?? true,
    useNarration: launchSession?.useNarration ?? true,
    useStat: launchSession?.useStat ?? true,
    useTranslation: launchSession?.useTranslation ?? true,
    voiceLanguage: launchSession?.voiceLanguage || appConfig?.system_config.voice_language || "ja",
  });

  const handleRuntimeDependencyError = async (snapshot: ChatSnapshot) => {
    const dependencyError = snapshot.runtimeDependencyError;
    if (!dependencyError) {
      return false;
    }
    const shouldInstall = window.confirm(
      t("runtimeDeps.installConfirm", {
        module: dependencyError.moduleName,
        package: dependencyError.packageName,
      }),
    );
    if (!shouldInstall) {
      showToast({ kind: "error", message: snapshot.dialogText, title: t("launch.toast.failed") });
      return true;
    }
    try {
      const result = await installMissingRuntimeDependency({ moduleName: dependencyError.moduleName });
      showToast({
        kind: "success",
        message: result.message || t("runtimeDeps.installSucceeded"),
        title: t("runtimeDeps.installTitle"),
      });
    } catch (error) {
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : t("runtimeDeps.installFailed"),
        title: t("runtimeDeps.installFailed"),
      });
    }
    return true;
  };

  const launchMutation = useMutation({
    // The click passes the session in: this function can still belong to the render before the one on screen.
    mutationFn: async ({ payload, session }: { payload: ChatLaunchPayload; session: TemplateLaunchSession }) => {
      return runChatInitialization(async (options) => {
        const savedSession = await saveTemplateSession(session);
        queryClient.setQueryData([...templatesQueryKey, "session"], savedSession);
        const snapshot = await launchChat(synchronizeChatLaunchPayloadWithSession(payload, savedSession), options);
        const confirmedSession = synchronizeTemplateLaunchSessionWithSnapshot(savedSession, snapshot);
        if (confirmedSession !== savedSession) {
          queryClient.setQueryData([...templatesQueryKey, "session"], confirmedSession);
          setHistoryPath(confirmedSession.historyPath);
        }
        return snapshot;
      });
    },
    onError(error) {
      void refreshRuntimeStatus();
      showToast({
        kind: "error",
        message: error instanceof Error ? error.message : "",
        title: t("launch.toast.failed"),
      });
    },
    onSuccess(snapshot) {
      void updateRuntimeStatusFromSnapshot(snapshot);
      if (snapshot.runtimeDependencyError) {
        void handleRuntimeDependencyError(snapshot);
        return;
      }
      showToast({
        kind: "success",
        message: snapshot.statusMessage || snapshot.dialogText,
        title: t("launch.toast.started"),
      });
      if (snapshot.mobileAccess) {
        setMobileAccessInfo(snapshot.mobileAccess);
        return;
      }
      void showChatSurface({ navigate, snapshot });
    },
  });

  const ready = Boolean(activeTemplateId && backgroundName);
  const submitLaunch = (resetHistory: boolean) => {
    if (runtimeLaunchDisabled) {
      return;
    }
    if (!ready || !selectedTemplate) {
      showToast({ kind: "error", message: t("launch.emptyBody"), title: t("launch.toast.failed") });
      return;
    }
    const payload: ChatLaunchPayload = {
      backgroundName,
      backgroundNames,
      characters: selectedCharacters,
      effectNames: selectedEffects.length ? selectedEffects : undefined,
      historyPath: historyPath.trim(),
      initSpritePath: initSpritePath.trim(),
      showInitialSprite,
      mediaSelectionMode: selectedTemplate.mediaSelectionMode ?? "indexed",
      resetHistory,
      roomId: launchSession?.roomId ?? "",
      scenario: selectedTemplate.scenario ?? "",
      system: selectedTemplate.system ?? "",
      templateId: activeTemplateId,
      templateName: selectedTemplate.name,
      useCg,
    };
    launchMutation.mutate({ payload, session: buildSession() });
  };

  return (
    <div className="page launch-page">
      <header className="page__header">
        <div>
          <h1 className="page__title">{t("launch.title")}</h1>
        </div>
        <div className="page__actions">
          <AsyncButton
            disabled={runtimeLaunchDisabled || initializationPending}
            icon={<Play aria-hidden className="button__icon" />}
            loading={launchMutation.isPending}
            onClick={() => submitLaunch(false)}
            variant="primary"
          >
            {t("launch.start")}
          </AsyncButton>
          <Button
            disabled={runtimeLaunchDisabled || initializationPending}
            icon={<RotateCw aria-hidden className="button__icon" />}
            onClick={() => {
              if (launchMutation.isPending) {
                return;
              }
              if (!ready) {
                submitLaunch(false);
                return;
              }
              setQuickRestartOpen(true);
            }}
            variant="ghost"
          >
            {t("template.action.quickRestart")}
          </Button>
        </div>
      </header>

      {failedQuery ? (
        <QueryErrorState
          error={failedQuery.error}
          onRetry={() => void failedQuery.refetch()}
          retryLabel={t("common.retry")}
          title={t("common.operationFailed")}
        />
      ) : isLoadingLaunchData ? (
        <EmptyState title={t("template.loading")} />
      ) : !templates.length ? (
        <EmptyState title={t("launch.emptyTitle")} body={t("launch.emptyBody")} />
      ) : (
        <section className="section launch-page__panel">
          <div className="form-grid form-grid--two launch-page__grid">
            <label className="field-row">
              <span className="field-row__label">{t("launch.template")}</span>
              <span className="field-row__control">
                <Select
                  aria-label={t("launch.template")}
                  onChange={(event) => setTemplateId(event.target.value)}
                  value={activeTemplateId}
                >
                  {templates.map((template) => (
                    <option key={template.id} value={template.id}>
                      {template.name}
                    </option>
                  ))}
                </Select>
              </span>
            </label>
            <label className="field-row">
              <span className="field-row__label">{t("launch.background")}</span>
              <span className="field-row__control">
                <Select
                  aria-label={t("launch.background")}
                  multiple
                  onChange={(event) => toggleBackgroundName(event.currentTarget.value)}
                  value={backgroundNames}
                >
                  {backgroundOptions.map((name) => (
                    <option key={name} value={name}>
                      {name === TRANSPARENT_BACKGROUND_NAME ? t("template.transparentBackground") : name}
                    </option>
                  ))}
                </Select>
              </span>
            </label>
            <div className="field-row">
              <span className="field-row__label">
                <label className="field-row__label-text" htmlFor="launch-characters">
                  {t("launch.character")}
                </label>
                <FieldHelpTooltip id="launch-characters-help" text={t("launch.historyHelp")} />
              </span>
              <span className="field-row__control">
                <Select
                  aria-describedby="launch-characters-help"
                  id="launch-characters"
                  multiple
                  onChange={(event) =>
                    updateSelectedCharacters(Array.from(event.currentTarget.selectedOptions).map((item) => item.value))
                  }
                  value={selectedCharacters}
                >
                  {characters.map((character) => (
                    <option key={character.name} value={character.name}>
                      {character.name}
                    </option>
                  ))}
                </Select>
              </span>
            </div>
            {effects.length > 0 ? (
              <label className="field-row">
                <span className="field-row__label">{t("template.field.effectName")}</span>
                <span className="field-row__control">
                  <Select
                    multiple
                    onChange={(event) =>
                      setSelectedEffects(Array.from(event.currentTarget.selectedOptions).map((item) => item.value))
                    }
                    value={selectedEffects}
                  >
                    {effects.map((effect) => (
                      <option key={effect.name} value={effect.name}>
                        {effect.name}
                      </option>
                    ))}
                  </Select>
                </span>
              </label>
            ) : null}
            <div className="field-row">
              <span className="field-row__label">
                <label htmlFor="launch-initial-sprite">{t("template.field.initSprite")}</label>
                <Switch
                  aria-label={t("template.field.showInitialSprite")}
                  checked={showInitialSprite}
                  onChange={(event) => setShowInitialSprite(event.target.checked)}
                  title={t("template.field.showInitialSprite")}
                />
              </span>
              <span className="field-row__control">
                <FilePicker
                  acceptedExtensions={[".gif", ".jpeg", ".jpg", ".png", ".webp"]}
                  disabled={!showInitialSprite}
                  id="launch-initial-sprite"
                  onChange={(event) => setInitSpritePath(event.target.value)}
                  onPathChange={setInitSpritePath}
                  pickLabel={t("common.chooseFile")}
                  pickerTitle={t("template.field.initSprite")}
                  readOnly={false}
                  value={initSpritePath}
                />
              </span>
            </div>
            <label className="field-row">
              <span className="field-row__label">{t("launch.history")}</span>
              <span className="field-row__control">
                <FilePicker
                  acceptedExtensions={[".json"]}
                  onChange={(event) => setHistoryPath(event.target.value)}
                  onPathChange={setHistoryPath}
                  pickLabel={t("common.chooseFile")}
                  pickerTitle={t("launch.history")}
                  placeholder={t("launch.historyPlaceholder")}
                  readOnly={false}
                  value={historyPath}
                />
              </span>
            </label>
            <label className="field-row">
              <span className="field-row__label">{t("template.field.useCg")}</span>
              <span className="field-row__control">
                <input checked={useCg} onChange={(event) => setUseCg(event.target.checked)} type="checkbox" />
              </span>
            </label>
          </div>
        </section>
      )}
      <AlertDialog
        body={t("template.quickRestart.body")}
        cancelLabel={t("common.cancel")}
        closeLabel={t("common.close")}
        confirmLabel={t("template.action.quickRestart")}
        onCancel={() => setQuickRestartOpen(false)}
        onConfirm={() => {
          setQuickRestartOpen(false);
          submitLaunch(true);
        }}
        open={quickRestartOpen}
        title={t("template.quickRestart.title")}
      />
      <ChatInitializationDialog
        error={initializationError}
        onClose={closeInitialization}
        open={initializationOpen}
        pending={initializationPending}
        task={initializationTask}
      />
      <MobileAccessDialog
        info={mobileAccessInfo}
        onClose={() => setMobileAccessInfo(null)}
        onOpenLocalChat={() => {
          const info = mobileAccessInfo;
          setMobileAccessInfo(null);
          return showChatSurface({
            navigate,
            snapshot: info ? { runtimeMode: "react", wsUrl: info.websocketUrl } : null,
          });
        }}
      />
    </div>
  );
}
