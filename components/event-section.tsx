"use client";

import { CalendarDays, ClipboardCheck, Pencil, Plus, Receipt, Trash2, UsersRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { calculateBill, pounds } from "@/lib/bill";
import { upsert, type EventState, type Participant, type Snapshot } from "@/lib/model";
import { Menus } from "./menus";
import { api, Card, dateLabel, Empty, Feedback, localTime, messageFor, Modal, send, type Notice, type Save } from "./ui";

export function EventSection({ event, save, notify, onDeleted }: { event: Snapshot; save: Save; notify: Notice; onDeleted: () => void }) {
  const state = event.state;
  const [editing, setEditing] = useState<EventState["details"] | null>(null);
  const [participant, setParticipant] = useState<Participant | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const chosen = state.dates.find(date => date.id === state.confirmedId);
  const expected = state.participants.filter(person => person.attending !== "no");
  const complete = expected.filter(person => state.orders.some(order => order.personId === person.id && order.complete)).length;
  const responses = state.participants.filter(person => state.dates.length > 0 &&
    state.dates.every(date => state.responses.some(response => response.personId === person.id && response.dateId === date.id))).length;
  const bill = calculateBill(state);

  async function editDetails(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    if (!editing) return;
    const data = new FormData(form.currentTarget);
    const read = (field: string) => String(data.get(field) ?? "").trim();
    const deadline = read("deadline");
    const changed = {
      name: read("name"), restaurant: read("restaurant"), address: read("address"), website: read("website"),
      notes: read("notes"), deadline: deadline ? new Date(deadline).toISOString() : null,
      serviceBps: Math.round(Number(read("service")) * 100),
    };
    const changes = Object.fromEntries(Object.entries(changed).filter(([key, value]) => {
      const original = editing[key as keyof typeof editing];
      return key === "deadline" ? localTime(original as string | null) !== deadline : original !== value;
    }));
    if (Object.keys(changes).length === 0 || await save(current => ({ ...current, details: { ...current.details, ...changes } }), "Event details saved")) setEditing(null);
  }

  async function editPerson(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    if (!participant) return;
    const name = String(new FormData(form.currentTarget).get("name") ?? "").trim();
    if (!name) return;
    if (await save(current => {
      const existing = current.participants.find(p => p.id === participant.id);
      return { ...current, participants: upsert(current.participants, { ...participant, ...existing, name }) };
    }, "Participant saved")) setParticipant(null);
  }

  async function deleteEvent(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    const data = new FormData(form.currentTarget);
    setDeleteBusy(true);
    setDeleteError("");
    try {
      await api(`/api/events/${event.code}`, send("DELETE", { confirm: data.get("confirmation") === "on", password: data.get("password") }));
      onDeleted();
    } catch (error) { setDeleteError(messageFor(error)); }
    finally { setDeleteBusy(false); }
  }

  return <>
    <div className="metrics" aria-label="Event overview">
      <div><CalendarDays /><span>Confirmed date</span><strong>{chosen ? dateLabel(chosen.time) : "To be decided"}</strong></div>
      <div><UsersRound /><span>Participants</span><strong>{state.participants.length}</strong></div>
      <div><ClipboardCheck /><span>Availability</span><strong>{responses}/{state.participants.length} answered</strong></div>
      <div><ClipboardCheck /><span>Pre-orders</span><strong>{complete}/{expected.length} complete</strong></div>
      <div><Receipt /><span>Estimated total</span><strong>{pounds(bill.total)}</strong></div>
    </div>
    <div className="event-grid">
      <Card title="Event details" actions={<button type="button" className="button secondary" onClick={() => setEditing(state.details)}><Pencil size={16} /> Edit details</button>}>
        <dl className="details-list">
          <div><dt>Restaurant</dt><dd>{state.details.restaurant || "Add a restaurant"}</dd></div>
          <div><dt>Address</dt><dd>{state.details.address || "To be added"}</dd></div>
          {state.details.website && <div><dt>Website</dt><dd><a href={state.details.website} target="_blank" rel="noreferrer">Visit restaurant website</a></dd></div>}
          <div><dt>Pre-order deadline</dt><dd>{state.details.deadline ? dateLabel(state.details.deadline) : "None set"}</dd></div>
          <div><dt>Service charge</dt><dd>{state.details.serviceBps / 100}%</dd></div>
          {state.details.notes && <div><dt>Notes</dt><dd className="multiline">{state.details.notes}</dd></div>}
        </dl>
      </Card>
      <Card title="Participants" actions={<button className="button secondary" type="button" onClick={() => setParticipant({ id: crypto.randomUUID(), name: "", attending: "pending" })}><Plus size={17} /> Add person</button>}>
        {state.participants.length ? <ul className="plain-list">
          {state.participants.map(person => <li key={person.id}><div><strong>{person.name}</strong><small>{person.attending === "yes" ? "Attending" : person.attending === "no" ? "Not attending" : "Attendance pending"}</small></div>
            <button className="button quiet icon-only" type="button" aria-label={`Edit ${person.name}`} onClick={() => setParticipant(person)}><Pencil size={16} /></button></li>)}
        </ul> : <Empty>Add the people you’re planning the meal with.</Empty>}
      </Card>
    </div>
    <Menus event={event} save={save} notify={notify} />
    <Card title="Event lifetime" subtitle="Events and their menus are automatically deleted after six calendar months without changes.">
      <button type="button" className="button danger" onClick={() => { setDeleting(true); setDeleteError(""); }}><Trash2 size={16} /> Delete event</button>
    </Card>
    {editing && <Modal title="Edit event details" close={() => setEditing(null)}>
      <form className="form-grid" onSubmit={editDetails}>
        <label>Event name<input name="name" defaultValue={editing.name} maxLength={160} required /></label>
        <label>Restaurant<input name="restaurant" defaultValue={editing.restaurant} maxLength={160} /></label>
        <label>Address<input name="address" defaultValue={editing.address} maxLength={500} /></label>
        <label>Website<input name="website" type="url" defaultValue={editing.website} placeholder="https://" maxLength={500} /></label>
        <label>Pre-order deadline<input name="deadline" type="datetime-local" defaultValue={localTime(editing.deadline)} /></label>
        <label>Service charge (%)<input name="service" type="number" min={0} max={100} step=".01" defaultValue={editing.serviceBps / 100} required /></label>
        <label className="full">Additional information<textarea name="notes" rows={3} defaultValue={editing.notes} maxLength={4000} /></label>
        <button className="button primary" type="submit">Save details</button>
      </form>
    </Modal>}
    {participant && <Modal title={participant.name ? "Edit participant" : "Add a participant"} close={() => setParticipant(null)}>
      <form className="stack" onSubmit={editPerson}><label>Name<input name="name" defaultValue={participant.name} maxLength={160} required /></label><button className="button primary" type="submit">Save participant</button></form>
    </Modal>}
    {deleting && <Modal title="Delete this event?" close={() => setDeleting(false)}>
      <p>Everyone will immediately lose access to this event. Its details, orders, payments and original menus are permanently removed by the next cleanup.</p>
      <form className="stack" onSubmit={deleteEvent}>
        <label>Event password<input name="password" type="password" autoComplete="current-password" maxLength={128} required /></label>
        <label className="check"><input type="checkbox" name="confirmation" required /> I confirm this event should be deleted.</label>
        <button type="submit" className="button danger" disabled={deleteBusy}>{deleteBusy ? "Deleting…" : "Permanently delete event"}</button>
      </form>
      <Feedback message={deleteError} error />
    </Modal>}
  </>;
}
