// Collegamento della pagina Difficoltà con DA_DifficultyConfig nell'Editor Unreal, tramite l'agente.
//   POST /api/game-difficulty/unreal/preview   sola lettura: differenze fra app e Unreal
//   POST /api/game-difficulty/unreal/apply     {send: [{id, key, was}], take: [{id, key, was}]}   id = gruppo.parametro, key = easy | hard
// Stesse regole di unreal_enemies.js: "send" scrive in Unreal in memoria, senza salvare; "take" porta nell'app il valore di Unreal.
// ATTENZIONE: questo Data Asset lo usa il gioco attuale: un valore inviato e salvato cambia la partita. Le basi del confronto stanno in enemy_unreal_base (kind = difficulty).
'use strict';
const fs = require('fs');
const path = require('path');
const { equal } = require('./unreal_enemies');
const { difficultyProblem } = require('./new_enemies');

const PY = path.join(__dirname, 'unreal', 'difficulty_sync.py');
const LEVELS = { easy: ['Easy', 'Facile'], hard: ['Hard', 'Difficile'] };

function create({ db, sendJson, readJsonBody, bridge, parameters }) {
  const all = () => new Map(db.prepare('SELECT * FROM game_difficulty').all().map(r => [r.id, { cur: JSON.parse(r.current_json), orig: JSON.parse(r.original_json) }]));
  const param = id => parameters().find(p => p.group + '.' + p.key === id);
  const setBase = (id, key, v) => db.prepare("INSERT INTO enemy_unreal_base (kind, id, key, value) VALUES ('difficulty', ?, ?, ?) ON CONFLICT (kind, id, key) DO UPDATE SET value = excluded.value").run(id, key, JSON.stringify(v));
  const pid = (id, key) => id + '.' + LEVELS[key][0], split = v => { const i = v.lastIndexOf('.'); return [v.slice(0, i), v.slice(i + 1).toLowerCase()]; };

  async function exec(values, apply) {
    const code = `${fs.readFileSync(PY, 'utf8').replace(/\s+$/, '')}\n\nrun(${JSON.stringify(Buffer.from(JSON.stringify({ values }), 'utf8').toString('base64'))}, apply=${apply ? 'True' : 'False'})\n`;
    const r = await bridge.execPython(code, { timeoutMs: 60000 });
    if (!r.success) throw new bridge.UnrealError('Errore Python nell\'Editor: ' + (r.stderr || r.output).slice(0, 400));
    const o = bridge.lastJsonLine(r.output);
    if (o.error === 'play') throw new bridge.UnrealError('In Unreal è in corso un Play: fermalo e riprova. Non ho scritto nulla.', 409, 'play');
    if (o.error) throw new bridge.UnrealError('In Unreal non trovo DA_DifficultyConfig.', 404, 'missing');
    return o;
  }
  async function preview() {
    const rows = all(), ids = [...rows.keys()].flatMap(id => Object.keys(LEVELS).map(k => pid(id, k)));
    const o = await exec(ids.map(id => ({ id, path: id })), false), diffs = []; let compared = 0;
    const stored = new Map(db.prepare("SELECT * FROM enemy_unreal_base WHERE kind = 'difficulty'").all().map(b => [pid(b.id, b.key), JSON.parse(b.value)]));
    for (const v of ids) {
      const ue = o.values[v]; if (ue === undefined) continue;
      const [id, key] = split(v), r = rows.get(id), app = r.cur[key], base = stored.has(v) ? stored.get(v) : r.orig[key], p = param(id); compared++;
      if (equal(app, ue)) { if (!equal(base, app)) setBase(id, key, app); continue; }
      diffs.push({ kind: 'difficulty', id, key, label: p.label, group: LEVELS[key][1], status: p.status, app, unreal: ue, was: ue, side: equal(ue, base) ? 'app' : equal(app, base) ? 'unreal' : 'both' });
    }
    return { diffs, compared, absent: [], extra: [], missing: o.missing, unsaved: o.unsaved };
  }
  async function apply({ send = [], take = [] }) {
    const rows = all();
    if ([...send, ...take].some(x => !x || !rows.has(x.id) || !Object.hasOwn(LEVELS, x.key) || typeof x.was !== 'number')) throw new bridge.UnrealError('richiesta non valida', 400, 'bad_request');
    const out = { written: [], taken: [], skipped: [], unsaved: [], notDirty: [] };
    if (send.length) {
      const o = await exec(send.map(x => ({ id: pid(x.id, x.key), path: pid(x.id, x.key), set: rows.get(x.id).cur[x.key], was: x.was })), true);
      for (const w of o.written) { const [id, key] = split(w.id), v = rows.get(id).cur[key]; setBase(id, key, v); out.written.push({ kind: 'difficulty', id, key, value: v }); }
      out.skipped.push(...o.skipped.map(s => { const [id, key] = split(s.id); return { id, key, reason: s.reason }; }), ...o.missing.map(m => { const [id, key] = split(m); return { id, key, reason: 'campo non trovato in Unreal' }; }));
      out.unsaved = o.unsaved; out.notDirty = o.not_dirty;
    }
    for (const x of take) {
      const next = { ...JSON.parse(db.prepare('SELECT current_json FROM game_difficulty WHERE id = ?').get(x.id).current_json), [x.key]: x.was }, err = difficultyProblem(param(x.id), next);
      if (err) { out.skipped.push({ id: x.id, key: x.key, reason: err }); continue; }
      db.prepare('UPDATE game_difficulty SET current_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(next), new Date().toISOString(), x.id);
      setBase(x.id, x.key, x.was); out.taken.push({ kind: 'difficulty', id: x.id, key: x.key });
    }
    return out;
  }
  return async function handle(req, res, urlPath) {
    const m = urlPath.match(/^\/api\/game-difficulty\/unreal\/(preview|apply)$/);
    if (!m || req.method !== 'POST') return false;
    try { const body = await readJsonBody(req); sendJson(res, 200, m[1] === 'preview' ? await preview() : await apply(body)); }
    catch (e) { sendJson(res, e.status || 500, { error: e.message, code: e.code || '' }); }
    return true;
  };
}

module.exports = { create };
