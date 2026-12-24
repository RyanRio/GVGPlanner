// Visual sync grid editor: the pair's grid as an SVG hex map (drag to pan, pinch / Ctrl+scroll / buttons to zoom,
// tap a cell to select it), with the cell's effect in a detail panel, the energy budget, undo, and PoMaTools
// link import/export. Rules (energy 60 + 2 × move level, connected to the center, move-level locks) are
// shared/sync-grid.mjs, which matches BattlePlanner's validateGridSelection.
//
// Integration: <SyncGridEditor kit pair initialSelection moveLevel onChange /> — the editor keeps its own
// selection (initialSelection is read on mount; give it a `key` to reset it) and reports every change.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import {
  CELL_KIND_LABELS, describeCell, gridState, gridTextMoves, hexLayout, hexPolygon, importPomaToolsForPair, pomaToolsLinkFor, pruneSelection, toggleCell,
  type CellKind, type PomaSlot,
} from "../shared/sync-grid.mjs";
import { gridCellLabel, type BattleKit, type EnginePair } from "./lib/battle-engine";
import { loadPassiveTexts, type PassiveTexts } from "./lib/sync-grid-text";

export type GridMoveLevel = 1 | 2 | 3 | 4 | 5;
/** Build values written into exported PoMaTools links. */
export interface GridLinkBuild {
  level?: number; potential?: number; superawakening?: number | null; isEx?: boolean | null; exRoleUnlocked?: boolean | null; luckySkillId?: number | null;
}
export interface SyncGridEditorProps {
  kit: BattleKit;
  pair: EnginePair;
  initialSelection: readonly number[];
  moveLevel: GridMoveLevel;
  onChange: (cellIds: number[]) => void;
  /** Values for exported PoMaTools links (defaults: level 200, potential 0, no superawakening/EX/lucky skill). */
  linkBuild?: GridLinkBuild;
  /** After a PoMaTools import: the decoded slot (move level, superawakening, potential, level, EX role, lucky skill). */
  onImportLink?: (slot: PomaSlot & { cellIds: number[] }, link: string) => void;
  readOnly?: boolean;
}

const R = 30;
const MIN_SCALE = 0.5, MAX_SCALE = 4;
type View = { scale: number; tx: number; ty: number };
const FIT: View = { scale: 1, tx: 0, ty: 0 };
/** Orb cost is in the shipped pair data but not in the engine cell type. */
const orbs = (cell: object) => (cell as { orbCost?: number }).orbCost ?? 0;

export default function SyncGridEditor({ kit, pair, initialSelection, moveLevel, onChange, linkBuild, onImportLink, readOnly = false }: SyncGridEditorProps) {
  const [selection, setSelection] = useState<number[]>(() => [...initialSelection]);
  const [history, setHistory] = useState<number[][]>([]);
  const [focused, setFocused] = useState<number | null>(null);
  const [mode, setMode] = useState<"select" | "inspect">("select");
  const [view, setView] = useState<View>(FIT);
  const [notice, setNotice] = useState("");
  const [linkInput, setLinkInput] = useState("");
  const [passives, setPassives] = useState<PassiveTexts>(new Map());
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    let stale = false;
    loadPassiveTexts(kit).then((t) => { if (!stale) setPassives(t); }).catch(() => { /* names from the kit still work */ });
    return () => { stale = true; };
  }, [kit]);

  const layout = useMemo(() => hexLayout(pair.grid, R), [pair]);
  const moves = useMemo(() => gridTextMoves(pair, kit.moveNames), [kit, pair]);
  const texts = useMemo(() => {
    const fallback: PassiveTexts = new Map([...kit.passiveNames].map(([id, name]) => [id, { name, description: "" }]));
    const lookup = passives.size ? passives : fallback;
    return new Map(pair.grid.map((cell) => {
      const mechanic = kit.gridMechanics.get(cell.abilityId);
      const text = describeCell(mechanic, moves, lookup);
      return [cell.cellId, mechanic ? text : { ...text, title: gridCellLabel(kit, pair, cell.abilityId) }];
    }));
  }, [kit, pair, moves, passives]);
  const state = useMemo(() => gridState(pair, selection, moveLevel), [pair, selection, moveLevel]);
  const exportLink = useMemo(() => {
    try { return pomaToolsLinkFor(pair, selection, { ...linkBuild, moveLevel }); } catch { return ""; }
  }, [pair, selection, linkBuild, moveLevel]);
  const chosen = new Set(selection);
  const freeOn = pair.grid.filter((c) => c.energyCost === 0 && state.active.has(c.cellId) && !chosen.has(c.cellId)).length;
  const kinds = useMemo(() => [...new Set([...texts.values()].map((t) => t.kind))], [texts]);

  function commit(next: number[], message = "") {
    setHistory((h) => [...h.slice(-49), selection]);
    setSelection(next);
    setNotice(message);
    onChange(next);
  }
  function tap(cellId: number) {
    setFocused(cellId);
    if (mode === "inspect" || readOnly) return;
    const result = toggleCell(pair, selection, moveLevel, cellId);
    if (!result.changed) { setNotice(result.reason ?? ""); return; }
    const cascade = result.removed.length - 1;
    commit(result.selection, cascade > 0 ? `Also removed ${cascade} cell${cascade > 1 ? "s" : ""} that only connected through it.` : "");
  }
  function undo() {
    const previous = history[history.length - 1];
    if (!previous) return;
    setHistory((h) => h.slice(0, -1));
    setSelection(previous);
    setNotice("");
    onChange(previous);
  }
  function fix() {
    const { selection: next, removed } = pruneSelection(pair, selection, moveLevel);
    commit(next, `Removed ${removed.length} cell${removed.length === 1 ? "" : "s"} that broke the rules at move level ${moveLevel}.`);
  }
  function importLink() {
    try {
      const slot = importPomaToolsForPair(linkInput, pair);
      commit(slot.cellIds, `Imported ${slot.cellIds.length} cells (move level ${slot.moveLevel}${slot.superawakeningLevel ? `, superawakening ${slot.superawakeningLevel}` : ""}).`);
      onImportLink?.(slot, linkInput.trim());
      setLinkInput("");
    } catch (e) { setNotice(e instanceof Error ? e.message : String(e)); }
  }
  async function copyLink() {
    try { await navigator.clipboard.writeText(exportLink); setNotice("PoMaTools link copied."); }
    catch { setNotice("Copy blocked here: select the link below and copy it."); }
  }

  /* ---------- pan / zoom ---------- */
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ cellId: number | null; startX: number; startY: number; moved: boolean; pinch: number | null }>({ cellId: null, startX: 0, startY: 0, moved: false, pinch: null });
  const unitsPerPx = () => {
    const ctm = svgRef.current?.getScreenCTM();
    return ctm && ctm.a ? 1 / ctm.a : 1;
  };
  const toSvg = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return { x: 0, y: 0 };
    const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  };
  const zoomAt = (factor: number, at: { x: number; y: number }) => setView((v) => {
    const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.scale * factor));
    const k = scale / v.scale;
    return { scale, tx: at.x - (at.x - v.tx) * k, ty: at.y - (at.y - v.ty) * k };
  });
  const centre = () => ({ x: layout.minX + layout.width / 2, y: layout.minY + layout.height / 2 });

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomAt(Math.exp(-e.deltaY * 0.002), toSvg(e.clientX, e.clientY));
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  });

  function onPointerDown(e: ReactPointerEvent<SVGSVGElement>) {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    svgRef.current?.setPointerCapture(e.pointerId);
    if (pointers.current.size === 1) {
      const target = (e.target as Element).closest("[data-cell]");
      gesture.current = { cellId: target ? Number(target.getAttribute("data-cell")) : null, startX: e.clientX, startY: e.clientY, moved: false, pinch: null };
    } else {
      gesture.current.moved = true;
      gesture.current.pinch = null;
    }
  }
  function onPointerMove(e: ReactPointerEvent<SVGSVGElement>) {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const all = [...pointers.current.entries()];
    if (all.length === 1) {
      if (Math.hypot(e.clientX - gesture.current.startX, e.clientY - gesture.current.startY) > 6) gesture.current.moved = true;
      if (gesture.current.moved) {
        const u = unitsPerPx();
        setView((v) => ({ ...v, tx: v.tx + (e.clientX - prev.x) * u, ty: v.ty + (e.clientY - prev.y) * u }));
      }
    } else if (all.length === 2) {
      const other = all.find(([id]) => id !== e.pointerId)![1];
      const dist = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      const before = gesture.current.pinch ?? Math.hypot(prev.x - other.x, prev.y - other.y);
      const mid = toSvg((e.clientX + other.x) / 2, (e.clientY + other.y) / 2);
      if (before > 0) zoomAt(dist / before, mid);
      gesture.current.pinch = dist;
    }
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }
  function onPointerUp(e: ReactPointerEvent<SVGSVGElement>) {
    const wasSingle = pointers.current.size === 1;
    pointers.current.delete(e.pointerId);
    if (wasSingle && !gesture.current.moved && gesture.current.cellId !== null && e.type === "pointerup") tap(gesture.current.cellId);
    if (pointers.current.size < 2) gesture.current.pinch = null;
  }
  function onCellKey(e: KeyboardEvent, cellId: number) {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); tap(cellId); }
  }

  if (!pair.grid.length) return <p className="helper">This pair has no sync grid.</p>;

  const focusCell = focused !== null ? pair.grid.find((c) => c.cellId === focused) ?? null : null;
  const focusText = focusCell ? texts.get(focusCell.cellId)! : null;
  const focusStatus = focusCell ? cellStatus(focusCell.cellId) : "";
  function cellStatus(cellId: number): string {
    const cell = pair.grid.find((c) => c.cellId === cellId)!;
    if (state.problems.has(cellId)) return `Selected, but: ${state.problems.get(cellId)}`;
    if (chosen.has(cellId)) return cell.energyCost === 0 ? "On (free)" : "Selected";
    if (cell.energyCost === 0) return state.active.has(cellId) ? "On (free)" : state.whyNot(cellId)!;
    return state.whyNot(cellId) ?? "Can be selected";
  }
  const pct = Math.min(100, (state.energy / state.limit) * 100);

  return (
    <div className="sg-editor">
      <div className="sg-toolbar">
        <div className={`sg-energy ${state.energy > state.limit ? "over" : ""}`} role="status" aria-live="polite">
          <div className="sg-energy-text">
            <strong>{state.remaining}</strong> energy left · {state.energy}/{state.limit} used at move level {moveLevel} · {selection.length} chosen + {freeOn} free cells
          </div>
          <div className="sg-energy-bar"><span style={{ width: `${pct}%` }} /></div>
        </div>
        <div className="sg-buttons">
          {!readOnly && (
            <div className="sg-mode" role="group" aria-label="Tapping a cell">
              <button type="button" className={mode === "select" ? "on" : ""} aria-pressed={mode === "select"} onClick={() => setMode("select")}>Tap selects</button>
              <button type="button" className={mode === "inspect" ? "on" : ""} aria-pressed={mode === "inspect"} onClick={() => setMode("inspect")}>Tap inspects</button>
            </div>
          )}
          {!readOnly && <button type="button" className="ghost-button" disabled={!history.length} onClick={undo}>Undo</button>}
          {!readOnly && <button type="button" className="ghost-button" disabled={!selection.length} onClick={() => commit([], "Grid cleared.")}>Clear</button>}
        </div>
      </div>
      {!state.valid && (
        <p className="warning sg-problems">
          {state.problems.size > 0 ? `${state.problems.size} selected cell${state.problems.size > 1 ? "s" : ""} break the rules (outlined).` : state.errors.join(" ")}
          {!readOnly && <> <button type="button" className="link-button" onClick={fix}>Fix</button></>}
        </p>
      )}

      <div className="sg-body">
        <div className="sg-map">
          <svg ref={svgRef} viewBox={`${layout.minX} ${layout.minY} ${layout.width} ${layout.height}`} role="group"
            aria-label={`${pair.displayName} sync grid`}
            onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
            <g transform={`translate(${view.tx} ${view.ty}) scale(${view.scale})`}>
              <circle className="sg-center" cx={0} cy={0} r={R * 0.7} />
              <text className="sg-center-text" x={0} y={4} textAnchor="middle">Center</text>
              {layout.points.map(({ cell, cx, cy }) => {
                const t = texts.get(cell.cellId)!;
                const on = state.active.has(cell.cellId);
                const free = cell.energyCost === 0;
                const locked = cell.requiredMoveLevel > moveLevel;
                const cls = ["sg-cell", `sg-kind-${t.kind}`, on ? "is-on" : "", free ? "is-free" : "", locked ? "is-locked" : "",
                  state.addable.has(cell.cellId) ? "is-addable" : "", state.problems.has(cell.cellId) ? "is-problem" : "",
                  focused === cell.cellId ? "is-focused" : ""].filter(Boolean).join(" ");
                return (
                  <g key={cell.cellId} className={cls} data-cell={cell.cellId} tabIndex={0} role="button"
                    aria-pressed={chosen.has(cell.cellId)} aria-label={`${t.title}, ${free ? "free" : `${cell.energyCost} energy`}, ${cellStatus(cell.cellId)}`}
                    onKeyDown={(e) => onCellKey(e, cell.cellId)} onFocus={() => setFocused(cell.cellId)} onMouseEnter={() => setFocused(cell.cellId)}>
                    <title>{`${t.title} · ${free ? "free" : `${cell.energyCost} energy`} · move level ${cell.requiredMoveLevel}`}</title>
                    <polygon points={hexPolygon(cx, cy, R * 0.95)} />
                    {t.lines.map((line, i) => (
                      <text key={i} x={cx} y={cy - 6 + i * 10 - (t.lines.length === 1 ? -4 : 0)} textAnchor="middle" className="sg-label">{line}</text>
                    ))}
                    <text x={cx} y={cy + 20} textAnchor="middle" className="sg-cost">{locked ? `${free ? "free · " : ""}ML${cell.requiredMoveLevel}` : free ? (on ? "free ✓" : "free") : cell.energyCost}</text>
                  </g>
                );
              })}
            </g>
          </svg>
          <div className="sg-zoom">
            <button type="button" aria-label="Zoom in" onClick={() => zoomAt(1.3, centre())}>+</button>
            <button type="button" aria-label="Zoom out" onClick={() => zoomAt(1 / 1.3, centre())}>−</button>
            <button type="button" aria-label="Fit the grid" onClick={() => setView(FIT)}>Fit</button>
          </div>
          {/* Over the map, so that a message never moves the cells under the pointer. */}
          {notice ? <p className="sg-hint sg-notice" role="status">{notice}</p> : <p className="sg-hint">Drag to pan · pinch or Ctrl+scroll to zoom</p>}
        </div>

        <aside className="sg-detail" aria-live="polite">
          {focusCell && focusText ? (
            <>
              <span className={`sg-chip sg-kind-${focusText.kind}`}>{CELL_KIND_LABELS[focusText.kind as CellKind]}</span>
              <h4>{focusText.title}</h4>
              <p className="sg-meta">{focusCell.energyCost === 0 ? "Free" : `${focusCell.energyCost} energy`} · move level {focusCell.requiredMoveLevel}{orbs(focusCell) ? ` · ${orbs(focusCell)} orbs` : ""}</p>
              <p>{focusText.detail}</p>
              <p className={state.problems.has(focusCell.cellId) ? "warning" : "helper"}>{focusStatus}</p>
              {!readOnly && focusCell.energyCost > 0 && (
                chosen.has(focusCell.cellId)
                  ? <button type="button" className="ghost-button" onClick={() => { const r = toggleCell(pair, selection, moveLevel, focusCell.cellId); if (r.changed) commit(r.selection, r.removed.length > 1 ? `Also removed ${r.removed.length - 1} dependent cell(s).` : ""); }}>Remove</button>
                  : <button type="button" className="primary-button" disabled={!state.addable.has(focusCell.cellId)} onClick={() => { const r = toggleCell(pair, selection, moveLevel, focusCell.cellId); if (r.changed) commit(r.selection); else setNotice(r.reason ?? ""); }}>Select</button>
              )}
            </>
          ) : (
            <p className="helper">{readOnly ? "Tap a cell to read its effect." : "Tap a cell to select it and read its effect. Switch to “Tap inspects” to read cells without changing the grid."}</p>
          )}
          <ul className="sg-legend">
            {kinds.map((k) => <li key={k}><span className={`sg-swatch sg-kind-${k}`} />{CELL_KIND_LABELS[k as CellKind]}</li>)}
            <li><span className="sg-swatch sg-state-on" />Selected / free and connected</li>
            <li><span className="sg-swatch sg-state-locked" />Locked by move level</li>
          </ul>
        </aside>
      </div>

      <div className="sg-links">
        {!readOnly && (
          <div className="sg-link-row">
            <label className="field"><span>Import a PoMaTools link</span>
              <input value={linkInput} placeholder="https://pomatools.site#/sync?data=…" onChange={(e) => setLinkInput(e.target.value)} /></label>
            <button type="button" className="ghost-button" disabled={!linkInput.trim()} onClick={importLink}>Import</button>
          </div>
        )}
        {exportLink && (
          <div className="sg-link-row">
            <label className="field"><span>PoMaTools link for this grid</span>
              <input readOnly value={exportLink} onFocus={(e) => e.currentTarget.select()} /></label>
            <button type="button" className="ghost-button" onClick={copyLink}>Copy</button>
          </div>
        )}
      </div>
    </div>
  );
}
