import type { CSSProperties } from "react";

import { useOptionalI18n } from "../i18n";
import "./SkeletonLoader.css";

export type SkeletonBlockShape = "rect" | "text" | "pill" | "circle";

export interface SkeletonBlockProps {
  className?: string;
  height?: number | string;
  shape?: SkeletonBlockShape;
  style?: CSSProperties;
  width?: number | string;
}

function toCssSize(value: number | string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  return typeof value === "number" ? `${value}px` : value;
}

export function SkeletonBlock({ className = "", height, shape = "rect", style, width }: SkeletonBlockProps) {
  const blockStyle: CSSProperties = {
    ...(width !== undefined ? { width: toCssSize(width) } : {}),
    ...(height !== undefined ? { height: toCssSize(height) } : {}),
    ...style,
  };

  return (
    <span
      aria-hidden="true"
      className={["skeleton-block", `skeleton-block--${shape}`, className].filter(Boolean).join(" ")}
      style={Object.keys(blockStyle).length ? blockStyle : undefined}
    />
  );
}

export type SkeletonLoaderVariant = "page" | "section" | "overlay";
export type SkeletonLoaderTone = "default" | "stage";

export interface SkeletonLoaderProps {
  className?: string;
  label?: string;
  minHeight?: number | string;
  style?: CSSProperties;
  tone?: SkeletonLoaderTone;
  variant?: SkeletonLoaderVariant;
}

function SkeletonPageLayout() {
  return (
    <div aria-hidden="true" className="skeleton-loader__body skeleton-loader__body--page">
      <div className="skeleton-loader__header">
        <div className="skeleton-loader__header-copy">
          <SkeletonBlock height={20} shape="text" width="38%" />
          <SkeletonBlock height={12} shape="text" width="58%" />
        </div>
        <SkeletonBlock height={32} shape="pill" width={96} />
      </div>

      <div className="skeleton-loader__grid">
        <div className="skeleton-loader__card">
          <SkeletonBlock height={14} shape="text" width="46%" />
          <SkeletonBlock height={11} shape="text" width="88%" />
          <SkeletonBlock height={11} shape="text" width="66%" />
        </div>
        <div className="skeleton-loader__card">
          <SkeletonBlock height={14} shape="text" width="42%" />
          <SkeletonBlock height={11} shape="text" width="84%" />
          <SkeletonBlock height={11} shape="text" width="60%" />
        </div>
      </div>

      <div className="skeleton-loader__card skeleton-loader__panel">
        <SkeletonBlock height={16} shape="text" width="32%" />
        <SkeletonBlock height={12} shape="text" width="96%" />
        <SkeletonBlock height={12} shape="text" width="90%" />
        <SkeletonBlock height={12} shape="text" width="74%" />
        <div className="skeleton-loader__footer-pills">
          <SkeletonBlock height={32} shape="pill" width={88} />
          <SkeletonBlock height={32} shape="pill" width={108} />
        </div>
      </div>
    </div>
  );
}

function SkeletonSectionLayout() {
  return (
    <div aria-hidden="true" className="skeleton-loader__body skeleton-loader__body--section">
      <div className="skeleton-loader__section-header">
        <SkeletonBlock height={14} shape="text" width="42%" />
        <SkeletonBlock height={18} shape="pill" width={64} />
      </div>
      <SkeletonBlock height={11} shape="text" width="92%" />
      <SkeletonBlock height={11} shape="text" width="68%" />
      <div className="skeleton-loader__footer-pills">
        <SkeletonBlock height={24} shape="pill" width={72} />
        <SkeletonBlock height={24} shape="pill" width={84} />
      </div>
    </div>
  );
}

function SkeletonOverlayLayout() {
  return (
    <div aria-hidden="true" className="skeleton-loader__body skeleton-loader__body--overlay">
      <div className="skeleton-loader__overlay-header">
        <SkeletonBlock height={22} shape="circle" width={22} />
        <SkeletonBlock height={14} shape="text" width="48%" />
      </div>
      <SkeletonBlock className="skeleton-loader__overlay-canvas" shape="rect" width="100%" />
      <div className="skeleton-loader__overlay-lines">
        <SkeletonBlock height={11} shape="text" width="82%" />
        <SkeletonBlock height={11} shape="text" width="56%" />
      </div>
    </div>
  );
}

export function SkeletonLoader({
  className = "",
  label,
  minHeight,
  style,
  tone = "default",
  variant = "page",
}: SkeletonLoaderProps) {
  const { t } = useOptionalI18n();
  const resolvedLabel = label || t("common.loading");
  const rootStyle: CSSProperties = {
    ...(minHeight !== undefined ? { minHeight: toCssSize(minHeight) } : {}),
    ...style,
  };

  return (
    <div
      aria-busy="true"
      aria-label={resolvedLabel}
      aria-live="polite"
      className={["skeleton-loader", `skeleton-loader--${variant}`, `skeleton-loader--tone-${tone}`, className]
        .filter(Boolean)
        .join(" ")}
      data-skeleton-loader={variant}
      data-skeleton-tone={tone}
      role="status"
      style={Object.keys(rootStyle).length ? rootStyle : undefined}
    >
      <span className="visually-hidden">{resolvedLabel}</span>
      {variant === "section" ? (
        <SkeletonSectionLayout />
      ) : variant === "overlay" ? (
        <SkeletonOverlayLayout />
      ) : (
        <SkeletonPageLayout />
      )}
    </div>
  );
}
