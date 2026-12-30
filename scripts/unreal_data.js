// Collegamento di Entities, Modules, Cargo/Loot e Items con i Data Asset del gioco (EDA_, SMDA_, CIDA_, LDA_, SIDA_), tramite l'agente.
//   POST /api/unreal-data/preview  {areas?: [...]}       sola lettura: differenze fra app e Unreal, per sezione
//   POST /api/unreal-data/apply    {send: [{kind, id, key, was}], take: [{kind, id, key, was}]}   was = valore di Unreal visto nel confronto
// Stesse regole di unreal_enemies.js: "send" scrive in Unreal in memoria, senza salvare; "take" porta nell'app il valore di Unreal.
// ATTENZIONE: sono dati del gioco attuale. Si invia solo ciò che l'utente sceglie. Non crea né cancella asset o righe: le elenca.
// Nell'app i valori sono testi (come nel foglio). Cella vuota = il foglio non decide: si propone il valore di Unreal solo se non è quello neutro (0, falso).
'use strict';
const fs = require('fs');
const path = require('path');
const { equal } = require('./unreal_enemies');
const { NUMERIC_COLUMNS, SECTION_KEY, ID_KEY } = require('./modules_sheet');
const { snake } = require('./tabs_sheet');

const PY = path.join(__dirname, 'unreal', 'assets_sync.py');
const BOOL = new Set(['Incorporated', 'RotableStructure', 'Attractable', 'ForceToInspect']);
const RARITY = ['Salvage', 'Common', 'Uncommon', 'Rare', 'Epic', 'Mythic', 'Legendary'], ENTITY = ['None', 'Unknown', 'Item', 'Module', 'Collectable', 'Consumable'];
const f = (key, asset, prop, type, extra) => ({ key, asset, prop, type, ...extra });
const ENTITY_FIELDS = [f('Label', 'EDA_', 'label', 'text', { label: 'Nome' }), f('BriefDescription', 'EDA_', 'brief_description', 'text', { label: 'Descrizione' }), f('EntityType', 'EDA_', 'entity_type', 'enum', { label: 'Tipo', options: ENTITY }),
  f('BaseRarity', 'EDA_', 'base_rarity', 'enum', { label: 'Rarità', options: RARITY }), f('BasePrice', 'EDA_', 'base_price', 'number', { label: 'Prezzo' }), f('Icon', 'EDA_', 'icon', 'object', { label: 'Icona' }), f('ProducerIcon', 'EDA_', 'producer_icon', 'object', { label: 'Produttore', prefix: 'ICN_producer_' })];
const CARGO_FIELDS = [f('StackValue', 'CIDA_', 'stack_value', 'number'), f('Attractable', 'LDA_', 'attractable', 'bool'), f('ForceToInspect', 'LDA_', 'force_to_inspect', 'bool')];
const MODULE_FIELDS = [...Object.entries(NUMERIC_COLUMNS).map(([k, p]) => f(k, 'SMDA_', p, 'number')), f('Incorporated', 'SMDA_', 'incorporated', 'bool'), f('RotableStructure', 'SMDA_', 'rotable_structure', 'bool'), f('StaticMesh', 'SMDA_', 'static_mesh', 'object', { label: 'Mesh' })];
const ITEM_FOLDER = { BoostChargeGenerator: 'BoostCharger' };
const SKIP_ITEM = new Set([ID_KEY, SECTION_KEY, 'ItemType']);

const AREAS = {
  entities: { title: 'Entities', table: 'entities', fields: () => ENTITY_FIELDS },
  modules: { title: 'Modules', table: 'modules_sheet', fields: row => MODULE_FIELDS.filter(x => x.key in row), folder: row => row[SECTION_KEY] },
  cargo: { title: 'Cargo/Loot', tab: 'cargo', fields: () => CARGO_FIELDS },
  // le colonne degli item cambiano con la sezione: il nome in Unreal è la colonna in minuscolo; quelle che lo script non ammette non tornano nella lettura
  items: { title: 'Items', tab: 'items', fields: row => Object.keys(row).filter(k => !SKIP_ITEM.has(k) && /^[A-Z][A-Za-z]+$/.test(k)).map(k => f(k, 'SIDA_', snake(k).replace('max_a_is', 'max_ais').replace('per_a_i', 'per_ai'), BOOL.has(k) ? 'bool' : 'number')), folder: row => ITEM_FOLDER[row[SECTION_KEY]] || row[SECTION_KEY] },
};
const s = v => (v === null || v === undefined ? '' : String(v));

// Testo della cella -> valore da confrontare con Unreal. undefined = vuoto o segnaposto [C]; { bad } = scritto male.
function toUnreal(x, cell) {
  const t = x.type === 'text' ? s(cell) : s(cell).trim();
  if (t.trim() === '' || (x.type === 'text' && t.includes('[C]'))) return undefined;
  if (x.type === 'number') { const n = Number(t.replace(',', '.')); return Number.isFinite(n) ? n : { bad: t }; }
  if (x.type === 'bool') return /^(true|vero|1)$/i.test(t) ? true : /^(false|falso|0)$/i.test(t) ? false : { bad: t };
  if (x.type === 'enum') return x.options.includes(t) ? t : { bad: t };
  return (x.prefix || '') + t;
}
// Valore letto in Unreal -> testo come nella cella. null = in Unreal non c'è nulla da portare nell'app.
function toCell(x, v) {
  if (v === null || v === undefined || typeof v === 'object') return null;
  if (x.type === 'bool') return v ? 'TRUE' : 'FALSE';
  if (x.type === 'object' && x.prefix) return v.startsWith(x.prefix) ? v.slice(x.prefix.length) : null;
  return String(v);
}
const fromUnreal = (x, v) => (x.type === 'enum' && typeof v === 'string' ? x.options.find(o => o.toUpperCase() === v.toUpperCase()) || v : v);
// Valore neutro: una cella vuota lo rappresenta già.
const neutral = (x, v) => v === null || v === '' || v === 0 || v === false || (x.type === 'text' && v.includes('[C]'));

// save(area, id, fields) = le stesse funzioni usate dalle modifiche a mano (aggiornano anche i testi collegati).
function create({ db, sendJson, readJsonBody, bridge, save }) {
  const rowsOf = area => { const a = AREAS[area]; return (a.tab ? db.prepare('SELECT * FROM sheet_rows WHERE tab = ? ORDER BY ord').all(a.tab) : db.prepare(`SELECT * FROM ${a.table} ORDER BY id`).all()).map(r => ({ area, id: r.id, cur: JSON.parse(r.current_json), orig: JSON.parse(r.original_json) })); };
  const setBase = (area, id, key, v) => db.prepare('INSERT INTO enemy_unreal_base (kind, id, key, value) VALUES (?, ?, ?, ?) ON CONFLICT (kind, id, key) DO UPDATE SET value = excluded.value').run(area, id, key, JSON.stringify(v));
  const folder = r => (AREAS[r.area].folder ? AREAS[r.area].folder(r.cur) : '');

  async function exec(rows, apply) {
    const code = `${fs.readFileSync(PY, 'utf8').replace(/\s+$/, '')}\n\nrun(${JSON.stringify(Buffer.from(JSON.stringify({ rows }), 'utf8').toString('base64'))}, apply=${apply ? 'True' : 'False'})\n`;
    const r = await bridge.execPython(code, { timeoutMs: 180000 });
    if (!r.success) throw new bridge.UnrealError('Errore Python nell\'Editor: ' + (r.stderr || r.output).slice(0, 400));
    const o = bridge.lastJsonLine(r.output);
    if (o.error === 'play') throw new bridge.UnrealError('In Unreal è in corso un Play: fermalo e riprova. Non ho scritto nulla.', 409, 'play');
    return o;
  }
  async function previewArea(area) {
    const rows = rowsOf(area), ask = [];
    for (const r of rows) {
      const by = {}; for (const x of AREAS[area].fields(r.cur)) (by[x.asset] = by[x.asset] || []).push(x.prop);
      for (const [p, props] of Object.entries(by)) ask.push({ asset: p + r.id, folder: folder(r), props });
    }
    const out = { area, title: AREAS[area].title, rows: rows.length, compared: 0, diffs: [], invalid: [], absent: [], extra: [], duplicates: [], missing: [], unsaved: [] };
    if (!rows.length) return out;
    const o = await exec(ask, false), stored = new Map(db.prepare('SELECT * FROM enemy_unreal_base WHERE kind = ?').all(area).map(b => [b.id + '|' + b.key, JSON.parse(b.value)]));
    for (const r of rows) for (const x of AREAS[area].fields(r.cur)) {
      const ue = o.rows[x.asset + r.id]; if (!ue || ue[x.prop] === undefined) continue;
      const v = fromUnreal(x, ue[x.prop]), app = toUnreal(x, r.cur[x.key]), k = r.id + '|' + x.key; out.compared++;
      // icone che in Unreal sono materiali e Quality 10 (= modulo non usato): regole già decise, non sono differenze
      if ((v && typeof v === 'object') || (x.key === 'Quality' && v === 10)) continue;
      if (app && app.bad !== undefined) { out.invalid.push(`${r.id}, ${x.label || x.key}: "${app.bad}"`); continue; }
      if (app === undefined ? neutral(x, v) : v !== null && equal(app, v)) { if (app !== undefined && stored.has(k) && !equal(stored.get(k), app)) setBase(area, r.id, x.key, app); continue; }
      const orig = toUnreal(x, r.orig[x.key]), base = stored.has(k) ? stored.get(k) : orig === undefined ? null : orig, a = app === undefined ? null : app;
      // null si confronta a mano: per equal() vuol dire "campo non usato"
      const same = (p, q) => (p === null || q === null ? p === q : equal(p, q));
      const side = same(v, base) ? 'app' : same(a, base) ? 'unreal' : 'both', cell = toCell(x, v);
      out.diffs.push({ kind: area, id: r.id, key: x.key, label: x.label || x.key, group: '', app: a, unreal: v, was: ue[x.prop], side, canSend: app !== undefined, canTake: cell !== null });
    }
    out.absent = o.absent; out.extra = Object.values(o.extra).flat().sort(); out.duplicates = o.duplicates; out.missing = o.missing.filter(m => !/^SIDA_/.test(m)); out.unsaved = o.unsaved;
    return out;
  }
  async function preview(areas) {
    const list = areas && areas.length ? areas : Object.keys(AREAS);
    if (list.some(a => !Object.hasOwn(AREAS, a))) throw new bridge.UnrealError('sezione sconosciuta', 400, 'bad_request');
    const parts = []; for (const a of list) parts.push(await previewArea(a));
    const all = k => parts.flatMap(p => p[k]);
    return { parts: parts.map(p => ({ ...p, diffs: p.diffs.length })), diffs: all('diffs'), compared: parts.reduce((n, p) => n + p.compared, 0), invalid: all('invalid'), absent: all('absent'), extra: all('extra'), duplicates: all('duplicates'), missing: all('missing'), unsaved: [...new Set(all('unsaved'))] };
  }
  async function apply({ send = [], take = [] }) {
    const cache = {}, rowOf = x => { if (!x || !Object.hasOwn(AREAS, x.kind)) return null; const m = cache[x.kind] = cache[x.kind] || new Map(rowsOf(x.kind).map(r => [r.id, r])); return m.get(x.id); };
    const fieldOf = x => { const r = rowOf(x); return r && AREAS[x.kind].fields(r.cur).find(y => y.key === x.key); };
    if (![...send, ...take].every(x => fieldOf(x) && x.was !== undefined)) throw new bridge.UnrealError('richiesta non valida', 400, 'bad_request');
    const out = { written: [], taken: [], skipped: [], unsaved: [], notDirty: [] }, group = new Map(), origin = new Map();
    for (const x of send) {
      const r = rowOf(x), y = fieldOf(x), v = toUnreal(y, r.cur[x.key]), asset = y.asset + x.id;
      if (v === undefined || v.bad !== undefined) { out.skipped.push({ id: x.id, key: x.key, reason: 'nell\'app il valore è vuoto o non valido' }); continue; }
      const g = group.get(asset) || { asset, folder: folder(r), props: [], set: {}, was: {} };
      g.set[y.prop] = v; g.was[y.prop] = x.was; group.set(asset, g); origin.set(asset + '|' + y.prop, { x, v });
    }
    if (group.size) {
      const o = await exec([...group.values()], true), done = new Set();
      for (const w of o.written) { const k = w.asset + '|' + w.prop, { x, v } = origin.get(k); done.add(k); setBase(x.kind, x.id, x.key, v); out.written.push({ kind: x.kind, id: x.id, key: x.key, value: v }); }
      for (const w of o.skipped) { const k = w.asset + '|' + w.prop, { x } = origin.get(k); done.add(k); out.skipped.push({ id: x.id, key: x.key, reason: w.reason }); }
      for (const [k, { x }] of origin) if (!done.has(k)) out.skipped.push({ id: x.id, key: x.key, reason: 'asset non trovato in Unreal' });
      out.unsaved = o.unsaved; out.notDirty = o.not_dirty || [];
    }
    for (const x of take) {
      const y = fieldOf(x), v = fromUnreal(y, x.was), cell = toCell(y, v);
      if (cell === null || (y.type === 'enum' && !y.options.includes(cell))) { out.skipped.push({ id: x.id, key: x.key, reason: 'valore di Unreal non riportabile nell\'app' }); continue; }
      save(x.kind, x.id, { [x.key]: cell }); setBase(x.kind, x.id, x.key, v); out.taken.push({ kind: x.kind, id: x.id, key: x.key });
    }
    return out;
  }
  return async function handle(req, res, urlPath) {
    const m = urlPath.match(/^\/api\/unreal-data\/(preview|apply)$/);
    if (!m || req.method !== 'POST') return false;
    try { const body = await readJsonBody(req); sendJson(res, 200, m[1] === 'preview' ? await preview(body.areas) : await apply(body)); }
    catch (e) { sendJson(res, e.status || 500, { error: e.message, code: e.code || '' }); }
    return true;
  };
}

module.exports = { create, AREAS, toUnreal, toCell };
