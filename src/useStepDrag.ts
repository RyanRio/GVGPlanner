// Dragging a rotation's actions between rows with a mouse, a finger or a pen. Rows carry data-row, the actions in them data-step.
// The browser's own drag and drop doesn't work on phones, so this follows the pointer from a handle.
import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { Place } from "./lib/rotation-rows";

export interface Drag { step: number; place: Place | null }
const EDGE = 70, SCROLL = 10;

function placeAt(x: number, y: number, step: number): Place | null {
  const row = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-row]");
  if (!row) return null;
  const others = [...row.querySelectorAll<HTMLElement>("[data-step]")].filter((el) => Number(el.dataset.step) !== step);
  return { row: Number(row.dataset.row), at: others.filter((el) => { const box = el.getBoundingClientRect(); return box.top + box.height / 2 < y; }).length };
}

export function useStepDrag(onDrop: (step: number, place: Place) => void) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const point = useRef<{ x: number; y: number } | null>(null);
  /** The window it is in, when that scrolls instead of the page. */
  const scroller = useRef<Element | null>(null);
  const step = drag?.step ?? null;
  useEffect(() => {
    if (step === null) return;
    // Near the top or bottom of the screen the page or window scrolls along.
    const timer = window.setInterval(() => {
      const p = point.current;
      if (!p) return;
      const top = scroller.current?.querySelector("[data-window-head]")?.getBoundingClientRect().bottom ?? 0;
      const by = p.y < top + EDGE ? -SCROLL : p.y > window.innerHeight - EDGE ? SCROLL : 0;
      if (by) { (scroller.current ?? window).scrollBy(0, by); setDrag({ step, place: placeAt(p.x, p.y, step) }); }
    }, 16);
    const cancel = (e: KeyboardEvent) => { if (e.key !== "Escape") return; e.preventDefault(); setDrag(null); };
    window.addEventListener("keydown", cancel, true);
    return () => { window.clearInterval(timer); window.removeEventListener("keydown", cancel, true); };
  }, [step]);

  const handle = (index: number) => ({
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      point.current = null;
      scroller.current = e.currentTarget.closest("dialog");
      setDrag({ step: index, place: null });
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (drag?.step !== index) return;
      point.current = { x: e.clientX, y: e.clientY };
      setDrag({ step: index, place: placeAt(e.clientX, e.clientY, index) });
    },
    onPointerUp: () => {
      if (drag?.step !== index) return;
      setDrag(null);
      if (drag.place) onDrop(index, drag.place);
    },
    onPointerCancel: () => setDrag(null),
  });
  return { drag, handle };
}
