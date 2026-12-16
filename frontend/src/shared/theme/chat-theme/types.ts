import type { ChatStageStyle } from "../chatChromeTheme";

export type { ChatStageStyle } from "../chatChromeTheme";

/** 当前 manifest schema 版本。后端校验与前端解析都以此为准。 */
export const CHAT_THEME_SCHEMA = 1 as const;

/** 默认内置 chat_ui 主题。 */
export const DEFAULT_CHAT_THEME_ID = "windborne-adventure";

/** 打字机默认速率（字/秒），与原生 TypingLabel 体感对齐。 */
export const DEFAULT_TYPEWRITER_CPS = 40;

export type ChatThemeAssetKind = "image" | "font" | "audio";

export interface ChatThemeAssetEntry {
  path: string;
  url: string;
  kind: ChatThemeAssetKind;
  size: number;
}

export interface ChatThemeExportResult {
  path: string;
  downloadUrl: string;
}

/** 一组可视化声明（颜色 / 背景图 / 边框 / 圆角 / 阴影 / 内边距），对应一块 UI 的 --chat-<block>-* 变量。 */
export interface VisualBlock {
  background?: string;
  /** 背景图，主题目录内相对路径（沙箱）。 */
  backgroundImage?: string;
  borderColor?: string;
  borderRadius?: string;
  color?: string;
  /** 像素值；解析时 clamp。 */
  padding?: number;
  boxShadow?: string;
}

/** 九宫格素材切片值：单值应用于四边；四值依次为上、右、下、左。 */
export type NineSlice = number | [top: number, right: number, bottom: number, left: number];

/** 只用于具有独立边框层的低密度 UI 外壳；列表行、按钮状态等 VisualBlock 不接受这些字段。 */
export interface FrameVisualBlock extends VisualBlock {
  /** backgroundImage 的九宫格切片值，支持单值或 [上, 右, 下, 左]，每项 clamp 1–200。 */
  backgroundSlice?: NineSlice;
  /** SVG/位图九宫格边框，主题目录内相对路径（沙箱）。 */
  frameImage?: string;
  /** frameImage 的九宫格切片值，支持单值或 [上, 右, 下, 左]；也作为 backgroundSlice 的兼容回退。 */
  frameSlice?: NineSlice;
  /** 屏幕上的九宫格边缘带宽（px），决定角块显示尺寸与素材缩放，clamp 0–96；省略时回退到对应图片的切片值。 */
  frameWidthPx?: number;
  /** 九宫格向容器外绘制的距离（px），不参与布局，clamp 0–96，默认 0。 */
  frameOutsetPx?: number;
}

/** 自定义字体声明，运行时注入为 @font-face。src 为主题目录内相对路径。 */
export interface ChatThemeFontFace {
  family: string;
  src: string;
  weight?: string;
  style?: string;
}

/** Nine-grid dock position of an element on the stage. */
export type ChatThemeAnchor =
  | "top-left"
  | "top"
  | "top-right"
  | "left"
  | "center"
  | "right"
  | "bottom-left"
  | "bottom"
  | "bottom-right";

/** Where an element sits. Offsets are px from its docked position, clamp -600–600. */
export interface ElementLayout {
  /**
   * Docks the element to one of nine positions. Honoured by `topTools`, and by `status` for `top-left` and
   * `top-right`; other elements keep their dock.
   */
  anchor?: ChatThemeAnchor;
  offsetX?: number;
  offsetY?: number;
}

/** How an element arrives: from its edge (default), by fading in place, or at once. */
export interface ElementMotion {
  enter?: "edge" | "fade" | "none";
  /** Clamp 0–800. */
  durationMs?: number;
  /** How far it travels, px, clamp 0–64. */
  distancePx?: number;
}

/** Fields every element block accepts on top of its own. */
export interface ElementPlacement {
  /** Named `dock` because `input.layout` and `toolbar.placement` already mean something else. */
  dock?: ElementLayout;
  motion?: ElementMotion;
}

export type ChatThemeElementBlock = "dialog" | "name" | "options" | "input" | "toolbar" | "topTools" | "status";

/** The stage's size tiers (see stageTier.ts), plus the phone layout. */
export type ChatThemeTierKey = "roomy" | "standard" | "compact" | "tiny" | "phone";

/** 主题可填写的全部 token —— 即"统一设计规范"。 */
export interface ChatThemeTokens {
  /**
   * Per-tier overrides: the blocks written under a tier are laid over the theme's own while the stage
   * is that size, field by field. A tier cannot contain `tiers`, `fonts` or `typewriter`.
   */
  tiers?: Partial<Record<ChatThemeTierKey, Omit<ChatThemeTokens, "tiers" | "fonts" | "typewriter">>>;
  global?: {
    themeColor?: string;
    /**
     * Base colour of every stage surface the theme does not style on its own (status pills, stat and
     * token panels, menus). Opaque; the stage adds its own transparency. Default is a warm near-black.
     */
    surfaceColor?: string;
    fontFamily?: string;
    /** 舞台底部与顶部可读性暗角透明度（0–1）。 */
    scrimOpacity?: number;
  };
  fonts?: ChatThemeFontFace[];
  dialog?: FrameVisualBlock &
    ElementPlacement & {
      /** Pictures laid over the dialog, under its text (theme asset paths). Animated SVG keeps moving. */
      overlayImage?: string;
      overlayImage2?: string;
      /** Opacity of those pictures, clamp 0–1, default 1. */
      overlayOpacity?: number;
      /** Picture for the click-to-continue cursor, replacing the triangle. */
      ctcImage?: string;
      /** Show the speaking character's face (cut from their sprite) at the dialog's lower left. */
      speakerPortrait?: boolean;
      /** 对话区 chrome；none = 字幕模式，无背景框、无边框、无滚动限制。 */
      chrome?: "panel" | "none";
      /** 毛玻璃背景模糊度（px），clamp 0–32。 */
      backdropBlurPx?: number;
      /** 顶部光泽开关；none = 关闭顶光。 */
      sheen?: "default" | "none";
      /** 点击继续箭头（CTC）颜色。 */
      ctcColor?: string;
      /** 对话框宽度占比（vw），clamp 30–100。 */
      widthPct?: number;
      /** In the dock, paint the dialog, name and input backgrounds edge to edge; the text column keeps its width. */
      bleed?: boolean;
      /** 固定对话区高度（px），clamp 96–260。 */
      heightPx?: number;
      /** 正文左右内边距（px），不影响上下内边距。 */
      paddingInlinePx?: number;
      /** 名牌装饰中心线到输入框顶部的目标距离（svh）；不填写则使用基础布局。 */
      nameInputGapVh?: number;
      /** 垂直偏移（px），clamp -240–240。 */
      offsetY?: number;
      /** 正文对齐方式。 */
      textAlign?: "left" | "center" | "right" | "justify";
      /** 正文行高，clamp 1.2–2.4。 */
      lineHeight?: number;
      /** 正文字距（em），clamp -0.02–0.15。 */
      letterSpacingEm?: number;
      textShadow?: string;
      textSizePx?: number;
      textWeight?: number;
    };
  options?: FrameVisualBlock &
    ElementPlacement & {
      active?: VisualBlock;
      gap?: number;
      hover?: VisualBlock;
      icon?: "none" | "chat";
      maxWidthVw?: number;
      minHeightVh?: number;
      minWidthVw?: number;
      placement?: "center" | "right";
      minHeightPx?: number;
      nameClearanceVh?: number;
      textShadow?: string;
      textSizeVh?: number;
      textSizePx?: number;
      textWeight?: number;
      widthPx?: number;
      widthMode?: "fixed" | "content";
    };
  input?: FrameVisualBlock &
    ElementPlacement & {
      /** A 1px line along the top edge of the input bar: any CSS background, usually a gradient. */
      topLine?: string;
      /** 输入栏距舞台底边的留白（px），clamp 0–96。 */
      bottomInsetPx?: number;
      /** 麦克风按钮图标，主题目录内相对路径。 */
      microphoneImage?: string;
      fieldBackground?: string;
      fieldBorderRadius?: string;
      /**
       * "line": the field is a bare underline; "soft": a borderless capsule; "script": the field is the
       * dialogue's last line, the player's own, with a 【name】 before it in the dialogue's type and the
       * extra buttons shown only on hover or focus. Either way its buttons are bare icons, so the input
       * reads as one more row of the dialogue band.
       */
      fieldStyle?: "box" | "line" | "soft" | "script";
      /** Colour of that underline. */
      lineColor?: string;
      layout?: "default" | "pill";
      maxWidthPx?: number;
      sendPlacement?: "outside" | "inside";
    };
  toolbar?: FrameVisualBlock &
    ElementPlacement & {
      placement?: "dialog-top" | "input" | "input-top";
      reveal?: "always" | "hover";
      /** In the dock, the buttons become a centred row of large icon-and-text captions under the input field. */
      captions?: boolean;
      /** Where the caption row sits: centred (default) or against the right edge. */
      captionAlign?: "center" | "end";
      /** Caption text size in px, clamp 11–20; icons follow it. Default 16. */
      captionSizePx?: number;
      /** Colour of the glow around the captions; the theme colour mixed with blue by default. */
      captionGlow?: string;
    };
  send?: VisualBlock;
  name?: FrameVisualBlock &
    ElementPlacement & {
      align?: "left" | "center";
      /** `brackets`: the name is a 【】 line inside the dialog, just above the text, with no plate. */
      decoration?: "none" | "accent" | "arrow-fade" | "line-dots" | "brackets";
      sheen?: "default" | "none";
      fontFamily?: string;
      hideWhenStartOption?: boolean;
      overlapPx?: number;
      textShadow?: string;
      textSizePx?: number;
      textWeight?: number;
    };
  /** 打字机：每秒字数 + 可选打字音效（主题目录内相对路径）。 */
  typewriter?: { cps?: number; sound?: string };
  /** Every window the stage opens: popovers, dialogs, phone pages, the usage panel, task and stat cards. */
  panel?: VisualBlock & {
    /** Headings, checked switches, sliders and active rows. */
    accentColor?: string;
    /** The title bar, and the text on it. */
    headerBackground?: string;
    headerColor?: string;
    titleFontFamily?: string;
    /** Rows, buttons and fields inside a panel. */
    controlBackground?: string;
    controlRadius?: string;
  };
  /** Top-right connection pill: transport label, connection state and its buttons. */
  topTools?: VisualBlock &
    ElementPlacement & {
      /** Colour of the transport label (for example "realtime"). */
      labelColor?: string;
      buttonBackground?: string;
      buttonColor?: string;
      /** Frosted-glass blur in px, clamp 0–32. */
      backdropBlurPx?: number;
    };
  /** Status pills: reply, voice / audio, media and tool progress, plus notices and errors. */
  status?: VisualBlock &
    ElementPlacement & {
      /** Accent for reply progress and any kind without its own colour. */
      accentColor?: string;
      voiceColor?: string;
      mediaColor?: string;
      toolColor?: string;
      systemColor?: string;
      errorColor?: string;
      /** Flowing light on in-progress pills and a sweep on notices. Off unless the theme asks. */
      flow?: boolean;
      /** The runtime state line: neutral labels ("plain", default) or the character's own voice. */
      wording?: "plain" | "character";
      /** Text size in px, clamp 11–20. */
      textSizePx?: number;
      /** The status pills and the connection pill become ribbons: square on the left, an arrow on the right. */
      ribbon?: boolean;
      /** A small picture at the left end of each ribbon (theme asset path). */
      ribbonEmblem?: string;
      /** A VOICE bar that shows how far the playing voice has got, above the toolbar's right end. */
      voiceMeter?: boolean;
    };
}

/** 完整主题清单（theme.json）。 */
export interface ChatThemeManifest {
  schema: typeof CHAT_THEME_SCHEMA;
  id: string;
  /** i18n 名称：{ zh_CN, en, ja, ... } */
  name: Record<string, string>;
  author?: string;
  version?: string;
  description?: Record<string, string>;
  /** The line the theme preview shows in the dialog, per language; the built-in sample otherwise. */
  previewText?: Record<string, string>;
  /** 缩略图，主题目录内相对路径。 */
  preview?: string;
  tokens: ChatThemeTokens;
}

/** 主题列表项（不含完整 tokens），用于主题选择器。 */
export interface ChatThemeSummary {
  id: string;
  name: Record<string, string>;
  author?: string;
  version?: string;
  /** 已解析为可直接 <img src> 的 URL（通常 /api/media?path=...）。 */
  previewUrl?: string;
  source: "builtin" | "user";
}

export interface SaveChatThemeInput {
  baseId: string;
  manifest: ChatThemeManifest;
}

export type ChatThemeAiMode = "refine" | "fresh";

export interface GenerateChatThemeInput {
  prompt: string;
  mode: ChatThemeAiMode;
  currentManifest?: ChatThemeManifest;
}

export interface GenerateChatThemeResult {
  manifest: ChatThemeManifest;
  summary: string;
  warnings?: string[];
}

/** resolveChatTheme 的产物：可直接喂给 style / <style> / 打字机的中间结构。 */
export interface ResolvedChatTheme {
  /** 写入 chat stage 根元素 style 的 --chat-* 变量集合。 */
  style: ChatStageStyle;
  /** 注入 <style> 的 @font-face 文本（无字体时为空串）。 */
  fontFaces: string;
  /** 前端打字机参数。 */
  typewriter: { cps: number; soundUrl?: string };
  /** For each tier the theme overrides: only the variables that differ from `style`. */
  tierStyles?: Partial<Record<ChatThemeTierKey, ChatStageStyle>>;
  /** Control artwork must load successfully before replacing fallback icons. */
  controlArtwork?: ChatThemeControlArtwork;
  /** The control artwork in force at each tier the theme overrides (its own, or the base's). */
  tierControlArtwork?: Partial<Record<ChatThemeTierKey, ChatThemeControlArtwork>>;
}

/** Pictures that replace the send button and microphone icons, as loadable URLs. */
export interface ChatThemeControlArtwork {
  send?: string;
  microphone?: string;
}
