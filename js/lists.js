// Lists for things that aren't quests: groceries, packing and the like. Two flat
// collections, `lists` and `listItems`, so devices merge them record by record.

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

export function addList(state, name) {
  const n = String(name || '').trim();
  if (!n) return null;
  const list = { id: uid(), name: n, created: Date.now() };
  state.lists.push(list);
  return list;
}

export function renameList(state, id, name) {
  const list = state.lists.find(l => l.id === id), n = String(name || '').trim();
  if (!list || !n || n === list.name) return false;
  list.name = n;
  return true;
}

export function deleteList(state, id) {
  state.lists = state.lists.filter(l => l.id !== id);
  state.listItems = state.listItems.filter(i => i.list !== id);
}

// "milk, eggs" or one per line adds one item each. A comma inside a number
// ("1,000 napkins") stays put. Returns how many were added.
export function addEntries(state, listId, text) {
  if (!state.lists.some(l => l.id === listId)) return 0;
  const parts = String(text || '').split(/\n|;|,(?!\d)/).map(s => s.trim()).filter(Boolean);
  const t = Date.now();
  parts.forEach((p, i) => state.listItems.push({ id: uid(), list: listId, text: p, done: false, created: t + i }));
  return parts.length;
}

// Open items first, in the order added; checked ones after them.
export function entries(state, listId) {
  return state.listItems.filter(i => i.list === listId)
    .sort((a, b) => a.done - b.done || a.created - b.created || (a.id < b.id ? -1 : 1));
}
export const listsInOrder = state => [...state.lists].sort((a, b) => a.created - b.created || (a.id < b.id ? -1 : 1));

export function toggleEntry(state, id) {
  const it = state.listItems.find(i => i.id === id);
  if (it) it.done = !it.done;
  return it;
}
export function removeEntry(state, id) { state.listItems = state.listItems.filter(i => i.id !== id); }
export function clearChecked(state, listId) { state.listItems = state.listItems.filter(i => i.list !== listId || !i.done); }

// What's still to get, one per line.
export const openText = (state, listId) => entries(state, listId).filter(i => !i.done).map(i => i.text).join('\n');
