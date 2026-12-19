import {
  AppState,
  ExcalidrawImperativeAPI,
} from "@zsviczian/excalidraw/types/excalidraw/types";
import clsx from "clsx";
import { Modal, Setting } from "obsidian";
import * as React from "react";
import { CaptureUpdateAction } from "src/constants/constants";
import { penIcon } from "src/constants/actionIcons";
import { PENS } from "src/utils/pens";
import { PenStyle } from "src/types/penTypes";
import type ExcalidrawView from "src/view/ExcalidrawView";
import ExcalidrawPlugin from "../../../core/main";
import { resetStrokeOptions, setPen } from "./ObsidianMenu";
import { StudyHighlighterLine } from "./StudyHighlighterLine";
import {
  DEFAULT_HIGHLIGHTER_LINE_WIDTH,
  clampOpacity,
} from "./studyHighlighterLineGeometry";

/**
 * Study tools for Ethan (Android tablet + stylus):
 * locked drawing mode, locked highlighter mode, quick switch to text,
 * and 5-color customizable swatches for the pen and the highlighter.
 * All controls reuse Excalidraw's own ToolIcon and color-picker classes.
 */

export type StudyMode = "draw" | "highlighter" | "text" | null;
export type SwatchKind = "pen" | "highlighter";

export const DEFAULT_STUDY_PEN_SWATCHES = [
  "#1e1e1e",
  "#e03131",
  "#2f9e44",
  "#1971c2",
  "#f08c00",
];
export const DEFAULT_STUDY_HIGHLIGHTER_SWATCHES = [
  "#ffec99",
  "#ffc078",
  "#d0bfff",
  "#a5d8ff",
  "#b2f2bb",
];
export const DEFAULT_STUDY_HIGHLIGHTER_OPACITY = 40;

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const LONG_PRESS_MS = 600;

export function normalizeSwatches(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) {
    return [...fallback];
  }
  const out = value
    .filter((c): c is string => typeof c === "string" && HEX.test(c.trim()))
    .map((c) => c.trim().toLowerCase())
    .slice(0, 5);
  return out.length > 0 ? out : [...fallback];
}

function expand(hex: string): string {
  if (hex.length === 4) {
    return "#" + hex[1] + hex[1] + hex[2] + hex[2] + hex[3] + hex[3];
  }
  return hex;
}

class SwatchEditModal extends Modal {
  private value: string;

  constructor(
    plugin: ExcalidrawPlugin,
    private kind: SwatchKind,
    initial: string,
    private onSave: (color: string) => void,
  ) {
    super(plugin.app);
    this.value = initial;
  }

  onOpen() {
    this.titleEl.setText(
      this.kind === "pen" ? "Change pen color" : "Change highlighter color",
    );
    const ce = this.contentEl;
    new Setting(ce).setName("Color").addColorPicker((cp) =>
      cp.setValue(expand(this.value)).onChange((v) => {
        this.value = v;
      }),
    );
    new Setting(ce)
      .addButton((b) =>
        b
          .setButtonText("Save")
          .setCta()
          .onClick(() => {
            if (HEX.test(this.value)) {
              this.onSave(this.value.toLowerCase());
            }
            this.close();
          }),
      )
      .addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()));
  }

  onClose() {
    this.contentEl.empty();
  }
}

const TextIcon = (
  <svg
    aria-hidden="true"
    focusable="false"
    role="img"
    viewBox="0 0 24 24"
    fill="none"
    stroke="var(--icon-fill-color)"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M4 7V4h16v3" />
    <path d="M9 20h6" />
    <path d="M12 4v16" />
  </svg>
);

export class StudyTools {
  private mode: StudyMode = null;
  private penColor: string | null = null;
  private hiColor: string | null = null;
  private lockBefore: boolean | null = null;
  private opacityBefore: number | null = null;
  private pressTimer: number | null = null;
  private longPressed = false;
  private lineTool: StudyHighlighterLine | null = null;

  constructor(
    private plugin: ExcalidrawPlugin,
    private view: ExcalidrawView,
    private requestRender: () => void,
  ) {
    this.lineTool = new StudyHighlighterLine(view, {
      isHighlighterActive: () => this.isHighlighterActive(),
      highlighterColor: () => this.currentHighlighterColor(),
      highlighterOpacity: () => this.highlighterOpacity(),
      lineWidth: () => this.lineWidth(),
    });
    this.lineTool.attach();
  }

  private isHighlighterActive(): boolean {
    const api = this.api();
    if (!api || this.mode !== "highlighter") return false;
    return api.getAppState().activeTool.type === "freedraw";
  }

  private currentHighlighterColor(): string {
    const api = this.api();
    const c = api?.getAppState().currentItemStrokeColor;
    return this.hiColor ?? c ?? this.highlighterSwatches()[0];
  }

  private lineWidth(): number {
    const w = this.plugin.settings.studyHighlighterLineWidth;
    return typeof w === "number" && w > 0 && w <= 100 ? w : DEFAULT_HIGHLIGHTER_LINE_WIDTH;
  }

  private api(): ExcalidrawImperativeAPI | null {
    return this.view?.excalidrawAPI ?? null;
  }

  public penSwatches(): string[] {
    return normalizeSwatches(
      this.plugin.settings.studyPenSwatches,
      DEFAULT_STUDY_PEN_SWATCHES,
    );
  }

  public highlighterSwatches(): string[] {
    return normalizeSwatches(
      this.plugin.settings.studyHighlighterSwatches,
      DEFAULT_STUDY_HIGHLIGHTER_SWATCHES,
    );
  }

  private highlighterOpacity(): number {
    return clampOpacity(
      this.plugin.settings.studyHighlighterOpacity,
      DEFAULT_STUDY_HIGHLIGHTER_OPACITY,
    );
  }

  private rememberLock(st: AppState) {
    if (this.lockBefore === null) {
      this.lockBefore = Boolean(st.activeTool.locked);
    }
  }

  private restoreOpacity(api: ExcalidrawImperativeAPI) {
    if (this.opacityBefore !== null) {
      api.updateScene({
        appState: { currentItemOpacity: this.opacityBefore },
        captureUpdate: CaptureUpdateAction.NEVER,
      });
      this.opacityBefore = null;
    }
  }

  private applyPen(api: ExcalidrawImperativeAPI, color: string) {
    const base: PenStyle = { ...PENS.default, strokeColor: color };
    setPen(base, api);
    api.updateScene({
      appState: { currentStrokeOptions: null },
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  }

  private applyHighlighter(api: ExcalidrawImperativeAPI, color: string) {
    const pen: PenStyle = {
      ...PENS.highlighter,
      strokeColor: color,
      backgroundColor: color,
      penOptions: { ...PENS.highlighter.penOptions },
    };
    setPen(pen, api);
    const st = api.getAppState();
    if (this.opacityBefore === null) {
      this.opacityBefore = st.currentItemOpacity ?? 100;
    }
    api.updateScene({
      appState: { currentItemOpacity: this.highlighterOpacity() },
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  }

  private exitStudy(api: ExcalidrawImperativeAPI) {
    this.restoreOpacity(api);
    const st = api.getAppState();
    if (st.resetCustomPen || st.currentStrokeOptions) {
      resetStrokeOptions(st.resetCustomPen ?? null, api, true);
    }
    const locked = this.lockBefore ?? false;
    this.lockBefore = null;
    this.mode = null;
    api.setActiveTool({ type: "selection", locked });
  }

  public toggleDraw() {
    const api = this.api();
    if (!api) return;
    const st = api.getAppState();
    if (this.mode === "draw" && st.activeTool.type === "freedraw") {
      this.exitStudy(api);
      this.requestRender();
      return;
    }
    this.rememberLock(st);
    this.restoreOpacity(api);
    const swatches = this.penSwatches();
    const color = this.penColor ?? swatches[0];
    this.penColor = color;
    this.mode = "draw";
    this.applyPen(api, color);
    api.setActiveTool({ type: "freedraw", locked: true });
    this.requestRender();
  }

  public toggleHighlighter() {
    const api = this.api();
    if (!api) return;
    const st = api.getAppState();
    if (this.mode === "highlighter" && st.activeTool.type === "freedraw") {
      this.exitStudy(api);
      this.requestRender();
      return;
    }
    this.rememberLock(st);
    const swatches = this.highlighterSwatches();
    const color = this.hiColor ?? swatches[0];
    this.hiColor = color;
    this.mode = "highlighter";
    this.applyHighlighter(api, color);
    api.setActiveTool({ type: "freedraw", locked: true });
    this.requestRender();
  }

  public toggleText() {
    const api = this.api();
    if (!api) return;
    const st = api.getAppState();
    if (this.mode === "text" && st.activeTool.type === "text") {
      this.exitStudy(api);
      this.requestRender();
      return;
    }
    this.rememberLock(st);
    this.restoreOpacity(api);
    if (st.resetCustomPen || st.currentStrokeOptions) {
      resetStrokeOptions(st.resetCustomPen ?? null, api, true);
    }
    this.mode = "text";
    // Keep the tool locked so several labels can be typed in a row.
    api.setActiveTool({ type: "text", locked: true });
    this.requestRender();
  }

  public pickColor(kind: SwatchKind, color: string) {
    const api = this.api();
    if (!api) return;
    if (kind === "pen") {
      this.penColor = color;
      this.mode = "draw";
      this.restoreOpacity(api);
      this.applyPen(api, color);
    } else {
      this.hiColor = color;
      this.mode = "highlighter";
      this.applyHighlighter(api, color);
    }
    api.setActiveTool({ type: "freedraw", locked: true });
    this.requestRender();
  }

  private async saveSwatch(kind: SwatchKind, index: number, color: string) {
    const list =
      kind === "pen" ? this.penSwatches() : this.highlighterSwatches();
    if (index < 0 || index >= list.length) return;
    list[index] = color;
    if (kind === "pen") {
      this.plugin.settings.studyPenSwatches = list;
    } else {
      this.plugin.settings.studyHighlighterSwatches = list;
    }
    await this.plugin.saveSettings();
    this.pickColor(kind, color);
  }

  private clearPress() {
    if (this.pressTimer !== null) {
      this.view.ownerWindow.clearTimeout(this.pressTimer);
      this.pressTimer = null;
    }
  }

  private renderSwatches(kind: SwatchKind, isMobile: boolean) {
    const list =
      kind === "pen" ? this.penSwatches() : this.highlighterSwatches();
    const current = kind === "pen" ? this.penColor : this.hiColor;
    return list.map((color, index) => (
      <label
        key={kind + "-" + index}
        className={clsx("ToolIcon", "ToolIcon_size_medium", "study-swatch-cell", {
          "is-mobile": isMobile,
        })}
        role="button"
        tabIndex={0}
        aria-label={(kind === "pen" ? "Pen" : "Highlighter") + " color " + color}
        title={color + " (long-press to change)"}
        onPointerDown={() => {
          this.longPressed = false;
          this.clearPress();
          this.pressTimer = this.view.ownerWindow.setTimeout(() => {
            this.pressTimer = null;
            this.longPressed = true;
            new SwatchEditModal(this.plugin, kind, color, (c) => {
              void this.saveSwatch(kind, index, c);
            }).open();
          }, LONG_PRESS_MS);
        }}
        onPointerUp={() => this.clearPress()}
        onPointerLeave={() => this.clearPress()}
        onPointerCancel={() => this.clearPress()}
        onContextMenu={(e) => e.preventDefault()}
        onClick={() => {
          if (this.longPressed) {
            this.longPressed = false;
            return;
          }
          this.pickColor(kind, color);
        }}
      >
        <div
          className={clsx("color-picker__button", "has-outline", {
            active: current?.toLowerCase() === color.toLowerCase(),
          })}
          style={{ ["--swatch-color" as string]: color }}
        >
          <div className="color-picker__button-outline"></div>
        </div>
      </label>
    ));
  }

  public render(isMobile: boolean, appState: AppState) {
    const tool = appState.activeTool.type;
    const isFreedraw = tool === "freedraw";
    const highlighterActive =
      isFreedraw &&
      this.mode === "highlighter" &&
      Boolean(appState.currentStrokeOptions?.highlighter ?? true);
    const drawActive =
      isFreedraw && this.mode === "draw" && !highlighterActive;
    const textActive = tool === "text" && this.mode === "text";
    const actionClass = clsx("ToolIcon", "ToolIcon_size_medium", {
      "is-mobile": isMobile,
    });
    const activeStyle = { background: "var(--color-primary)" };
    const button = (
      label: string,
      icon: React.ReactNode,
      active: boolean,
      action: () => void,
    ) => (
      <label
        className={actionClass}
        role="button"
        tabIndex={0}
        aria-label={label}
        title={label}
        onClick={action}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) action();
        }}
      >
        <div
          className="ToolIcon__icon"
          aria-hidden="true"
          style={active ? activeStyle : undefined}
        >
          {icon}
        </div>
      </label>
    );

    return (
      <>
        {button(
          "Locked drawing (tap again to unlock)",
          penIcon({ ...PENS.finetip, strokeColor: this.penColor ?? undefined }),
          drawActive,
          () => this.toggleDraw(),
        )}
        {button(
          "Locked highlighter (tap again to unlock)",
          penIcon({
            ...PENS.highlighter,
            strokeColor: this.hiColor ?? undefined,
          }),
          Boolean(highlighterActive),
          () => this.toggleHighlighter(),
        )}
        {button("Text (tap again to finish)", TextIcon, textActive, () =>
          this.toggleText(),
        )}
        {drawActive && this.renderSwatches("pen", isMobile)}
        {highlighterActive && this.renderSwatches("highlighter", isMobile)}
      </>
    );
  }

  public destroy() {
    this.lineTool?.detach();
    this.lineTool = null;
    this.clearPress();
  }
}
