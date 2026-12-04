"use client";

import { BookOpen, FileText, Link2, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { useState, type FormEvent } from "react";
import { pence, pounds, priceInput } from "@/lib/bill";
import { maxFileSize } from "@/lib/files";
import { newItem, parseMenu, type ParsedMenu } from "@/lib/menu-parser";
import { upsert, type ChoiceGroup, type Menu, type MenuItem, type Snapshot } from "@/lib/model";
import { api, Card, Empty, Feedback, messageFor, Modal, send, type Notice, type Save } from "./ui";

type ImportKind = "file" | "text" | "url" | "manual" | "biplob";
const sources = { file: "Upload a file", text: "Paste text", url: "Use a link", manual: "Add manually", biplob: "Biplob takeaway menu" };

async function menuFromUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password ||
    !url.hostname.includes(".") || /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname) || /\.(?:local|internal|localhost)$/i.test(url.hostname)) {
    throw new Error("Enter the HTTPS address of a public restaurant menu.");
  }
  const response = await fetch(url, { credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(15_000) })
    .catch(() => { throw new Error("This site blocks direct imports. Download its menu and upload it, or paste the menu text."); });
  if (!response.ok || !response.body) throw new Error("This menu could not be loaded. Try uploading it or pasting the text.");
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxFileSize) { await reader.cancel(); throw new Error("The menu is larger than 4 MB."); }
      chunks.push(new Uint8Array(value));
    }
  } finally { reader.releaseLock(); }
  const type = response.headers.get("Content-Type")?.split(";")[0] ?? "";
  const blob = new Blob(chunks, { type });
  const extension = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "text/plain": "txt" }[type];
  if (extension) return new File([blob], `Restaurant menu.${extension}`, { type });
  if (type === "text/html") {
    const template = document.createElement("template");
    template.innerHTML = await blob.text();
    template.content.querySelectorAll("script,style,header,nav,footer,iframe,svg").forEach(node => node.remove());
    template.content.querySelectorAll("h1,h2,h3,h4,p,li,tr,br,article,section,div").forEach(node => node.append("\n"));
    return new File([template.content.textContent?.slice(0, 80_000) ?? ""], "Restaurant menu.txt", { type: "text/plain" });
  }
  throw new Error("This link did not return a PDF, image or readable menu page.");
}

export function Menus({ event, save, notify }: { event: Snapshot; save: Save; notify: Notice }) {
  const [importOpen, setImportOpen] = useState(false);
  const [kind, setKind] = useState<ImportKind>("file");
  const [processing, setProcessing] = useState(false);
  const [importMessage, setImportMessage] = useState("");
  const [draft, setDraft] = useState<Menu | null>(null);
  const [edit, setEdit] = useState<{ menuId: string; item: MenuItem } | null>(null);
  const [manage, setManage] = useState<string | null>(null);
  const endpoint = `/api/events/${event.code}/files`;

  async function importMenu(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    const values = new FormData(form.currentTarget);
    const name = String(values.get("menu-name") ?? "").trim() || (kind === "biplob" ? "Biplob takeaway menu" : "Restaurant menu");
    setProcessing(true);
    setImportMessage("");
    try {
      const id = draft?.id ?? crypto.randomUUID();
      let result = draft;
      if (!result) {
        let original: Menu["original"] = null;
        let parsed: ParsedMenu = { items: [], warnings: [] };
        let text = "";
        if (kind === "biplob") {
          original = await api<Menu["original"]>(endpoint + "?sample=biplob", { method: "POST" });
          parsed = {
            items: (await import("@/fixtures/biplob-menu.json")).default,
            warnings: ["Prices are from the supplied October 2026 takeaway menu. Check prices, availability and allergens with the restaurant. The separate dine-in promotions are excluded."],
          };
        } else if (kind !== "manual") {
          let file = values.get("menu-file") as File | null;
          if (kind === "url") file = await menuFromUrl(String(values.get("menu-url") ?? ""));
          if (kind === "text") file = new File([String(values.get("menu-text") ?? "")], "Pasted menu.txt", { type: "text/plain" });
          if (!file?.size) throw new Error("Choose a menu file or enter menu text.");
          if (file.size > maxFileSize) throw new Error("Choose a menu smaller than 4 MB.");
          original = await api<Menu["original"]>(`${endpoint}?name=${encodeURIComponent(file.name)}`, { method: "POST", body: file });
          try {
            if (kind === "text") { text = (await file.text()).slice(0, 80_000); parsed = parseMenu(text); }
            else {
              const extract = await import("@/lib/extract-menu");
              const extracted = await extract.extractMenu(file);
              text = extracted.text;
              parsed = extracted;
            }
          } catch {
            parsed.warnings.push("The original is saved. Automatic extraction failed. Add dishes manually or paste their text.");
          }
          if (text.trim() && (!parsed.items.length || parsed.items.filter(item => item.uncertain).length >= parsed.items.length / 2)) {
            try {
              const interpretation = await api<{ items: MenuItem[] | null }>(`/api/events/${event.code}/interpret`, send("POST", { text }));
              if (interpretation.items?.length) {
                const known = new Set(parsed.items.map(item => item.name.toLowerCase()));
                const assisted = interpretation.items.filter(item => !known.has(item.name.toLowerCase()) ||
                  parsed.items.some(existing => existing.name.toLowerCase() === item.name.toLowerCase() && existing.uncertain));
                const replacing = new Set(assisted.map(item => item.name.toLowerCase()));
                parsed.items = [...parsed.items.filter(item => !item.uncertain || !replacing.has(item.name.toLowerCase())), ...assisted].slice(0, 500);
                parsed.warnings.push("Optional interpretation assisted this import. Check entries marked for review against the source.");
              }
            } catch { parsed.warnings.push("Optional interpretation could not complete. Edit the extracted entries as needed."); }
          }
        }
        result = { id, name, original, items: parsed.items, warnings: parsed.warnings.slice(0, 20) };
        setDraft(result);
      }
      const menu = result;
      if (await save(state => ({ ...state, menus: [...state.menus, menu] }), `Menu added · ${menu.items.length} dishes`)) {
        setImportOpen(false);
        setDraft(null);
        setManage(menu.id);
      } else setImportMessage("The menu is ready. Use Save menu to retry.");
    } catch (error) { setImportMessage(messageFor(error)); }
    finally { setProcessing(false); }
  }

  async function saveItem(item: MenuItem) {
    if (!edit) return;
    if (await save(state => ({ ...state, menus: state.menus.map(menu => menu.id === edit.menuId ? { ...menu, items: upsert(menu.items, item) } : menu) }), "Menu item saved")) setEdit(null);
  }

  async function removeItem() {
    if (!edit) return;
    if (await save(state => ({ ...state, menus: state.menus.map(menu => menu.id === edit.menuId ?
      { ...menu, items: menu.items.filter(item => item.id !== edit.item.id) } : menu) }), "Menu item removed. Existing orders are preserved.")) setEdit(null);
  }

  return <Card title="Restaurant menus" subtitle="Upload originals and edit the dishes your group can pre-order."
    actions={<button className="button primary" type="button" onClick={() => { setImportOpen(true); setDraft(null); setImportMessage(""); }}><Upload size={17} /> Add menu</button>}>
    {!event.state.menus.length && <Empty>PDF, JPG, PNG, text or a public menu link.</Empty>}
    {event.state.menus.map(menu => <div className="menu-row" key={menu.id}>
      <div className="record">
        <div className="record-icon"><BookOpen size={19} /></div>
        <div><strong>{menu.name}</strong><small>{menu.items.length} dishes · {menu.items.filter(item => item.uncertain).length} to review</small></div>
        <div className="button-row">
          {menu.original && <a className="button secondary" href={`${endpoint}?id=${menu.original.id}`} target="_blank" rel="noreferrer"><FileText size={16} /> Original</a>}
          <button className="button secondary" type="button" onClick={() => setManage(manage === menu.id ? null : menu.id)}>{manage === menu.id ? "Hide dishes" : "Manage dishes"}</button>
        </div>
      </div>
      {manage === menu.id && <MenuManager key={menu.id} menu={menu} save={save} onEdit={item => setEdit({ menuId: menu.id, item })} />}
    </div>)}
    {importOpen && <Modal title="Add a restaurant menu" close={() => { if (!processing) setImportOpen(false); }}>
      <form onSubmit={importMenu} className="stack">
        {!draft && <>
          <label>Source<select value={kind} onChange={e => setKind(e.target.value as ImportKind)}>{Object.entries(sources).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label>Menu name<input name="menu-name" placeholder={kind === "biplob" ? "Biplob takeaway menu" : "Restaurant menu"} maxLength={160} /></label>
          {kind === "file" && <label>Menu file<input name="menu-file" type="file" accept=".pdf,.jpg,.jpeg,.png,.txt,.md" required /><small>Up to 4 MB. Scans and screenshots use text recognition.</small></label>}
          {kind === "text" && <label>Menu text<textarea name="menu-text" placeholder={"Starters\nOnion Bhaji £5.75"} rows={7} maxLength={80_000} required /></label>}
          {kind === "url" && <label>Public menu URL<input name="menu-url" type="url" placeholder="https://" required /><small><Link2 size={13} /> Some sites require a file upload.</small></label>}
          {kind === "biplob" && <p>Import the supplied October 2026 takeaway menu and keep a copy of the original PDF with this event.</p>}
        </>}
        <button type="submit" className="button primary" disabled={processing}>{processing ? "Reading menu…" : draft ? "Save menu" : "Add menu"}</button>
      </form>
      <Feedback message={importMessage} error />
    </Modal>}
    {edit && <ItemEditor original={edit.item} onClose={() => setEdit(null)} onSave={saveItem} notify={notify}
      onRemove={event.state.menus.find(menu => menu.id === edit.menuId)?.items.some(item => item.id === edit.item.id) ? removeItem : undefined} />}
  </Card>;
}

function MenuManager({ menu, save, onEdit }: { menu: Menu; save: Save; onEdit: (item: MenuItem) => void }) {
  const [search, setSearch] = useState("");
  const [confirm, setConfirm] = useState(false);
  const items = menu.items.filter(item => (item.name + " " + item.category).toLowerCase().includes(search.toLowerCase()));
  const [rename, setRename] = useState(false);
  async function renameMenu(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    const name = String(new FormData(form.currentTarget).get("name") ?? "").trim();
    if (name && await save(state => ({ ...state, menus: state.menus.map(entry => entry.id === menu.id ? { ...entry, name } : entry) }), "Menu name saved")) setRename(false);
  }
  return <div className="menu-manager stack">
    {menu.warnings.map(warning => <p className="callout" key={warning}>{warning}</p>)}
    <div className="button-row">
      <button className="button secondary" type="button" onClick={() => onEdit(newItem("", menu.items[0]?.category ?? "Menu", null))}><Plus size={16} /> Add dish</button>
      <button className="button secondary" type="button" onClick={() => setRename(!rename)}>Rename menu</button>
      <button className="button text-danger" type="button" onClick={() => setConfirm(!confirm)}><Trash2 size={16} /> Remove menu</button>
    </div>
    {rename && <form className="inline-form" onSubmit={renameMenu}><label>Menu name<input name="name" defaultValue={menu.name} maxLength={160} required /></label><button className="button primary" type="submit">Save name</button></form>}
    {confirm && <div className="callout stack"><p>Remove this menu from the event? Existing orders keep their original selections and prices.</p><button className="button danger" type="button" onClick={() => void save(state => ({ ...state, menus: state.menus.filter(entry => entry.id !== menu.id) }), "Menu removed")}>Confirm removal</button></div>}
    {!!menu.items.length && <label>Find a dish<input type="search" value={search} placeholder="Search by dish or category" onChange={e => setSearch(e.target.value)} /></label>}
    <ul className="plain-list scroll-list">{items.map(item => <li key={item.id}>
      <div><strong>{item.name}</strong><small>{item.category} · {item.price === null ? "Price unknown" : pounds(item.price)}{item.uncertain ? " · Review" : ""}{item.available ? "" : " · Unavailable"}</small></div>
      <button type="button" className="button quiet icon-only" aria-label={`Edit ${item.name}`} onClick={() => onEdit(item)}><Pencil size={16} /></button>
    </li>)}</ul>
  </div>;
}

function ItemEditor({ original, onClose, onSave, onRemove, notify }: {
  original: MenuItem; onClose: () => void; onSave: (item: MenuItem) => Promise<void>; onRemove?: () => Promise<void>; notify: Notice;
}) {
  const [groups, setGroups] = useState(original.groups);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const changeGroup = (group: ChoiceGroup) => setGroups(current => upsert(current, group));

  async function submit(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    const values = new FormData(form.currentTarget);
    const text = (key: string) => String(values.get(key) ?? "").trim();
    const raw = text("price");
    const price = raw ? pence(raw) : null;
    if (raw && price === null) { setError("Enter a valid price in pounds."); return; }
    if (groups.some(group => !group.name.trim() || group.min > group.max || group.max > group.choices.length ||
      group.choices.some(choice => !choice.name.trim() || choice.price < 0))) {
      setError("Give every option a name and price, and check each group’s minimum and maximum selections.");
      return;
    }
    setBusy(true);
    await onSave({ ...original, name: text("name"), category: text("category"), description: text("description"), dietary: text("dietary"),
      available: values.has("available"), uncertain: values.has("review") || price === null, price, groups });
    setBusy(false);
  }

  return <Modal title={original.name ? "Edit menu item" : "Add a dish"} close={onClose}>
    <form className="form-grid" onSubmit={submit}>
      <label>Name<input name="name" maxLength={160} defaultValue={original.name} required /></label>
      <label>Category<input name="category" maxLength={160} defaultValue={original.category} required /></label>
      <label>Base price (£)<input name="price" inputMode="decimal" defaultValue={priceInput(original.price)} placeholder="Unknown" /></label>
      <label>Restaurant dietary information<input name="dietary" maxLength={4000} defaultValue={original.dietary} /></label>
      <label className="full">Description<textarea name="description" maxLength={4000} rows={2} defaultValue={original.description} /></label>
      <label className="check"><input name="available" type="checkbox" defaultChecked={original.available} /> Available to order</label>
      <label className="check"><input name="review" type="checkbox" defaultChecked={original.uncertain && original.price !== null} /> Needs review</label>
      <div className="full stack">
        <h3>Choices and extras</h3>
        <p className="muted">For fixed-price menus, enter the package price above. Add one group per course and enter supplements on individual choices.</p>
        {groups.map(group => <div className="option-editor stack" key={group.id}>
          <label>Group name<input value={group.name} maxLength={160} placeholder="e.g. Choice of side" onChange={e => changeGroup({ ...group, name: e.target.value })} required /></label>
          <div className="form-grid">
            <label>Minimum choices<input type="number" min={0} max={40} value={group.min} onChange={e => changeGroup({ ...group, min: Number(e.target.value) })} required /></label>
            <label>Maximum choices<input type="number" min={1} max={40} value={group.max} onChange={e => changeGroup({ ...group, max: Number(e.target.value) })} required /></label>
          </div>
          {group.choices.map(choice => <div className="choice-editor" key={choice.id}>
            <label>Choice<input value={choice.name} maxLength={160} onChange={e => changeGroup({ ...group, choices: upsert(group.choices, { ...choice, name: e.target.value }) })} required /></label>
            <label>Extra (£)<input inputMode="decimal" defaultValue={priceInput(choice.price)} onChange={e => changeGroup({ ...group, choices: upsert(group.choices, { ...choice, price: pence(e.target.value) ?? -1 }) })} required /></label>
            <button className="button quiet icon-only" type="button" aria-label="Remove choice" onClick={() => changeGroup({ ...group, choices: group.choices.filter(value => value.id !== choice.id) })}><Trash2 size={17} /></button>
          </div>)}
          <div className="button-row">
            <button className="button secondary" type="button" disabled={group.choices.length >= 40} onClick={() => changeGroup({ ...group, choices: [...group.choices, { id: crypto.randomUUID(), name: "", price: 0 }] })}><Plus size={16} /> Add choice</button>
            <button className="button text-danger" type="button" onClick={() => setGroups(groups.filter(value => value.id !== group.id))}>Remove group</button>
          </div>
        </div>)}
        <button className="button secondary" type="button" disabled={groups.length >= 20} onClick={() => setGroups([...groups, {
          id: crypto.randomUUID(), name: "", min: 1, max: 1, choices: [{ id: crypto.randomUUID(), name: "", price: 0 }],
        }])}><Plus size={16} /> Add choice group</button>
      </div>
      <button className="button primary" type="submit" disabled={busy}>Save dish</button>
      {onRemove && <button className="button text-danger" type="button" onClick={() => setRemoving(true)}>Remove dish</button>}
    </form>
    {removing && onRemove && <div className="callout"><p>Existing orders keep this dish and its recorded price.</p>
      <button className="button danger" type="button" onClick={() => void onRemove().catch(error => notify(messageFor(error), true))}>Confirm removal</button></div>}
    <Feedback message={error} error />
  </Modal>;
}
