// Reine Layout-Operationen: jede Funktion liefert ein neues Layout, die Eingabe bleibt unverändert.

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const umlauts = (s) => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss');

export function findButton(layout, id) {
  for (const group of layout.groups) {
    const index = group.buttons.findIndex((b) => b.id === id);
    if (index >= 0) return { group, index, button: group.buttons[index] };
  }
  return null;
}

export function removeButton(layout, id) {
  const next = structuredClone(layout);
  for (const g of next.groups) g.buttons = g.buttons.filter((b) => b.id !== id);
  return next;
}

/** In derselben Gruppe zählt der Index nach dem Herausnehmen. */
export function moveButton(layout, id, groupId, index) {
  const found = findButton(layout, id);
  const next = removeButton(layout, id);
  const target = next.groups.find((g) => g.id === groupId);
  if (!found || !target) return structuredClone(layout);
  target.buttons.splice(clamp(index, 0, target.buttons.length), 0, structuredClone(found.button));
  return next;
}

export function upsertButton(layout, groupId, button) {
  const next = structuredClone(layout);
  const found = findButton(next, button.id);
  if (found) found.group.buttons[found.index] = structuredClone(button);
  else next.groups.find((g) => g.id === groupId)?.buttons.push(structuredClone(button));
  return next;
}

export function moveGroup(layout, groupId, delta) {
  const next = structuredClone(layout);
  const from = next.groups.findIndex((g) => g.id === groupId);
  if (from < 0) return next;
  const [group] = next.groups.splice(from, 1);
  next.groups.splice(clamp(from + delta, 0, next.groups.length), 0, group);
  return next;
}

export function upsertGroup(layout, { id, label, code }) {
  const next = structuredClone(layout);
  const existing = next.groups.find((g) => g.id === id);
  if (existing) Object.assign(existing, { label, code });
  else next.groups.push({ id, label, code, buttons: [] });
  return next;
}

export function removeGroup(layout, groupId) {
  const next = structuredClone(layout);
  next.groups = next.groups.filter((g) => g.id !== groupId);
  return next;
}

/** Slug aus dem Namen; bei Belegung (Knopf- und Gruppen-IDs) -2, -3 ... */
export function uniqueId(layout, label, fallback) {
  const base = umlauts(label).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '') || fallback;
  const used = new Set(layout.groups.flatMap((g) => [g.id, ...g.buttons.map((b) => b.id)]));
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  return id;
}

/** Erste zwei Buchstaben/Ziffern in Großbuchstaben, sonst 'GR'. */
export function groupCode(label) {
  const chars = umlauts(label).replace(/[^a-z0-9]/g, '').slice(0, 2).toUpperCase();
  return chars || 'GR';
}
