"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { io, type Socket } from "socket.io-client";
import { ZONE_DISPLAY, REAL_TIME, orderStatus, TIRED_BELOW, MAX_STAMINA } from "@aivillage/shared";
import type {
  WorldState, WorldTwinView, Twin, Memory, Approval, TwinDetail, VillageInfo,
  InvitationView, PlacePhase, Speed, VillageClock, TalkLinesEvent, TalkStateEvent
} from "@aivillage/shared";
import { zoneOfTile } from "../lib/village/layout";
import { shouldPause } from "../lib/village/presence";
import { TopBar } from "../components/hud/TopBar";
import { Inspector } from "../components/hud/Inspector";
import { VillagerList, type VillagerRow } from "../components/hud/VillagerList";
import { OrderTracker } from "../components/hud/OrderTracker";
import { ApprovalCard } from "../components/hud/ApprovalCard";
import { InvitationCard, type InvitationAnswer } from "../components/hud/InvitationCard";
import { CaptionBar } from "../components/hud/CaptionBar";
import { captionMs, enqueueCaptions, type Caption } from "../lib/hud/captions";
import { orderKeyOf, orderProgress } from "../lib/hud/orderProgress";
import { C, Z, card } from "../components/hud/theme";

const VillageCanvas = dynamic(() => import("../components/village/VillageCanvas"), { ssr: false });
const TwinChat = dynamic(() => import("../components/TwinChat"), { ssr: false });
const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
const QUIET_FRAME_MS = 1100;
const INSPECTOR_WIDTH = 340;

const hexColor = (n: number) => `#${n.toString(16).padStart(6, "0")}`;

interface Panel {
  twin: Twin | null;
  memories: Memory[];
  approvals: Approval[];
  relationships?: { name: string; label: string; score: number }[];
  leaderboard?: { twinId: string; name: string; popularity: number }[];
}

function approvalText(a: Approval): React.ReactNode {
  if ("projectType" in a.payload) {
    return (
      <>
        Your twin wants to build a <b>{a.payload.projectType.replace(/_/g, " ")}</b> at {a.payload.zone.replace(/_/g, " ")}.
      </>
    );
  }
  const t = <b>{a.payload.targetName}</b>;
  switch (a.payload.move) {
    case "confront":
      return <>Your twin wants to publicly <b style={{ color: C.red }}>confront</b> {t}. Let it happen?</>;
    case "confess":
      return <>Your twin wants to tell {t} <b style={{ color: C.green }}>how much they mean to it</b>. Allow it?</>;
    case "party":
      return <>Your twin wants to throw a <b style={{ color: C.amber }}>party</b> in {t}&apos;s honour. Fund the fun?</>;
    case "reconcile":
      return <>Your twin wants to <b style={{ color: C.green }}>make peace</b> with {t}. Bury the hatchet?</>;
    default:
      return <>Your twin is planning something involving {t}.</>;
  }
}

export default function Page() {
  const router = useRouter();
  const [state, setState] = useState<WorldState | null>(null);
  const [live, setLive] = useState(false);
  /** the village's time of day and speed (the server's; every open page shows the same) */
  const [clock, setClock] = useState<VillageClock | null>(null);
  /** twins waiting for a spot, queueing or riding, as seen on this page's map */
  const [phases, setPhases] = useState<Record<string, PlacePhase | null>>({});
  const [paused, setPaused] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [myTwinId, setMyTwinId] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [aiConfigured, setAiConfigured] = useState(true);
  /** the local owner (no login: one person's village) */
  const ownerRef = useRef<string | null>(null);
  const [caption, setCaption] = useState<Caption | null>(null);
  /** lines waiting for the caption bar: a new conversation waits instead of cutting the current one */
  const [captionQueue, setCaptionQueue] = useState<Caption[]>([]);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [chatEvent, setChatEvent] = useState<{ id: string; text: string } | null>(null);
  // ---- live talks: the one invitation card + my twin's running persuasion (whisper mode) ----
  const [invitation, setInvitation] = useState<InvitationView | null>(null);
  const [myTalk, setMyTalk] = useState<TalkStateEvent | null>(null);
  const myTwinIdRef = useRef<string | null>(null);
  // ---- selection + inspector ----
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [talksVersion, setTalksVersion] = useState(0);
  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedId;
  const [detail, setDetail] = useState<TwinDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [focusRequest, setFocusRequest] = useState<{ id?: string; zone?: string; n: number } | null>(null);
  const autoSelected = useRef(false);
  // ---- my twin's order progress (for the tracker) ----
  const [arrivedKey, setArrivedKey] = useState("");
  const arrivedKeyRef = useRef("");
  const [talkingKey, setTalkingKey] = useState("");

  myTwinIdRef.current = myTwinId;

  const playGen = useRef(0);
  const stateRef = useRef<WorldState | null>(null);
  stateRef.current = state;
  /**
   * Owner orders are LIVE state: episode playback replays older snapshots, so
   * orders always come from the newest world we received, never from a replayed frame.
   */
  const liveOrders = useRef<Record<string, WorldTwinView["order"]>>({});
  const ordersAsOf = useRef("");
  const absorbOrders = (w: WorldState | undefined) => {
    if (!w) return;
    if (w.asOf) {
      if (w.asOf < ordersAsOf.current) return; // read before newer news — stale
      ordersAsOf.current = w.asOf;
    }
    for (const t of w.twins) liveOrders.current[t.id] = t.order;
  };
  const withLiveOrders = (w: WorldState): WorldState => ({
    ...w,
    twins: w.twins.map((t) => (t.id in liveOrders.current ? { ...t, order: liveOrders.current[t.id] } : t))
  });

  const refreshPanel = useCallback(async () => {
    const uid = ownerRef.current;
    if (!uid) return;
    try {
      const r = await fetch(`${API}/api/me?userId=${encodeURIComponent(uid)}`);
      setPanel((await r.json()) as Panel);
    } catch {
      /* panel refresh is best-effort */
    }
  }, []);

  const loadDetail = useCallback(async (id: string, quiet = false) => {
    if (!quiet) setDetailLoading(true);
    try {
      const viewer = ownerRef.current;
      const r = await fetch(`${API}/api/twins/${encodeURIComponent(id)}${viewer ? `?viewer=${encodeURIComponent(viewer)}` : ""}`);
      if (r.ok) setDetail((await r.json()) as TwinDetail);
    } catch {
      /* inspector refresh is best-effort */
    } finally {
      setDetailLoading(false);
    }
  }, []);

  // Who am I here? The local owner and their active main twin. No main twin yet → first-run setup.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(`${API}/api/village`);
        const v = (await r.json()) as VillageInfo;
        if (cancelled) return;
        if (!v.mainTwinId) {
          router.replace("/setup");
          return;
        }
        ownerRef.current = v.ownerId;
        setUserId(v.ownerId);
        setMyTwinId(v.mainTwinId);
        setAiConfigured(v.aiConfigured);
      } catch {
        /* backend not up yet — the "Connecting…" screen stays */
      }
    })();
    return () => { cancelled = true; };
  }, [router]);

  useEffect(() => {
    if (userId) refreshPanel();
  }, [userId, refreshPanel]);

  // The return moment: open on your own twin's card (its recent life).
  useEffect(() => {
    if (myTwinId && !autoSelected.current) {
      autoSelected.current = true;
      setSelectedId(myTwinId);
    }
  }, [myTwinId]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    setDetail((d) => (d?.id === selectedId ? d : null));
    void loadDetail(selectedId);
    const h = setInterval(() => void loadDetail(selectedId, true), 15_000);
    return () => clearInterval(h);
  }, [selectedId, loadDetail]);

  /**
   * Episode playback: frames advance the world; every NEW spoken line joins the
   * caption queue (shown one at a time, long enough to read — see captions.ts).
   */
  const playEpisode = useCallback(
    async (frames: WorldState[]) => {
      const gen = ++playGen.current;
      const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const prevSay: Record<string, string | null> = {};
      for (const t of stateRef.current?.twins ?? []) prevSay[t.id] = t.say;

      for (const f of frames) {
        if (playGen.current !== gen) return;
        setState(withLiveOrders(f));
        const fresh = f.twins.filter((t) => t.say && t.say !== prevSay[t.id]);
        for (const t of f.twins) prevSay[t.id] = t.say;
        if (fresh.length > 0) {
          setCaptionQueue((q) => enqueueCaptions(q, fresh.map((t) => ({ twinId: t.id, name: t.name, color: hexColor(t.colorHex), text: t.say! }))));
        }
        await sleep(QUIET_FRAME_MS);
      }
      if (playGen.current !== gen) return;
      refreshPanel();
    },
    [refreshPanel]
  );

  // the caption bar: next waiting line when the bar is free; each stays captionMs(text)
  useEffect(() => {
    if (caption || captionQueue.length === 0) return;
    const [next, ...rest] = captionQueue;
    setCaptionQueue(rest);
    setCaption(next);
    setSpeakingId(next.twinId);
  }, [caption, captionQueue]);
  useEffect(() => {
    if (!caption) return;
    const h = setTimeout(() => {
      setCaption(null);
      setSpeakingId(null);
    }, captionMs(caption.text));
    return () => clearTimeout(h);
  }, [caption]);

  /** The open card (if any) — on start and after every (re)connect, since pushes were missed meanwhile. */
  const loadInvitation = useCallback(async () => {
    try {
      const r = await fetch(`${API}/api/invitation`);
      if (r.ok) setInvitation((await r.json()) as InvitationView | null);
    } catch {
      /* the next "invitation" push brings it */
    }
  }, []);

  const answerInvitation = async (id: string, a: InvitationAnswer) => {
    try {
      await fetch(`${API}/api/invitations/${encodeURIComponent(id)}/answer`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(a)
      });
    } catch {
      /* the card stays; the twin decides by itself in time */
    }
  };

  useEffect(() => {
    const socket = io(API, { transports: ["websocket", "polling"] });
    socketRef.current = socket;
    socket.on("connect", () => {
      setLive(true);
      void loadInvitation();
    });
    socket.on("disconnect", () => {
      setLive(false);
      setMyTalk(null); // a talk can't go on while nobody watches; the server ends it
    });
    socket.on("invitation", (inv: InvitationView | null) => setInvitation(inv));
    // a live talk: EVERY line goes on the caption bar, in the speaker's colour
    socket.on("talk_lines", ({ lines }: TalkLinesEvent) => {
      if (!lines?.length) return;
      const twins = stateRef.current?.twins ?? [];
      setCaptionQueue((q) =>
        enqueueCaptions(
          q,
          lines.map((l) => {
            const t = twins.find((x) => x.id === l.twinId);
            return { twinId: l.twinId, name: l.name, color: t ? hexColor(t.colorHex) : C.text, text: l.text };
          })
        )
      );
    });
    socket.on("talk_state", (e: TalkStateEvent) => {
      const me = myTwinIdRef.current;
      if (me && e.twinIds.includes(me)) {
        setMyTalk((cur) => (e.ended ? (cur?.talkId === e.talkId ? null : cur) : e));
      }
      if (e.ended) setTalksVersion((v) => v + 1); // the finished talk is now in the Talks tab
    });
    socket.on("world", (w: WorldState) => {
      if (w.twins.length === 0) {
        router.replace("/setup"); // everyone was removed: this tab starts over too, like a reload does
        return;
      }
      absorbOrders(w);
      const c = w.clock;
      if (c) setClock((cur) => (cur && cur.speed === c.speed && cur.realAt === c.realAt ? cur : c));
      setState(withLiveOrders(w));
    });
    socket.on("day", ({ frames }: { frames: WorldState[] }) => {
      absorbOrders(frames[frames.length - 1]); // newest snapshot at the time it was sent
      setTalksVersion((v) => v + 1); // Talks tab refreshes its list
      void playEpisode(frames);
    });
    return () => {
      playGen.current += 1; // cancel any in-flight playback
      socket.disconnect();
      socketRef.current = null;
    };
  }, [playEpisode, loadInvitation]);

  /**
   * Auto-pause: while any browser is connected the server keeps the village —
   * and its AI calls — running. A tab hidden for a minute, or left without any
   * input for 10 minutes, disconnects; the owner's click / key / return resumes.
   */
  useEffect(() => {
    let lastInputAt = Date.now();
    let hiddenSince: number | null = document.hidden ? Date.now() : null;
    let pausedNow = false;
    const pause = () => {
      if (pausedNow) return;
      pausedNow = true;
      playGen.current += 1;
      setCaptionQueue([]); // nobody is watching: don't replay old lines on return
      setCaption(null);
      socketRef.current?.disconnect();
      setPaused(true);
    };
    const resume = () => {
      lastInputAt = Date.now();
      if (!pausedNow) return;
      pausedNow = false;
      hiddenSince = null;
      socketRef.current?.connect();
      setPaused(false);
    };
    const onInput = () => {
      if (pausedNow) resume();
      else lastInputAt = Date.now();
    };
    const onMove = () => { if (!pausedNow) lastInputAt = Date.now(); }; // a moving mouse alone doesn't resume
    const onVisibility = () => {
      if (document.hidden) hiddenSince = Date.now();
      else {
        hiddenSince = null;
        resume();
      }
    };
    const check = () => {
      if (!pausedNow && shouldPause({ hidden: document.hidden, hiddenSince, lastInputAt, now: Date.now() })) pause();
    };
    const h = setInterval(check, 5_000);
    window.addEventListener("pointerdown", onInput);
    window.addEventListener("keydown", onInput);
    window.addEventListener("wheel", onMove, { passive: true });
    window.addEventListener("touchstart", onInput, { passive: true });
    window.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(h);
      window.removeEventListener("pointerdown", onInput);
      window.removeEventListener("keydown", onInput);
      window.removeEventListener("wheel", onMove);
      window.removeEventListener("touchstart", onInput);
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // ---- my twin + its order ----
  const myView = state?.twins.find((t) => t.id === myTwinId) ?? null;
  // only the player's own orders — not actions the twin's AI picked by itself
  const myOrder = myView?.order && !myView.order.auto ? myView.order : null;
  const myOrderKey = orderKeyOf(myOrder);
  const myOrderRef = useRef(myOrder);
  myOrderRef.current = myOrder;
  const progress = orderProgress(myOrder, arrivedKey, talkingKey);

  // the open card keeps up with the live world, not only with its own 15-second refresh
  const shown = state?.twins.find((t) => t.id === selectedId);
  const shownKey = shown ? `${shown.id}|${orderKeyOf(shown.order)}|${shown.order?.arrivedAt ?? ""}|${zoneOfTile(shown.col, shown.row)}` : "";
  useEffect(() => {
    if (shownKey && selectedIdRef.current) void loadDetail(selectedIdRef.current, true);
  }, [shownKey, loadDetail]);

  useEffect(() => {
    if (!myOrderKey) {
      // order over: the same order given again later is a new trip
      arrivedKeyRef.current = "";
      setArrivedKey("");
      setTalkingKey("");
    }
  }, [myOrderKey]);

  // a caption line from my twin after it found its target = they're talking
  useEffect(() => {
    if (myOrder?.kind === "talk_to" && arrivedKey === myOrderKey && speakingId === myTwinId) setTalkingKey(myOrderKey);
  }, [speakingId, myOrder, arrivedKey, myOrderKey, myTwinId]);

  const onOrderArrive = useCallback(
    (twinId: string, status: string, issuedAt: string | null) => {
      const mine = twinId === myTwinId && myOrderRef.current;
      const key = mine ? orderKeyOf(myOrderRef.current!) : "";
      // a remounted scene, or a new page, re-reports the same arrival
      const firstTime = mine && key !== arrivedKeyRef.current && !myOrderRef.current?.arrivedAt;
      if (firstTime) {
        arrivedKeyRef.current = key;
        setChatEvent({ id: `arrive-${Date.now()}`, text: /^[✅⏳]/u.test(status) ? status : `✅ ${status}` });
        setArrivedKey(key);
      }
      // every twin: energy starts changing now (the server ignores repeats);
      // "talk to X": the owner's conversation starts the moment the twin gets there
      const talk = firstTime && myOrderRef.current?.kind === "talk_to" && userId;
      if (!issuedAt && !talk) return;
      void fetch(`${API}/api/order/arrived`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ twinId, issuedAt, ...(talk ? { userId } : {}) })
      })
        .then(() => { if (twinId === selectedIdRef.current) void loadDetail(twinId, true); })
        .catch(() => { /* energy then counts from a walk guess; the talk has a fallback timer */ });
    },
    [myTwinId, userId, loadDetail]
  );

  const select = useCallback((id: string | null, focus = false) => {
    setSelectedId(id);
    if (id && focus) setFocusRequest((f) => ({ id, n: (f?.n ?? 0) + 1 }));
  }, []);

  const onPhase = useCallback((id: string, phase: PlacePhase | null) => setPhases((p) => ({ ...p, [id]: phase })), []);

  const changeSpeed = async (speed: Speed) => {
    try {
      const r = await fetch(`${API}/api/speed`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ speed }) });
      if (r.ok) setClock((await r.json()) as VillageClock);
    } catch {
      /* the speed stays as it is */
    }
  };

  const showPlace = useCallback((zone: string) => setFocusRequest((f) => ({ zone, n: (f?.n ?? 0) + 1 })), []);

  const resolveApproval = async (id: string, approve: boolean) => {
    await fetch(`${API}/api/approvals/${id}/resolve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ approve })
    });
    await refreshPanel();
  };

  // ---- HUD data ----
  const popularity = useMemo(() => new Map((panel?.leaderboard ?? []).map((r) => [r.twinId, r.popularity])), [panel]);

  const villagers: VillagerRow[] = useMemo(
    () =>
      (state?.twins ?? [])
        .map((t) => {
          const isMine = t.id === myTwinId;
          const arrived = Boolean(t.order?.arrivedAt) || (isMine && arrivedKey === orderKeyOf(t.order));
          const speaking = t.id === speakingId;
          return {
            id: t.id,
            name: t.name,
            colorHex: t.colorHex,
            zone: zoneOfTile(t.col, t.row),
            zoneLabel: ZONE_DISPLAY[zoneOfTile(t.col, t.row)] ?? "",
            tired: (t.stamina ?? MAX_STAMINA) < TIRED_BELOW,
            status: speaking ? "💬 Talking" : t.order ? orderStatus(t.order, arrived, phases[t.id] ?? null) : "Roaming",
            tone: speaking ? ("blue" as const) : t.order ? ("amber" as const) : ("grey" as const),
            isMine,
            popularity: popularity.get(t.id)
          };
        })
        .sort((a, b) => Number(b.isMine) - Number(a.isMine) || (b.popularity ?? 0) - (a.popularity ?? 0)),
    [state, myTwinId, arrivedKey, speakingId, popularity, phases]
  );

  const inspectorOpen = selectedId !== null;
  const myPhase = (myTwinId && phases[myTwinId]) || null;
  // the server can't see who waits and who rides; this page can
  const shownPhase = (shown && phases[shown.id]) || null;

  return (
    <main>
      {state ? (
        <VillageCanvas
          state={state}
          myTwinId={myTwinId}
          speakingTwinId={speakingId}
          selectedId={selectedId}
          onSelect={(id) => select(id)}
          onOrderArrive={onOrderArrive}
          onPhase={onPhase}
          clock={clock ?? REAL_TIME}
          focusRequest={focusRequest}
          controlsRight={inspectorOpen ? 16 + INSPECTOR_WIDTH + 12 : 16}
          paused={paused}
        />
      ) : (
        <div style={{ position: "fixed", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", color: C.muted, fontSize: 14 }}>
          Connecting to the village…
        </div>
      )}

      <TopBar
        live={live}
        items={(state?.twins ?? []).map((t) => ({ id: t.id, name: t.name, colorHex: t.colorHex, sub: ZONE_DISPLAY[zoneOfTile(t.col, t.row)] ?? "" }))}
        onPick={(id) => select(id, true)}
        me={myView ? { name: myView.name, colorHex: myView.colorHex } : null}
        settingsHref="/settings"
        time={clock}
        onSpeed={(s) => void changeSpeed(s)}
      />

      {!aiConfigured && (
        <a
          href="/settings?tab=ai"
          style={{
            position: "fixed", top: 80, left: "50%", transform: "translateX(-50%)", zIndex: Z.card + 1,
            padding: "8px 14px", ...card, fontSize: 13, color: C.text, textDecoration: "none"
          }}
        >
          🤖 No AI model yet — twins only follow simple orders. <b style={{ color: C.blue }}>Choose your AI →</b>
        </a>
      )}


      {/* ---- needs your decision: the invitation card + owner-gated big moves ---- */}
      {(invitation || (panel && panel.approvals.length > 0)) && (
        <div
          style={{
            position: "fixed", top: 80, left: "50%", transform: "translateX(-50%)", zIndex: Z.card + 2,
            width: "min(420px, calc(100vw - 32px))", display: "flex", flexDirection: "column", gap: 8
          }}
        >
          {invitation && (
            <InvitationCard invitation={invitation} onAnswer={(a) => answerInvitation(invitation.id, a)} />
          )}
          {panel?.approvals.map((a) => (
            <ApprovalCard key={a.id} text={approvalText(a)} onApprove={() => resolveApproval(a.id, true)} onDecline={() => resolveApproval(a.id, false)} />
          ))}
        </div>
      )}

      {inspectorOpen && (
        <Inspector
          detail={
            // the server can't know when my twin arrived — the live world does
            detail && detail.id === myTwinId
              ? { ...detail, orderStatus: myOrder ? orderStatus(myOrder, progress.arrived, myPhase) : null, onTheWay: detail.onTheWay && !progress.arrived && !myPhase }
              : detail && shown?.order && shownPhase && shown.id === detail.id
                ? { ...detail, orderStatus: orderStatus(shown.order, true, shownPhase), onTheWay: false }
                : detail
          }
          loading={detailLoading && !detail}
          isMine={detail?.isMine ?? selectedId === myTwinId}
          onClose={() => select(null)}
          onFocus={() => selectedId && select(selectedId, true)}
          onSelect={(id) => select(id, true)}
          onPlace={showPlace}
          style={{ top: 80, width: INSPECTOR_WIDTH, maxHeight: "calc(100vh - 96px - 340px)", minHeight: 0 }}
        />
      )}

      {/* ---- TALK: chat with your twin (v3 core loop) ---- */}
      {userId && (
        <TwinChat
          userId={userId}
          twinName={panel?.twin?.name ?? null}
          order={myOrder}
          status={myOrder && myPhase ? orderStatus(myOrder, progress.arrived, myPhase) : null}
          event={chatEvent}
          whisperTo={myTalk ? (myView?.name ?? panel?.twin?.name ?? "your twin") : null}
        />
      )}

      {/* ---- bottom centre: reality-show captions + my twin's order progress ---- */}
      <div
        style={{
          position: "fixed", bottom: 16, left: "50%", transform: "translateX(-50%)", zIndex: Z.card,
          width: "min(540px, calc(100vw - 32px))", display: "flex", flexDirection: "column", gap: 10, pointerEvents: "none"
        }}
      >
        <CaptionBar caption={caption} />
        {myView && (
          <div style={{ pointerEvents: "auto" }}>
            <OrderTracker
              twinName={myView.name}
              order={myOrder}
              arrived={progress.arrived}
              talking={progress.talking}
              phase={myPhase}
              issuedAt={progress.issuedAt}
            />
          </div>
        )}
      </div>

      <VillagerList villagers={villagers} selectedId={selectedId} onSelect={(id) => select(id, true)} onPlace={showPlace} talksVersion={talksVersion} />

      {/* ---- auto-pause: nobody watching → no AI spending ---- */}
      {paused && (
        <div
          role="button"
          tabIndex={0}
          aria-label="Continue the village"
          style={{
            position: "fixed", inset: 0, zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center",
            background: "rgba(16,24,40,0.45)", backdropFilter: "blur(3px)", cursor: "pointer", padding: 16
          }}
        >
          <div style={{ ...card, padding: "20px 24px", maxWidth: 420, textAlign: "center", color: C.text, fontSize: 15, lineHeight: 1.5 }}>
            <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 6 }}>⏸ Your village is resting</div>
            No AI is used while it&apos;s paused. Click anywhere to continue.
          </div>
        </div>
      )}

    </main>
  );
}
