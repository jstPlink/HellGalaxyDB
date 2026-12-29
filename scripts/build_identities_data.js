// Genera data/identities.json dal file preparato con il foglio "HS - Identities"
// (schede IdentitiesBase, IdentitiesZone, IdentitiesNPC) e con l'esito del confronto
// con il progetto Unreal (utilizzato / inutilizzato / da_verificare).
//
// Uso: node scripts/build_identities_data.js <identities_utilizzo.json>
'use strict';
const fs = require('fs');
const path = require('path');

const src = process.argv[2];
if (!src || !fs.existsSync(src)) {
  console.error('Uso: node scripts/build_identities_data.js <identities_utilizzo.json>');
  process.exit(1);
}
const input = JSON.parse(fs.readFileSync(src, 'utf8'));

// GUID ed EventID si ripetono e il numero di riga cambia se il foglio viene riordinato:
// l'id è scheda|Blueprint|EventID (più il sistema, se c'è); i doppioni ricevono #2, #3...
const seen = new Map();
const identities = input.identities.map(r => {
  const base = [r.Scheda, r.BluePrint || '-', r.EventID, ...(r.Sistema ? [r.Sistema] : [])].join('|');
  const n = (seen.get(base) || 0) + 1;
  seen.set(base, n);
  return { id: n > 1 ? base + '#' + n : base, ...r };
});

const out = {
  fonte: input.fonte, data: input.data,
  controllo_editor: { data: input.controllo_editor.data, metodo: input.controllo_editor.metodo },
  identities,
};
const dest = path.join(__dirname, '..', 'data', 'identities.json');
fs.writeFileSync(dest, JSON.stringify(out, null, 1) + '\n');
console.log(`Identities scritte: ${identities.length} in ${path.relative(path.join(__dirname, '..'), dest)}`);
