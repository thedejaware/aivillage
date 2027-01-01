"use client";

/**
 * TopBar — WareTrack's header: brand, a search that jumps to any villager,
 * the live village clock, and the owner's twin.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { Speed, VillageClock } from "@aivillage/shared";
import { villageClock, villageMs } from "../../lib/village/clock";
import { SpeedControl } from "./SpeedControl";
import { moveActive, noResults, searchVillagers } from "../../lib/hud/search";
import { C, FONT, Z, card, hex } from "./theme";

export interface SearchItem { id: string; name: string; colorHex: number; sub: string; }

export function TopBar({
  live,
  items,
  onPick,
  me,
  settingsHref,
  time,
  onSpeed
}: {
  live: boolean;
  items: SearchItem[];
  onPick: (id: string) => void;
  /** the owner's twin, if they have one */
  me: { name: string; colorHex: number } | null;
  /** link to the Settings page (twins + AI model) */
  settingsHref?: string;
  /** the village's time of day and speed; null until the server told it */
  time: VillageClock | null;
  onSpeed: (s: Speed) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  /** the row the arrow keys (or Tab) are on */
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  // client-only: a server-rendered time would never match the browser's (hydration error)
  const [clock, setClock] = useState("--:--");

  useEffect(() => {
    if (!time) return;
    const show = () => setClock(villageClock(villageMs(time, Date.now())));
    show();
    const h = setInterval(show, 1000);
    return () => clearInterval(h);
  }, [time]);

  const matches = useMemo(() => searchVillagers(items, query), [items, query]);
  const nobody = noResults(query, matches.length);
  const current = Math.min(active, matches.length - 1);

  const pick = (id: string) => {
    onPick(id);
    setQuery("");
    setActive(0);
    setOpen(false);
  };

  return (
    <header
      style={{
        position: "fixed", top: 12, left: 16, right: 16, zIndex: Z.overlay, height: 56,
        display: "flex", alignItems: "center", gap: 14, padding: "0 12px 0 14px", ...card
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
        <div
          style={{
            width: 32, height: 32, borderRadius: 9, background: `linear-gradient(135deg, ${C.blue}, #6f9bff)`,
            display: "flex", alignItems: "center", justifyContent: "center", fontSize: 17,
            boxShadow: "0 4px 12px rgba(47,107,255,0.35)"
          }}
        >
          🏘️
        </div>
        <span className="hud-topbar-brand" style={{ fontSize: 19, fontWeight: 700, letterSpacing: "-0.01em" }}>AiVillage</span>
      </div>

      <div
        style={{ position: "relative", flex: "1 1 auto", maxWidth: 520 }}
        // the list stays open while Tab moves inside it, and closes once the focus is somewhere else
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return; // still choosing letters (Japanese, Chinese…)
          const to = moveActive(e.key, active, matches.length);
          if (to !== null) {
            e.preventDefault(); // the cursor in the text stays where it is
            inputRef.current?.focus();
            setActive(open ? to : 0);
            setOpen(true);
          } else if (e.key === "Enter" && e.target === inputRef.current && matches[current]) pick(matches[current].id);
          else if (e.key === "Escape") {
            inputRef.current?.focus();
            setOpen(false);
          }
        }}
      >
        <input
          ref={inputRef}
          role="combobox"
          aria-expanded={open && matches.length > 0}
          aria-controls="villager-search-list"
          aria-autocomplete="list"
          aria-activedescendant={open && matches[current] ? `villager-search-${matches[current].id}` : undefined}
          value={query}
          onChange={(e) => { setQuery(e.target.value); setActive(0); setOpen(true); }}
          onFocus={() => setOpen(true)}
          placeholder="Search villagers…"
          aria-label="Search villagers"
          style={{
            width: "100%", height: 38, borderRadius: 10, border: `1px solid ${C.line}`, background: "#f6f8fc",
            padding: "0 12px 0 34px", fontSize: 13.5, color: C.text, outline: "none", fontFamily: FONT
          }}
        />
        <span style={{ position: "absolute", left: 12, top: 10, fontSize: 14, color: C.faint, pointerEvents: "none" }}>⌕</span>
        {open && nobody && (
          <div role="status" style={{ position: "absolute", top: 44, left: 0, right: 0, padding: "12px 14px", fontSize: 13, color: C.muted, overflowWrap: "anywhere", ...card }}>
            {nobody}
          </div>
        )}
        {open && matches.length > 0 && (
          <div id="villager-search-list" role="listbox" aria-label="Villagers" style={{ position: "absolute", top: 44, left: 0, right: 0, padding: 6, ...card }}>
            {matches.map((m, i) => (
              <button
                key={m.id}
                id={`villager-search-${m.id}`}
                type="button"
                role="option"
                aria-selected={i === current}
                onFocus={() => setActive(i)}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(m.id)}
                style={{
                  width: "100%", display: "flex", alignItems: "center", gap: 10, padding: "7px 8px", border: "none",
                  background: i === current ? C.blueSoft : "transparent", borderRadius: 8, cursor: "pointer", textAlign: "left", fontFamily: FONT
                }}
              >
                <span style={{ width: 9, height: 9, borderRadius: 9, background: hex(m.colorHex) }} />
                <span style={{ fontSize: 13, fontWeight: 600, color: C.text }}>{m.name}</span>
                <span style={{ fontSize: 12, color: C.muted, marginLeft: "auto" }}>{m.sub}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="hud-topbar-right" style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 12, flexShrink: 0 }}>
        <span
          title={live ? "Connected — the village is live" : "Reconnecting…"}
          style={{
            display: "inline-flex", alignItems: "center", gap: 7, padding: "6px 11px", borderRadius: 999,
            background: live ? C.greenSoft : C.greySoft, color: live ? C.green : C.muted, fontSize: 13, fontWeight: 600
          }}
        >
          <span style={{ width: 8, height: 8, borderRadius: 8, background: live ? C.green : C.faint }} />
          <span className="hud-topbar-live">{live ? "Live" : "…"}</span> <span style={{ color: C.text, fontVariantNumeric: "tabular-nums" }}>{clock}</span>
        </span>
        {time && <SpeedControl speed={time.speed} onChange={onSpeed} />}
        {settingsHref && (
          <a
            href={settingsHref}
            title="Settings — twins and AI model"
            aria-label="Settings"
            style={{
              display: "inline-flex", alignItems: "center", gap: 6, height: 34, padding: "0 12px", borderRadius: 999,
              background: C.greySoft, color: C.text, fontSize: 13, fontWeight: 600, textDecoration: "none"
            }}
          >
            ⚙️ <span className="hud-topbar-brand">Settings</span>
          </a>
        )}
        {me && (
          <div className="hud-topbar-me" style={{ display: "flex", alignItems: "center", gap: 9, paddingLeft: 12, borderLeft: `1px solid ${C.line}` }}>
            <div
              style={{
                width: 34, height: 34, borderRadius: 34, background: hex(me.colorHex), color: "#fff",
                display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: 14
              }}
            >
              {me.name.slice(0, 1).toUpperCase()}
            </div>
            <div style={{ lineHeight: 1.2 }}>
              <div style={{ fontSize: 13.5, fontWeight: 600 }}>{me.name}</div>
              <div style={{ fontSize: 11.5, color: C.muted }}>Your twin</div>
            </div>
          </div>
        )}
      </div>
      <style>{`
        @media (max-width: 759px) { .hud-topbar-brand, .hud-topbar-me, .hud-topbar-live { display: none !important; } .hud-topbar-right { gap: 7px !important; } }
      `}</style>
    </header>
  );
}
