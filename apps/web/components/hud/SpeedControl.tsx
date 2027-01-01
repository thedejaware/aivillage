"use client";

/** How fast the village lives: 1×, 1.25×, 1.5×. On phones one button that steps through them. */
import { SPEEDS, callsPerHour, type Speed } from "@aivillage/shared";
import { C, FONT } from "./theme";

const label = (s: Speed) => `${s}×`;

function tip(s: Speed): string {
  const more = callsPerHour("calm", s) - callsPerHour("calm");
  return s === 1
    ? "Normal speed"
    : `${label(s)} speed: walking, rides, activities and the day go faster. Talks stay at reading speed. Your twin plans more often: about ${more} more AI calls an hour.`;
}

export function SpeedControl({ speed, onChange }: { speed: Speed; onChange: (s: Speed) => void }) {
  const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
  return (
    <>
      <style>{`
        .hud-speed-one { display: none; }
        .hud-speed button:focus-visible, .hud-speed-one:focus-visible { outline: 2px solid ${C.blue}; outline-offset: 1px; }
        @media (max-width: 759px) { .hud-speed { display: none !important; } .hud-speed-one { display: inline-flex; } }
      `}</style>
      <div className="hud-speed" role="group" aria-label="Village speed" style={{ display: "inline-flex", padding: 3, borderRadius: 999, background: C.greySoft }}>
        {SPEEDS.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={s === speed}
            title={tip(s)}
            onClick={() => onChange(s)}
            style={{
              border: "none", cursor: "pointer", borderRadius: 999, padding: "5px 9px", fontFamily: FONT, fontSize: 12.5, fontWeight: 600,
              fontVariantNumeric: "tabular-nums", background: s === speed ? "#fff" : "transparent", color: s === speed ? C.blue : C.muted,
              boxShadow: s === speed ? "0 1px 4px rgba(20,40,80,0.14)" : "none"
            }}
          >
            {label(s)}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="hud-speed-one"
        aria-label={`Village speed ${label(speed)}, change to ${label(next)}`}
        onClick={() => onChange(next)}
        style={{
          alignItems: "center", height: 34, padding: "0 11px", border: "none", borderRadius: 999, cursor: "pointer",
          background: speed === 1 ? C.greySoft : C.blueSoft, color: speed === 1 ? C.text : C.blue, fontFamily: FONT, fontSize: 13, fontWeight: 600
        }}
      >
        {label(speed)}
      </button>
    </>
  );
}
