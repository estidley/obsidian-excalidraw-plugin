/**
 * Study tools (Ethan fork): pure helpers for the straight-line highlighter drag.
 * Kept free of Obsidian/Excalidraw imports so they can be unit tested with node.
 */

export type Point = [number, number];

export const DEFAULT_HIGHLIGHTER_OPACITY = 40;
export const DEFAULT_HIGHLIGHTER_LINE_WIDTH = 20;
/** Drags shorter than this (scene units) are treated as taps and discarded. */
export const MIN_HIGHLIGHT_LENGTH = 4;
/** Snap tolerance in degrees when snapping is enabled (Shift key). */
export const SNAP_DEGREES = 8;

/** Opacity of the live preview while dragging: about half of the final opacity. */
export function previewOpacity(finalOpacity: number): number {
  const f = Number.isFinite(finalOpacity) ? finalOpacity : DEFAULT_HIGHLIGHTER_OPACITY;
  return Math.max(5, Math.min(100, Math.round(f / 2)));
}

export function clampOpacity(value: unknown, fallback = DEFAULT_HIGHLIGHTER_OPACITY): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 100
    ? value
    : fallback;
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

/**
 * Returns the end point for the highlight line.
 * Free angle by default. With snap (Shift), nearly horizontal or vertical drags
 * snap to exactly horizontal or vertical; other angles stay free.
 */
export function resolveEndPoint(start: Point, current: Point, snap: boolean): Point {
  if (!snap) {
    return [current[0], current[1]];
  }
  const dx = current[0] - start[0];
  const dy = current[1] - start[1];
  if (dx === 0 && dy === 0) {
    return [current[0], current[1]];
  }
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  const abs = Math.abs(angle);
  const tol = SNAP_DEGREES;
  if (abs <= tol || abs >= 180 - tol) {
    return [current[0], start[1]];
  }
  if (Math.abs(abs - 90) <= tol) {
    return [start[0], current[1]];
  }
  return [current[0], current[1]];
}

/** Whether the drag is long enough to become a saved highlight. */
export function shouldCommit(start: Point, end: Point): boolean {
  return distance(start, end) >= MIN_HIGHLIGHT_LENGTH;
}

/**
 * Relative points for a line element whose origin is the start point.
 */
export function linePoints(start: Point, end: Point): Point[] {
  return [
    [0, 0],
    [end[0] - start[0], end[1] - start[1]],
  ];
}

export function lineBox(start: Point, end: Point): { width: number; height: number } {
  return {
    width: Math.abs(end[0] - start[0]),
    height: Math.abs(end[1] - start[1]),
  };
}
