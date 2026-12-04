"use client";

import { CalendarCheck, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { rankDates } from "@/lib/bill";
import type { EventState, Participant, ResponseValue } from "@/lib/model";
import { Card, dateLabel, Empty, PersonSelect, type Save } from "./ui";

const labels = { yes: "Available", no: "Unavailable", maybe: "Unsure" } as const;

export function Availability({ state, save }: { state: EventState; save: Save }) {
  const [dateEntry, setDateEntry] = useState("");
  const [only, setOnly] = useState("");
  const ranked = rankDates(state);
  const ties = ranked.filter(date => date.recommended).length;
  const chosen = state.dates.find(date => date.id === state.confirmedId);
  const people = only ? state.participants.filter(person => person.id === only) : state.participants;

  async function propose(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    if (!dateEntry) return;
    if (await save(current => ({ ...current, dates: [...current.dates, { id: crypto.randomUUID(), time: new Date(dateEntry).toISOString() }] }), "Date added")) setDateEntry("");
  }

  function respond(personId: string, dateId: string, value: string) {
    void save(current => {
      const rest = current.responses.filter(r => r.personId !== personId || r.dateId !== dateId);
      return { ...current, responses: value ? [...rest, { personId, dateId, value: value as ResponseValue }] : rest };
    }, "Availability saved");
  }

  function confirm(id: string | null) {
    void save(current => current.confirmedId === id ? current : {
      ...current, confirmedId: id, participants: current.participants.map(person => ({ ...person, attending: "pending" })),
    }, id ? "Event date confirmed" : "Date confirmation cleared");
  }

  function remove(id: string) {
    void save(current => ({ ...current, dates: current.dates.filter(date => date.id !== id), responses: current.responses.filter(r => r.dateId !== id),
      confirmedId: current.confirmedId === id ? null : current.confirmedId,
      participants: current.confirmedId === id ? current.participants.map(person => ({ ...person, attending: "pending" })) : current.participants,
    }), "Proposed date removed");
  }

  function attendance(person: Participant) {
    return <select aria-label={`${person.name}’s attendance on ${chosen ? dateLabel(chosen.time) : "the confirmed date"}`} value={person.attending} onChange={e => {
      const attending = e.target.value as typeof person.attending;
      void save(current => ({ ...current, participants: current.participants.map(p => p.id === person.id ? { ...p, attending } : p) }), "Attendance saved");
    }}><option value="pending">Awaiting confirmation</option><option value="yes">Attending</option><option value="no">Not attending</option></select>;
  }

  function response(person: Participant, date: EventState["dates"][number]) {
    const value = state.responses.find(r => r.personId === person.id && r.dateId === date.id)?.value ?? "";
    return <select aria-label={`${person.name}’s availability on ${dateLabel(date.time)}`} className={value ? `select-${value}` : ""} value={value} onChange={e => respond(person.id, date.id, e.target.value)}>
      <option value="">Unanswered</option>{Object.entries(labels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
    </select>;
  }

  return <>
    <Card title="Availability" subtitle="Propose a few dates and record when each person can make it.">
      <form className="inline-form" onSubmit={propose}>
        <label>Proposed date and time<input type="datetime-local" value={dateEntry} onChange={event => setDateEntry(event.target.value)} required /></label>
        <button className="button primary" type="submit"><Plus size={16} /> Add date</button>
      </form>
    </Card>
    {ranked.length > 0 && <Card title="Date ranking" subtitle="Ranked by available people first, then by unsure responses.">
      <ul className="plain-list rank-list">{ranked.map(date => <li key={date.id}>
        <div><strong>{dateLabel(date.time)}</strong><div className="tags">
          <span className="status yes">{date.yes} available</span><span className="status maybe">{date.maybe} unsure</span>
          <span className="status no">{date.no} unavailable</span><span className="status">{date.outstanding} unanswered</span>
        </div></div>
        <div className="button-row">
          {date.recommended && <span className="status yes">{ties > 1 ? "Tied best" : "Recommended"}</span>}
          {state.confirmedId === date.id ? <button className="button secondary" onClick={() => confirm(null)} type="button">Clear confirmation</button> :
            <button className="button secondary" onClick={() => confirm(date.id)} type="button"><CalendarCheck size={17} /> Confirm date</button>}
          <button type="button" className="button quiet icon-only" aria-label={`Remove ${dateLabel(date.time)}`} onClick={() => remove(date.id)}><Trash2 size={17} /></button>
        </div>
      </li>)}</ul>
    </Card>}
    <Card title="Responses" actions={state.participants.length > 4 ? <PersonSelect people={[{ id: "all", name: "Everyone", attending: "pending" }, ...state.participants]} personId={only || "all"} onChange={id => setOnly(id === "all" ? "" : id)} label="Show" /> : undefined}>
      {people.length === 0 ? <Empty>Add participants in the Event section first.</Empty> : state.dates.length === 0 ? <Empty>Propose a date to start collecting responses.</Empty> :
        <>
        <div className="availability-matrix"><table>
          <thead><tr><th scope="col">Participant</th>{chosen && <th scope="col">Attendance</th>}
            {state.dates.map(date => <th scope="col" key={date.id}>{dateLabel(date.time)}</th>)}</tr></thead>
          <tbody>{people.map(person => <tr key={person.id}><th scope="row">{person.name}</th>{chosen && <td>{attendance(person)}</td>}
            {state.dates.map(date => <td key={date.id}>{response(person, date)}</td>)}</tr>)}</tbody>
        </table></div>
        <div className="availability-people">{people.map(person => <div className="availability-person" key={person.id}>
          <div className="person-title"><h3>{person.name}</h3>
            {chosen && <label>Attending on {dateLabel(chosen.time)}?{attendance(person)}</label>}
          </div>
          <div className="response-grid">{state.dates.map(date => <label key={date.id}>{dateLabel(date.time)}{response(person, date)}</label>)}</div>
        </div>)}</div>
        </>}
    </Card>
  </>;
}
