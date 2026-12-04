"use client";

import { ChevronDown, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { calculateBill, lineTotal, makeLine, minimumPrice, needsReview, pounds } from "@/lib/bill";
import { emptyOrder, upsert, type EventState, type Line, type Menu, type MenuItem, type Order, type Snapshot } from "@/lib/model";
import { Card, dateLabel, Empty, Feedback, messageFor, Modal, PersonSelect, type Notice, type Save } from "./ui";
import { Expenses } from "./expenses";

export type MenuChoice = { menu: Menu; item: MenuItem };
export function menuChoices(state: EventState): MenuChoice[] {
  return state.menus.flatMap(menu => menu.items.map(item => ({ menu, item })));
}

export function Orders({ event, person, selectPerson, save, notify }: {
  event: Snapshot; person: string; selectPerson: (id: string) => void; save: Save; notify: Notice;
}) {
  const state = event.state;
  const selected = state.participants.find(p => p.id === person) ?? state.participants[0];
  const existing = state.orders.find(order => order.personId === selected?.id);
  const order = selected ? existing ?? emptyOrder(selected.id) : null;
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [show, setShow] = useState(12);
  const [dialog, setDialog] = useState<{ menu?: Menu; item?: MenuItem; line?: Line } | null>(null);
  const menu = menuChoices(state);
  const categories = [...new Set(menu.map(({ item }) => item.category))];
  const visible = menu.filter(({ item }) => (!category || category === item.category) &&
    (item.name + " " + item.description).toLowerCase().includes(search.toLowerCase()));
  const bill = calculateBill(state).rows.find(row => row.person.id === selected?.id);
  const personalFood = selected?.attending === "no" ? [] : order?.lines ?? [];
  const preTotal = personalFood.reduce((sum, line) => sum + lineTotal(line), 0);
  const extras = personalFood.reduce((sum, line) => sum + (line.actualPrice === null ? line.choices.reduce((cost, choice) => cost + choice.price, 0) * line.quantity : 0), 0);

  function updateOrder(change: (order: Order) => Order, text: string) {
    const id = selected?.id;
    if (!id) return Promise.resolve(null);
    return save(current => {
      const original = current.orders.find(order => order.personId === id) ?? emptyOrder(id);
      return { ...current, orders: [...current.orders.filter(order => order.personId !== id), change(original)] };
    }, text);
  }

  return <>
    <Card title="Pre-order" subtitle={state.details.deadline ? `Order by ${dateLabel(state.details.deadline)}` : "Choose dishes and save them against each person’s name."}
      actions={selected && <PersonSelect people={state.participants} personId={selected.id} onChange={selectPerson} label="Ordering for" />}>
      <p className="callout">Confirm allergens and dietary requirements directly with the restaurant.</p>
      <details className="disclosure order-progress"><summary>Order progress</summary>
        <ul className="plain-list">{state.participants.filter(p => p.attending !== "no").map(p =>
          <li key={p.id}><strong>{p.name}</strong><span className={state.orders.find(o => o.personId === p.id)?.complete ? "status yes" : "status"}>{state.orders.find(o => o.personId === p.id)?.complete ? "Complete" : "Pending"}</span></li>)}</ul>
        {!state.participants.some(p => p.attending !== "no") && <Empty>No expected attendees yet.</Empty>}
      </details>
    </Card>
    {!order || !selected ? <Card title="Your order"><Empty>Add a participant in the Event section to start ordering.</Empty></Card> : <>
      {selected.attending === "no" && <p className="callout">{selected.name} is marked as not attending. Their pre-order is saved and excluded from the bill.</p>}
      <div className="orders-grid" key={selected.id}>
        <Card title="Menu">
          {menu.length === 0 ? <Empty>Add a restaurant menu in the Event section.</Empty> : <>
            <div className="form-grid menu-filters">
              <label>Search dishes<div className="search-input"><Search size={17} /><input type="search" value={search} placeholder="Search the menu" onChange={e => { setSearch(e.target.value); setShow(12); }} /></div></label>
              <label>Category<select value={category} onChange={e => { setCategory(e.target.value); setShow(12); }}><option value="">All categories</option>
                {categories.map(value => <option key={value}>{value}</option>)}</select></label>
            </div>
            <ul className="plain-list dishes">
              {visible.slice(0, show).map(({ menu, item }) => {
                const price = minimumPrice(item);
                return <li key={item.id}>
                <div><strong>{item.name}</strong><small>{item.category}{state.menus.length > 1 ? ` · ${menu.name}` : ""}</small></div>
                <div className="dish-actions">
                  <strong className="money">{price === null ? "Price unknown" : `${item.groups.some(g => g.choices.some(c => c.price)) ? "From " : ""}${pounds(price)}`}</strong>
                  <button type="button" className="button secondary" aria-label={`View ${item.name}`} onClick={() => setDialog({ item, menu })}>{!item.available || item.price === null ? "View" : <><Plus size={16} /> Add</>}</button>
                </div>
              </li>;
              })}
            </ul>
            {!visible.length && <Empty>No dishes match your search.</Empty>}
            {visible.length > show && <button className="button secondary" type="button" onClick={() => setShow(show + 12)}><ChevronDown size={17} /> Show more dishes</button>}
          </>}
        </Card>
        <Card title={`${selected.name}’s order`} actions={order.complete ? <span className="status yes">Complete</span> : <span className="status">In progress</span>}>
          {!order.lines.length && <Empty>No dishes added yet.</Empty>}
          <ul className="plain-list order-lines">{order.lines.map(line => <li key={line.id}>
            <div><strong>{line.quantity} × {line.name}</strong>
              {line.choices.length > 0 && <small>{line.choices.map(choice => choice.name).join(", ")}</small>}
              {line.note && <small>{line.note}</small>}
              {needsReview(line, state) && <small className="warning-text">Menu changed · review this order</small>}
            </div>
            <div className="line-actions"><strong className="money">{pounds(lineTotal(line))}</strong>
              <button className="button quiet icon-only" type="button" aria-label={`Edit ${line.name}`} onClick={() => {
                const latest = menu.find(entry => entry.item.id === line.itemId);
                setDialog({ line, ...latest });
              }}><Pencil size={16} /></button>
              <button className="button quiet icon-only" type="button" aria-label={`Remove ${line.name} from order`} onClick={() => void updateOrder(current => ({ ...current, complete: false, lines: current.lines.filter(entry => entry.id !== line.id) }), "Dish removed")}><Trash2 size={16} /></button>
            </div>
          </li>)}</ul>
          <OrderNotes order={order} save={(note, dietary) => updateOrder(current => ({ ...current, note, dietary }), "Order notes saved")} />
          <dl className="totals-list">
            <div><dt>Food subtotal</dt><dd>{pounds(preTotal - extras)}</dd></div>
            <div><dt>Extras and supplements</dt><dd>{pounds(extras)}</dd></div>
            <div><dt>Share of group pre-orders</dt><dd>{pounds((bill?.pre ?? 0) - preTotal)}</dd></div>
            <div><dt>Estimated service</dt><dd>{pounds(bill?.service ?? 0)}</dd></div>
            {Boolean(bill?.night) && <div><dt>On-the-night charges</dt><dd>{pounds(bill?.night ?? 0)}</dd></div>}
            <div className="total"><dt>Estimated total</dt><dd>{pounds(bill?.total ?? 0)}</dd></div>
          </dl>
          <button className={`button ${order.complete ? "secondary" : "primary"} wide`} type="button" onClick={() => void updateOrder(current => ({ ...current, complete: !current.complete }), order.complete ? "Order reopened" : "Order marked complete")}>{order.complete ? "Reopen order" : "Mark order complete"}</button>
        </Card>
      </div>
    </>}
    <Expenses state={state} stage="pre" save={save} notify={notify} />
    {dialog && order && <DishDialog {...dialog} changed={dialog.line ? needsReview(dialog.line, state) : false} close={() => setDialog(null)} onSave={async line => {
      if (await updateOrder(current => ({ ...current, complete: false, lines: upsert(current.lines, line) }), "Order saved")) setDialog(null);
    }} />}
  </>;
}

function OrderNotes({ order, save }: { order: Order; save: (note: string, dietary: string) => Promise<unknown> }) {
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    await save(String(data.get("note") ?? ""), String(data.get("dietary") ?? ""));
  }
  return <details className="disclosure">
    <summary>Dietary requirements and requests</summary>
    <form className="stack" onSubmit={submit}>
      <label>Dietary requirements<textarea name="dietary" defaultValue={order.dietary} maxLength={4000} rows={2} /></label>
      <label>Special requests<textarea name="note" defaultValue={order.note} maxLength={4000} rows={2} /></label>
      <button type="submit" className="button secondary">Save notes</button>
    </form>
  </details>;
}

function DishDialog({ item, menu, line, changed, close, onSave }: {
  item?: MenuItem; menu?: Menu; line?: Line; changed: boolean; close: () => void; onSave: (line: Line) => Promise<void>;
}) {
  const [latest, setLatest] = useState(!line || !changed);
  const [selected, setSelected] = useState(line?.choices.map(choice => choice.choiceId) ?? []);
  const [qty, setQty] = useState(line?.quantity ?? 1);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const useMenu = latest && item && menu;
  const unit = useMenu && item.price !== null
    ? (line?.actualPrice ?? item.price + item.groups.flatMap(group => group.choices).filter(choice => selected.includes(choice.id)).reduce((sum, choice) => sum + choice.price, 0))
    : line ? lineTotal(line) / line.quantity : null;
  const canSave = useMenu ? item.available && item.price !== null : Boolean(line);

  function pick(group: MenuItem["groups"][number], id: string, checked: boolean) {
    setSelected(current => {
      if (!checked) return current.filter(choice => choice !== id);
      if (group.max === 1) return [...current.filter(choice => !group.choices.some(option => option.id === choice)), id];
      return [...current, id];
    });
  }

  async function submit(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    const fields = new FormData(form.currentTarget);
    const note = String(fields.get("note") ?? "");
    setBusy(true);
    setError("");
    try {
      if (useMenu) {
        const record = makeLine(item, menu.id, selected, qty, note);
        await onSave(line ? { ...record, id: line.id, actualPrice: line.actualPrice } : record);
      } else if (line) await onSave({ ...line, quantity: qty, note });
    } catch (error) { setError(messageFor(error)); }
    finally { setBusy(false); }
  }
  return <Modal title={item?.name ?? line?.name ?? "Dish"} close={close}>
    {item && <><p className="muted">{menu?.name} · {item.category}</p>{item.description && <p>{item.description}</p>}
      {item.dietary && <p className="callout">Restaurant information · {item.dietary}</p>}
      {item.uncertain && <p className="callout">Check this dish and its price against the original menu.</p>}</>}
    {changed && <div className="callout stack"><p>The menu changed after this order was placed. Review its choices and price.</p>
      {item?.available && item.price !== null && <label className="check"><input type="checkbox" checked={latest} onChange={e => setLatest(e.target.checked)} /> Apply the current menu details</label>}</div>}
    {!canSave ? <Empty>{item?.available ? "Enter a verified price in the Event section before ordering." : "This dish is currently unavailable."}</Empty> :
      <form className="stack" onSubmit={submit}>
        {useMenu && item.groups.map(group => <fieldset className="choice-group" key={group.id}>
          <legend>{group.name}</legend><p className="muted">{group.min === group.max ? `Choose ${group.min}` : `Choose ${group.min}–${group.max}`}</p>
          {group.choices.map(choice => {
            const checked = selected.includes(choice.id);
            const full = group.choices.filter(option => selected.includes(option.id)).length >= group.max;
            return <label className="check" key={choice.id}><input name={group.id} type={group.min === 1 && group.max === 1 ? "radio" : "checkbox"}
              checked={checked} disabled={group.max > 1 && full && !checked} onChange={e => pick(group, choice.id, e.target.checked)} />
              {choice.name} {choice.price > 0 ? ` (+${pounds(choice.price)})` : " · included"}</label>;
          })}
        </fieldset>)}
        {!useMenu && line?.choices.map(choice => <span className="status" key={choice.groupId + choice.choiceId}>{choice.name}</span>)}
        <div className="form-grid"><label>Quantity<input type="number" min={1} max={999} value={qty || ""} onChange={e => setQty(Number(e.target.value))} required /></label>
          <label>Item notes<input name="note" defaultValue={line?.note} maxLength={4000} /></label></div>
        <button className="button primary" type="submit" disabled={busy}>{line ? "Save changes" : "Add to order"}{unit !== null ? ` · ${pounds(unit * qty)}` : ""}</button>
      </form>}
    <Feedback message={error} error />
  </Modal>;
}
