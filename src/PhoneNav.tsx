// The bar at the bottom of the screen on phones, in place of the rows of tabs. Pages used less often are behind More.
import { useRef, type ReactNode } from "react";

export interface PhoneNavPage { view: string; label: string; /** Under the icon in the bar. */ short?: string }

const icon = (d: ReactNode) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const icons: Record<string, ReactNode> = {
  "battle-plan": icon(<><rect x="4" y="4" width="16" height="16" rx="2.5" /><path d="M4 10h16M10 10v10" /></>),
  teams: icon(<><circle cx="9" cy="9" r="3.2" /><path d="M3.5 19c.6-3.2 2.7-4.8 5.5-4.8s4.9 1.6 5.5 4.8M15.5 6.2a3 3 0 0 1 0 5.6M17 14.5c2 .5 3.2 2 3.6 4.5" /></>),
  tools: icon(<path d="M13 3 5 13.5h6L10 21l9-11h-6.5z" />),
  "player-tickets": icon(<><path d="M4 8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4z" /><path d="M14 6.5v11" strokeDasharray="2 2.5" /></>),
  more: icon(<><circle cx="5.5" cy="12" r="1.2" fill="currentColor" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /><circle cx="18.5" cy="12" r="1.2" fill="currentColor" /></>),
};

/** Pages with an icon go in the bar, in the order given; styles.css and phone.css show it on phones only. */
export function PhoneNav({ pages, active, onView, onSignOut }: { pages: PhoneNavPage[]; active: string; onView: (view: string) => void; onSignOut: () => void }) {
  const more = useRef<HTMLDialogElement>(null);
  const bar = pages.filter((p) => icons[p.view]), rest = pages.filter((p) => !icons[p.view]);
  const behind = rest.find((p) => p.view === active);
  const go = (view: string) => { more.current?.close(); onView(view); window.scrollTo(0, 0); };
  return (
    <nav className="phone-nav" aria-label="Pages">
      {bar.map((p) => (
        <button key={p.view} type="button" data-view={p.view} aria-current={active === p.view ? "page" : undefined} onClick={() => go(p.view)}>
          {icons[p.view]}<span>{p.short ?? p.label}</span>
        </button>
      ))}
      <button type="button" aria-haspopup="dialog" aria-current={behind ? "page" : undefined} onClick={() => more.current?.showModal()}>
        {icons.more}<span>{behind?.short ?? behind?.label ?? "More"}</span>
      </button>
      <dialog ref={more} className="phone-sheet" aria-label="More pages" onClick={(e) => { if (e.target === more.current) more.current.close(); }}>
        <div>
          {rest.map((p) => <button key={p.view} type="button" data-view={p.view} aria-current={active === p.view ? "page" : undefined} onClick={() => go(p.view)}>{p.label}</button>)}
          <button type="button" className="quiet" onClick={onSignOut}>Sign out</button>
          <button type="button" className="quiet" onClick={() => more.current?.close()}>Close</button>
        </div>
      </dialog>
    </nav>
  );
}
