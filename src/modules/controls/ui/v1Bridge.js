// Übergang: Die bisherige Oberfläche arbeitet mit Gruppen (Version 1), der Server mit Version 2. Entfällt mit der neuen Fläche.

const withoutBox = ({ x, y, w, h, ...rest }) => rest;

/** Ordner als Gruppen. Panels und lose Knöpfe zeigt die bisherige Oberfläche nicht. */
export function toGroups(v2) {
  const folders = v2.items.filter((i) => i.type === 'folder');
  return { version: 1, groups: folders.map(({ type, ...f }) => ({ ...withoutBox(f), buttons: f.buttons.map(withoutBox) })) };
}

/**
 * Bearbeitete Gruppen zurück in Version 2. Panels und lose Knöpfe kommen aus dem Original. Plätze entfallen überall:
 * Neue Knöpfe und Gruppen haben keinen, und der Server nimmt nur alle oder keinen.
 */
export function toItems(groupsLayout, originalV2) {
  const items = originalV2.items.filter((i) => i.type !== 'folder').map(withoutBox);
  const first = originalV2.items.findIndex((i) => i.type === 'folder');
  const folders = groupsLayout.groups.map((g) => ({ type: 'folder', ...withoutBox(g), buttons: g.buttons.map(withoutBox) }));
  items.splice(first < 0 ? items.length : first, 0, ...folders);
  return { version: 2, items };
}
