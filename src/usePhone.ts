import { useCallback, useSyncExternalStore } from "react";

/** Whether a media query matches, also after the window changes. */
export function useMedia(query: string): boolean {
  const subscribe = useCallback((listener: () => void) => {
    const media = window.matchMedia(query);
    media.addEventListener("change", listener);
    return () => media.removeEventListener("change", listener);
  }, [query]);
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}
/** Whether the page is as narrow as a phone held upright; the same width as in styles.css. */
export const usePhone = () => useMedia("(max-width: 720px)");
