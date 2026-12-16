import { useEffect, useMemo, useState } from "react";
import type {
  ChatStageStyle,
  ChatThemeControlArtwork,
  ChatThemeTierKey,
  ResolvedChatTheme,
} from "../../../shared/theme/chatTheme";

const CONTROLS = ["send", "microphone"] as const;

/** Every artwork URL the theme can show: the base pictures first, then any a tier brings. */
function artworkUrls(theme: ResolvedChatTheme): string[] {
  const urls = new Set<string>();
  for (const artwork of [theme.controlArtwork, ...Object.values(theme.tierControlArtwork ?? {})]) {
    for (const key of CONTROLS) {
      const url = artwork?.[key];
      if (url) urls.add(url);
    }
  }
  return [...urls];
}

function fallbackOpacity(artwork: ChatThemeControlArtwork | undefined, loaded: ReadonlySet<string>): ChatStageStyle {
  return {
    "--chat-send-icon-opacity": artwork?.send && loaded.has(artwork.send) ? "0" : "1",
    "--chat-input-microphone-icon-opacity": artwork?.microphone && loaded.has(artwork.microphone) ? "0" : "1",
  };
}

/**
 * Keep SVG controls visible until the artwork in force has loaded: the base style follows the
 * theme's own pictures, and each tier's style the pictures in force at that tier.
 */
export function useControlArtwork(theme: ResolvedChatTheme): ResolvedChatTheme {
  const [loaded, setLoaded] = useState<{ theme: ResolvedChatTheme; urls: ReadonlySet<string> }>();

  useEffect(() => {
    let active = true;
    const images: HTMLImageElement[] = [];
    for (const url of artworkUrls(theme)) {
      const image = new Image();
      images.push(image);
      image.onload = () => {
        if (active && image.naturalWidth > 0) {
          setLoaded((previous) => ({
            theme,
            urls: new Set([...(previous?.theme === theme ? previous.urls : []), url]),
          }));
        }
      };
      image.src = url;
    }
    return () => {
      active = false;
      for (const image of images) image.onload = null;
    };
  }, [theme]);

  return useMemo(() => {
    const urls: ReadonlySet<string> = loaded?.theme === theme ? loaded.urls : new Set();
    let tierStyles = theme.tierStyles;
    if (tierStyles) {
      const next: NonNullable<ResolvedChatTheme["tierStyles"]> = {};
      for (const [tier, tierStyle] of Object.entries(tierStyles) as [ChatThemeTierKey, ChatStageStyle][]) {
        next[tier] = { ...tierStyle, ...fallbackOpacity(theme.tierControlArtwork?.[tier], urls) };
      }
      tierStyles = next;
    }
    return {
      ...theme,
      style: { ...theme.style, ...fallbackOpacity(theme.controlArtwork, urls) },
      tierStyles,
    };
  }, [loaded, theme]);
}
