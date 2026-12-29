// Crea/aggiorna la tabella "identities" a partire da data/identities.json (generato da
// build_identities_data.js), con lo stesso schema dei nemici. Idempotente: aggiunge le
// righe nuove e aggiorna il valore "originale" di quelle presenti. Il valore corrente segue
// l'originale solo se la riga non è stata modificata nell'app; non elimina mai nulla.
//
// Uso: node scripts/migrate_identities_to_db.js
// Il server la richiama da solo all'avvio se la tabella manca o è vuota.
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const JSON_PATH = path.join(ROOT, 'data', 'identities.json');

function createTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS identities (
    id TEXT PRIMARY KEY,
    current_json TEXT NOT NULL,
    original_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
}

function migrateIdentities(db, jsonPath = JSON_PATH) {
  createTable(db);
  const { identities } = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  const get = db.prepare('SELECT current_json, original_json FROM identities WHERE id = ?');
  const ins = db.prepare('INSERT INTO identities (id, current_json, original_json, updated_at) VALUES (?, ?, ?, ?)');
  const upd = db.prepare('UPDATE identities SET current_json = ?, original_json = ? WHERE id = ?');
  const now = new Date().toISOString();
  const n = { inserted: 0, refreshed: 0, unchanged: 0 };
  db.exec('BEGIN');
  try {
    for (const r of identities) {
      const json = JSON.stringify(r), old = get.get(r.id);
      if (!old) { ins.run(r.id, json, json, now); n.inserted++; }
      else if (old.original_json !== json) { upd.run(old.current_json === old.original_json ? json : old.current_json, json, r.id); n.refreshed++; }
      else n.unchanged++;
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return n;
}

module.exports = { createTable, migrateIdentities, JSON_PATH };

if (require.main === module) {
  const { DatabaseSync } = require('node:sqlite');
  const dbPath = process.env.HG_DB_PATH || path.join(ROOT, 'data', 'hellgalaxy.db');
  for (const [p, how] of [[dbPath, 'migrate_to_db.js'], [JSON_PATH, 'build_identities_data.js']]) {
    if (!fs.existsSync(p)) { console.error(`File non trovato: ${p}\nEsegui prima: node scripts/${how}`); process.exit(1); }
  }
  const n = migrateIdentities(new DatabaseSync(dbPath));
  console.log(`Identities nuove aggiunte: ${n.inserted}`);
  console.log(`Identities con dati aggiornati (modifiche fatte nell'app conservate): ${n.refreshed}`);
  console.log(`Identities invariate: ${n.unchanged}`);
}
