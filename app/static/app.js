const CATEGORIES = { tops: 'Tops', layers: 'Layers', outerwear: 'Coats and jackets', bottoms: 'Bottoms', onepiece: 'One-piece',
  shoes: 'Shoes', bags: 'Bags', accessories: 'Accessories' };
const COLORS = { black: '#1b1b1d', white: '#fff', grey: '#9a9da1', navy: '#1f2c4d', blue: '#2f63b8', 'light blue': '#a9cbe8',
  green: '#2f7d4f', olive: '#6b6b3a', beige: '#d9c7a5', brown: '#6d4730', red: '#c5322d', burgundy: '#6b1f30', pink: '#eaa6b8',
  purple: '#6f4a94', yellow: '#eac23f', orange: '#df7a2c', multi: 'conic-gradient(#c5322d,#eac23f,#2f7d4f,#2f63b8,#c5322d)' };
const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
const FORMALITY = ['', 'Lounge or sport', 'Casual', 'Smart casual', 'Business', 'Formal'];
// Where a garment sits on the outfit board, and how much height it gets.
const WEIGHT = { tops: 4, layers: 4, outerwear: 5, bottoms: 5, onepiece: 8, shoes: 2.2, bags: 2.5, accessories: 2 };
const ICONS = {
  heart: '<path d="M12 20s-7.500-4.600-7.500-10.200A4.300 4.300 0 0 1 12 7.200a4.300 4.300 0 0 1 7.500 2.600C19.500 15.400 12 20 12 20Z"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>', check: '<path d="m5 12.500 4.500 4.500L19 7.500"/>',
  shuffle: '<path d="M4 7h3l9 10h4M4 17h3l2.500-2.800M13.500 9.800 16 7h4M18 4.500 20.500 7 18 9.500M18 14.500l2.500 2.500-2.500 2.500"/>' };

const view = document.getElementById('view');
const sheet = document.getElementById('sheet');
const state = { items: [], outfits: [], view: 'wardrobe', filter: { category: '', color: '', season: '', q: '' }, outfitFilter: 'all', draft: null };

// ---------- helpers ----------

/** h('button.btn', {onclick}, 'text', child): all text goes in as text nodes, so data can never become markup. */
function h(spec, props = {}, ...children) {
  const [tag, ...classes] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (k in el && !k.startsWith('aria')) el[k] = v; else el.setAttribute(k, v);
  }
  el.append(...children.flat().filter(c => c != null && c !== false));
  return el;
}
function icon(name) {
  const t = document.createElement('template');
  t.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
  return t.content.firstChild;
}

async function api(method, path, body) {
  const isForm = body instanceof FormData;
  const res = await fetch('/api' + path, { method,
    headers: body && !isForm ? { 'Content-Type': 'application/json' } : {},
    body: isForm ? body : body && JSON.stringify(body) });
  if (!res.ok) {
    const detail = (await res.json().catch(() => ({}))).detail;
    throw new Error(typeof detail === 'string' ? detail : `The server answered ${res.status}.`);
  }
  return res.status === 204 ? null : res.json();
}

let toastTimer;
function toast(text, { keep = false, undo } = {}) {
  clearTimeout(toastTimer);
  const el = document.getElementById('toast');
  // A modal dialog covers everything else, so the message has to live inside it while it is open.
  (sheet.open ? sheet : document.body).append(el);
  el.replaceChildren(...(text ? [text] : []), ...(undo ? [h('button', { type: 'button', onclick: act(async () => { await undo(); toast(''); }) }, 'Undo')] : []));
  if (!keep) toastTimer = setTimeout(() => el.replaceChildren(), undo ? 7000 : 3500);
}

/** Run a click handler with the button locked, and show failures. */
const act = fn => async e => {
  e?.preventDefault?.();
  const btn = e?.submitter ?? e?.currentTarget;
  if (btn instanceof HTMLButtonElement) btn.disabled = true;
  try { await fn(e); } catch (err) { toast(err.message); }
  finally { if (btn instanceof HTMLButtonElement) btn.disabled = false; }
};

/** Deleting takes a second click on the same button. */
function deleteButton(label, fn) {
  let armed = false;
  return h('button.btn.danger', { type: 'button', onclick: e => {
    if (armed) return act(fn)(e);
    armed = true;
    const btn = e.currentTarget;
    btn.textContent = 'Tap again to delete';
    setTimeout(() => { armed = false; btn.textContent = label; }, 3500);
  } }, label);
}

const byId = id => state.items.find(i => i.id === id);
const title = i => i.name || 'Unprocessed photo';
const picture = i => i.product_thumb ?? i.original_thumb;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const capital = s => s.charAt(0).toUpperCase() + s.slice(1);
const isPhoto = i => i.status === 'source' || !i.product;
const VIEWS = {
  wardrobe: { label: 'Wardrobe', has: i => !i.retired && !isPhoto(i) },
  photos: { label: 'To process', has: i => i.status === 'pending' && !i.retired },
  retired: { label: 'Retired', has: i => i.retired },
};
const wearable = () => state.items.filter(VIEWS.wardrobe.has);

const chip = (label, pressed, onclick) => h('button.chip', { type: 'button', 'aria-pressed': pressed, onclick }, label);
const swatch = (name, pressed, onclick) => {
  const el = h('button.swatch', { type: 'button', title: capital(name), 'aria-label': capital(name), 'aria-pressed': pressed, onclick });
  el.style.background = COLORS[name];
  return el;
};

/** Chips where several can be on. Returns the element and a getter. */
function multi(legend, options, chosen, make) {
  const set = new Set(chosen);
  const toggle = o => e => {
    set.has(o) ? set.delete(o) : set.add(o);
    e.currentTarget.setAttribute('aria-pressed', set.has(o));
  };
  return { el: h('fieldset', {}, h('legend', {}, legend),
    h('div.chips.wrap', {}, options.map(o => make(o, set.has(o), toggle(o))))), get: () => [...set] };
}
const seasonChip = (s, on, fn) => chip(capital(s), on, fn);

// ---------- pieces ----------

const shot = i => h('div.shot' + (i.product ? '' : '.raw'), {}, h('img', { src: picture(i), alt: '', loading: 'lazy' }));

function card(item, onclick, pressed) {
  const pic = shot(item);
  if (item.status === 'pending' && item.product) pic.append(h('span.tag', {}, 'New photo queued'));
  if (pressed != null) pic.append(h('span.pick', {}, icon('check')));
  const sub = [item.brand, item.type].filter(Boolean).join(', ');
  return h('button.card', { type: 'button', onclick, 'aria-pressed': pressed }, pic,
    h('h3', {}, title(item)), sub && h('p', {}, capital(sub)));
}

function board(itemIds, onPiece) {
  const items = itemIds.map(byId).filter(Boolean);
  if (!items.length) return h('div.board.empty', {}, 'Pick clothes and they line up here.');
  const of = (...cats) => cats.flatMap(c => items.filter(i => (i.category ?? 'accessories') === c));
  const topped = of('tops').length > 0;
  let main = [...of('tops'), ...(topped ? [] : of('layers')), ...of('onepiece', 'bottoms')];
  let side = [...of('outerwear'), ...(topped ? of('layers') : []), ...of('bags', 'shoes', 'accessories')];
  if (!main.length) [main, side] = [side, []];
  const piece = i => {
    const img = h('img', { src: picture(i), alt: '', loading: 'lazy' });
    const cls2 = '.piece' + (i.product ? '' : '.raw');
    const el = onPiece ? h('button' + cls2, { type: 'button', title: `Remove ${title(i)}`, 'aria-label': `Remove ${title(i)}`, onclick: () => onPiece(i) }, img) : h('div' + cls2, {}, img);
    el.style.flexGrow = WEIGHT[i.category] ?? 2;
    return el;
  };
  // Small things (tie, pocket square, belt) share one row, so they do not squeeze the clothes.
  const column = (cls, list) => {
    const small = list.filter(i => i.category === 'accessories'), rest = list.filter(i => i.category !== 'accessories').map(piece);
    return list.length > 0 && h('div.col' + cls, {}, rest, small.length > 1 ? h('div.small-things', {}, small.map(piece)) : small.map(piece));
  };
  return h('div.board', {}, column('.main', main), column('', side));
}

const matches = (i, f) => (!f.category || i.category === f.category) && (!f.color || i.colors.includes(f.color))
  && (!f.season || !i.seasons.length || i.seasons.includes(f.season))
  && f.q.toLowerCase().split(/\s+/).every(w =>
    [i.name, i.type, i.brand, i.material, i.pattern, i.notes, ...i.colors, ...i.seasons].join(' ').toLowerCase().includes(w));

/** Filter controls plus the clothes by category. Only the grid redraws while typing, so the search box keeps focus. */
function browser(items, filter, drawCard) {
  const controls = h('div.filters'), list = h('div');
  const search = h('input', { type: 'search', placeholder: 'Search clothes', 'aria-label': 'Search clothes', value: filter.q,
    oninput: e => { filter.q = e.target.value; drawList(); } });
  const set = (k, v) => () => { filter[k] = filter[k] === v ? '' : v; draw(); };
  const drawList = () => {
    const found = items.filter(i => matches(i, filter));
    const groups = [...Object.entries(CATEGORIES), [null, 'Other']].map(([c, label]) => [label, found.filter(i => (i.category ?? null) === c)]).filter(([, l]) => l.length);
    list.replaceChildren(...groups.map(([label, l]) => h('section', {},
      h('h2', {}, label, h('small', {}, String(l.length))), h('div.grid', {}, l.map(drawCard)))));
    if (!found.length) list.append(h('div.row', {}, h('p.muted', {}, 'Nothing matches these filters.'),
      h('button.btn', { type: 'button', onclick: () => { Object.assign(filter, { category: '', color: '', season: '', q: '' }); search.value = ''; draw(); } }, 'Clear filters')));
  };
  const draw = () => {
    const scroll = controls.querySelector('.cats')?.scrollLeft ?? 0;
    const cats = Object.entries(CATEGORIES).filter(([c]) => items.some(i => i.category === c));
    const colors = Object.keys(COLORS).filter(c => items.some(i => i.colors.includes(c)));
    const season = h('select', { 'aria-label': 'Season', onchange: e => { filter.season = e.target.value; drawList(); } },
      [['', 'Any season'], ...SEASONS.map(s => [s, capital(s)])].map(([v, l]) => h('option', { value: v, selected: filter.season === v }, l)));
    const catRow = h('div.chips.cats', {}, chip('All', !filter.category, () => { filter.category = ''; draw(); }), cats.map(([c, l]) => chip(l, filter.category === c, set('category', c))));
    controls.replaceChildren(search, catRow, season,
      h('div.chips', { style: 'grid-column: 1 / -1' }, colors.map(c => swatch(c, filter.color === c, set('color', c)))));
    catRow.scrollLeft = scroll;
    drawList();
  };
  draw();
  const root = h('div', {}, controls, list);
  root.redraw = drawList;
  return root;
}

// ---------- pages ----------

function clothesPage() {
  const count = v => state.items.filter(VIEWS[v].has).length;
  if (!count(state.view)) state.view = 'wardrobe';
  if (!state.items.length) return [h('div.empty-state', {}, h('h1', {}, 'Your wardrobe is empty'),
    h('p.muted', {}, 'Lay each piece flat in daylight, or take a mirror photo of what you wear. Then add the photos all at once.'))];
  const tabs = ['wardrobe', 'photos', 'retired'].filter(v => v === 'wardrobe' || count(v));
  const items = state.items.filter(VIEWS[state.view].has);
  return [
    h('div.head', {}, h('h1', {}, 'Clothes'), tabs.length > 1 && h('div.views', {}, tabs.map(v =>
      h('button', { type: 'button', 'aria-pressed': state.view === v, onclick: () => { state.view = v; render(); } }, `${VIEWS[v].label} ${count(v)}`)))),
    state.view === 'photos' && h('p.notice', {}, 'These wait for a product photo. Open Claude Code in the project and run ', h('code', {}, '/process-clothes'), '.'),
    items.length ? (state.view === 'photos' ? h('div.grid', {}, items.map(i => card(i, () => openItem(i.id)))) : browser(items, state.filter, i => card(i, () => openItem(i.id))))
      : h('p.muted', {}, 'No finished product photos yet.')];
}

async function setFavorite(o, favorite) {
  await api('PATCH', `/outfits/${o.id}`, { favorite, saved: true });
  await refresh();
}
const heart = (o, after) => h('button.btn.icon.heart', { type: 'button', 'aria-pressed': o.favorite, 'aria-label': `Favourite ${o.name}`, title: 'Favourite',
  onclick: act(async () => { await setFavorite(o, !o.favorite); after?.(); }) }, icon('heart'));
const when = o => [capital(o.occasion), o.seasons.map(capital).join(', ')].filter(Boolean).join(' · ');

function outfitCard(o) {
  return h('article.outfit', {},
    h('div.frame', {}, h('button.open', { type: 'button', 'aria-label': `Open ${o.name}`, onclick: () => openOutfit(o.id) }, board(o.item_ids)), heart(o)),
    h('h3', {}, o.name), when(o) && h('p.muted.small', {}, when(o)),
    !o.saved && h('div.row', {},
      h('button.btn.primary', { type: 'button', onclick: act(async () => { await api('PATCH', `/outfits/${o.id}`, { saved: true }); await refresh(); toast('Outfit kept'); }) }, 'Keep'),
      h('button.btn', { type: 'button', onclick: act(async () => { await api('DELETE', `/outfits/${o.id}`); await refresh(); }) }, 'Drop')));
}

function outfitsPage() {
  const suggested = state.outfits.filter(o => !o.saved), saved = state.outfits.filter(o => o.saved);
  if (!state.outfits.length) return [h('div.empty-state', {}, h('h1', {}, 'No outfits yet'),
    h('p.muted', {}, 'Build one yourself, or run ', h('code', {}, '/suggest-outfits'), ' in Claude Code and keep the ones you like.'),
    h('a.btn.primary', { href: '#/build' }, 'Build an outfit'))];
  const favs = saved.filter(o => o.favorite);
  if (state.outfitFilter === 'fav' && !favs.length) state.outfitFilter = 'all';
  const shown = state.outfitFilter === 'fav' ? favs : [...favs, ...saved.filter(o => !o.favorite)];
  const tab = (id, label) => h('button', { type: 'button', 'aria-pressed': state.outfitFilter === id, onclick: () => { state.outfitFilter = id; render(); } }, label);
  return [h('div.head', {}, h('h1', {}, 'Outfits'), saved.length > 0 && h('div.views', {}, tab('all', `All ${saved.length}`), favs.length > 0 && tab('fav', `Favourites ${favs.length}`))),
    suggested.length > 0 && h('section', {}, h('h2', {}, 'Suggestions', h('small', {}, String(suggested.length))), h('div.outfits', {}, suggested.map(outfitCard))),
    shown.length > 0 && h('section', {}, suggested.length > 0 && h('h2', {}, 'Saved'), h('div.outfits', {}, shown.map(outfitCard)))];
}

const pickOne = list => list[Math.floor(Math.random() * list.length)];
const wholeSet = i => i.set_name ? wearable().filter(x => x.set_name === i.set_name) : [i];
/** A random but wearable combination: everything stays close in dress code, and a suit comes as a whole. */
function shuffled() {
  const bottom = pickOne(wearable().filter(i => i.category === 'bottoms')) ?? pickOne(wearable());
  const suit = wholeSet(bottom);
  const level = bottom.formality ?? 3;
  const of = c => wearable().filter(i => i.category === c && !i.set_name && Math.abs((i.formality ?? level) - level) <= 1);
  const maybe = (c, chance) => Math.random() < chance ? [pickOne(of(c))] : [];
  const rest = suit.length > 1 ? [] : [...maybe('layers', .5), ...maybe('outerwear', .25)];
  return [...new Set([...suit, bottom.category === 'tops' ? null : pickOne(of('tops')), pickOne(of('shoes')), ...rest].filter(Boolean))].map(i => i.id);
}

function buildPage(id) {
  const existing = state.outfits.find(o => o.id === id);
  if (id && !existing) return [h('p', {}, 'This outfit no longer exists.')];
  if (!wearable().length) return [h('div.empty-state', {}, h('h1', {}, 'Nothing to combine yet'), h('p.muted', {}, 'Clothes appear here once they have a product photo.'))];
  let picked = existing ? [...existing.item_ids] : state.draft ?? [];
  state.draft = null;
  const preview = h('div');
  const save = h('button.btn.primary', { type: 'button', onclick: () => openSave(existing, picked) }, existing ? 'Save changes' : 'Save outfit');
  const toggle = i => { picked = picked.includes(i.id) ? picked.filter(x => x !== i.id) : [...picked, i.id]; draw(); };
  const draw = () => { preview.replaceChildren(board(picked, toggle)); save.disabled = !picked.length; picker.redraw(); };
  // Retired pieces stay available while editing an outfit that already uses them.
  const choices = state.items.filter(i => VIEWS.wardrobe.has(i) || existing?.item_ids.includes(i.id));
  const picker = browser(choices, { category: '', color: '', season: '', q: '' }, i => card(i, () => toggle(i), picked.includes(i.id)));
  draw();
  return [h('div.builder', {},
    h('div.stage', {}, h('h1', {}, existing ? 'Edit outfit' : 'Build an outfit'), preview,
      h('div.row', {}, h('button.btn', { type: 'button', onclick: () => { picked = shuffled(); draw(); } }, icon('shuffle'), 'Shuffle'), save)),
    picker)];
}

// ---------- side sheet ----------

function showSheet(heading, actions, ...content) {
  sheet.setAttribute('aria-label', heading);
  sheet.replaceChildren(h('div.sheet', {}, h('div.top', {}, ...actions,
    h('button.btn.icon.push', { type: 'button', 'aria-label': 'Close', onclick: () => sheet.close() }, icon('close'))), ...content.filter(Boolean)));
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}
sheet.addEventListener('click', e => { if (e.target === sheet) sheet.close(); });
sheet.addEventListener('close', () => document.body.append(document.getElementById('toast')));

function openSave(existing, item_ids) {
  const auto = item_ids.map(byId).filter(i => ['tops', 'layers', 'onepiece', 'bottoms'].includes(i.category)).slice(0, 2).map(title).join(' + ');
  const name = h('input', { value: existing?.name ?? '', placeholder: auto || 'Outfit name', maxLength: 80 });
  const occasion = h('input', { value: existing?.occasion ?? '', placeholder: 'Work, dinner, travel', maxLength: 80 });
  const seasons = multi('Seasons', SEASONS, existing?.seasons ?? [], seasonChip);
  const note = h('textarea', { rows: 2, value: existing?.note ?? '' });
  showSheet('Save outfit', [h('h2', {}, existing ? 'Save changes' : 'Save outfit')], board(item_ids),
    h('form.form', { onsubmit: act(async () => {
      const body = { name: name.value.trim() || auto || 'Outfit', occasion: occasion.value.trim(), seasons: seasons.get(), note: note.value.trim(), item_ids, saved: true };
      await (existing ? api('PATCH', `/outfits/${existing.id}`, body) : api('POST', '/outfits', body));
      await load();
      sheet.close();
      location.hash = '#/outfits';
      toast('Outfit saved');
    }) }, h('label', {}, 'Name', name), h('label', {}, 'Occasion', occasion), seasons.el, h('label', {}, 'Note', note),
      h('button.btn.primary', {}, 'Save outfit')));
}

function openOutfit(id) {
  const o = state.outfits.find(x => x.id === id);
  if (!o) return sheet.close();
  const items = o.item_ids.map(byId).filter(Boolean);
  showSheet(o.name, [heart(o, () => openOutfit(id)), h('a.btn', { href: `#/build/${id}`, onclick: () => sheet.close() }, 'Edit')],
    board(o.item_ids),
    h('div', {}, h('h1', {}, o.name), when(o) && h('p.muted', {}, when(o))),
    o.note && h('p', {}, o.note),
    h('div.pieces', {}, items.map(i => h('button', { type: 'button', onclick: () => openItem(i.id) }, shot(i),
      h('span', {}, h('h3', {}, title(i)), h('span.muted.small', {}, i.retired ? 'Retired' : capital(i.type)))))),
    h('div.row', {}, deleteButton('Delete outfit', async () => { await api('DELETE', `/outfits/${id}`); await refresh(); sheet.close(); toast('Outfit deleted'); })));
}

function openItem(id) {
  const i = byId(id);
  if (!i) return sheet.close();
  const patch = async (body, text, undo) => { await api('PATCH', `/items/${id}`, body); await refresh(); return toast(text, { undo }); };
  const pic = h('div');
  let original = !i.product;
  const drawPic = () => pic.replaceChildren(h('div.shot' + (original ? '.raw' : ''), {}, h('img', { src: original ? i.original : i.product, alt: title(i) })));
  drawPic();
  const used = state.outfits.filter(o => o.saved && o.item_ids.includes(id));
  const set = i.set_name ? state.items.filter(x => x.set_name === i.set_name) : [];
  const facts = [['Category', CATEGORIES[i.category]], ['Colour', i.colors.length > 0 && i.colors.map(c => { const d = h('span.dot'); d.style.background = COLORS[c]; return h('span', { style: 'margin-right:12px' }, d, capital(c)); })],
    ['Brand', i.brand], ['Seasons', i.seasons.map(capital).join(', ')], ['Dress code', FORMALITY[i.formality ?? 0]], ['Material', capital(i.material)], ['Pattern', capital(i.pattern)], ['Notes', i.notes]].filter(([, v]) => v);
  const redo = h('input', { value: i.redo_note, placeholder: 'What is wrong? e.g. colour too dark', 'aria-label': 'What is wrong with the product photo' });
  const retire = async () => { sheet.close(); await patch({ retired: !i.retired }, i.retired ? 'Back in your wardrobe' : 'Retired', () => api('PATCH', `/items/${id}`, { retired: i.retired }).then(refresh)); };

  showSheet(title(i), [!i.retired && i.product && h('button.btn.primary', { type: 'button', onclick: () => { state.draft = wholeSet(i).map(x => x.id); sheet.close(); location.hash === '#/build' ? render() : location.hash = '#/build'; } }, 'Build outfit'),
      h('button.btn', { type: 'button', onclick: () => editItem(id) }, 'Edit')].filter(Boolean),
    pic,
    h('div', {}, h('h1', {}, title(i)), i.retired && h('p.muted', {}, 'Retired: hidden from the wardrobe and from suggestions.')),
    facts.length > 0 && h('dl.facts', {}, facts.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
    set.length > 1 && h('div', {}, h('h2', { style: 'margin-bottom:6px' }, `Set: ${i.set_name}`),
      h('div.pieces', {}, set.filter(x => x.id !== id).map(x => h('button', { type: 'button', onclick: () => openItem(x.id) }, shot(x),
        h('span', {}, h('h3', {}, title(x)), h('span.muted.small', {}, x.retired ? 'Retired' : capital(x.type))))))),
    used.length > 0 && h('div', {}, h('h2', { style: 'margin-bottom:10px' }, `In ${plural(used.length, 'outfit')}`),
      h('div.strip', {}, used.map(o => h('button.open', { type: 'button', onclick: () => openOutfit(o.id) }, board(o.item_ids), o.name)))),
    i.product && h('details', {}, h('summary', {}, 'Product photo'), h('div.form', {},
      i.status === 'pending' ? h('p.muted.small', {}, `A new photo is queued${i.redo_note ? `: "${i.redo_note}"` : ''}.`) : null,
      h('div.row', {}, h('button.btn', { type: 'button', onclick: e => { original = !original; drawPic(); sheet.scrollTop = 0; e.currentTarget.textContent = original ? 'Show product photo' : 'Show original photo'; } }, 'Show original photo')),
      redo, h('div.row', {}, h('button.btn', { type: 'button', onclick: act(async () => { await patch({ status: 'pending', redo_note: redo.value.trim() }, 'Queued for a new photo'); openItem(id); }) }, 'Request a new photo')))),
    h('div.row', {}, i.product ? h('button.btn', { type: 'button', onclick: act(retire) }, i.retired ? 'Bring back' : 'Retire')
        : h('button.btn', { type: 'button', onclick: act(async () => { sheet.close(); await patch({ status: 'source' }, 'Marked as processed', () => api('PATCH', `/items/${id}`, { status: 'pending' }).then(refresh)); }) }, 'Mark as processed'),
      deleteButton('Delete', async () => { await api('DELETE', `/items/${id}`); await refresh(); sheet.close(); toast('Deleted'); })));
}

function editItem(id) {
  const i = byId(id);
  const field = (key, props = {}) => h('input', { value: i[key], ...props });
  const select = (options, value) => h('select', {}, options.map(([v, l]) => h('option', { value: v, selected: v === String(value ?? '') }, l)));
  const f = { name: field('name'), type: field('type', { placeholder: 'Shirt, jeans' }), brand: field('brand'), material: field('material'), pattern: field('pattern'), set_name: field('set_name', { placeholder: 'Navy suit' }),
    notes: h('textarea', { rows: 2, value: i.notes }) };
  const category = select([['', 'Not set'], ...Object.entries(CATEGORIES)], i.category);
  const formality = select(FORMALITY.map((l, n) => [n ? String(n) : '', l || 'Not set']), i.formality);
  const colors = multi('Colours', Object.keys(COLORS), i.colors, swatch);
  const seasons = multi('Seasons', SEASONS, i.seasons, seasonChip);
  showSheet(`Edit ${title(i)}`, [h('h2', {}, 'Edit details')], h('form.form', { onsubmit: act(async () => {
    await api('PATCH', `/items/${id}`, { ...Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value.trim()])),
      category: category.value || null, formality: formality.value ? +formality.value : null, colors: colors.get(), seasons: seasons.get() });
    await refresh();
    openItem(id);
    toast('Saved');
  }) },
    h('label', {}, 'Name', f.name),
    h('div.two', {}, h('label', {}, 'Category', category), h('label', {}, 'Type', f.type)),
    colors.el, seasons.el,
    h('div.two', {}, h('label', {}, 'Brand', f.brand), h('label', {}, 'Dress code', formality)),
    h('div.two', {}, h('label', {}, 'Material', f.material), h('label', {}, 'Pattern', f.pattern)),
    h('label', {}, 'Part of a set', f.set_name),
    h('label', {}, 'Notes', f.notes),
    h('div.row', {}, h('button.btn.primary', {}, 'Save details'), h('button.btn', { type: 'button', onclick: () => openItem(id) }, 'Cancel'))));
}

// ---------- upload, routing ----------

document.querySelector('#upload input').addEventListener('change', async e => {
  const input = e.target, files = [...input.files];
  input.disabled = true;
  const failed = [];
  for (const [n, file] of files.entries()) {
    toast(`Uploading ${n + 1} of ${files.length}`, { keep: true });
    const body = new FormData();
    body.append('file', file);
    try { await api('POST', '/items', body); } catch { failed.push(file.name); }
  }
  input.value = '';
  input.disabled = false;
  const ok = files.length - failed.length;
  toast(failed.length ? `${plural(ok, 'photo')} added. Could not add: ${failed.join(', ')}` : `${plural(ok, 'photo')} added`, { keep: failed.length > 0 });
  if (ok) state.view = 'photos';
  await load().catch(err => toast(err.message));
  location.hash === '#/clothes' ? render() : location.hash = '#/clothes';
});

async function load() {
  [state.items, state.outfits] = await Promise.all([api('GET', '/items'), api('GET', '/outfits')]);
}
function render() {
  const [, page = 'clothes', id] = location.hash.split('/');
  const nodes = page === 'outfits' ? outfitsPage() : page === 'build' ? buildPage(id ? +id : null) : clothesPage();
  view.replaceChildren(...nodes.filter(Boolean));
  for (const a of document.querySelectorAll('nav a'))
    a.hash === `#/${page || 'clothes'}` ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
}
async function refresh() { await load(); render(); }

addEventListener('hashchange', () => { if (sheet.open) sheet.close(); render(); scrollTo(0, 0); });
view.append(h('div.grid', { 'aria-hidden': 'true' }, Array.from({ length: 10 }, () => h('div.skeleton'))));
refresh().catch(err => view.replaceChildren(h('div.empty-state', {}, h('h1', {}, 'Cannot load the wardrobe'), h('p.muted', {}, err.message),
  h('button.btn', { type: 'button', onclick: () => location.reload() }, 'Try again'))));
