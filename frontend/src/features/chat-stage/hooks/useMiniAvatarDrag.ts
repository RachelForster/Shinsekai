import {
  useCallback,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { startDesktopWindowDrag, type DesktopMiniDockSide } from "../../../shared/desktop/desktopApi";
import { MINI_AVATAR_DRAG_THRESHOLD_PX } from "../components/miniAvatarDisplay";

interface UseMiniAvatarDragOptions {
  canDropFiles: boolean;
  dockSide: DesktopMiniDockSide;
  onAvatarClick: () => void;
  onDesktopDragEnd?: () => void;
  onDropFiles?: (files: File[]) => void | Promise<void>;
  onFilesDropped: () => void;
  standaloneDesktopWindow: boolean;
}

export function useMiniAvatarDrag({
  canDropFiles,
  dockSide,
  onAvatarClick,
  onDesktopDragEnd,
  onDropFiles,
  onFilesDropped,
  standaloneDesktopWindow,
}: UseMiniAvatarDragOptions) {
  const [dragActive, setDragActive] = useState(false);
  const [webOffset, setWebOffset] = useState({ x: 0, y: 0 });
  const [webDockSide, setWebDockSide] = useState<DesktopMiniDockSide>("right");
  const dragSessionRef = useRef<{
    active: boolean;
    dragged: boolean;
    originX: number;
    originY: number;
    pointerId: number;
    startX: number;
    startY: number;
  } | null>(null);
  const suppressNextClickRef = useRef(false);

  const handleAvatarPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0) {
        return;
      }
      dragSessionRef.current = {
        active: true,
        dragged: false,
        originX: webOffset.x,
        originY: webOffset.y,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
      };
      if (!standaloneDesktopWindow && typeof event.currentTarget.setPointerCapture === "function") {
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Synthetic pointer events in unit tests may not have an active pointer id.
        }
      }
    },
    [standaloneDesktopWindow, webOffset.x, webOffset.y],
  );

  const handleAvatarPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      const session = dragSessionRef.current;
      if (!session || !session.active || session.pointerId !== event.pointerId) {
        return;
      }
      const dx = event.clientX - session.startX;
      const dy = event.clientY - session.startY;
      if (!session.dragged && Math.hypot(dx, dy) >= MINI_AVATAR_DRAG_THRESHOLD_PX) {
        session.dragged = true;
        suppressNextClickRef.current = true;
        if (standaloneDesktopWindow) {
          session.active = false;
          void startDesktopWindowDrag()
            .then(() => {
              onDesktopDragEnd?.();
            })
            .catch((error) => {
              console.error("Desktop mini avatar drag failed", error);
            });
          return;
        }
      }
      if (session.dragged && !standaloneDesktopWindow) {
        setWebOffset({ x: session.originX + dx, y: session.originY + dy });
        if (typeof window !== "undefined" && window.innerWidth > 0) {
          setWebDockSide(event.clientX / window.innerWidth >= 0.6 ? "right" : "left");
        }
      }
    },
    [onDesktopDragEnd, standaloneDesktopWindow],
  );

  const finishAvatarPointer = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) {
      return;
    }
    dragSessionRef.current = null;
  }, []);

  const handleAvatarClick = useCallback(() => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    onAvatarClick();
  }, [onAvatarClick]);

  const handleDragOver = useCallback(
    (event: DragEvent<HTMLElement>) => {
      if (!canDropFiles || !Array.from(event.dataTransfer.types).includes("Files")) {
        return;
      }
      event.preventDefault();
      setDragActive(true);
    },
    [canDropFiles],
  );

  const handleDragLeave = useCallback((event: DragEvent<HTMLElement>) => {
    if (event.currentTarget === event.target) {
      setDragActive(false);
    }
  }, []);

  const handleDrop = useCallback(
    (event: DragEvent<HTMLElement>) => {
      if (!canDropFiles) {
        return;
      }
      event.preventDefault();
      setDragActive(false);
      const files = Array.from(event.dataTransfer.files);
      if (files.length) {
        void onDropFiles?.(files);
        onFilesDropped();
      }
    },
    [canDropFiles, onDropFiles, onFilesDropped],
  );

  const anchorStyle: CSSProperties | undefined = standaloneDesktopWindow
    ? undefined
    : ({
        "--mini-web-offset-x": `${webOffset.x}px`,
        "--mini-web-offset-y": `${webOffset.y}px`,
      } as CSSProperties);

  return {
    anchorStyle,
    dragActive,
    effectiveDockSide: standaloneDesktopWindow ? dockSide : webDockSide,
    finishAvatarPointer,
    handleAvatarClick,
    handleAvatarPointerDown,
    handleAvatarPointerMove,
    handleDragLeave,
    handleDragOver,
    handleDrop,
  };
}
