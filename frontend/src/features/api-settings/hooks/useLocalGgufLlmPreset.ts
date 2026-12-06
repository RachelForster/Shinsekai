import { useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { LOCAL_GGUF_PRESET, type LlmQuickPreset } from "../../../entities/config/llmQuickPresets";
import { getPerceptionStatus, startPerceptionLocalServer } from "../../../entities/perception/repository";
import { LLM_PROVIDER_LOCAL_GGUF } from "../../../shared/constants";
import { useI18n } from "../../../shared/i18n";
import { formatPlatformError } from "../../../shared/platform/errors";
import { GGUF_PERCEPTION_MODEL } from "../../../shared/platform/perceptionModel";
import { isDesktopOnlyFeaturesHidden } from "../../../shared/platform/runtimeTarget";
import { useToast } from "../../../shared/ui";

export const LOCAL_GGUF_PRESET_STATUS_QUERY_KEY = ["perception", "localGgufPresetStatus"] as const;

export interface LocalGgufLlmPresetState {
  active: boolean;
  enable: () => void;
  loading: boolean;
  modelReady: boolean;
  running: boolean;
  starting: boolean;
  visible: boolean;
}

export function useLocalGgufLlmPreset({
  activeProvider,
  onApplyPreset,
}: {
  activeProvider: string;
  onApplyPreset?: (preset: LlmQuickPreset) => void;
}): LocalGgufLlmPresetState {
  const { t } = useI18n();
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const visible = !isDesktopOnlyFeaturesHidden();

  const statusQuery = useQuery({
    enabled: visible && Boolean(onApplyPreset),
    queryFn: async () => {
      try {
        return await getPerceptionStatus({ model: GGUF_PERCEPTION_MODEL });
      } catch {
        return null;
      }
    },
    queryKey: LOCAL_GGUF_PRESET_STATUS_QUERY_KEY,
    retry: false,
    staleTime: 60_000,
  });

  const setup = statusQuery.data?.setup;
  const localServer = statusQuery.data?.localServer;

  const modelReady = Boolean(setup?.modelCached && setup.status !== "missing_dependency" && setup.status !== "error");
  const running = Boolean(localServer?.running);
  const active = activeProvider.trim().toLowerCase() === LLM_PROVIDER_LOCAL_GGUF;

  const startMutation = useMutation({
    mutationFn: async () => {
      if (!running) {
        await startPerceptionLocalServer({
          baseUrl: LOCAL_GGUF_PRESET.baseUrl,
          model: LOCAL_GGUF_PRESET.model,
        });
      }
    },
    onError(error) {
      showToast({
        kind: "error",
        message: formatPlatformError(error, t),
        title: t("api.llm.localGguf.startErrorTitle"),
      });
    },
    onSuccess() {
      onApplyPreset?.(LOCAL_GGUF_PRESET);
      void queryClient.invalidateQueries({ queryKey: LOCAL_GGUF_PRESET_STATUS_QUERY_KEY });
      showToast({
        kind: "success",
        message: t("api.llm.localGguf.appliedToast"),
        title: t("api.llm.localGguf.title"),
      });
    },
  });

  const enable = useCallback(() => {
    if (!visible || !onApplyPreset || startMutation.isPending) {
      return;
    }
    startMutation.mutate();
  }, [onApplyPreset, startMutation, visible]);

  return {
    active,
    enable,
    loading: statusQuery.isLoading,
    modelReady,
    running,
    starting: Boolean(localServer?.starting) || startMutation.isPending,
    visible,
  };
}
