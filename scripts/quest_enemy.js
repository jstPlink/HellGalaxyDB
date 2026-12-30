// Quest, passi e archetipi dei nemici (lavoro unito di HS Data Editor e dell'app).
// Tre tabelle con lo stesso schema dei nemici (id, current_json, original_json, updated_at), riempite
// da data/quest_enemy.json all'avvio. Le modifiche fatte nell'app non vengono mai sovrascritte.
//   GET  /api/quest-enemy                       tutto quello che serve alle schede Quest ed Enemies
//   PUT  /api/(quests|quest-steps|archetypes)/:id          {fields}
//   POST /api/(quests|quest-steps|archetypes)/:id/revert
//   POST /api/quest-enemy/reset-all
// Non scrive né sui fogli Google né su Unreal.
'use strict';
const fs = require('fs');
const path = require('path');

const JSON_PATH = path.join(__dirname, '..', 'data', 'quest_enemy.json');
const KINDS = { quests: 'quests', 'quest-steps': 'quest_steps', archetypes: 'archetypes' };
const text = v => typeof v === 'string' && v.length <= 4000;
const bool = v => typeof v === 'boolean';
const num = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const cond = v => v === null || (typeof v === 'string' && v.length <= 1000);
const QUEST_FIELDS = { title: text, motto: text, description: text, giver: text, label: v => ['MANDATORY', 'SECONDARY'].includes(v), level: num, credits: num, area: cond,
  preRequisite: cond, lockConditions: cond, repeatable: bool, autoAccept: bool, autoTrack: bool, variantDecided: bool };
const int = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const enemyList = v => Array.isArray(v) && v.length <= 50 && v.every(e => e && typeof e.id === 'string' && int(e.qty, 1, 999) && int(e.tier, 0, 10) && Object.keys(e).length === 3);
const STEP_FIELDS = { title: text, description: text, enemies: enemyList };   // enemies: [{ id, qty, tier }], in Unreal stanno nelle mappe

function migrate(db, jsonPath = JSON_PATH) {
  for (const t of Object.values(KINDS)) db.exec(`CREATE TABLE IF NOT EXISTS ${t} (id TEXT PRIMARY KEY, current_json TEXT NOT NULL, original_json TEXT NOT NULL, updated_at TEXT NOT NULL)`);
  const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  const now = new Date().toISOString(), n = { inserted: 0, refreshed: 0 };
  db.exec('BEGIN');
  try {
    for (const [table, rows] of [['quests', data.quests], ['quest_steps', data.steps], ['archetypes', data.archetypes]]) {
      const get = db.prepare(`SELECT current_json, original_json FROM ${table} WHERE id = ?`);
      const ins = db.prepare(`INSERT INTO ${table} (id, current_json, original_json, updated_at) VALUES (?, ?, ?, ?)`);
      const upd = db.prepare(`UPDATE ${table} SET current_json = ?, original_json = ? WHERE id = ?`);
      for (const r of rows) {
        const json = JSON.stringify(r), old = get.get(r.id);
        if (!old) { ins.run(r.id, json, json, now); n.inserted++; continue; }
        if (old.original_json === json) continue;
        // riga aggiornata alla fonte: restano solo i campi cambiati nell'app
        const cur = JSON.parse(old.current_json), orig = JSON.parse(old.original_json), next = { ...r };
        for (const k of Object.keys(cur)) if (k in r && JSON.stringify(cur[k]) !== JSON.stringify(orig[k])) next[k] = cur[k];
        upd.run(JSON.stringify(next), json, r.id); n.refreshed++;
      }
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return { ...n, reference: data.reference };
}

function create({ db, sendJson, readJsonBody }) {
  const { reference, inserted, refreshed } = migrate(db);
  if (inserted || refreshed) console.log(`Quest, passi e archetipi: ${inserted} righe aggiunte, ${refreshed} aggiornate`);
  const all = table => {
    const items = [], originals = {};
    for (const r of db.prepare(`SELECT * FROM ${table}`).all()) { items.push(JSON.parse(r.current_json)); originals[r.id] = JSON.parse(r.original_json); }
    return { items, originals };
  };
  const payload = () => ({ quests: all('quests'), steps: all('quest_steps'), archetypes: all('archetypes'), reference });

  function check(kind, cur, fields) {
    const rules = kind === 'quests' ? QUEST_FIELDS : kind === 'quest-steps' ? STEP_FIELDS : null;
    for (const [k, v] of Object.entries(fields)) {
      if (rules ? !(k in rules && rules[k](v)) : !(k !== 'id' && k in cur && typeof v === 'number' && Number.isFinite(v))) return `campo non valido: ${k}`;
    }
    const lost = (fields.enemies || []).find(e => !db.prepare('SELECT 1 FROM enemies WHERE id = ?').get(e.id));
    return lost ? 'nemico sconosciuto: ' + lost.id : Object.keys(fields).length ? '' : 'nessun campo da modificare';
  }

  // true se la richiesta è stata gestita qui
  return async function handle(req, res, urlPath) {
    if (urlPath === '/api/quest-enemy' && req.method === 'GET') { sendJson(res, 200, payload()); return true; }
    if (urlPath === '/api/quest-enemy/reset-all' && req.method === 'POST') {
      for (const t of Object.values(KINDS)) db.prepare(`UPDATE ${t} SET current_json = original_json, updated_at = ? WHERE current_json <> original_json`).run(new Date().toISOString());
      sendJson(res, 200, payload()); return true;
    }
    const m = urlPath.match(/^\/api\/(quests|quest-steps|archetypes)\/([^/]+)(\/revert)?$/);
    if (!m || req.method !== (m[3] ? 'POST' : 'PUT')) return false;
    const table = KINDS[m[1]], id = decodeURIComponent(m[2]);
    const fields = m[3] ? null : (await readJsonBody(req)).fields || {};
    const row = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
    if (!row) { sendJson(res, 404, { error: 'riga non trovata: ' + id }); return true; }
    let next = JSON.parse(row.original_json);
    if (fields) {
      const cur = JSON.parse(row.current_json), err = check(m[1], cur, fields);
      if (err) { sendJson(res, 400, { error: err }); return true; }
      next = { ...cur, ...fields };
    }
    db.prepare(`UPDATE ${table} SET current_json = ?, updated_at = ? WHERE id = ?`).run(JSON.stringify(next), new Date().toISOString(), id);
    sendJson(res, 200, { current: next, original: JSON.parse(row.original_json) });
    return true;
  };
}

module.exports = { create, migrate, JSON_PATH };
