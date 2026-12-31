import type { CSSProperties } from "react";
import { icons } from "virtual:material-symbols";

export interface IconProps {
  /** Material Symbols ligature name, e.g. "thumb_up". */
  name: string;
  /** Use the filled variant of the glyph. */
  filled?: boolean;
  size?: number | string;
  className?: string;
  style?: CSSProperties;
}

/**
 * SVG icon rendered from the glyph outline extracted at build time.
 * Only icons named in source are compiled into the bundle.
 */
export function Icon({ name, filled = false, size, className, style }: IconProps) {
  const icon = icons[name];
  if (!icon) {
    if (import.meta.env.DEV) console.warn(`[material-symbols] Icon "${name}" was not extracted at build time.`);
    return null;
  }
  const dimensions = size === undefined ? style : { width: size, height: size, ...style };
  return (
    <svg
      className={className ? `ms-icon ${className}` : "ms-icon"}
      viewBox={icon.viewBox}
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      style={dimensions}
    >
      <path d={filled ? icon.filled : icon.outlined} />
    </svg>
  );
}
