"use client";

import type { ReactNode } from "react";
import { AlertCircle, ArrowDownToLine, Check, Clipboard, X } from "lucide-react";
import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import type { EventState, Participant, Snapshot } from "@/lib/model";

export type Save = (change: (state: EventState) => EventState, message?: string) => Promise<Snapshot | null>;
export type Notice = (message: string, error?: boolean) => void;
export const SaveFeedback = createContext("");

export class ApiError extends Error {
  constructor(message: string, public status: number, public latest?: Snapshot) { super(message); }
}

export async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...options });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(data?.error ?? "The request could not be completed. Try again.", response.status, data?.latest);
  return data as T;
}

export const send = (method: string, data: unknown): RequestInit => ({
  method, body: JSON.stringify(data), headers: { "Content-Type": "application/json" },
});
export const messageFor = (error: unknown) => error instanceof Error ? error.message : "Something went wrong. Try again.";
export const dateLabel = (time: string) => new Intl.DateTimeFormat("en-GB", {
  weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
}).format(new Date(time));
export const localTime = (time: string | null) => {
  if (!time) return "";
  const date = new Date(time);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

export function Card({ title, subtitle, actions, children, className = "" }: {
  title: string; subtitle?: string; actions?: ReactNode; children: ReactNode; className?: string;
}) {
  return <section className={`card ${className}`}>
    <div className="card-heading"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>{actions}</div>
    {children}
  </section>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function Feedback({ message, error }: { message: string; error?: boolean }) {
  if (!message) return null;
  return <div className={`feedback ${error ? "error" : "success"}`} role={error ? "alert" : "status"}>
    {error ? <AlertCircle size={18} /> : <Check size={18} />}<span>{message}</span>
  </div>;
}

export function Copy({ label, text, notify }: { label: string; text: string; notify: Notice }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(text); setCopied(true); }
    catch { notify("Clipboard access is unavailable. Select and copy the text directly.", true); }
  }
  return <button className="button secondary" type="button" onClick={copy}>
    {copied ? <Check size={16} /> : <Clipboard size={16} />}{copied ? "Copied" : label}
  </button>;
}

export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const error = useContext(SaveFeedback);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="modal-body">
      <div className="card-heading"><h2 id={titleId}>{title}</h2><button className="button quiet icon-only" type="button" onClick={close} aria-label="Close"><X size={20} /></button></div>
      {children}
      <Feedback message={error} error />
    </div>
  </dialog>;
}

export function PersonSelect({ people, personId, onChange, label = "Participant" }: {
  people: Participant[]; personId: string; onChange: (id: string) => void; label?: string;
}) {
  return <label>{label}<select value={personId} onChange={event => onChange(event.target.value)}>
    <option value="" disabled>Choose a participant</option>
    {people.map(person => <option key={person.id} value={person.id}>{person.name}{person.attending === "no" ? " (not attending)" : ""}</option>)}
  </select></label>;
}

export function Download({ url, label, notify }: { url: string; label: string; notify: Notice }) {
  const [busy, setBusy] = useState(false);
  async function download() {
    setBusy(true);
    try {
      const result = await fetch(url);
      if (!result.ok) throw new Error((await result.json().catch(() => null))?.error ?? "The download failed.");
      const name = result.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] ?? label;
      const objectUrl = URL.createObjectURL(await result.blob());
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
    } catch (error) { notify(messageFor(error), true); }
    finally { setBusy(false); }
  }
  return <button className="button secondary" type="button" onClick={download} disabled={busy}><ArrowDownToLine size={16} />{busy ? "Preparing…" : label}</button>;
}
