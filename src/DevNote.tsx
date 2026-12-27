// Text that only explains how something is worked out: shown in developer mode (Settings), so pages stay short for everyone else.
import type { ReactNode } from "react";
import { useDeveloperMode } from "./lib/settings";

export function DevNote({ children }: { children: ReactNode }) {
  return useDeveloperMode() ? <p className="helper dev-note">{children}</p> : null;
}
