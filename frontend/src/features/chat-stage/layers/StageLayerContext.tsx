import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type { StageLayerDefinition } from "./types";

interface StageLayerActionsContextValue {
  registerLayer: (token: symbol, definition: StageLayerDefinition) => void;
  unregisterLayer: (token: symbol) => void;
}

const EMPTY_EXTRA_LAYERS: StageLayerDefinition[] = [];

const StageLayerRegistryContext = createContext<StageLayerDefinition[] | null>(null);
const StageLayerActionsContext = createContext<StageLayerActionsContextValue | null>(null);

export interface StageLayerProviderProps {
  children: ReactNode;
  extraLayers?: StageLayerDefinition[];
}

export function StageLayerProvider({ children, extraLayers = EMPTY_EXTRA_LAYERS }: StageLayerProviderProps) {
  const [registered, setRegistered] = useState<Array<{ definition: StageLayerDefinition; token: symbol }>>([]);

  const registerLayer = useRef((token: symbol, definition: StageLayerDefinition) => {
    setRegistered((current) => {
      const existingIndex = current.findIndex((entry) => entry.token === token);
      if (existingIndex === -1) {
        return [...current, { definition, token }];
      }
      if (current[existingIndex].definition === definition) {
        return current;
      }
      const next = [...current];
      next[existingIndex] = { definition, token };
      return next;
    });
  }).current;

  const unregisterLayer = useRef((token: symbol) => {
    setRegistered((current) =>
      current.some((entry) => entry.token === token) ? current.filter((entry) => entry.token !== token) : current,
    );
  }).current;

  const actionsValue = useMemo<StageLayerActionsContextValue>(
    () => ({
      registerLayer,
      unregisterLayer,
    }),
    [registerLayer, unregisterLayer],
  );

  const combinedLayers = useMemo(
    () => [...extraLayers, ...registered.map((entry) => entry.definition)],
    [extraLayers, registered],
  );

  return (
    <StageLayerActionsContext.Provider value={actionsValue}>
      <StageLayerRegistryContext.Provider value={combinedLayers}>{children}</StageLayerRegistryContext.Provider>
    </StageLayerActionsContext.Provider>
  );
}

export function useRegisteredStageLayers(): StageLayerDefinition[] {
  return useContext(StageLayerRegistryContext) ?? EMPTY_EXTRA_LAYERS;
}

export function useRegisterStageLayer(definition: StageLayerDefinition | null | undefined) {
  const actions = useContext(StageLayerActionsContext);
  const tokenRef = useRef<symbol | null>(null);
  if (!tokenRef.current) {
    tokenRef.current = Symbol("stage-layer");
  }

  useEffect(() => {
    if (!actions) {
      return;
    }
    const token = tokenRef.current!;
    if (!definition) {
      actions.unregisterLayer(token);
      return;
    }
    actions.registerLayer(token, definition);
    return () => {
      actions.unregisterLayer(token);
    };
  }, [actions, definition]);
}
