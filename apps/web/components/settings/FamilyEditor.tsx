"use client";

/**
 * One twin's family: who is its mother, brother, partner… A link is set once
 * and reads right from both sides; feelings change on their own beside it.
 */
import { useState } from "react";
import { backRoles, defaultRole, type FamilyLink, type FamilyRole, type TwinSummary } from "@aivillage/shared";
import { C, FONT } from "../hud/theme";
import { messageOf, removeFamily, saveFamily } from "../../lib/settings/api";
import { familyGroups, relativesOf } from "../../lib/settings/family";
import { Button, Modal, Notice, helpText } from "./ui";

const select: React.CSSProperties = {
  minHeight: 40, maxWidth: "100%", padding: "0 10px", borderRadius: 10, border: "1.5px solid rgba(20,40,80,0.14)", background: "#fff",
  color: C.text, fontSize: 14, fontFamily: FONT
};
const row: React.CSSProperties = { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 14.5 };

export default function FamilyEditor({ twin, twins, links, onChanged, onClose }: {
  twin: TwinSummary;
  twins: TwinSummary[];
  links: FamilyLink[];
  /** something was saved: load the village again */
  onChanged(): Promise<void>;
  onClose(): void;
}) {
  const relatives = relativesOf(links, twins, twin.id);
  const others = twins.filter((t) => t.id !== twin.id && !relatives.some((r) => r.id === t.id)).sort((a, b) => a.name.localeCompare(b.name));
  const [newId, setNewId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await onChanged();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  /** `role` = what the relative is to this twin; this twin's word is kept when it still fits. */
  const save = (id: string, role: FamilyRole, back?: FamilyRole) =>
    run(() => saveFamily({ twinId: id, relativeId: twin.id, role, back: back && backRoles(role).includes(back) ? back : defaultRole(backRoles(role), twin.appearance.gender) }));

  const roleSelect = (label: string, value: FamilyRole | "", onPick: (r: FamilyRole) => void, disabled = false) => (
    <select aria-label={label} className="av-focus" style={select} value={value} disabled={busy || disabled} onChange={(e) => e.target.value && onPick(e.target.value as FamilyRole)}>
      {value === "" && <option value="">choose…</option>}
      {familyGroups().map((g) => (
        <optgroup key={g[0]} label={g.length > 1 ? g[g.length - 1] : "cousins"}>
          {g.map((r) => <option key={r} value={r}>{r}</option>)}
        </optgroup>
      ))}
    </select>
  );

  return (
    <Modal title={`${twin.name}'s family`} onClose={onClose} width={640}>
      <div style={{ display: "grid", gap: 16 }}>
        <p style={helpText}>
          Twins speak to each other as the family they are. Feelings can still go up and down; the family link stays.
        </p>
        {relatives.length === 0 && <p style={helpText}>No family yet.</p>}
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 12 }}>
          {relatives.map((r) => (
            <li key={r.id} style={{ ...row, borderTop: `1px solid ${C.line}`, paddingTop: 12 }}>
              <span><b>{r.name}</b> is {twin.name}&apos;s</span>
              {roleSelect(`What ${r.name} is to ${twin.name}`, r.role, (role) => void save(r.id, role, r.back))}
              <span>and <b>{twin.name}</b> is {r.name}&apos;s</span>
              <select aria-label={`What ${twin.name} is to ${r.name}`} className="av-focus" style={select} value={r.back} disabled={busy} onChange={(e) => void save(r.id, r.role, e.target.value as FamilyRole)}>
                {backRoles(r.role).map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
              <Button size="sm" kind="dangerSoft" disabled={busy} onClick={() => void run(() => removeFamily(twin.id, r.id))} title={`${r.name} is not family`}>Remove</Button>
            </li>
          ))}
        </ul>
        {others.length > 0 && (
          <div style={{ ...row, borderTop: `1px solid ${C.line}`, paddingTop: 14 }}>
            <span style={{ fontWeight: 600 }}>Add:</span>
            <select aria-label="Who to add to the family" className="av-focus" style={select} value={newId} disabled={busy} onChange={(e) => setNewId(e.target.value)}>
              <option value="">choose a twin…</option>
              {others.map((t) => <option key={t.id} value={t.id}>{t.name}{t.active ? "" : " (hidden)"}</option>)}
            </select>
            <span>is {twin.name}&apos;s</span>
            {roleSelect(`What the new relative is to ${twin.name}`, "", (role) => {
              void save(newId, role).then(() => setNewId(""));
            }, newId === "")}
          </div>
        )}
        {error && <Notice tone="error">{error}</Notice>}
        <div style={{ display: "flex", justifyContent: "flex-end" }}><Button onClick={onClose}>Done</Button></div>
      </div>
    </Modal>
  );
}
