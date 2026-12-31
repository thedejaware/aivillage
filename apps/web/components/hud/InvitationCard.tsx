"use client";

/**
 * InvitationCard — other twins ask your twin to join them, or are talking it
 * into something. Answer Yes / No or in your own words; without an answer your
 * twin decides by itself when the countdown ends. Same look as ApprovalCard;
 * the parent decides placement.
 */

import { useEffect, useState, type CSSProperties } from "react";
import type { InvitationView } from "@aivillage/shared";
import { countdownText, decidedText, secondsLeft } from "../../lib/hud/invitation";
import { C, FONT, card, caps } from "./theme";

export type InvitationAnswer = { answer: "yes" | "no" } | { words: string };

const btn: CSSProperties = {
  flex: 1, padding: "8px 12px", borderRadius: 10, fontSize: 13, fontWeight: 600,
  cursor: "pointer", fontFamily: FONT
};

export function InvitationCard({
  invitation,
  onAnswer,
  style
}: {
  invitation: InvitationView;
  onAnswer: (a: InvitationAnswer) => Promise<void> | void;
  style?: CSSProperties;
}) {
  const [now, setNow] = useState(() => new Date());
  const [words, setWords] = useState("");
  const [sending, setSending] = useState(false);
  const decided = invitation.decided;

  useEffect(() => {
    if (decided) return;
    const h = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(h);
  }, [decided, invitation.id]);

  // a new card starts empty
  useEffect(() => {
    setWords("");
    setSending(false);
  }, [invitation.id]);

  const answer = async (a: InvitationAnswer) => {
    if (sending || decided) return;
    setSending(true);
    try {
      await onAnswer(a);
    } finally {
      setSending(false);
    }
  };
  const sendWords = () => {
    const text = words.trim();
    if (text) void answer({ words: text });
  };

  const title = invitation.kind === "invite" ? "Invitation" : "Needs your decision";
  const left = secondsLeft(invitation, now);
  const off = sending ? 0.5 : 1;

  return (
    <section
      aria-label={title}
      style={{ ...card, borderLeft: `4px solid ${C.amber}`, padding: "12px 14px", fontFamily: FONT, ...style }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
        <span
          aria-hidden
          style={{
            width: 24, height: 24, borderRadius: 8, background: C.amberSoft, color: C.amber,
            display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 13
          }}
        >
          {invitation.kind === "invite" ? "💌" : "🗣️"}
        </span>
        <span style={{ ...caps, color: C.amber }}>{title}</span>
      </div>
      <div style={{ fontSize: 13, lineHeight: 1.5, color: C.text, marginBottom: decided ? 6 : 12 }}>{invitation.text}</div>

      {decided ? (
        <div style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.5, color: decided.answer === "no" ? C.red : C.green }}>
          {decidedText(invitation)}
        </div>
      ) : (
        <>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              disabled={sending}
              onClick={() => void answer({ answer: "no" })}
              style={{ ...btn, background: "#fff", color: C.red, border: `1px solid rgba(229,72,77,0.35)`, opacity: off }}
            >
              No
            </button>
            <button
              type="button"
              disabled={sending}
              onClick={() => void answer({ answer: "yes" })}
              style={{ ...btn, background: C.green, color: "#fff", border: `1px solid ${C.green}`, opacity: off }}
            >
              Yes
            </button>
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <input
              value={words}
              onChange={(e) => setWords(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") sendWords(); }}
              placeholder="Answer in your own words…"
              aria-label="Answer in your own words"
              disabled={sending}
              style={{
                flex: 1, minWidth: 0, boxSizing: "border-box", padding: "7px 12px",
                background: "#fff", border: "1px solid rgba(20,40,80,0.14)", borderRadius: 999,
                color: C.text, fontSize: 13, outline: "none", fontFamily: FONT
              }}
            />
            <button
              type="button"
              onClick={sendWords}
              disabled={sending || !words.trim()}
              aria-label="Send your answer"
              style={{
                width: 32, height: 32, flexShrink: 0, background: C.amber, color: "#fff", border: "none",
                borderRadius: 999, fontSize: 15, fontWeight: 700, fontFamily: FONT,
                cursor: sending || !words.trim() ? "default" : "pointer", opacity: sending || !words.trim() ? 0.45 : 1
              }}
            >
              ↑
            </button>
          </div>
          <div style={{ fontSize: 11.5, color: C.muted, marginTop: 8 }}>
            {left > 0 ? countdownText(left) : "Your twin is deciding…"}
          </div>
        </>
      )}
    </section>
  );
}
