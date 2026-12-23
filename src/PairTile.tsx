// A pair as an icon button: the Builds tab and the team editor's pair picker.
import type { ReactNode } from "react";
import { shortLabel } from "./lib/pair-label";
import { PairPortrait } from "./TeamPreview";
import type { CatalogPair } from "./types";

export function PairTile({ pair, detail, title, label, selected, onClick, children }: {
  pair: CatalogPair;
  /** Second line under the name. */
  detail: string;
  title?: string;
  label?: string;
  selected?: boolean;
  onClick: () => void;
  /** Badges. */
  children?: ReactNode;
}) {
  return (
    <button type="button" className={`pair-tile ${selected ? "selected" : ""}`} title={title ?? pair.label} aria-label={label ?? `${pair.label}${detail ? `, ${detail}` : ""}`} aria-pressed={selected} onClick={onClick}>
      <PairPortrait pair={pair} />
      <span>{shortLabel(pair)}</span>
      <small>{detail}</small>
      {children}
    </button>
  );
}
