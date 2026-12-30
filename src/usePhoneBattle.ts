// On phones a battle opens over the page it was picked on, and the phone's own Back button closes it again.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePhone } from "./usePhone";

const MARK = "phoneBattle";

/** `page`: what is shown underneath; changing it closes the battle. */
export function usePhoneBattle(page: string) {
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  const isOpen = useRef(open);
  isOpen.current = open;
  /** Where the page underneath was scrolled to. */
  const from = useRef(0);
  const show = useCallback(() => {
    if (!window.matchMedia("(max-width: 720px)").matches) return;
    if (isOpen.current) return;
    from.current = window.scrollY;
    if (!window.history.state?.[MARK]) window.history.pushState({ ...window.history.state, [MARK]: true }, "");
    setOpen(true);
  }, []);
  const close = useCallback(() => { if (window.history.state?.[MARK]) window.history.back(); else setOpen(false); }, []);
  useEffect(() => {
    const back = () => { if (!window.history.state?.[MARK]) setOpen(false); };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  /** Opens the battle once the page has changed, for links from another page. */
  const next = useRef(false);
  const showNext = useCallback(() => { next.current = true; }, []);
  useEffect(() => { if (next.current) { next.current = false; show(); } else setOpen(false); }, [page, show]);
  const shown = phone && open, was = useRef(shown);
  useLayoutEffect(() => {
    if (was.current === shown) return;
    was.current = shown;
    window.scrollTo(0, shown ? 0 : from.current);
  }, [shown]);
  return { phone, shown, show, showNext, close };
}
