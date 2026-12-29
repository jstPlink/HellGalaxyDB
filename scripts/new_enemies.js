// Nuovi nemici semplificati (scheda DATABASE › New Enemies): una riga per Data Asset UHsShipEnemyData, senza tier.
// Tabella con lo stesso schema dei nemici (id, current_json, original_json, updated_at); id = nome della nave, asset = DA_EN_<id>.
// Riempita da data/new_enemies.json a ogni avvio: le righe nuove si aggiungono, quelle cambiate alla fonte si aggiornano
// conservando i campi modificati nell'app.
//   GET    /api/new-enemies                {items, originals, seeded, fields}
//   POST   /api/new-enemies                {id, from?}   nuovo nemico (valori predefiniti, o copiati da un altro)
//   PUT    /api/new-enemies/:id            {fields}
//   POST   /api/new-enemies/:id/revert
//   POST   /api/new-enemies/reset-all
//   DELETE /api/new-enemies/:id            solo per i nemici aggiunti dall'app
// Non scrive su Unreal.
'use strict';
const fs = require('fs');
const path = require('path');

const JSON_PATH = path.join(__dirname, '..', 'data', 'new_enemies.json');
const NAME_RE = /^[A-Za-z0-9_]{1,80}$/;
const FACTIONS = ['NONE', 'GOLD', 'IRON', 'PIRATES', 'EMPIRE', 'LEXON', 'GHOST', 'GOLDTRAITOR', 'IRONTRAITOR', 'MAA_LAXMI', 'EMPIRETRAINING', 'GENERALALLY', 'GENERALENEMY', 'AGGRESSIVECREATURE', 'TITANAGGRESSIVE'].map(f => 'FACTION_' + f);
// Nomi, limiti e scelte come nel C++: la pagina disegna le colonne da questo elenco. "def" = valore di un nemico nuovo.
const FIELDS = [
  { key: 'Integrity', label: 'Integrità', group: 'Vita', min: 1, def: 1000 },
  { key: 'Shield', label: 'Scudo', group: 'Vita', min: 0, def: 0 },
  { key: 'ShieldRechargeDelay', label: 'Attesa ricarica (s)', group: 'Vita', min: 0, def: 25 },
  { key: 'ShieldRechargeRate', label: 'Ricarica al secondo', group: 'Vita', min: 0, max: 1, pct: true, def: 0.1 },
  { key: 'Faction', label: 'Fazione', group: 'Identità', options: FACTIONS, def: 'FACTION_NONE' },
  { key: 'MainWeapon', label: 'Arma', group: 'Arma principale', options: ['GatlingIron', 'GatlingGold', 'Laser', 'Rocket'], def: 'GatlingIron' },
  { key: 'MinDamage', label: 'Danno minimo', group: 'Arma principale', min: 0, def: 0 },
  { key: 'MaxDamage', label: 'Danno massimo', group: 'Arma principale', min: 0, def: 0 },
  { key: 'ShotsPerSecond', label: 'Colpi al secondo', group: 'Arma principale', min: 0.01, def: 1 },
  { key: 'Accuracy', label: 'Precisione', group: 'Arma principale', min: 0, max: 1, pct: true, def: 0.75 },
  { key: 'RocketsPerLaunch', label: 'Razzi lanciati insieme', group: 'Razzi', min: 0, int: true, def: 0 },
  { key: 'RocketDamage', label: 'Danno per razzo', group: 'Razzi', min: 0, def: 0 },
  { key: 'RocketInterval', label: 'Intervallo (s)', group: 'Razzi', min: 0.1, def: 10 },
  { key: 'MaxSpeed', label: 'Velocità (cm/s)', group: 'Movimento', min: 1, def: 1800 },
  { key: 'TurnRate', label: 'Virata (gradi/s)', group: 'Movimento', min: 1, def: 60 },
  { key: 'CombatStyle', label: 'Stile di combattimento', group: 'Movimento', options: ['Aggressive', 'HitAndRun', 'Ranged'], def: 'Aggressive' },
];

function problem(f, v) {
  if (f.options) return f.options.includes(v) ? '' : `${f.label}: valore non in elenco`;
  if (typeof v !== 'number' || !Number.isFinite(v)) return `${f.label}: serve un numero`;
  if (f.int && !Number.isInteger(v)) return `${f.label}: serve un numero intero`;
  if (v < f.min) return `${f.label}: il minimo è ${f.min}`;
  if (f.max !== undefined && v > f.max) return `${f.label}: il massimo è ${f.max}`;
  return '';
}
// Controlla un nemico intero: prima frase di errore, o '' se è valido.
function check(e) {
  if (!NAME_RE.test(e.id || '')) return 'nome non valido: solo lettere, numeri e _';
  for (const f of FIELDS) { const p = problem(f, e[f.key]); if (p) return p; }
  return e.MinDamage > e.MaxDamage ? 'il danno minimo supera il massimo' : '';
}

function migrate(db, jsonPath = JSON_PATH) {
  db.exec('CREATE TABLE IF NOT EXISTS new_enemies (id TEXT PRIMARY KEY, current_json TEXT NOT NULL, original_json TEXT NOT NULL, updated_at TEXT NOT NULL)');
  const rows = JSON.parse(fs.readFileSync(jsonPath, 'utf8')).enemies, now = new Date().toISOString();
  const get = db.prepare('SELECT * FROM new_enemies WHERE id = ?');
  for (const r of rows) {
    const err = check(r); if (err) throw new Error(`data/new_enemies.json, ${r.id}: ${err}`);
    const json = JSON.stringify(r), old = get.get(r.id);
    if (!old) { db.prepare('INSERT INTO new_enemies (id, current_json, original_json, updated_at) VALUES (?, ?, ?, ?)').run(r.id, json, json, now); continue; }
    if (old.original_json === json) continue;
    const cur = JSON.parse(old.current_json), orig = JSON.parse(old.original_json);
    let next = { ...r };
    for (const f of FIELDS) if (cur[f.key] !== orig[f.key]) next[f.key] = cur[f.key];
    if (check(next)) next = r; // modifiche non più compatibili con i nuovi valori
    db.prepare('UPDATE new_enemies SET current_json = ?, original_json = ? WHERE id = ?').run(JSON.stringify(next), json, r.id);
  }
  return new Set(rows.map(r => r.id));
}

function create({ db, sendJson, readJsonBody }) {
  const seeded = migrate(db);
  const now = () => new Date().toISOString();
  const get = id => db.prepare('SELECT * FROM new_enemies WHERE id = ?').get(id);
  function payload() {
    const items = [], originals = {};
    for (const r of db.prepare('SELECT * FROM new_enemies ORDER BY id').all()) { items.push(JSON.parse(r.current_json)); originals[r.id] = JSON.parse(r.original_json); }
    return { items, originals, seeded: [...seeded], fields: FIELDS };
  }
  const fail = (res, status, error) => { sendJson(res, status, { error }); return true; };
  const done = res => { sendJson(res, 200, payload()); return true; };

  // true se la richiesta è stata gestita qui
  return async function handle(req, res, urlPath) {
    const base = '/api/new-enemies';
    if (urlPath === base && req.method === 'GET') return done(res);
    if (urlPath === base && req.method === 'POST') {
      const b = await readJsonBody(req), id = String(b.id || '').trim();
      if (!NAME_RE.test(id)) return fail(res, 400, 'nome non valido: solo lettere, numeri e _');
      if (db.prepare('SELECT 1 FROM new_enemies WHERE id = ? COLLATE NOCASE').get(id)) return fail(res, 409, 'questo nemico esiste già');
      const src = b.from ? get(String(b.from)) : null;
      if (b.from && !src) return fail(res, 404, 'nemico da copiare non trovato');
      const from = src ? JSON.parse(src.current_json) : {}, e = { id };
      for (const f of FIELDS) e[f.key] = src ? from[f.key] : f.def;
      const json = JSON.stringify(e);
      db.prepare('INSERT INTO new_enemies (id, current_json, original_json, updated_at) VALUES (?, ?, ?, ?)').run(id, json, json, now());
      return done(res);
    }
    if (urlPath === base + '/reset-all' && req.method === 'POST') {
      db.prepare('UPDATE new_enemies SET current_json = original_json, updated_at = ? WHERE current_json <> original_json').run(now());
      return done(res);
    }
    const m = urlPath.match(/^\/api\/new-enemies\/([^/]+)(\/revert)?$/);
    if (!m || !(m[2] ? ['POST'] : ['PUT', 'DELETE']).includes(req.method)) return false;
    const id = decodeURIComponent(m[1]), row = get(id);
    if (!row) return fail(res, 404, 'nemico non trovato: ' + id);
    const save = json => { db.prepare('UPDATE new_enemies SET current_json = ?, updated_at = ? WHERE id = ?').run(json, now(), id); return done(res); };
    if (m[2]) return save(row.original_json);
    if (req.method === 'DELETE') {
      if (seeded.has(id)) return fail(res, 400, 'questo nemico viene da Unreal: non si elimina dall\'app');
      db.prepare('DELETE FROM new_enemies WHERE id = ?').run(id);
      return done(res);
    }
    const fields = (await readJsonBody(req)).fields || {}, keys = Object.keys(fields);
    const unknown = keys.find(k => !FIELDS.some(f => f.key === k));
    if (!keys.length || unknown) return fail(res, 400, unknown ? 'campo non valido: ' + unknown : 'nessun campo da modificare');
    const next = { ...JSON.parse(row.current_json), ...fields }, err = check(next);
    return err ? fail(res, 400, err) : save(JSON.stringify(next));
  };
}

module.exports = { create, migrate, check, FIELDS, JSON_PATH };
