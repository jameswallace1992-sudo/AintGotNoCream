"use client";

import { CalendarDays, ChefHat, ClipboardList, HandCoins, Plus, Receipt, UserRoundPlus, UsersRound, Utensils, UtensilsCrossed, WalletCards } from "lucide-react";
import Image from "next/image";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { Snapshot } from "@/lib/model";
import { api, ApiError, Copy, Feedback, messageFor, Modal, PersonSelect, SaveFeedback, send, type Notice, type Save } from "./ui";
import { EventSection } from "./event-section";
import { Availability } from "./availability";
import { Orders } from "./orders";
import { Expenses } from "./expenses";
import { Summary } from "./summary";

const sections = [
  { name: "Event", icon: Utensils },
  { name: "Availability", icon: CalendarDays },
  { name: "Pre-order", icon: ClipboardList },
  { name: "On the night", icon: WalletCards },
  { name: "Summary", icon: Receipt },
] as const;
type Section = (typeof sections)[number]["name"];
type Toast = { message: string; error: boolean };
const remembered = "meal:last-event";
const participantKey = (value: string) => `meal:${value}:person`;

function store(key: string, value?: string) {
  try {
    if (value === undefined) return localStorage.getItem(key) ?? "";
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch { /* browser storage is optional */ }
  return "";
}

function Brand({ onHome }: { onHome: () => void }) {
  return <button className="brand" type="button" onClick={onHome}>
    <span className="brand-icon"><UtensilsCrossed size={20} strokeWidth={1.8} aria-hidden /></span>
    <span>Ain&apos;t got no cream<span className="brand-period">.</span></span>
  </button>;
}

export function Planner({ inviteCode }: { inviteCode: string }) {
  const [event, setEvent] = useState<Snapshot | null>(null);
  const latest = useRef<Snapshot | null>(null);
  const [mode, setMode] = useState<"create" | "join">(inviteCode ? "join" : "create");
  const [joinCode, setJoinCode] = useState(inviteCode);
  const [lastCode, setLastCode] = useState("");
  const [person, setPerson] = useState("");
  const [section, setSection] = useState<Section>("Event");
  const [invite, setInvite] = useState(false);
  const [password, setPassword] = useState("");
  const [picker, setPicker] = useState(false);
  const [feedback, setFeedback] = useState<Toast>({ message: "", error: false });
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);

  const notify: Notice = useCallback((message, error = false) => setFeedback({ message, error }), []);

  const setSnapshot = useCallback((snapshot: Snapshot) => {
    latest.current = snapshot;
    setEvent(snapshot);
  }, []);

  const activate = useCallback((snapshot: Snapshot) => {
    const savedPerson = store(participantKey(snapshot.code));
    setSnapshot(snapshot);
    store(remembered, snapshot.code);
    setLastCode(snapshot.code);
    setPerson(snapshot.state.participants.some(p => p.id === savedPerson) ? savedPerson : "");
    setSection("Event");
    const url = new URL(window.location.href);
    url.searchParams.set("code", snapshot.code);
    window.history.replaceState(null, "", url);
  }, [setSnapshot]);

  useEffect(() => {
    const code = inviteCode || store(remembered);
    if (!code || !/^[0-9A-F]{10}$/.test(code)) return;
    let active = true;
    void api<Snapshot>(`/api/events/${code}`).then(snapshot => {
      if (active && !latest.current) activate(snapshot);
    }).catch(() => { if (active && !inviteCode) setLastCode(code); });
    return () => { active = false; };
  }, [activate, inviteCode]);

  const eventCode = event?.code;
  useEffect(() => {
    if (!eventCode) return;
    let active = true;
    async function refresh() {
      if (document.hidden || saving.current) return;
      try {
        const snapshot = await api<Snapshot>(`/api/events/${eventCode}`);
        const current = latest.current;
        if (active && !saving.current && current && current.code === eventCode && snapshot.version > current.version) setSnapshot(snapshot);
      } catch (error) {
        if (active && error instanceof ApiError && [401, 404].includes(error.status)) {
          latest.current = null;
          setEvent(null);
          setPicker(false);
          setInvite(false);
          setMode("join");
          setJoinCode(eventCode ?? "");
          notify(error.message, true);
        }
      }
    }
    const timer = window.setInterval(refresh, 12_000);
    window.addEventListener("focus", refresh);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [eventCode, notify, setSnapshot]);

  const save: Save = async (change, message = "Saved") => {
    const base = latest.current;
    if (!base || saving.current) return null;
    saving.current = true;
    setBusy(true);
    try {
      const state = change(base.state);
      const result = await api<Snapshot>(`/api/events/${base.code}`, send("PATCH", { version: base.version, state }));
      if (latest.current?.code === base.code) setSnapshot(result);
      notify(message);
      return result;
    } catch (error) {
      if (error instanceof ApiError && error.latest && latest.current?.code === base.code) setSnapshot(error.latest);
      notify(messageFor(error), true);
      return null;
    } finally { saving.current = false; setBusy(false); }
  };

  function home() {
    latest.current = null;
    setEvent(null);
    setPassword("");
    setInvite(false);
    setPicker(false);
    setFeedback({ message: "", error: false });
    window.history.replaceState(null, "", window.location.pathname);
  }

  async function enter(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    setBusy(true);
    setFeedback({ message: "", error: false });
    const values = new FormData(form.currentTarget);
    try {
      if (mode === "create") {
        const result = await api<{ snapshot: Snapshot; password: string }>("/api/events", send("POST", { name: values.get("name") }));
        activate(result.snapshot);
        setPassword(result.password);
        setInvite(true);
      } else {
        const supplied = String(values.get("password") ?? "");
        const result = await api<Snapshot>("/api/events", send("PUT", { code: joinCode, password: supplied }));
        activate(result);
        setPassword(supplied);
        setPicker(true);
      }
    } catch (error) { notify(messageFor(error), true); }
    finally { setBusy(false); }
  }

  async function resume() {
    setBusy(true);
    try { activate(await api<Snapshot>(`/api/events/${lastCode}`)); }
    catch { setJoinCode(lastCode); setMode("join"); notify("Enter the password to reopen this event.", true); }
    finally { setBusy(false); }
  }

  function selectPerson(id: string) {
    setPerson(id);
    if (event) store(participantKey(event.code), id);
  }

  async function addPerson(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    const name = String(new FormData(form.currentTarget).get("person-name") ?? "").trim();
    if (!name) return;
    const id = crypto.randomUUID();
    if (await save(state => ({ ...state, participants: [...state.participants, { id, name, attending: "pending" }] }), "Participant added")) {
      selectPerson(id);
      setPicker(false);
    }
  }

  const link = event && typeof window !== "undefined" ? new URL(`?code=${event.code}`, window.location.href).href : "";
  const invitation = event ? `Join ${event.state.details.name} on Ain't got no cream.\n${link}\nEvent code: ${event.code}${password ? `\nPassword: ${password}` : "\nAsk the person who invited you for the event password."}` : "";
  return <SaveFeedback.Provider value={feedback.error ? feedback.message : ""}>
    <header className="site-header"><div className="header-inner"><Brand onHome={home} /></div></header>
    {!event ? <main className="landing shell">
      <div className="hero">
        <div className="hero-copy">
          <p className="eyebrow"><span /> GROUP MEAL PLANNER</p>
          <h1>Ain&apos;t got<br /><em>no cream.</em></h1>
          <p className="intro">Get everyone round the table. Find a date, collect orders and split the bill in one place.</p>
          <div className="entry">
            <div className="segments" aria-label="Event access">
              <button type="button" className={mode === "create" ? "active" : ""} aria-pressed={mode === "create"} onClick={() => setMode("create")}><Plus size={17} /> Create an event</button>
              <button type="button" className={mode === "join" ? "active" : ""} aria-pressed={mode === "join"} onClick={() => setMode("join")}><UsersRound size={17} /> Join an event</button>
            </div>
            <form onSubmit={enter} key={mode} className="entry-form">
              {mode === "create" ? <label>Event name<input name="name" placeholder="e.g. Friday curry night" required maxLength={160} /></label> : <>
                <label>Event code<input name="code" placeholder="10-character code" autoCapitalize="characters" value={joinCode} onChange={e => setJoinCode(e.target.value.toUpperCase())} minLength={10} maxLength={10} required /></label>
                <label>Event password<input name="password" type="password" autoComplete="current-password" maxLength={128} required /></label>
              </>}
              <button className="button primary wide" type="submit" disabled={busy}>{busy ? "Opening…" : mode === "create" ? "Create event" : "Join event"}</button>
            </form>
            <Feedback {...feedback} />
            {lastCode && <button className="text-button" type="button" onClick={resume} disabled={busy}>Reopen last event</button>}
          </div>
        </div>
        <div className="hero-image">
          <Image src="/shared-table.webp" alt="Curry, rice and naan shared around a dinner table" fill priority unoptimized sizes="(max-width: 760px) 90vw, 520px" />
        </div>
      </div>
      <div className="landing-features">
        <div><span className="feature-icon"><CalendarDays size={21} /></span><div><h2>Find a date</h2><p>See when everyone’s free.</p></div></div>
        <div><span className="feature-icon"><ChefHat size={22} /></span><div><h2>Collect orders</h2><p>Choose from the restaurant menu.</p></div></div>
        <div><span className="feature-icon"><HandCoins size={22} /></span><div><h2>Split the bill</h2><p>Work out who owes what.</p></div></div>
      </div>
    </main> : <main className="workspace shell">
      <div className="event-banner">
        <div><p className="eyebrow"><span />{event.state.details.restaurant || "GROUP MEAL"}</p><h1>{event.state.details.name}</h1></div>
        <div className="button-row"><button className="button secondary" type="button" onClick={() => setPicker(true)}><UsersRound size={17} />{event.state.participants.find(p => p.id === person)?.name ?? "Choose participant"}</button>
          <button className="button primary" type="button" onClick={() => setInvite(true)}><UserRoundPlus size={17} /> Invite</button></div>
      </div>
      <nav className="event-nav" aria-label="Event sections">
        {sections.map(({ name, icon: Icon }) => <button key={name} type="button" aria-current={section === name ? "page" : undefined} onClick={() => { setSection(name); setFeedback({ message: "", error: false }); window.scrollTo(0, 0); }}>
          <Icon size={20} /><span>{name}</span>
        </button>)}
      </nav>
      {feedback.message && <div className="workspace-feedback"><Feedback {...feedback} /></div>}
      <fieldset className="section-content" disabled={busy} key={`${event.code}:${section}`}>
        {section === "Event" && <EventSection event={event} save={save} notify={notify} onDeleted={() => { store(remembered, ""); setLastCode(""); home(); notify("Event deleted."); }} />}
        {section === "Availability" && <Availability state={event.state} save={save} />}
        {section === "Pre-order" && <Orders event={event} person={person} selectPerson={selectPerson} save={save} notify={notify} />}
        {section === "On the night" && <Expenses state={event.state} stage="night" save={save} notify={notify} />}
        {section === "Summary" && <Summary event={event} save={save} notify={notify} />}
      </fieldset>
    </main>}
    {event && invite && <Modal title="Invite your group" close={() => { setInvite(false); if (!person && !event.state.participants.length) setPicker(true); }}>
      <p>Share the link and password with your group. Everyone with access can edit the event.</p>
      <div className="invite-field"><label>Event code<input value={event.code} readOnly /></label><Copy label="Copy code" text={event.code} notify={notify} /></div>
      {password && <div className="invite-field"><label>Event password<input value={password} readOnly /></label><Copy label="Copy password" text={password} notify={notify} /></div>}
      {!password && <p>Use your original event password when inviting someone.</p>}
      <div className="invite-field"><label>Invitation link<input value={link} readOnly /></label><Copy label="Copy link" text={link} notify={notify} /></div>
      <details className="disclosure"><summary>Invitation message</summary><textarea readOnly value={invitation} rows={5} aria-label="Invitation message" /></details>
      <Copy label="Copy invitation" text={invitation} notify={notify} />
    </Modal>}
    {event && picker && <Modal title="Who are you ordering for?" close={() => setPicker(false)}>
      {event.state.participants.length > 0 && <PersonSelect people={event.state.participants} personId={person} onChange={id => { selectPerson(id); setPicker(false); }} />}
      <form onSubmit={addPerson} className="stack"><label>Add a participant<input name="person-name" placeholder="Your name" required maxLength={160} /></label><button className="button primary" type="submit" disabled={busy}>Add participant</button></form>
    </Modal>}
  </SaveFeedback.Provider>;
}
