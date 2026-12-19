import type { ExcalidrawElement, ExcalidrawLinearElement } from "@zsviczian/excalidraw/types/element/src/types";
import { Mutable } from "@zsviczian/excalidraw/types/common/src/utility-types";
import { CaptureUpdateAction, viewportCoordsToSceneCoords } from "src/constants/constants";
import { getEA } from "src/core";
import type ExcalidrawView from "src/view/ExcalidrawView";
import {
  Point,
  clampOpacity,
  lineBox,
  linePoints,
  previewOpacity,
  resolveEndPoint,
  shouldCommit,
} from "./studyHighlighterLineGeometry";

/**
 * Study tools (Ethan fork): straight-line highlighter.
 * While the locked highlighter mode is active, a stylus/mouse drag on the canvas
 * draws a straight highlight line. The preview is shown at about half the target
 * opacity while dragging, and solidifies to the target opacity on release.
 * Listeners run in the capture phase on the view container and swallow canvas
 * pointer events only while highlighter mode is active, so Excalidraw's own
 * freedraw never starts.
 */

export interface HighlighterLineHost {
  isHighlighterActive(): boolean;
  highlighterColor(): string;
  highlighterOpacity(): number;
  lineWidth(): number;
}

const UI_SELECTOR =
  ".layer-ui__wrapper button, .layer-ui__wrapper label, .layer-ui__wrapper input, .layer-ui__wrapper a, .modal, .menu, .suggestion-container";

export class StudyHighlighterLine {
  private attached = false;
  private pointerId: number | null = null;
  private start: Point | null = null;
  private end: Point | null = null;
  private previewId: string | null = null;
  private touchIds = new Set<number>();
  private canvas: HTMLCanvasElement | null = null;
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private view: ExcalidrawView,
    private host: HighlighterLineHost,
  ) {}

  public attach() {
    if (this.attached || !this.view?.containerEl) return;
    const el = this.view.containerEl;
    el.addEventListener("pointerdown", this.onDown, { capture: true });
    el.addEventListener("pointermove", this.onMove, { capture: true });
    el.addEventListener("pointerup", this.onUp, { capture: true });
    el.addEventListener("pointercancel", this.onCancel, { capture: true });
    this.attached = true;
  }

  public detach() {
    if (!this.attached) return;
    const el = this.view?.containerEl;
    if (el) {
      el.removeEventListener("pointerdown", this.onDown, { capture: true });
      el.removeEventListener("pointermove", this.onMove, { capture: true });
      el.removeEventListener("pointerup", this.onUp, { capture: true });
      el.removeEventListener("pointercancel", this.onCancel, { capture: true });
    }
    this.attached = false;
    void this.cancelPreview();
  }

  private toScene(e: PointerEvent): Point {
    const api = this.view.excalidrawAPI;
    const st = api.getAppState();
    const p = viewportCoordsToSceneCoords({ clientX: e.clientX, clientY: e.clientY }, st);
    return [p.x, p.y];
  }

  private isCanvasEvent(e: PointerEvent): boolean {
    const t = e.target as HTMLElement | null;
    if (!t) return false;
    if (t.closest && t.closest(UI_SELECTOR)) return false;
    return t.tagName === "CANVAS";
  }

  private swallow(e: PointerEvent) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }

  private onDown = (e: PointerEvent) => {
    if (e.pointerType === "touch") {
      this.touchIds.add(e.pointerId);
    }
    if (this.pointerId !== null) {
      // A second pointer while dragging (e.g. pinch/pan or palm) cancels the preview.
      if (e.pointerId !== this.pointerId) {
        void this.cancelPreview();
      }
      return;
    }
    if (!this.host.isHighlighterActive()) return;
    if (!this.isCanvasEvent(e)) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const api = this.view.excalidrawAPI;
    if (!api) return;
    const st = api.getAppState();
    if (st.viewModeEnabled) return;
    // Palm rejection: in pen mode, finger touches do not start a highlight.
    if (e.pointerType === "touch" && (st.penMode || this.touchIds.size > 1)) return;
    if (e.pointerType === "touch" && this.touchIds.size > 1) return;

    this.swallow(e);
    this.pointerId = e.pointerId;
    this.canvas = e.target as HTMLCanvasElement;
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    this.start = this.toScene(e);
    this.end = this.start;
  };

  private onMove = (e: PointerEvent) => {
    if (this.pointerId === null || e.pointerId !== this.pointerId || !this.start) return;
    this.swallow(e);
    const current = this.toScene(e);
    this.end = resolveEndPoint(this.start, current, e.shiftKey);
    if (!this.previewId && !shouldCommit(this.start, this.end)) return;
    this.enqueue(() => this.upsertPreview());
  };

  private onUp = (e: PointerEvent) => {
    if (e.pointerType === "touch") {
      this.touchIds.delete(e.pointerId);
    }
    if (this.pointerId === null || e.pointerId !== this.pointerId) return;
    this.swallow(e);
    if (this.start) {
      const current = this.toScene(e);
      this.end = resolveEndPoint(this.start, current, e.shiftKey);
    }
    this.enqueue(() => this.commit());
  };

  private onCancel = (e: PointerEvent) => {
    if (e.pointerType === "touch") {
      this.touchIds.delete(e.pointerId);
    }
    if (this.pointerId === null || e.pointerId !== this.pointerId) return;
    this.enqueue(() => this.cancelPreview());
  };

  private releaseCapture() {
    if (this.canvas && this.pointerId !== null) {
      try {
        if (this.canvas.hasPointerCapture(this.pointerId)) {
          this.canvas.releasePointerCapture(this.pointerId);
        }
      } catch {
        // ignore
      }
    }
    this.canvas = null;
  }

  private resetDrag() {
    this.releaseCapture();
    this.pointerId = null;
    this.start = null;
    this.end = null;
  }

  private buildLine(start: Point, end: Point, opacity: number): Mutable<ExcalidrawLinearElement> | null {
    const ea = getEA(this.view);
    if (!ea) return null;
    try {
      ea.setStyle({
        strokeColor: this.host.highlighterColor(),
        backgroundColor: "transparent",
        fillStyle: "solid",
        strokeWidth: this.host.lineWidth(),
        roughness: 0,
        opacity,
        roundness: null,
      });
      const id = ea.addLine([
        [start[0], start[1]],
        [end[0], end[1]],
      ]);
      const el = ea.getElement(id) as Mutable<ExcalidrawLinearElement>;
      return el;
    } finally {
      ea.destroy();
    }
  }

  private enqueue(fn: () => Promise<void>) {
    this.chain = this.chain.then(fn).catch((): void => undefined);
  }

  private async upsertPreview() {
    if (!this.start || !this.end) return;
    const opacity = previewOpacity(this.host.highlighterOpacity());
    if (!this.previewId) {
      const el = this.buildLine(this.start, this.end, opacity);
      if (!el) return;
      if (this.pointerId === null) {
        return;
      }
      this.previewId = el.id;
      // Behind existing content so text stays readable; not recorded in undo.
      await this.view.addElements({
        newElements: [el],
        save: false,
        newElementsOnTop: false,
        captureUpdate: CaptureUpdateAction.NEVER,
      });
      return;
    }
    this.updatePreviewElement(this.end, opacity);
  }

  private updatePreviewElement(end: Point, opacity: number) {
    const api = this.view.excalidrawAPI;
    if (!api || !this.previewId || !this.start) return;
    const all = api.getSceneElementsIncludingDeleted();
    const pts = linePoints(this.start, end);
    const box = lineBox(this.start, end);
    const next = all.map((el) => {
      if (el.id !== this.previewId) return el;
      return {
        ...el,
        points: pts,
        width: box.width,
        height: box.height,
        opacity,
        strokeColor: this.host.highlighterColor(),
        version: el.version + 1,
        versionNonce: Math.floor(Math.random() * 2 ** 31),
      };
    });
    api.updateScene({
      elements: next as readonly ExcalidrawElement[],
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  }

  private removePreview(capture: string) {
    const api = this.view?.excalidrawAPI;
    if (!api || !this.previewId) return;
    const id = this.previewId;
    const all = api.getSceneElementsIncludingDeleted();
    api.updateScene({
      elements: all.filter((el) => el.id !== id),
      captureUpdate: capture as never,
    });
    this.previewId = null;
  }

  private async cancelPreview() {
    this.removePreview(CaptureUpdateAction.NEVER);
    this.resetDrag();
  }

  private async commit() {
    const start = this.start;
    const end = this.end;
    const hadPreview = this.previewId !== null;
    if (!start || !end || !shouldCommit(start, end)) {
      await this.cancelPreview();
      return;
    }
    const finalOpacity = clampOpacity(this.host.highlighterOpacity());
    if (hadPreview) {
      // Remove the unrecorded preview, then add the final element as one undoable step.
      this.removePreview(CaptureUpdateAction.NEVER);
    }
    this.resetDrag();
    const el = this.buildLine(start, end, finalOpacity);
    if (!el) return;
    await this.view.addElements({
      newElements: [el],
      save: true,
      newElementsOnTop: false,
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    await this.view.save(true);
    // Stay in locked highlighter mode for the next highlight.
    const api = this.view.excalidrawAPI;
    if (api && this.host.isHighlighterActive()) {
      api.setActiveTool({ type: "freedraw", locked: true });
    }
  }
}
