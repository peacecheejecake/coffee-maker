import { useEffect, type RefObject } from 'react';
import type { CameraHandle } from './CameraRig';
import { DRAG_THRESHOLD } from './orbit';

/** Most time (ms) and distance (px) between the two taps of a double tap. */
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_PX = 30;

/** Mac uses ⌘ for the modifier (ctrl+click there opens the context menu); elsewhere ctrl. */
const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** Middle-button drag or modifier+drag: the mouse turns the view freely, like one finger on a touch screen. */
const isRotateDrag = (e: PointerEvent) => e.button === 1 || (e.button === 0 && (isMac() ? e.metaKey : e.ctrlKey));

/**
 * Mouse/touch camera input on `element`.
 * Mouse: drag orbits and travels up/down tall towers, the wheel zooms. Middle-button drag or ⌘/ctrl+drag
 * (⌘ on Mac, ctrl elsewhere) turns the view instead: sideways orbits, vertically tilts.
 * Touch: one finger orbits, two fingers pinch-zoom and move the scene, a double tap zooms in or back out.
 * A press only becomes a drag past DRAG_THRESHOLD pixels; `onDrag` fires once then, so the caller can
 * swallow the click that follows (taps on towers keep working). A double tap swallows its second click too.
 */
export function useOrbitInput(element: RefObject<HTMLElement | null>, camera: RefObject<CameraHandle | null>, onDrag: () => void) {
  useEffect(() => {
    const el = element.current;
    if (!el) return;
    const pointers = new Map<number, { x: number; y: number }>();
    let start: { x: number; y: number } | null = null;
    let dragging = false;
    /** Whether the gesture since the first finger went down ever had two fingers (then it is no tap). */
    let multi = false;
    let pinch = 0;
    let mid: { x: number; y: number } | null = null;
    let lastTap: { t: number; x: number; y: number } | null = null;
    /** Whether the mouse press that started this drag turns the view (middle button or modifier). */
    let rotate = false;

    const pair = () => {
      const [a, b] = [...pointers.values()];
      return a && b ? { spread: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } } : null;
    };
    const resetPair = () => {
      const p = pair();
      pinch = p?.spread ?? 0;
      mid = p?.mid ?? null;
    };
    const startDrag = () => {
      if (dragging) return;
      dragging = true;
      onDrag();
    };
    /** Pixels from the centre of the element. */
    const fromCentre = (x: number, y: number) => {
      const box = el.getBoundingClientRect();
      return { ox: x - (box.left + box.width / 2), oy: y - (box.top + box.height / 2) };
    };

    const down = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') {
        if (e.button !== 0 && e.button !== 1) return;
        rotate = isRotateDrag(e);
        // No autoscroll on the middle button.
        if (e.button === 1) e.preventDefault();
      }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        start = { x: e.clientX, y: e.clientY };
        dragging = false;
        multi = false;
      } else multi = true;
      resetPair();
    };
    // On window: a drag keeps going over the HUD or outside the canvas.
    const move = (e: PointerEvent) => {
      const last = pointers.get(e.pointerId);
      if (!last) return;
      const dx = e.clientX - last.x;
      const dy = e.clientY - last.y;
      last.x = e.clientX;
      last.y = e.clientY;
      if (!dragging && start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > DRAG_THRESHOLD) startDrag();
      const p = pair();
      if (p) {
        startDrag();
        const cam = camera.current;
        if (cam && mid) {
          cam.panBy(p.mid.x - mid.x, p.mid.y - mid.y);
          const { ox, oy } = fromCentre(p.mid.x, p.mid.y);
          if (pinch > 0 && p.spread > 0) cam.zoomAt(pinch / p.spread, ox, oy);
        }
        pinch = p.spread;
        mid = p.mid;
      } else if (dragging) {
        if (e.pointerType === 'mouse' && !rotate) camera.current?.dragBy(dx, dy);
        else camera.current?.rotateBy(dx, dy);
      }
    };
    const up = (e: PointerEvent) => {
      if (!pointers.delete(e.pointerId)) return;
      resetPair();
      // Lifting one finger of a pinch must not turn the other into an orbit jump.
      const rest = [...pointers.values()][0];
      if (rest) start = { ...rest };
      if (e.type !== 'pointerup' || e.pointerType === 'mouse' || pointers.size > 0) return;
      if (dragging || multi) {
        lastTap = null;
        return;
      }
      const now = performance.now();
      if (lastTap && now - lastTap.t < DOUBLE_TAP_MS && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < DOUBLE_TAP_PX) {
        lastTap = null;
        onDrag();
        const { ox, oy } = fromCentre(e.clientX, e.clientY);
        camera.current?.toggleZoomAt(ox, oy);
      } else lastTap = { t: now, x: e.clientX, y: e.clientY };
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      // Trackpad pinch arrives as ctrl+wheel with small deltas; lines/pages are much coarser than pixels.
      const px = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      camera.current?.zoomBy(Math.exp(px * (e.ctrlKey ? 0.01 : 0.0015)));
    };

    // Backstop for browsers that still start middle-button autoscroll from mousedown.
    const middleDown = (e: MouseEvent) => {
      if (e.button === 1) e.preventDefault();
    };

    el.addEventListener('pointerdown', down);
    el.addEventListener('mousedown', middleDown);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('mousedown', middleDown);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      el.removeEventListener('wheel', wheel);
    };
  }, [element, camera, onDrag]);
}
