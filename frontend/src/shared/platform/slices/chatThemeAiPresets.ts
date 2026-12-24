import type { ChatThemeTokens } from "../../theme/chatTheme";

export type AiPresetId = "hoshina" | "cyber" | "sakura" | "fantasy" | "cinema" | "forest";

export interface AiThemePresetPalette {
  id: AiPresetId;
  slug: string;
  nameKey:
    | "plat.preview.themeAi.hoshinaName"
    | "plat.preview.themeAi.cyberName"
    | "plat.preview.themeAi.sakuraName"
    | "plat.preview.themeAi.fantasyName"
    | "plat.preview.themeAi.cinemaName"
    | "plat.preview.themeAi.forestName";
  summaryKey:
    | "plat.preview.themeAi.hoshinaSummary"
    | "plat.preview.themeAi.cyberSummary"
    | "plat.preview.themeAi.sakuraSummary"
    | "plat.preview.themeAi.fantasySummary"
    | "plat.preview.themeAi.cinemaSummary"
    | "plat.preview.themeAi.forestSummary";
  tokens: ChatThemeTokens;
}

export const AI_PRESET_PATTERNS: ReadonlyArray<{ id: AiPresetId; pattern: RegExp }> = [
  {
    id: "hoshina",
    pattern:
      /\u661f\u5948|\u661f\u6d77|\u89c2\u6d4b\u53f0|\u89b3\u6e2c\u53f0|\u661f\u7a7a|\bhoshina\b|\bobservatory\b|\bstarlight\b|\bstarry\b/i,
  },
  {
    id: "cyber",
    pattern:
      /\u8d5b\u535a|\u9713\u8679|\u7ec8\u7aef|\u30b5\u30a4\u30d0\u30fc|\u30cd\u30aa\u30f3|\bcyber|\bneon\b|\bterminal\b|\bscifi\b/i,
  },
  {
    id: "sakura",
    pattern: /\u6a31|\u548c\u98ce|\u8bd7|\u7eb8|\u7eef|\u7c89|\u685c|\bsakura\b|\bblossom\b|\bwashi\b|\bpink\b/i,
  },
  {
    id: "fantasy",
    pattern:
      /\u7f8a\u76ae|\u5178\u7c4d|\u5947\u5e7b|\u5192\u9669|\u91d1|\u7f8a\u76ae\u7d19|\bparchment\b|\bfantasy\b|\bmedieval\b|\bgold\b/i,
  },
  {
    id: "cinema",
    pattern:
      /\u7535\u5f71|\u65e0\u6846|\u6781\u7b80|\u5b57\u5e55|\u6620\u753b|\bcinema\b|\bsubtitle\b|\bminimal\b|\bframeless\b/i,
  },
  {
    id: "forest",
    pattern: /\u68ee|\u6797|\u7eff|\u7fe1\u7fe0|\u68ee\u6797|\bforest\b|\bemerald\b|\bmoss\b|\bgreen\b/i,
  },
];

export const AI_THEME_PRESETS: Readonly<Record<AiPresetId, AiThemePresetPalette>> = {
  hoshina: {
    id: "hoshina",
    nameKey: "plat.preview.themeAi.hoshinaName",
    slug: "ai-hoshina-observatory",
    summaryKey: "plat.preview.themeAi.hoshinaSummary",
    tokens: {
      dialog: {
        backdropBlurPx: 18,
        background: "linear-gradient(145deg, rgba(16, 17, 38, 0.9), rgba(33, 21, 46, 0.86))",
        borderColor: "rgba(244, 114, 182, 0.45)",
        borderRadius: "14px",
        boxShadow: "0 20px 46px rgba(8, 7, 22, 0.56), inset 0 1px 0 rgba(255, 255, 255, 0.14)",
        chrome: "panel",
        color: "#fdf4fb",
        ctcColor: "#f472b6",
        letterSpacingEm: 0.015,
        lineHeight: 1.9,
        sheen: "default",
        textAlign: "left",
      },
      global: { scrimOpacity: 0.72, themeColor: "#f472b6" },
      input: {
        background: "rgba(18, 17, 36, 0.92)",
        borderColor: "rgba(244, 114, 182, 0.48)",
        borderRadius: "999px",
        color: "#fdf4fb",
        layout: "pill",
        maxWidthPx: 720,
      },
      name: {
        align: "left",
        background: "linear-gradient(90deg, rgba(244, 114, 182, 0.92), rgba(168, 85, 247, 0.88))",
        borderColor: "rgba(255, 224, 242, 0.52)",
        borderRadius: "999px",
        color: "#ffffff",
        decoration: "line-dots",
        sheen: "default",
      },
      options: {
        active: {
          background: "linear-gradient(90deg, rgba(244, 114, 182, 0.9), rgba(168, 85, 247, 0.86))",
          borderColor: "#fbcfe8",
          color: "#ffffff",
        },
        background: "rgba(22, 20, 44, 0.9)",
        borderColor: "rgba(244, 114, 182, 0.44)",
        borderRadius: "12px",
        color: "#fce7f3",
        hover: {
          background: "rgba(49, 31, 68, 0.95)",
          borderColor: "#f472b6",
          color: "#ffffff",
        },
      },
      send: {
        background: "rgba(244, 114, 182, 0.22)",
        borderColor: "rgba(244, 114, 182, 0.72)",
        borderRadius: "999px",
        color: "#fbcfe8",
      },
      toolbar: {
        background: "rgba(16, 15, 34, 0.88)",
        borderColor: "rgba(244, 114, 182, 0.36)",
        borderRadius: "999px",
        color: "#fbcfe8",
        placement: "input-top",
        reveal: "always",
      },
    },
  },
  cyber: {
    id: "cyber",
    nameKey: "plat.preview.themeAi.cyberName",
    slug: "ai-cyber-terminal",
    summaryKey: "plat.preview.themeAi.cyberSummary",
    tokens: {
      dialog: {
        backdropBlurPx: 14,
        background: "linear-gradient(135deg, rgba(3, 10, 24, 0.94), rgba(22, 4, 34, 0.9))",
        borderColor: "rgba(0, 245, 255, 0.62)",
        borderRadius: "4px",
        boxShadow: "0 0 24px rgba(0, 245, 255, 0.22), 0 18px 44px rgba(0, 0, 0, 0.6)",
        chrome: "panel",
        color: "#e9fbff",
        ctcColor: "#00f5ff",
        lineHeight: 1.82,
        sheen: "default",
        textAlign: "left",
      },
      global: { scrimOpacity: 0.82, themeColor: "#00f5ff" },
      input: {
        background: "rgba(4, 12, 26, 0.94)",
        borderColor: "rgba(0, 245, 255, 0.68)",
        borderRadius: "999px",
        color: "#e9fbff",
        layout: "pill",
      },
      name: {
        align: "left",
        background: "linear-gradient(90deg, rgba(255, 45, 163, 0.9), rgba(0, 180, 216, 0.9))",
        borderColor: "rgba(0, 245, 255, 0.72)",
        borderRadius: "4px",
        color: "#ffffff",
        decoration: "arrow-fade",
      },
      options: {
        active: { background: "#00f5ff", borderColor: "#ffffff", color: "#030a18" },
        background: "rgba(4, 13, 30, 0.92)",
        borderColor: "rgba(0, 245, 255, 0.66)",
        borderRadius: "999px",
        color: "#e9fbff",
        hover: { background: "rgba(255, 45, 163, 0.86)", borderColor: "#ff9bd3", color: "#ffffff" },
      },
      send: { background: "rgba(255, 45, 163, 0.2)", borderColor: "#ff2da3", borderRadius: "50%", color: "#ff74c6" },
      toolbar: {
        background: "rgba(4, 10, 24, 0.9)",
        borderColor: "rgba(0, 245, 255, 0.5)",
        borderRadius: "999px",
        color: "#a9fbff",
        placement: "input-top",
        reveal: "always",
      },
    },
  },
  sakura: {
    id: "sakura",
    nameKey: "plat.preview.themeAi.sakuraName",
    slug: "ai-sakura-letter",
    summaryKey: "plat.preview.themeAi.sakuraSummary",
    tokens: {
      dialog: {
        backdropBlurPx: 16,
        background: "linear-gradient(155deg, rgba(44, 18, 28, 0.88), rgba(26, 13, 21, 0.9))",
        borderColor: "rgba(251, 182, 206, 0.48)",
        borderRadius: "16px",
        boxShadow: "0 18px 42px rgba(20, 6, 12, 0.48)",
        chrome: "panel",
        color: "#fff5f7",
        ctcColor: "#f9a8d4",
        lineHeight: 2.05,
        textAlign: "left",
      },
      global: { scrimOpacity: 0.62, themeColor: "#d4788e" },
      input: {
        background: "rgba(38, 17, 26, 0.9)",
        borderColor: "rgba(251, 182, 206, 0.46)",
        borderRadius: "14px",
        color: "#fff5f7",
        layout: "default",
      },
      name: {
        align: "left",
        background: "rgba(182, 75, 109, 0.9)",
        borderColor: "rgba(253, 224, 234, 0.5)",
        borderRadius: "999px",
        color: "#fff7fa",
        decoration: "accent",
      },
      options: {
        active: { background: "#d4788e", borderColor: "#ffe4ec", color: "#ffffff" },
        background: "rgba(46, 20, 31, 0.88)",
        borderColor: "rgba(244, 169, 190, 0.46)",
        borderRadius: "12px",
        color: "#ffeef3",
        hover: { background: "rgba(182, 75, 109, 0.88)", borderColor: "#fecdd3", color: "#ffffff" },
      },
      send: { background: "#d4788e", borderColor: "#f9a8d4", borderRadius: "10px", color: "#ffffff" },
      toolbar: {
        background: "rgba(40, 18, 27, 0.86)",
        borderColor: "rgba(251, 182, 206, 0.36)",
        borderRadius: "999px",
        color: "#fce7f3",
      },
    },
  },
  fantasy: {
    id: "fantasy",
    nameKey: "plat.preview.themeAi.fantasyName",
    slug: "ai-parchment-chronicle",
    summaryKey: "plat.preview.themeAi.fantasySummary",
    tokens: {
      dialog: {
        backdropBlurPx: 8,
        background: "linear-gradient(160deg, rgba(35, 25, 17, 0.93), rgba(20, 14, 10, 0.95))",
        borderColor: "rgba(243, 207, 87, 0.56)",
        borderRadius: "10px",
        boxShadow: "0 20px 44px rgba(0, 0, 0, 0.62)",
        chrome: "panel",
        color: "#fef5df",
        ctcColor: "#f3cf57",
        lineHeight: 1.9,
        textAlign: "left",
      },
      global: {
        fontFamily: 'Georgia, "Noto Serif SC", "Songti SC", serif',
        scrimOpacity: 0.78,
        themeColor: "#f3cf57",
      },
      input: {
        background: "rgba(28, 20, 14, 0.94)",
        borderColor: "rgba(243, 207, 87, 0.5)",
        borderRadius: "10px",
        color: "#fef5df",
        layout: "default",
      },
      name: {
        align: "left",
        background: "linear-gradient(90deg, rgba(164, 118, 34, 0.94), rgba(92, 63, 20, 0.94))",
        borderColor: "rgba(243, 207, 87, 0.72)",
        borderRadius: "6px",
        color: "#fff8e7",
        decoration: "accent",
      },
      options: {
        active: { background: "#d99b26", borderColor: "#fef08a", color: "#1c1208" },
        background: "rgba(33, 24, 16, 0.92)",
        borderColor: "rgba(243, 207, 87, 0.48)",
        borderRadius: "8px",
        color: "#fef3c7",
        hover: { background: "rgba(146, 102, 26, 0.9)", borderColor: "#fde047", color: "#ffffff" },
      },
      send: { background: "#b7791f", borderColor: "#f3cf57", borderRadius: "8px", color: "#fffbeb" },
      toolbar: {
        background: "rgba(28, 20, 14, 0.9)",
        borderColor: "rgba(243, 207, 87, 0.42)",
        borderRadius: "8px",
        color: "#fde68a",
      },
    },
  },
  cinema: {
    id: "cinema",
    nameKey: "plat.preview.themeAi.cinemaName",
    slug: "ai-minimal-cinema",
    summaryKey: "plat.preview.themeAi.cinemaSummary",
    tokens: {
      dialog: {
        backdropBlurPx: 0,
        background: "linear-gradient(180deg, rgba(6, 9, 16, 0.08), rgba(6, 9, 16, 0.86))",
        borderColor: "transparent",
        borderRadius: "0px",
        boxShadow: "none",
        chrome: "none",
        color: "#f8fafc",
        ctcColor: "#8eb9e8",
        lineHeight: 1.85,
        sheen: "none",
        textAlign: "center",
      },
      global: { scrimOpacity: 0.9, themeColor: "#8eb9e8" },
      input: {
        background: "rgba(12, 17, 29, 0.82)",
        borderColor: "rgba(142, 185, 232, 0.36)",
        borderRadius: "999px",
        color: "#f8fafc",
        layout: "pill",
      },
      name: {
        align: "center",
        background: "rgba(15, 23, 42, 0.72)",
        borderColor: "rgba(142, 185, 232, 0.4)",
        borderRadius: "999px",
        color: "#dbeafe",
        decoration: "none",
        sheen: "none",
      },
      options: {
        active: { background: "#8eb9e8", borderColor: "#eff6ff", color: "#0f172a" },
        background: "rgba(15, 23, 42, 0.84)",
        borderColor: "rgba(142, 185, 232, 0.36)",
        borderRadius: "999px",
        color: "#f1f5f9",
        hover: { background: "rgba(56, 189, 248, 0.3)", borderColor: "#bae6fd", color: "#ffffff" },
      },
      send: {
        background: "rgba(142, 185, 232, 0.22)",
        borderColor: "#8eb9e8",
        borderRadius: "999px",
        color: "#dbeafe",
      },
      toolbar: {
        background: "rgba(12, 17, 29, 0.78)",
        borderColor: "rgba(142, 185, 232, 0.28)",
        borderRadius: "999px",
        color: "#cbd5e1",
        placement: "input-top",
        reveal: "hover",
      },
    },
  },
  forest: {
    id: "forest",
    nameKey: "plat.preview.themeAi.forestName",
    slug: "ai-emerald-mist",
    summaryKey: "plat.preview.themeAi.forestSummary",
    tokens: {
      dialog: {
        backdropBlurPx: 14,
        background: "linear-gradient(150deg, rgba(12, 31, 26, 0.9), rgba(8, 22, 19, 0.92))",
        borderColor: "rgba(52, 211, 153, 0.45)",
        borderRadius: "14px",
        chrome: "panel",
        color: "#ecfdf5",
        ctcColor: "#34d399",
        lineHeight: 1.9,
        textAlign: "left",
      },
      global: { scrimOpacity: 0.72, themeColor: "#34d399" },
      input: {
        background: "rgba(10, 26, 22, 0.92)",
        borderColor: "rgba(52, 211, 153, 0.45)",
        borderRadius: "999px",
        color: "#ecfdf5",
        layout: "pill",
      },
      name: {
        align: "left",
        background: "rgba(16, 125, 92, 0.92)",
        borderColor: "rgba(167, 243, 208, 0.48)",
        borderRadius: "999px",
        color: "#ffffff",
        decoration: "accent",
      },
      options: {
        active: { background: "#10b981", borderColor: "#d1fae5", color: "#052e22" },
        background: "rgba(13, 34, 28, 0.9)",
        borderColor: "rgba(52, 211, 153, 0.42)",
        borderRadius: "12px",
        color: "#d1fae5",
        hover: { background: "rgba(16, 125, 92, 0.92)", borderColor: "#6ee7b7", color: "#ffffff" },
      },
      send: { background: "rgba(52, 211, 153, 0.24)", borderColor: "#34d399", borderRadius: "999px", color: "#a7f3d0" },
      toolbar: {
        background: "rgba(10, 26, 22, 0.88)",
        borderColor: "rgba(52, 211, 153, 0.34)",
        borderRadius: "999px",
        color: "#a7f3d0",
      },
    },
  },
};
