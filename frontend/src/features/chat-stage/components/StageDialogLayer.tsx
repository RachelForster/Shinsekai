import { createElement, useEffect, useRef, type CSSProperties, type MouseEvent, type ReactNode } from "react";

import { Portrait } from "../../../shared/components/Portrait";
import type { PlayerPortrait, PluginActionRunContext } from "../../../shared/platform/types";
import { PluginSlot, type PluginPageTarget } from "../../../shared/plugin/PluginSlot";
import { ThemeFrame } from "../../../shared/ui";
import { layerClassName } from "../chatStageUtils";
import { SolidUiResizeGrips } from "./SolidUiResizeGrips";
import type { DialogHtmlNode, DialogHtmlStyleProperty } from "../dialogTypewriter";

const DIALOG_RESIZE_CORNERS = ["nw", "ne"] as const;

function closestDialogInteractiveElement(target: EventTarget | null) {
  if (!(target instanceof Element)) {
    return null;
  }
  return target.closest("a, button, input, textarea, select, summary, [role='button'], [role='link']");
}

const dialogStylePropMap: Record<DialogHtmlStyleProperty, keyof CSSProperties> = {
  color: "color",
  "font-style": "fontStyle",
  "font-weight": "fontWeight",
  "letter-spacing": "letterSpacing",
  "line-height": "lineHeight",
  "text-decoration": "textDecoration",
};

function dialogNodeStyle(style?: Partial<Record<DialogHtmlStyleProperty, string>>) {
  if (!style) {
    return undefined;
  }
  const out: CSSProperties = {};
  Object.entries(style).forEach(([key, value]) => {
    const prop = dialogStylePropMap[key as DialogHtmlStyleProperty];
    if (prop && value) {
      (out as Record<string, string>)[prop] = value;
    }
  });
  return Object.keys(out).length ? out : undefined;
}

function renderDialogHtmlNode(node: DialogHtmlNode, key: string): ReactNode {
  if (node.kind === "text") {
    return node.text;
  }

  const props: {
    className?: string;
    href?: string;
    key: string;
    rel?: string;
    style?: CSSProperties;
    target?: string;
  } = { key };
  if (node.attrs?.className) {
    props.className = node.attrs.className;
  }
  if (node.attrs?.style) {
    props.style = dialogNodeStyle(node.attrs.style);
  }
  if (node.tag === "a" && node.attrs?.href) {
    props.href = node.attrs.href;
    props.rel = node.attrs.rel;
    props.target = node.attrs.target;
  }
  if (node.tag === "br") {
    return createElement("br", props);
  }
  return createElement(
    node.tag,
    props,
    node.children.map((child, index) => renderDialogHtmlNode(child, `${key}-${index}`)),
  );
}

function renderDialogHtmlNodes(nodes: DialogHtmlNode[]) {
  return nodes.map((node, index) => renderDialogHtmlNode(node, `dialog-html-${index}`));
}

export function DialogLayer({
  readOnly = false,
  playerPortrait,
  speakerPortrait,
  canAdvance,
  characterName,
  hidden,
  htmlNodes,
  onAdvance,
  onOpenPluginPage,
  onSkip,
  pluginContext,
  text,
  textDirection = "ltr",
  toolbar,
  typing,
}: {
  readOnly?: boolean;
  playerPortrait?: PlayerPortrait | null;
  /** The speaker's face; shown only when the theme turns on `dialog.speakerPortrait`. */
  speakerPortrait?: PlayerPortrait | null;
  canAdvance: boolean;
  characterName?: string;
  hidden: boolean;
  htmlNodes?: DialogHtmlNode[];
  onAdvance?: () => void;
  onOpenPluginPage?: (target: PluginPageTarget) => void;
  onSkip?: () => void;
  pluginContext?: PluginActionRunContext;
  text: string;
  textDirection?: "ltr" | "rtl";
  toolbar?: ReactNode;
  typing: boolean;
}) {
  const handleDialogClick = (event: MouseEvent<HTMLElement>) => {
    if (closestDialogInteractiveElement(event.target)) {
      return;
    }
    if (typing) {
      onSkip?.();
      return;
    }
    if (canAdvance) {
      onAdvance?.();
    }
  };
  const renderedDirection = textDirection === "rtl" ? "ltr" : textDirection;
  const themedSpeakerPortrait = playerPortrait?.url ? null : speakerPortrait?.url ? speakerPortrait : null;

  const bodyRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    // Keep the newest content in view: follow the typewriter reveal and the
    // growing batched-input preview by pinning the dialogue box to the bottom.
    const body = bodyRef.current;
    if (body) {
      body.scrollTop = body.scrollHeight;
    }
  }, [htmlNodes, text]);

  return (
    <div
      className="dialog-layer-shell"
      data-player-portrait={playerPortrait?.url ? "true" : undefined}
      data-speaker-portrait={themedSpeakerPortrait ? "true" : undefined}
      hidden={hidden}
    >
      <section
        aria-hidden={hidden}
        aria-live="polite"
        className={layerClassName("dialog-layer", hidden)}
        data-chat-stage-hitbox="true"
        data-has-toolbar={toolbar ? "true" : "false"}
        data-typing={typing ? "true" : "false"}
        onClick={handleDialogClick}
      >
        <ThemeFrame prefix="chat-dialog" />
        <SolidUiResizeGrips corners={DIALOG_RESIZE_CORNERS} />
        {playerPortrait?.url ? (
          <div className="dialog-layer__player-portrait">
            <Portrait
              path={playerPortrait.url}
              crop={playerPortrait.crop}
              name={playerPortrait.characterName}
              active={!hidden}
            />
          </div>
        ) : null}
        {themedSpeakerPortrait ? (
          // A decorative copy of the speaker's sprite: the sprite and the name line already identify them.
          <div aria-hidden className="dialog-layer__speaker-portrait" key={themedSpeakerPortrait.characterName}>
            <Portrait
              path={themedSpeakerPortrait.url}
              crop={themedSpeakerPortrait.crop}
              name={themedSpeakerPortrait.characterName}
              alt=""
              shape="fill"
              active={!hidden}
            />
          </div>
        ) : null}
        {characterName ? (
          <p className="dialog-layer__name">
            <ThemeFrame prefix="chat-name" />
            <span className="dialog-layer__name-content">{characterName}</span>
          </p>
        ) : null}
        {htmlNodes !== undefined ? (
          <div className="dialog-layer__body" ref={bodyRef}>
            <div className="dialog-layer__text" data-text-direction={textDirection} dir={renderedDirection}>
              <div className="dialog-layer__html">{renderDialogHtmlNodes(htmlNodes)}</div>
              {canAdvance && !typing ? <span aria-hidden className="dialog-layer__ctc" /> : null}
            </div>
          </div>
        ) : (
          <div className="dialog-layer__body" ref={bodyRef}>
            <div className="dialog-layer__text" data-text-direction={textDirection} dir={renderedDirection}>
              {text}
              {canAdvance && !typing ? <span aria-hidden className="dialog-layer__ctc" /> : null}
            </div>
          </div>
        )}
        {!readOnly && <PluginSlot context={pluginContext} onOpenPluginPage={onOpenPluginPage} slot="chat-output" />}
        {toolbar ? <div className="dialog-layer__toolbar">{toolbar}</div> : null}
      </section>
    </div>
  );
}
