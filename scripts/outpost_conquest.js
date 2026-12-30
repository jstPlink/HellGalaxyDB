// Outpost Conquest: catena di eventi da completare prima di poter conquistare un avamposto.
// Tabella con lo stesso schema dei nemici (id, current_json, original_json, updated_at); id = nome dell'attore
// avamposto piazzato nel livello. I bersagli sono id di riga di "identities".
//   GET    /api/outpost-conquest                {items, originals, problems}
//   POST   /api/outpost-conquest                {id}      nuovo avamposto (catena vuota)
//   PUT    /api/outpost-conquest/:id            {fields: {steps, note}}
//   POST   /api/outpost-conquest/:id/revert     torna alla catena originale (vuota)
//   DELETE /api/outpost-conquest/:id            solo per gli avamposti aggiunti dall'app
//   GET    /api/outpost-conquest/:id/export     JSON per lo script di import dell'Editor (409 se incompleta)
//   POST   /api/outpost-conquest/:id/unreal     {apply}   confronta con il Data Asset in Unreal (via agente); con apply lo scrive in memoria
// Il Data Asset non viene mai assegnato all'avamposto nel livello: finché non lo è, il gioco non cambia (OutpostConquestEvents_Plan.md nel progetto Unreal).
'use strict';
const fs = require('fs');
const path = require('path');
const PY = path.join(__dirname, 'unreal', 'outpost_sync.py');

const TARGET_TYPES = { DestroyTurrets: 'Turret', DestroyGenerators: 'Generator', InteractWithObjects: 'Interactable' };
const TYPES = [...Object.keys(TARGET_TYPES), 'ClearEnemiesInRadius'];
const SEED = ['A', 'B', 'C'].map(x => 'Conquest_Actor_Iron_Outpost_' + x);
const NAME_RE = /^[A-Za-z0-9_-]{1,120}$/;
const empty = (id, base) => ({ id, base, note: '', steps: [] });

// Controlla la forma e tiene solo i campi previsti; lancia un errore se qualcosa non è valido.
function cleanSteps(steps, hasIdentity) {
  const bad = m => { throw new Error(m); };
  if (!Array.isArray(steps) || steps.length > 50) bad('elenco dei passi non valido');
  return steps.map(s => {
    if (!s || typeof s.randomPool !== 'boolean' || !Array.isArray(s.candidates) || s.candidates.length > 20) bad('passo non valido');
    return { randomPool: s.randomPool, candidates: s.candidates.map(c => {
      if (!c || !TYPES.includes(c.type)) bad('tipo di evento non valido');
      const completionEvent = String(c.completionEvent || '');
      if (completionEvent && !NAME_RE.test(completionEvent)) bad('evento di completamento: solo lettere, numeri, _ e -');
      if (c.type === 'ClearEnemiesInRadius') {
        const radius = c.radius === undefined ? 0 : c.radius;
        if (typeof radius !== 'number' || !Number.isFinite(radius) || radius < 0 || radius > 10000000) bad('raggio non valido');
        return { type: c.type, radius, completionEvent };
      }
      if (!Array.isArray(c.targets || []) || (c.targets || []).length > 100) bad('elenco dei bersagli non valido');
      return { type: c.type, targets: (c.targets || []).map(t => {
        if (!t || !hasIdentity(t.identity)) bad('identity non trovata: ' + (t && t.identity));
        const quantity = t.quantity === undefined ? null : t.quantity; // null = tutti quelli dell'avamposto
        if (quantity !== null && !(Number.isInteger(quantity) && quantity >= 1 && quantity <= 999)) bad('quantità non valida');
        return { identity: t.identity, quantity };
      }), completionEvent };
    }) };
  });
}

// Che cosa manca perché la catena sia completa (elenco di frasi per la pagina).
function problems(steps, identity) {
  const out = [], used = new Map();
  if (!steps.length) return ['La catena non ha passi.'];
  steps.forEach((s, i) => {
    const p = 'Passo ' + (i + 1) + ': ';
    if (!s.candidates.length) out.push(p + 'nessun evento.');
    else if (s.randomPool && s.candidates.length < 2) out.push(p + 'un gruppo casuale richiede almeno due eventi.');
    else if (!s.randomPool && s.candidates.length > 1) out.push(p + 'un passo fisso ha un solo evento.');
    for (const c of s.candidates) {
      if (c.type === 'ClearEnemiesInRadius') { if (!(c.radius > 0)) out.push(p + 'manca il raggio.'); continue; }
      if (!c.targets.length) out.push(p + 'mancano i bersagli di un evento.');
      const here = new Set();
      for (const t of c.targets) {
        const r = identity(t.identity), name = r ? r.EventID || r.BluePrint : t.identity;
        if (!r) { out.push(p + 'identity non trovata: ' + name + '.'); continue; }
        if (here.has(t.identity)) out.push(p + name + ' è indicato due volte nello stesso evento.');
        here.add(t.identity);
        if ((r.RuoloOutpost || '') !== TARGET_TYPES[c.type]) out.push(p + name + ' non ha il ruolo ' + TARGET_TYPES[c.type] + '.');
        if (r.UtilizzoInEditor === 'inutilizzato') out.push(p + name + ' risulta inutilizzato nel progetto.');
        if (used.has(t.identity) && used.get(t.identity) !== i && t.quantity === null) out.push(p + name + ' è già nel passo ' + (used.get(t.identity) + 1) + ': indica una quantità.');
        used.set(t.identity, i);
      }
    }
  });
  const last = steps[steps.length - 1];
  if (last.randomPool || last.candidates.length !== 1 || last.candidates[0].type !== 'InteractWithObjects') out.push('L\'ultimo passo deve essere fisso, con "Interagisci con gli oggetti".');
  return [...new Set(out)];
}

// Catena nell'app contro Data Asset di Unreal, tramite l'agente. state: assente | uguale | diversa.
async function syncUnreal(bridge, chain, apply) {
  const code = `${fs.readFileSync(PY, 'utf8').replace(/\s+$/, '')}\n\nrun(${JSON.stringify(Buffer.from(JSON.stringify(chain), 'utf8').toString('base64'))}, apply=${apply ? 'True' : 'False'})\n`;
  const r = await bridge.execPython(code, { timeoutMs: 120000 });
  if (!r.success) throw new bridge.UnrealError('Errore Python nell\'Editor: ' + (r.stderr || r.output).slice(0, 400));
  const o = bridge.lastJsonLine(r.output);
  if (o.error === 'play') throw new bridge.UnrealError('In Unreal è in corso un Play: fermalo e riprova. Non ho scritto nulla.', 409, 'play');
  if (o.error === 'level') throw new bridge.UnrealError(`${chain.outpostActor} non è nel livello aperto (${o.level || 'nessuno'}): apri in Unreal il livello dell'avamposto, per esempio 01-InsectKiss, e riprova.`, 409, 'level');
  if (o.error) throw new bridge.UnrealError('Errore nell\'Editor: ' + o.error);
  return { ...o, state: !o.unreal ? 'assente' : JSON.stringify(o.unreal) === JSON.stringify(o.app) ? 'uguale' : 'diversa' };
}

function create({ db, sendJson, readJsonBody, bridge }) {
  const isNew = !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='outpost_conquest'").get();
  db.exec('CREATE TABLE IF NOT EXISTS outpost_conquest (id TEXT PRIMARY KEY, current_json TEXT NOT NULL, original_json TEXT NOT NULL, updated_at TEXT NOT NULL)');
  const now = () => new Date().toISOString();
  const add = (id, base) => { const j = JSON.stringify(empty(id, base)); db.prepare('INSERT INTO outpost_conquest (id, current_json, original_json, updated_at) VALUES (?, ?, ?, ?)').run(id, j, j, now()); };
  if (isNew) SEED.forEach(id => add(id, true));
  const getId = db.prepare('SELECT current_json FROM identities WHERE id = ?');
  const identity = id => { const r = typeof id === 'string' && getId.get(id); return r ? JSON.parse(r.current_json) : null; };
  const get = id => db.prepare('SELECT * FROM outpost_conquest WHERE id = ?').get(id);
  function payload() {
    const items = [], originals = {}, prob = {};
    for (const r of db.prepare('SELECT * FROM outpost_conquest ORDER BY id').all()) {
      const c = JSON.parse(r.current_json);
      items.push(c); originals[r.id] = JSON.parse(r.original_json); prob[r.id] = problems(c.steps, identity);
    }
    return { items, originals, problems: prob };
  }
  function exportChain(c) {
    const ids = {};
    const steps = c.steps.map(s => ({ randomPool: s.randomPool, candidates: s.candidates.map(e => {
      const o = { type: e.type };
      if (e.type === 'ClearEnemiesInRadius') o.radius = e.radius;
      else o.targets = e.targets.map(t => { const r = identity(t.identity); ids[t.identity] = { bluePrint: r.BluePrint, eventId: r.EventID, guid: r.GUID, package: r.BPPackage || '' }; return { identity: t.identity, quantity: t.quantity }; });
      if (e.completionEvent) o.completionEvent = e.completionEvent;
      return o;
    }) }));
    return { format: 1, outpostActor: c.id, steps, identities: ids };
  }

  return async function handle(req, res, urlPath) {
    const base = '/api/outpost-conquest';
    if (urlPath === base && req.method === 'GET') { sendJson(res, 200, payload()); return true; }
    if (urlPath === base && req.method === 'POST') {
      const id = String((await readJsonBody(req)).id || '').trim();
      if (!NAME_RE.test(id)) sendJson(res, 400, { error: 'nome non valido: solo lettere, numeri, _ e -' });
      else if (get(id)) sendJson(res, 409, { error: 'questo avamposto esiste già' });
      else { add(id, false); sendJson(res, 200, payload()); }
      return true;
    }
    const m = urlPath.match(/^\/api\/outpost-conquest\/([^/]+)(\/revert|\/export|\/unreal)?$/);
    if (!m) return false;
    const id = decodeURIComponent(m[1]), row = get(id);
    if (!row) { sendJson(res, 404, { error: 'avamposto non trovato: ' + id }); return true; }
    const cur = JSON.parse(row.current_json);
    const save = next => { db.prepare('UPDATE outpost_conquest SET current_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(next), now(), id); sendJson(res, 200, payload()); };
    if (m[2] === '/export' && req.method === 'GET') {
      const p = problems(cur.steps, identity);
      if (p.length) sendJson(res, 409, { error: 'catena incompleta', problems: p }); else sendJson(res, 200, exportChain(cur));
      return true;
    }
    if (m[2] === '/unreal' && req.method === 'POST') {
      const p = problems(cur.steps, identity), apply = (await readJsonBody(req)).apply === true;
      if (p.length) { sendJson(res, 409, { error: 'Completa prima la catena.', problems: p }); return true; }
      try { sendJson(res, 200, await syncUnreal(bridge, exportChain(cur), apply)); } catch (e) { sendJson(res, e.status || 500, { error: e.message, code: e.code || '' }); }
      return true;
    }
    if (m[2] === '/revert' && req.method === 'POST') { save(JSON.parse(row.original_json)); return true; }
    if (m[2]) return false;
    if (req.method === 'PUT') {
      const f = (await readJsonBody(req)).fields || {}, next = { ...cur };
      try {
        if ('steps' in f) next.steps = cleanSteps(f.steps, x => !!identity(x));
        if ('note' in f) next.note = String(f.note || '').slice(0, 2000);
      } catch (e) { sendJson(res, 400, { error: e.message }); return true; }
      save(next); return true;
    }
    if (req.method === 'DELETE') {
      if (cur.base) sendJson(res, 400, { error: 'gli avamposti di partenza non si eliminano: usa Ripristina' });
      else { db.prepare('DELETE FROM outpost_conquest WHERE id = ?').run(id); sendJson(res, 200, payload()); }
      return true;
    }
    return false;
  };
}

module.exports = { create, cleanSteps, problems, TYPES, TARGET_TYPES };
