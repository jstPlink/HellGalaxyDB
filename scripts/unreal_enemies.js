// Collegamento di Pawns, Abilities, Combat Styles e Bottino (la regola scelta per ogni pawn) con i Data Asset dell'Editor Unreal, tramite l'agente.
//   POST /api/new-enemies/unreal/preview   sola lettura: differenze fra app e Unreal
//   POST /api/new-enemies/unreal/apply     {send: [{kind, id, key, was}], take: [{kind, id, key, was}]}   was = valore di Unreal visto nel confronto
// "send" scrive in Unreal in memoria, senza salvare (salva l'utente nell'Editor); "take" porta nell'app il valore di Unreal.
// Tabella enemy_unreal_base: ultimo valore uguale nell'app e in Unreal; dice da quale lato è avvenuta una modifica. Senza voce vale l'originale.
// Permesso di scrittura: vale solo per questo script e per outpost_sync.py (SCOPED_WRITES in unreal_agent.js); il resto resta bloccato da HG_UE_ALLOW_WRITE.
'use strict';
const fs = require('fs');
const path = require('path');
const NE = require('./new_enemies');

const PY = path.join(__dirname, 'unreal', 'enemies_sync.py');
const STYLES = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'combat_styles.json'), 'utf8'));
const TABLE = { pawn: 'new_enemies', style: 'combat_styles' };
const paramsOf = (kind, id) => (kind === 'style' ? (id === 'Common' ? STYLES.commonParams : STYLES.styleParams) : NE.fieldsOf(id).filter(f => f.key !== 'Name')); // il Nome sta nell'identity, non nel Data Asset
const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

// Uguali a meno dell'arrotondamento dei numeri di Unreal (precisione singola). null = il pawn non usa quel valore: non si confronta.
function equal(a, b) {
  if (a === null || b === null) return true;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-5 * Math.max(1, Math.abs(a), Math.abs(b));
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => equal(x, b[i]));
  if (a && b && typeof a === 'object' && typeof b === 'object') return Object.keys(a).every(k => b[k] !== undefined && equal(a[k], b[k]));
  return a === b;
}
// Valore letto in Unreal con la scrittura dell'app: HIT_AND_RUN -> HitAndRun, ENT_DBT_HULL -> HULL. Un valore fuori elenco resta com'è.
function fromUnreal(f, v, app) {
  const pick = (options, x) => options.find(o => norm(o) === norm(x)) || options.find(o => String(x).endsWith('_' + o)) || x;
  if (f.attacks) return v.map((a, i) => Object.fromEntries(NE.ATTACK_FIELDS.map(g => [g.key, g.nullable && app && app[i] && app[i][g.key] === null ? null : g.options ? pick(g.options, a[g.key]) : a[g.key]])));
  return f.options ? pick(f.options, v) : v;
}

function create({ db, sendJson, readJsonBody, bridge }) {
  db.exec('CREATE TABLE IF NOT EXISTS enemy_unreal_base (kind TEXT NOT NULL, id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (kind, id, key))');
  const row = (kind, id) => db.prepare(`SELECT * FROM ${TABLE[kind]} WHERE id = ?`).get(id);
  const rows = kind => db.prepare(`SELECT * FROM ${TABLE[kind]} ORDER BY id`).all().map(r => ({ kind, id: r.id, cur: JSON.parse(r.current_json), orig: JSON.parse(r.original_json) }));
  const setBase = (kind, id, key, v) => db.prepare('INSERT INTO enemy_unreal_base (kind, id, key, value) VALUES (?, ?, ?, ?) ON CONFLICT (kind, id, key) DO UPDATE SET value = excluded.value').run(kind, id, key, JSON.stringify(v));

  async function exec(payload, apply) {
    const code = `${fs.readFileSync(PY, 'utf8').replace(/\s+$/, '')}\n\nrun(${JSON.stringify(Buffer.from(JSON.stringify(payload), 'utf8').toString('base64'))}, apply=${apply ? 'True' : 'False'})\n`;
    const r = await bridge.execPython(code, { timeoutMs: 120000 });
    if (!r.success) throw new bridge.UnrealError('Errore Python nell\'Editor: ' + (r.stderr || r.output).slice(0, 400));
    const o = bridge.lastJsonLine(r.output);
    if (o.error === 'play') throw new bridge.UnrealError('In Unreal è in corso un Play: fermalo e riprova. Non ho scritto nulla.', 409, 'play');
    return o;
  }
  async function preview() {
    const all = [...rows('pawn'), ...rows('style')], ask = k => all.filter(r => r.kind === k).map(r => ({ id: r.id, fields: paramsOf(k, r.id).map(f => f.key) }));
    const o = await exec({ pawns: ask('pawn'), styles: ask('style') }, false);
    const stored = new Map(db.prepare('SELECT * FROM enemy_unreal_base').all().map(b => [[b.kind, b.id, b.key].join('|'), JSON.parse(b.value)]));
    const diffs = [], absent = []; let compared = 0;
    for (const r of all) {
      const ue = (r.kind === 'pawn' ? o.pawns : o.styles)[r.id];
      if (!ue) { absent.push(r.id); continue; }
      for (const f of paramsOf(r.kind, r.id)) {
        if (ue[f.key] === undefined) continue;
        const app = r.cur[f.key], raw = ue[f.key], v = fromUnreal(f, raw, app), k = [r.kind, r.id, f.key].join('|'), base = stored.has(k) ? stored.get(k) : r.orig[f.key]; compared++;
        if (equal(app, v)) { if (!equal(base, app)) setBase(r.kind, r.id, f.key, app); continue; }
        diffs.push({ kind: r.kind, id: r.id, key: f.key, label: f.label, group: f.group, app, unreal: v, was: raw, side: equal(v, base) ? 'app' : equal(app, base) ? 'unreal' : 'both' });
      }
    }
    return { diffs, compared, absent, extra: o.extra, missing: o.missing, unsaved: o.unsaved };
  }
  async function apply({ send = [], take = [] }) {
    const wrong = [...send, ...take].find(x => !x || !TABLE[x.kind] || !row(x.kind, String(x.id)) || !paramsOf(x.kind, x.id).some(f => f.key === x.key) || x.was === undefined);
    if (wrong) throw new bridge.UnrealError('richiesta non valida', 400, 'bad_request');
    const out = { written: [], taken: [], skipped: [], unsaved: [], notDirty: [] };
    if (send.length) {
      const group = kind => { const m = new Map(); for (const x of send.filter(s => s.kind === kind)) { const g = m.get(x.id) || { id: x.id, set: {}, was: {} }; g.set[x.key] = JSON.parse(row(kind, x.id).current_json)[x.key]; g.was[x.key] = x.was; m.set(x.id, g); } return [...m.values()]; };
      const o = await exec({ pawns: group('pawn'), styles: group('style') }, true);
      const kindOf = w => send.find(s => s.id === w.id && s.key === w.key).kind;
      for (const w of o.written) { const kind = kindOf(w), v = JSON.parse(row(kind, w.id).current_json)[w.key]; setBase(kind, w.id, w.key, v); out.written.push({ kind, id: w.id, key: w.key, value: v }); }
      out.skipped.push(...o.skipped); out.unsaved = o.unsaved; out.notDirty = o.not_dirty || [];
    }
    const groups = new Map(); for (const x of take) { const k = x.kind + '|' + x.id; groups.set(k, [...(groups.get(k) || []), x]); }
    for (const list of groups.values()) {
      const { kind, id } = list[0], r = row(kind, id), cur = JSON.parse(r.current_json), next = { ...cur }, f = key => paramsOf(kind, id).find(p => p.key === key);
      for (const x of list) next[x.key] = fromUnreal(f(x.key), x.was, cur[x.key]);
      const err = kind === 'pawn' ? NE.check(next, NE.nameFaction(id) && JSON.parse(r.original_json).Faction) : NE.styleProblem(paramsOf(kind, id), next);
      if (err) { out.skipped.push(...list.map(x => ({ id, key: x.key, reason: err }))); continue; }
      db.prepare(`UPDATE ${TABLE[kind]} SET current_json = ?, updated_at = ? WHERE id = ?`).run(JSON.stringify(next), new Date().toISOString(), id);
      for (const x of list) { setBase(kind, id, x.key, next[x.key]); out.taken.push({ kind, id, key: x.key }); }
    }
    return out;
  }
  return async function handle(req, res, urlPath) {
    const m = urlPath.match(/^\/api\/new-enemies\/unreal\/(preview|apply)$/);
    if (!m || req.method !== 'POST') return false;
    try { const body = await readJsonBody(req); sendJson(res, 200, m[1] === 'preview' ? await preview() : await apply(body)); }
    catch (e) { sendJson(res, e.status || 500, { error: e.message, code: e.code || '' }); }
    return true;
  };
}

module.exports = { create, equal, fromUnreal };
