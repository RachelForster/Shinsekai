import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";

import type { SpriteTransitionPresentation } from "../../shared/assets/spriteTransition";
import type { VisualMediaElement } from "../../shared/ui/VisualMedia";
import {
  boundsFromFramePresentation,
  FULL_HORIZONTAL_BOUNDS,
  getCachedHorizontalBounds,
  isHorizontalTrimmed,
  measureElementHorizontalBounds,
  probeCrossOriginHorizontalBounds,
  unionHorizontalBounds,
  type HorizontalBounds,
} from "./spriteHorizontalBounds";

export function useHorizontalTrim({
  dimensions,
  enabled,
  getActiveSources,
  onDimensionsChange,
}: {
  dimensions: MutableRefObject<Map<string, [number, number]>>;
  enabled: boolean;
  getActiveSources: () => string[];
  onDimensionsChange: (width: number, height: number) => void;
}) {
  const boundsBySource = useRef(new Map<string, HorizontalBounds>());
  const probing = useRef(new Set<string>());
  const mounted = useRef(true);
  const [, setRevision] = useState(0);
  const getActiveSourcesRef = useRef(getActiveSources);
  getActiveSourcesRef.current = getActiveSources;
  const onDimensionsChangeRef = useRef(onDimensionsChange);
  onDimensionsChangeRef.current = onDimensionsChange;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const resolveBounds = useCallback(
    (src: string): HorizontalBounds => {
      if (!enabled) return FULL_HORIZONTAL_BOUNDS;
      return boundsBySource.current.get(src) ?? getCachedHorizontalBounds(src) ?? FULL_HORIZONTAL_BOUNDS;
    },
    [enabled],
  );

  const syncDimensions = useCallback(() => {
    const sizes = getActiveSourcesRef.current().flatMap((source) => {
      const size = dimensions.current.get(source);
      if (!size) return [];
      const bounds = resolveBounds(source);
      return [[size[0] * (bounds.right - bounds.left), size[1]] as [number, number]];
    });
    const widest = sizes.reduce<[number, number] | undefined>(
      (best, next) => (!best || next[0] / next[1] > best[0] / best[1] ? next : best),
      undefined,
    );
    if (widest) onDimensionsChangeRef.current(widest[0], widest[1]);
  }, [dimensions, resolveBounds]);

  useEffect(() => {
    syncDimensions();
  }, [syncDimensions]);

  const measureSource = useCallback(
    (src: string, element: VisualMediaElement) => {
      if (!enabled || boundsBySource.current.has(src)) return;
      const result = measureElementHorizontalBounds(src, element);
      if (result.tainted) {
        if (!probing.current.has(src)) {
          probing.current.add(src);
          void probeCrossOriginHorizontalBounds(src).then((probed) => {
            probing.current.delete(src);
            if (!mounted.current) return;
            boundsBySource.current.set(src, probed);
            if (isHorizontalTrimmed(probed)) syncDimensions();
            setRevision((rev) => rev + 1);
          });
        }
        return;
      }
      boundsBySource.current.set(src, result.bounds);
      if (isHorizontalTrimmed(result.bounds)) {
        syncDimensions();
        setRevision((rev) => rev + 1);
      }
    },
    [enabled, syncDimensions],
  );

  const seedPresentation = useCallback(
    (fromSrc: string, clipUrl: string, toSrc: string, presentation: SpriteTransitionPresentation) => {
      if (!enabled) return;
      const fromBounds = boundsFromFramePresentation(presentation.from.bounds);
      const toBounds = boundsFromFramePresentation(presentation.to.bounds);
      const clipBounds = unionHorizontalBounds(
        boundsFromFramePresentation(presentation.first.bounds),
        boundsFromFramePresentation(presentation.last.bounds),
      );
      if (fromBounds && !boundsBySource.current.has(fromSrc)) boundsBySource.current.set(fromSrc, fromBounds);
      if (toBounds && !boundsBySource.current.has(toSrc)) boundsBySource.current.set(toSrc, toBounds);
      if (!boundsBySource.current.has(clipUrl)) boundsBySource.current.set(clipUrl, clipBounds);
    },
    [enabled],
  );

  const pruneRetained = useCallback((retained: ReadonlySet<string>) => {
    for (const src of boundsBySource.current.keys()) if (!retained.has(src)) boundsBySource.current.delete(src);
    for (const src of probing.current) if (!retained.has(src)) probing.current.delete(src);
  }, []);

  return {
    measureSource,
    pruneRetained,
    resolveBounds,
    seedPresentation,
    syncDimensions,
  };
}
