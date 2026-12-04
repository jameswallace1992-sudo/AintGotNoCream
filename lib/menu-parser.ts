import { pence } from "./bill";
import type { ChoiceGroup, MenuItem } from "./model";

export type ParsedMenu = { items: MenuItem[]; warnings: string[] };
const pricePattern = /(?:£\s*(\d{1,6}(?:\.\d{1,2})?)|\b(\d{1,6}\.\d{2}))(?![\d.])/g;
const clean = (text: string) => text.replace(/\s+/g, " ").trim();
const withoutNumber = (text: string) => text.replace(/^\d{1,3}[.)]\s+/, "");
const optionHeading = /^(?:(?:required\s+)?choice of |choose (?:one|a|your|\d+(?:\s*[-–]\s*\d+)?)\s+|optional\s+|included\s+)(.+?)\s*:?$/i;
const namedOptionHeading = /^(cooking preference|choice of .+|optional .+|extras|supplements|portion size|(?:first|second|third) course|starters?|mains?|desserts?|sides?)\s*:\s*$/i;
const packageTitle = /\b(?:[2-9]|two|three|four|five)\s*[- ]\s*courses?\b|\b(?:meal deal|set menu|tasting menu)\b/i;
const expectedCourses = (title: string) => {
  const match = title.match(/\b([2-9]|two|three|four|five)\s*[- ]\s*courses?\b/i)?.[1]?.toLowerCase();
  return match ? ({ two: 2, three: 3, four: 4, five: 5 }[match] ?? Number(match)) : 1;
};

export function priceTokens(line: string) {
  return [...line.matchAll(pricePattern)].map(match => ({
    price: pence(match[1] ?? match[2]), start: match.index!, end: match.index! + match[0].length,
  }));
}

export function newItem(name: string, category: string, price: number | null): MenuItem {
  return { id: crypto.randomUUID(), name, category, price, description: "", dietary: "", available: true, uncertain: price === null, groups: [] };
}

export function parseMenu(text: string): ParsedMenu {
  const items: MenuItem[] = [];
  let category = "Menu";
  let current: MenuItem | undefined;
  let option: ChoiceGroup | undefined;
  let includedChoices = false;
  const lines = text.normalize("NFKC").replaceAll("\r", "").split("\n");
  for (const raw of lines) {
    const indented = /^\s{2,}/.test(raw);
    const bullet = /^\s*[•*–-]\s+/.test(raw);
    const line = clean(raw).replace(/^[•*–-]\s+/, "");
    if (!line || line.length > 360 || /^(https?:\/\/|www\.|\+?\d{5,})|allergy warning|prices as (?:of|at)/i.test(line)) continue;
    if (/^dietary\s*:/i.test(line) && current) {
      current.dietary = line.replace(/^dietary\s*:\s*/i, "");
      continue;
    }
    const optionTitle = line.match(optionHeading) ?? line.match(namedOptionHeading);
    if (current && optionTitle && (indented || !/^(starters?|mains?|desserts?|sides?)\s*:/i.test(line) || packageTitle.test(current.name))) {
      const optional = /^(optional|extras|supplements|included)/i.test(line);
      includedChoices = !optional || /^included/i.test(line);
      const range = line.match(/\b(?:choose|select)\s+(\d+)\s*(?:[-–]\s*(\d+))?/i);
      option = {
        id: crypto.randomUUID(), name: optionTitle[1].replace(/:$/, ""), min: optional ? 0 : Number(range?.[1] ?? 1),
        max: Number(range?.[2] ?? range?.[1] ?? 1), choices: [],
      };
      current.groups.push(option);
      continue;
    }
    const tokens = priceTokens(line);
    if (option && (indented || bullet || /\b(included|supplement)\b|\+\s*£/i.test(line))) {
      const included = includedChoices || /\bincluded\b|^no\s/i.test(line);
      const price = tokens.length === 1 ? tokens[0].price : tokens.length === 0 && included ? 0 : null;
      const title = (tokens.length ? line.slice(0, tokens[0].start) : line)
        .replace(/\(?\s*(?:included|supplement)\s*\)?\s*$/i, "").replace(/\s*[+–—:.-]+\s*$/, "").trim();
      if (title && price !== null && option.choices.length < 40) option.choices.push({ id: crypto.randomUUID(), name: title.slice(0, 160), price });
      else if (current) current.uncertain = true;
      continue;
    }
    if (!tokens.length && !bullet && !indented && line.length <= 54 && !/^\d|[.!?]$/.test(line)
      && (/^[A-Z\d &/'-]{3,}$/.test(line) || /:$/.test(line) || /^(?:small plates|starters|mains|main courses|burgers|steaks|pizza|tapas|sides|drinks|cocktails|desserts|sharing platters|soft drinks|wines|beers)$/i.test(line))) {
      category = line.replace(/:$/, "");
      current = option = undefined;
      continue;
    }
    option = undefined;
    if (tokens.length) {
      const first = tokens[0];
      const pricedAtEnd = !line.slice(first.end).trim().replace(/^\)?\s*(?:each|per person)?\.?$/i, "");
      const title = withoutNumber(line.slice(0, first.start)).replace(/[.·\s:–—+-]+$/, "").slice(0, 160);
      if (!title || !/[\p{L}]/u.test(title) || /^prices?\b|service charge|\bper head\b/i.test(title)) continue;
      current = newItem(title, category, tokens.length === 1 && pricedAtEnd ? first.price : null);
      if (packageTitle.test(title)) current.uncertain = true;
      items.push(current);
    } else if (/^(?:\d{1,3}[.)]\s+|[-•]\s+)/.test(raw.trim()) || (bullet && !indented)
      || /\b(?:market price|price on request|POA)\.?$/i.test(line)) {
      const title = withoutNumber(line).replace(/\s*[-–—:]?\s*\b(?:market price|price on request|POA)\.?$/i, "").slice(0, 160);
      if (!title) continue;
      current = newItem(title, category, null);
      items.push(current);
    } else if (current && (indented || /[.!?]$/.test(line)) && current.description.length + line.length < 1000) {
      current.description = [current.description, line].filter(Boolean).join(" ");
    }
    if (items.length >= 500) break;
  }
  for (const item of items) {
    item.groups = item.groups.filter(group => {
      if (group.choices.length >= group.max) return true;
      item.uncertain = true;
      return false;
    }).slice(0, 20);
    if (packageTitle.test(item.name)) {
      const selections = item.groups.reduce((sum, group) => sum + group.min, 0);
      if (selections < expectedCourses(item.name) || item.price === null) item.available = false;
      else item.uncertain = false;
    }
  }
  const warnings = [];
  if (!items.length) warnings.push("No dishes could be identified. Use the original and add items manually.");
  if (items.some(item => item.uncertain)) warnings.push("Some dishes need review. Check highlighted prices, packages and choices against the original.");
  if (items.length === 500) warnings.push("Only the first 500 items were imported.");
  return { items, warnings };
}

export type TextFragment = { text: string; x: number; y: number; width: number; height: number };

export function readingOrder(fragments: TextFragment[], width: number) {
  const rows: TextFragment[][] = [];
  for (const fragment of [...fragments].sort((a, b) => b.y - a.y || a.x - b.x)) {
    if (!fragment.text.trim()) continue;
    const row = rows.at(-1);
    if (row && Math.abs(row[0].y - fragment.y) <= Math.max(2, fragment.height * 0.42)) row.push(fragment);
    else rows.push([fragment]);
  }
  rows.forEach(row => row.sort((a, b) => a.x - b.x));

  const dividers: number[] = [];
  const gap = Math.max(13, width * 0.02);
  const minColumn = Math.max(94, width * 0.14);
  const candidates: { x: number; score: number }[] = [];
  for (let x = minColumn; x < width - minColumn; x += 3) {
    let separated = 0;
    let crossed = 0;
    let aligned = 0;
    for (const row of rows) {
      if (row.some(f => f.x + 1 < x && f.x + f.width - 1 > x)) {
        crossed++;
        continue;
      }
      const left = row.filter(f => f.x + f.width <= x);
      const right = row.find(f => f.x >= x);
      if (!left.length || !right || right.x - (left.at(-1)!.x + left.at(-1)!.width) < gap) continue;
      separated++;
      if (right.x - x <= gap) aligned++;
    }
    if (separated >= Math.max(3, rows.length * 0.14) && aligned >= Math.max(2, separated * 0.25) && crossed <= separated * 0.16) {
      candidates.push({ x, score: separated + aligned - crossed * 4 });
    }
  }
  for (const candidate of candidates.sort((a, b) => b.score - a.score)) {
    if (dividers.every(x => Math.abs(x - candidate.x) >= minColumn)) dividers.push(candidate.x);
  }
  const boundaries = [0, ...dividers.sort((a, b) => a - b), width + 1];
  return boundaries.slice(1).map((end, index) => rows.map(row => {
    const selected = row.filter(f => f.x >= boundaries[index] && f.x < end);
    return selected.reduce((line, fragment, i) => {
      const before = selected[i - 1];
      const space = !before || /\s$/.test(line) || /^\s/.test(fragment.text) ||
        fragment.x - before.x - before.width >= Math.max(0.6, fragment.height * 0.1);
      return line + (line && space ? " " : "") + fragment.text;
    }, "").trim();
  }).filter(Boolean).join("\n")).filter(Boolean).join("\n\n");
}
