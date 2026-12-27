import { useSyncExternalStore } from "react";

const query = window.matchMedia("(max-width: 720px)");
const subscribe = (listener: () => void) => { query.addEventListener("change", listener); return () => query.removeEventListener("change", listener); };
/** Whether the page is as narrow as a phone held upright; the same width as in styles.css. */
export const usePhone = () => useSyncExternalStore(subscribe, () => query.matches);
