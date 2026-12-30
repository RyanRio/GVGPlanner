import { useEffect, useRef, type ReactNode } from "react";

/** The less common actions of a card, behind one button. Closes on a choice, a click elsewhere, or Escape. */
export function MoreMenu({ label, children }: { label: string; children: ReactNode }) {
  const box = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (event: Event) => {
      const menu = box.current;
      if (!menu?.open) return;
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return;
        menu.querySelector("summary")?.focus();
      } else if (menu.contains(event.target as Node)) return;
      menu.open = false;
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
  }, []);
  return (
    <details className="more-menu" ref={box}>
      <summary className="ghost-button" aria-label={label}>More</summary>
      <div className="more-menu-list" onClick={(e) => { if ((e.target as HTMLElement).closest("button")) box.current!.open = false; }}>{children}</div>
    </details>
  );
}
