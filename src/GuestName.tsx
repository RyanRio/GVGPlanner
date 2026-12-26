// Guests share one login, so they say who they are before they change anything (lib/guest-name.ts).
import { useEffect, useRef, useState } from "react";
import { guestTag } from "../shared/guest-tag.mjs";
import { answerGuestName, askGuestName, cleanGuestName, GUEST_NAME_LENGTH, useAskingGuestName, useGuestName } from "./lib/guest-name";

/** On what a guest made. */
export const GuestBadge = ({ name }: { name: string | null | undefined }) => (name ? <span className="badge guest-badge" title="Made with the guest login. The name is what they typed.">{guestTag(name)}</span> : null);

/** Who a guest's changes are saved as. */
export function GuestNameBar() {
  const name = useGuestName();
  return (
    <p className="helper guest-name-bar">
      {name ? <>What you save is tagged <GuestBadge name={name} />, and only you can change it.</> : "You can make teams and rotations. Enter a name first, so the gym knows who made them."}
      <button type="button" className="ghost-button" onClick={askGuestName}>{name ? "Change name" : "Enter your name"}</button>
    </p>
  );
}

/** The question itself; once per page. */
export function GuestNameDialog() {
  const asking = useAskingGuestName(), name = useGuestName();
  const ref = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState("");
  useEffect(() => {
    if (asking && !ref.current?.open) { setText(name); ref.current?.showModal(); }
    if (!asking && ref.current?.open) ref.current.close();
  }, [asking]);
  return (
    <dialog ref={ref} className="settings-dialog" aria-labelledby="guest-name-title" onClose={() => { if (asking) answerGuestName(null); }}>
      <form className="settings-body" onSubmit={(e) => { e.preventDefault(); answerGuestName(text); }}>
        <h2 id="guest-name-title">What's your name?</h2>
        <label className="field"><span>Name</span>
          <input autoFocus value={text} maxLength={GUEST_NAME_LENGTH} autoComplete="nickname" onChange={(e) => setText(e.target.value)} /></label>
        <small>Teams and rotations you save show this name with a guest tag.{name && " Those you saved under another name stay under it."}</small>
        <div className="button-row">
          <button type="submit" className="primary-button" disabled={!cleanGuestName(text)}>Continue</button>
          <button type="button" className="ghost-button" onClick={() => answerGuestName(null)}>Cancel</button>
        </div>
      </form>
    </dialog>
  );
}
