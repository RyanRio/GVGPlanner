import { useState } from "react";
import type { BattleComment } from "./lib/comments";
import { relativeTime } from "./lib/comments";
import { initials } from "./lib/live";

export function BattleDiscussion({
  comments,
  authorName,
  onAuthorNameChange,
  profileId,
  isAdmin,
  onSend,
  onDelete,
}: {
  comments: BattleComment[];
  authorName: string;
  onAuthorNameChange: (name: string) => void;
  profileId: string;
  isAdmin: boolean;
  /** null for guests, who only read. */
  onSend: ((body: string) => Promise<void>) | null;
  onDelete: (id: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  async function send() {
    const body = draft.trim();
    if (!onSend || !body || !authorName.trim() || sending) return;
    setSending(true);
    setError("");
    try {
      await onSend(body);
      setDraft("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Message not sent.");
    } finally {
      setSending(false);
    }
  }
  return (
    <section className="discussion" aria-label="Battle discussion">
      <h3>Discussion</h3>
      {comments.length ? (
        <ol className="comment-list">
          {comments.map((c) => (
            <li className="comment" key={c.id}>
              <span className="avatar" aria-hidden="true">
                {initials(c.authorName)}
              </span>
              <div className="comment-body">
                <div className="comment-meta">
                  <strong>{c.authorName}</strong>
                  <time dateTime={c.createdAt} title={new Date(c.createdAt).toLocaleString()}>
                    {relativeTime(c.createdAt)}
                  </time>
                  {(c.authorProfile === profileId || isAdmin) && (
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => void onDelete(c.id).catch((e) => setError(e.message))}
                    >
                      Remove
                    </button>
                  )}
                </div>
                <p>{c.body}</p>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p className="helper">No messages yet.{onSend && " Use this thread for strategy, handoffs and HP updates."}</p>
      )}
      {onSend && <div className="comment-composer">
        <label className="field comment-name">
          <span>Posting as</span>
          <input
            aria-label="Your name for discussion"
            value={authorName}
            maxLength={40}
            placeholder="Your gym name"
            onChange={(e) => onAuthorNameChange(e.target.value)}
          />
        </label>
        <textarea
          aria-label="Message for this battle"
          rows={2}
          maxLength={2000}
          value={draft}
          placeholder="Message the gym about this battle… (Enter to send, Shift+Enter for a new line)"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <button
          className="primary-button"
          type="button"
          disabled={sending || !draft.trim() || !authorName.trim()}
          onClick={() => void send()}
        >
          Send
        </button>
      </div>}
      {error && <p className="warning">{error}</p>}
    </section>
  );
}
