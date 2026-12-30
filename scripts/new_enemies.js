// Pawn semplificati (scheda DATABASE › New Enemies, pagina Pawns): raider, creature e fantasmi, una riga per Data Asset, senza tier.
// Tabella con lo stesso schema dei nemici (id, current_json, original_json, updated_at); id = nome senza prefisso: BP_<id> è il Blueprint, DA_<id> il Data Asset.
// Nomi: RD_<Fazione>_<numero> per i raider (fazione bloccata su quella del nome), CR_<Specie>_<numero> per le creature,
// GH_<Tipo>_<numero> per i fantasmi (GH_Mask_A10), classe e numero a scaglioni di 10: A01-A39 leggere, B40-B69 medie, C70-C99 pesanti (A10 = il più debole); RD_<Nome> o CR_<Nome> per gli unici.
// Riempita da data/new_enemies.json a ogni avvio: le righe nuove si aggiungono, quelle cambiate alla fonte si aggiornano
// conservando i campi modificati nell'app.
//   GET    /api/new-enemies                {items, originals, seeded, fields, factions}
//   POST   /api/new-enemies                {id, from?}   nuovo nemico (valori predefiniti, o copiati da un altro)
//   PUT    /api/new-enemies/:id            {fields}
//   POST   /api/new-enemies/:id/revert
//   POST   /api/new-enemies/reset-all
//   DELETE /api/new-enemies/:id            solo per i nemici aggiunti dall'app
//   GET    /api/projectile-damage          data/projectile_damage.json, sola lettura (scheda Danno proiettili)
//   GET    /api/game-difficulty            parametri di DA_DifficultyConfig (scheda Difficoltà, data/difficulty.json): easy e hard correnti, original, unreal = percorso della proprietà, type, min, max
//   PUT    /api/game-difficulty/:id        {fields: easy, hard}, id = Gruppo.Parametro; POST .../:id/revert e /api/game-difficulty/reset-all
//   GET    /api/new-enemy-sheets           data/new_weapons.json (pagina Weapons) data/new_pawns.json (suggerimenti della pagina Pawns) e data/loot.json (pagina Bottino), sola lettura
//   GET    /api/combat-styles              {styles, styleParams, commonParams, items, originals} (pagina Combat Styles)
//   PUT    /api/combat-styles/:id          {fields}     id = Aggressive, HitAndRun, Ranged o Common (valori comuni a tutti i pawn)
//   POST   /api/combat-styles/:id/revert e /api/combat-styles/reset-all
//   GET    /api/factions                   {items, originals} (pagina Fazioni, data/factions.json): id = fazione scritta nell'ID dei raider, unreal = valore del C++, hostile = quando è ostile
//   PUT    /api/factions/:id               {fields: Name, Color, Icon, IconTint}
//   POST   /api/factions/:id/revert e /api/factions/reset-all
// I dati si aggiornano con scripts/import_new_enemies.js.
// Il collegamento con Unreal è in scripts/unreal_enemies.js.
'use strict';
const fs = require('fs');
const path = require('path');

const JSON_PATH = path.join(__dirname, '..', 'data', 'new_enemies.json');
const NAME_RE = /^[A-Za-z0-9_]{1,80}$/;
const FACTIONS = ['NONE', 'GOLD', 'IRON', 'PIRATES', 'EMPIRE', 'LEXON', 'GHOST', 'GOLDTRAITOR', 'IRONTRAITOR', 'MAA_LAXMI', 'EMPIRETRAINING', 'GENERALALLY', 'GENERALENEMY', 'AGGRESSIVECREATURE', 'TITANAGGRESSIVE'].map(f => 'FACTION_' + f);
// Fazione come si scrive nel nome -> valore del C++ (HS_Factions). Batiki = pirati. EWas ed EmpireTutorial non sono fazioni: sono gruppi di navi della fazione Enemy, usabili nel nome. Creature e fantasmi non hanno fazione: il valore del C++ resta nei dati, senza mostrarlo.
const NAME_FACTIONS = { Gold: 'GOLD', Iron: 'IRON', Batiki: 'PIRATES', Empire: 'EMPIRE', Lexon: 'LEXON', GoldTraitor: 'GOLDTRAITOR', IronTraitor: 'IRONTRAITOR', MaaLaxmi: 'MAA_LAXMI',
  EmpireTutorial: 'GENERALENEMY', GeneralAlly: 'GENERALALLY', Enemy: 'GENERALENEMY', EWas: 'GENERALENEMY' };
for (const k of Object.keys(NAME_FACTIONS)) NAME_FACTIONS[k] = 'FACTION_' + NAME_FACTIONS[k];
// Scelte dei campi a elenco: { campo: { chiave del C++: nome mostrato } }.
const OPTIONS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'new_enemy_options.json'), 'utf8'));
const pick = k => ({ options: Object.keys(OPTIONS[k]), names: OPTIONS[k] });
// Tipo di pawn, dal prefisso dell'ID. Ogni tipo ha la propria classe dati in Unreal: UHsShipEnemyData, UHsCreatureEnemyData, UHsGhostEnemyData.
const KINDS = { RD: 'Raider', CR: 'Creatura', GH: 'Fantasma' };
function kindOf(id) { const k = String(id).slice(0, 3); return k === 'CR_' ? 'CR' : k === 'GH_' ? 'GH' : 'RD'; }
const BODIES = { HULL: 'Scafo', ORGANIC: 'Creatura', GHOST: 'Fantasma' }; // ENTDamageBodyType: colonna dei danni quando si colpisce il corpo
const only = (kinds, list) => list.map(f => ({ ...f, kinds }));
const withNone = k => ({ options: ['None', ...Object.keys(OPTIONS[k])], names: { None: 'nessuna', ...OPTIONS[k] } });
const sound = group => [
  { key: 'EngineSound', label: group, group, ...pick('EngineSound'), def: 'EngineMain' },
  { key: 'EngineVolume', label: 'Volume', group, min: 0, max: 5, def: 1.5 }, // 1 = come registrato
  { key: 'EngineSoundDistance', label: 'Distanza di ascolto (m)', group, min: 10, max: 1000, def: 280 },
];
// Attacchi speciali di una creatura (SpecialAttacks), lista: danno, distanze in cm, tempi in secondi. nullable = campo che quell'attacco non usa.
const ATTACK_FIELDS = [
  { key: 'Type', label: 'Attacco', group: 'Attacco', options: ['CHARGE', 'EXPLOSION', 'BEAM', 'ROAR'], names: { CHARGE: 'Carica', EXPLOSION: 'Esplosione a contatto', BEAM: 'Raggio', ROAR: 'Urlo' } },
  { key: 'Damage', label: 'Danno', group: 'Effetto sul bersaglio', min: 0, help: 'Il raggio fa questo danno 5 volte al secondo' },
  { key: 'Stun', label: 'Stordimento (s)', group: 'Effetto sul bersaglio', min: 0, help: 'Secondi di blocco dei comandi' },
  { key: 'Push', label: 'Spinta', group: 'Effetto sul bersaglio', min: 0, help: 'Spinta sulla nave colpita' },
  { key: 'Range', label: 'Distanza (cm)', group: 'Uso', min: 0, pair: true, help: 'Distanza minima e massima dal bersaglio' },
  { key: 'Interval', label: 'Intervallo (s)', group: 'Uso', min: 0, help: 'Pausa prima di ripetere lo stesso attacco' },
  { key: 'WindUp', label: 'Preparazione (s)', group: 'Uso', min: 0, help: 'Il tempo per schivare' },
  { key: 'Duration', label: 'Durata (s)', group: 'Uso', min: 0 },
  { key: 'Speed', label: 'Velocità (cm/s)', group: 'Movimento e raggio', min: 0, nullable: true },
  { key: 'BeamLength', label: 'Lunghezza raggio (cm)', group: 'Movimento e raggio', min: 0, nullable: true },
];
// Nomi, limiti e scelte come nel C++: la pagina disegna le colonne da questo elenco, con i soli campi del tipo di pawn ("kinds").
// "def" = valore di un pawn nuovo; "nullable" = il campo c'è ma quel pawn non lo usa (null). La stessa chiave può comparire una volta per tipo.
const ALL = ['RD', 'CR', 'GH'];
const FIELDS = [
  ...only(ALL, [
    { key: 'Name', label: 'Nome', group: 'Identità', text: true, max: 80, def: '' }, // nome visibile dell'identity, da tradurre
    { key: 'bAlwaysHostileToPlayer', label: 'Sempre ostile al giocatore', group: 'Identità', bool: true, hidden: true, def: false }, // valore di Unreal, non mostrato: nell'app l'ostilità si legge dalla fazione
  ]),
  ...only(['RD'], [{ key: 'Faction', label: 'Fazione', group: 'Identità', options: FACTIONS.filter(f => !/GHOST|CREATURE|TITAN/.test(f)), def: 'FACTION_NONE' }]),
  ...only(['CR', 'GH'], [{ key: 'Faction', label: 'Fazione', group: 'Identità', options: FACTIONS, hidden: true, def: 'FACTION_AGGRESSIVECREATURE' }]), // valore di Unreal, non mostrato
  ...only(['CR'], [{ key: 'BodyType', label: 'Tipo di corpo', group: 'Identità', options: Object.keys(BODIES), names: BODIES, def: 'ORGANIC' }]),
  ...only(['GH'], [{ key: 'BodyType', label: 'Tipo di corpo', group: 'Identità', options: Object.keys(BODIES), names: BODIES, def: 'GHOST' }]),
  ...only(ALL, [
    { key: 'Integrity', label: 'Integrità', group: 'Vita', min: 1, def: 1000 },
    { key: 'Shield', label: 'Scudo', group: 'Vita', min: 0, def: 0 },
    { key: 'ShieldRechargeDelay', label: 'Attesa ricarica (s)', group: 'Vita', min: 0, def: 25 },
    { key: 'ShieldRechargeRate', label: 'Ricarica al secondo', group: 'Vita', min: 0, max: 1, pct: true, def: 0.1 },
  ]),
  ...only(['RD'], [
    { key: 'MainWeapon', label: 'Arma', group: 'Arma principale', ...pick('MainWeapon'), def: 'GatlingIron' },
    { key: 'MinDamage', label: 'Danno minimo', group: 'Arma principale', min: 0, def: 0 },
    { key: 'MaxDamage', label: 'Danno massimo', group: 'Arma principale', min: 0, def: 0 },
    { key: 'ShotsPerSecond', label: 'Colpi al secondo', group: 'Arma principale', min: 0.01, def: 1 },
    { key: 'Accuracy', label: 'Precisione', group: 'Arma principale', min: 0, max: 1, pct: true, def: 0.75 },
    { key: 'RocketsPerLaunch', label: 'Razzi lanciati insieme', group: 'Razzi', min: 0, int: true, def: 0 },
    { key: 'RocketWeapon', label: 'Tipo di razzo', group: 'Razzi', ...pick('RocketWeapon'), def: 'None' },
    { key: 'RocketDamage', label: 'Danno per razzo', group: 'Razzi', min: 0, def: 0 },
    { key: 'RocketInterval', label: 'Intervallo (s)', group: 'Razzi', min: 0.1, def: 10 },
  ]),
  ...only(['CR'], [
    { key: 'MainWeapon', label: 'Arma', group: 'Arma principale', ...withNone('MainWeapon'), def: 'None' }, // None = solo attacchi speciali
    { key: 'MinDamage', label: 'Danno minimo', group: 'Arma principale', min: 0, nullable: true, def: null },
    { key: 'MaxDamage', label: 'Danno massimo', group: 'Arma principale', min: 0, nullable: true, def: null },
    { key: 'AttackRange', label: 'Distanza di attacco (cm)', group: 'Arma principale', min: 0, nullable: true, def: null },
    { key: 'AttackInterval', label: 'Intervallo (s)', group: 'Arma principale', min: 0, nullable: true, def: null },
    { key: 'BurstDuration', label: 'Durata raffica (s)', group: 'Arma principale', min: 0, nullable: true, def: null, help: '0 = un colpo per punto di sparo a ogni attacco' },
    { key: 'BurstShotsPerSecond', label: 'Colpi al secondo', group: 'Arma principale', min: 0, nullable: true, def: null, help: 'Vale solo durante la raffica' },
    { key: 'DashDamageFraction', label: 'Vita persa', group: 'Scatto', min: 0, max: 1, pct: true, def: 0, help: 'Parte della vita persa che fa partire lo scatto' },
    { key: 'DashSpeed', label: 'Velocità (cm/s)', group: 'Scatto', min: 0, nullable: true, def: null },
    { key: 'DashWeapon', label: 'Arma', group: 'Scatto', ...withNone('MainWeapon'), def: 'None' },
    { key: 'AttackPause', label: 'Pausa (s)', group: 'Attacchi speciali', min: 0, def: 1, help: 'Tempo minimo fra la fine di un attacco e il successivo, di qualsiasi tipo' },
    { key: 'SpecialAttacks', label: 'Attacchi speciali', group: 'Attacchi speciali', attacks: true, def: [] },
  ]),
  ...only(['GH'], [
    { key: 'AttackRange', label: 'Distanza di attacco (cm)', group: 'Inseguimento', min: 0, def: 5000, help: 'Da qui parte l\'inseguimento' },
    { key: 'ChaseSpeed', label: 'Velocità (cm/s)', group: 'Inseguimento', min: 0, def: 1500 },
    { key: 'ChaseTime', label: 'Durata (s)', group: 'Inseguimento', min: 0, def: 3 },
    { key: 'BiteDistance', label: 'Distanza (cm)', group: 'Morso', min: 0, def: 1500 },
    { key: 'SoulDamage', label: 'Danno anima', group: 'Morso', min: 0, def: 0, help: 'Punti anima tolti, non vita' },
    { key: 'MinDamage', label: 'Danno minimo', group: 'Morso', min: 0, def: 0, help: 'Danno allo scafo' },
    { key: 'MaxDamage', label: 'Danno massimo', group: 'Morso', min: 0, def: 0, help: 'Danno allo scafo' },
    { key: 'PauseAfterBite', label: 'Pausa dopo morso (s)', group: 'Morso', min: 0, def: 1 },
    { key: 'PauseAfterMiss', label: 'Pausa se manca (s)', group: 'Morso', min: 0, def: 1 },
    { key: 'VisibleTime', label: 'Visibile (s)', group: 'Visibilità', min: 0, def: 3, help: 'Si alterna con Invisibile, con una variazione del 20%' },
    { key: 'InvisibleTime', label: 'Invisibile (s)', group: 'Visibilità', min: 0, def: 2 },
    { key: 'HitVisibleTime', label: 'Dopo un colpo (s)', group: 'Visibilità', min: 0, def: 1, help: 'Quanto resta visibile dopo un colpo ricevuto' },
    { key: 'HiddenOpacity', label: 'Opacità da nascosto', group: 'Visibilità', min: 0, max: 1, pct: true, def: 0, help: 'Quanto si vede durante il tempo Invisibile. Per farlo sparire del tutto ogni tanto: Sparizione, in Abilities' },
    // abilità Sparizione (struct Vanish nel C++): si regola nella pagina Abilities
    { key: 'VanishEnabled', label: 'Attiva', group: 'Sparizione', ability: true, bool: true, def: false, help: 'sì = ogni tanto il fantasma sparisce. Un attacco, un colpo o il radar lo fanno tornare' },
    { key: 'VanishInterval', label: 'Intervallo (s)', group: 'Sparizione', ability: true, min: 0.1, def: 8, help: 'Dalla fine di una sparizione alla successiva, con una variazione del 20%' },
    { key: 'VanishDuration', label: 'Durata (s)', group: 'Sparizione', ability: true, min: 0.1, def: 1.5, help: 'Tempo da sparito, dopo una dissolvenza di mezzo secondo' },
    { key: 'VanishOpacity', label: 'Opacità da sparito', group: 'Sparizione', ability: true, min: 0, max: 1, pct: true, def: 0, help: '0% = non si vede per niente' },
  ]),
  ...only(ALL, [
    { key: 'MaxSpeed', label: 'Velocità (cm/s)', group: 'Movimento', min: 1, def: 1800 },
    { key: 'TurnRate', label: 'Virata (gradi/s)', group: 'Movimento', min: 1, def: 60 },
    { key: 'CombatStyle', label: 'Stile di combattimento', group: 'Movimento', ...pick('CombatStyle'), def: 'Aggressive' },
    { key: 'AttackFrequency', label: 'Frequenza attacchi', group: 'Movimento', min: 0.25, max: 4, def: 1, help: '1 = come lo stile. Più alta = passaggi più lunghi e vicini, pause più brevi. Non cambia i colpi al secondo e non conta nella Minaccia' },
    { key: 'bRepeatPasses', label: 'Ripete i passaggi', group: 'Movimento', bool: true, def: false, help: 'sì = durante un attacco ogni pawn torna da solo per un altro passaggio. no = decide lo stile' },
  ]),
  ...only(['RD'], [{ key: 'RetreatScale', label: 'Allontanamento', group: 'Movimento', min: 0.2, max: 3, def: 1, help: 'Moltiplica Allontanamento delle navi in Combat Styles. Più basso = resta più vicino fra due attacchi' }]),
  ...only(ALL, [
    { key: 'FormationSpacing', label: 'Distanza in formazione (cm)', group: 'Gruppo', min: 0, zero: 'comune', def: 0, help: '0 = quella dello stile o dei valori comuni, in Combat Styles' },
    { key: 'SpawnDistance', label: 'Distanza di comparsa (cm)', group: 'Gruppo', min: 0, pair: true, zero: 'comune', def: [0, 0], help: 'Minima e massima dal giocatore. 0 - 0 = quella comune, in Combat Styles' },
  ]),
  ...only(['RD'], sound('Suono del motore')),
  ...only(['CR', 'GH'], sound('Suono del corpo')),
  ...only(ALL, [
    { key: 'TrailEffect', label: 'VFX della scia', group: 'Scia', ...pick('TrailEffect'), def: 'Ribbon' },
    { key: 'LootRule', label: 'Regola del bottino', group: 'Bottino', ...pick('LootRule'), def: 'None' },
  ]),
];
const fieldsOf = id => FIELDS.filter(f => f.kinds.includes(kindOf(id)));

const NUMBERS = { A: [1, 39], B: [40, 69], C: [70, 99] }; // classe -> numeri ammessi
function numberProblem(cls, num) { const r = NUMBERS[cls], n = Number(num); return n >= r[0] && n <= r[1] ? '' : 'lettera e numero non vanno insieme: A01-A39 leggere, B40-B69 medie, C70-C99 pesanti'; }
// Fazione scritta nel nome di un raider, o '' (unici e creature: la fazione resta modificabile).
function nameFaction(id) { const m = String(id).match(/^RD_([A-Za-z]+)_[ABC]\d{2}$/); return (m && Object.hasOwn(NAME_FACTIONS, m[1]) && NAME_FACTIONS[m[1]]) || ''; }
// Regola dei nomi per i nemici creati nell'app: '' se va bene.
function nameProblem(id) {
  const m = String(id).match(/^(RD|CR|GH)_([A-Za-z]+)(?:_([ABC])(\d{2}))?$/);
  if (!m) return 'nome non valido: RD_Fazione_A10, CR_Specie_A10, GH_Tipo_A10 oppure RD_Nome per gli unici';
  const num = m[3] && numberProblem(m[3], m[4]); if (num) return num;
  const known = Object.keys(NAME_FACTIONS).find(k => k.toLowerCase() === m[2].toLowerCase());
  if (m[1] === 'GH') return m[3] ? '' : 'per i fantasmi servono classe e numero, per esempio A10';
  if (m[1] === 'CR') return '';
  if (/^pirates?$/i.test(m[2])) return 'per i pirati scrivi Batiki';
  if (m[3] && !known) return 'fazione non riconosciuta nel nome: ' + m[2];
  if (known && known !== m[2]) return 'scrivi la fazione così: ' + known;
  return known && !m[3] ? 'dopo la fazione servono classe e numero, per esempio A10' : '';
}

function problem(f, v) {
  if (f.nullable && v === null) return '';
  if (f.attacks) {
    if (!Array.isArray(v) || v.length > 10) return `${f.label}: serve un elenco di al massimo 10 attacchi`;
    for (const a of v) { const p = !a || typeof a !== 'object' || Object.keys(a).some(k => !ATTACK_FIELDS.some(x => x.key === k)) ? 'attacco non valido' : styleProblem(ATTACK_FIELDS, a); if (p) return `${f.label}: ${p}`; }
    return '';
  }
  if (f.pair) return styleProblem([f], { [f.key]: v });
  if (f.text) return typeof v === 'string' && v.length <= f.max ? '' : `${f.label}: testo di al massimo ${f.max} caratteri`;
  if (f.bool) return typeof v === 'boolean' ? '' : `${f.label}: serve sì o no`;
  if (f.options) return f.options.includes(v) ? '' : `${f.label}: valore non in elenco`;
  if (typeof v !== 'number' || !Number.isFinite(v)) return `${f.label}: serve un numero`;
  if (f.int && !Number.isInteger(v)) return `${f.label}: serve un numero intero`;
  if (v < f.min) return `${f.label}: il minimo è ${f.min}`;
  if (f.max !== undefined && v > f.max) return `${f.label}: il massimo è ${f.max}`;
  return '';
}
// Controlla un pawn intero: prima frase di errore, o '' se è valido. locked = fazione bloccata: quella del nome, o quella letta da Unreal se è diversa.
function check(e, locked = nameFaction(e.id)) {
  if (!NAME_RE.test(e.id || '')) return 'nome non valido: solo lettere, numeri e _';
  for (const f of fieldsOf(e.id)) { const p = problem(f, e[f.key]); if (p) return p; }
  if (locked && e.Faction !== locked) return 'la fazione è nel nome: per cambiarla duplica il pawn con un nome nuovo';
  return e.MaxDamage !== null && e.MinDamage > e.MaxDamage ? 'il danno minimo supera il massimo' : '';
}

// Pawn creati nell'app con i vecchi numeri a tre cifre (0xx, 1xx, 2xx): passano al primo numero libero della classe, con tutti i valori.
function renumber(db, get) {
  for (const { id } of db.prepare("SELECT id FROM new_enemies ORDER BY id").all()) {
    const m = id.match(/^((?:RD|CR|GH)_[A-Za-z]+)_([012])\d{2}$/); if (!m) continue;
    const base = m[1].replace(/^RD_GeneralEnemy$/, 'RD_Enemy'), cls = 'ABC'[m[2]], [lo, hi] = NUMBERS[cls], free = n => !get.get(`${base}_${cls}${String(n).padStart(2, '0')}`);
    const all = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i), n = all.find(x => x % 10 === 0 && free(x)) || all.find(free); if (!n) continue;
    const to = `${base}_${cls}${String(n).padStart(2, '0')}`, row = get.get(id), ren = j => JSON.stringify({ ...JSON.parse(j), id: to });
    db.prepare('UPDATE new_enemies SET id = ?, current_json = ?, original_json = ? WHERE id = ?').run(to, ren(row.current_json), ren(row.original_json), id);
  }
}

function migrate(db, jsonPath = JSON_PATH) {
  db.exec('CREATE TABLE IF NOT EXISTS new_enemies (id TEXT PRIMARY KEY, current_json TEXT NOT NULL, original_json TEXT NOT NULL, updated_at TEXT NOT NULL)');
  const rows = JSON.parse(fs.readFileSync(jsonPath, 'utf8')).enemies, now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    const get = db.prepare('SELECT * FROM new_enemies WHERE id = ?');
    // righe create prima di un campo nuovo: prendono il valore predefinito (per il Nome, il vecchio id)
    const blank = o => Object.fromEntries(fieldsOf(o.id).filter(f => o[f.key] === undefined).map(f => [f.key, f.key === 'Name' ? o.id : f.def]));
    for (const r of db.prepare('SELECT * FROM new_enemies').all()) {
      const fill = j => { const o = JSON.parse(j); return JSON.stringify({ ...o, ...blank(o) }); };
      if ([r.original_json, r.current_json].some(j => Object.keys(blank(JSON.parse(j))).length)) db.prepare('UPDATE new_enemies SET current_json = ?, original_json = ? WHERE id = ?').run(fill(r.current_json), fill(r.original_json), r.id);
    }
    // "previous" = vecchio id (o elenco di vecchi id) di un nemico rinominato: la riga cambia nome e conserva le modifiche fatte nell'app
    for (const { previous, ...r } of rows) {
      const lock = nameFaction(r.id) && r.Faction, err = check(r, lock); if (err) throw new Error(`data/new_enemies.json, ${r.id}: ${err}`);
      const json = JSON.stringify(r), had = get.get(r.id) ? null : [].concat(previous || []).map(p => get.get(p)).find(Boolean);
      if (had) {
        const ren = j => JSON.stringify({ ...JSON.parse(j), id: r.id });
        db.prepare('UPDATE new_enemies SET id = ?, current_json = ?, original_json = ? WHERE id = ?').run(r.id, ren(had.current_json), ren(had.original_json), had.id);
      }
      const old = get.get(r.id);
      if (!old) { db.prepare('INSERT INTO new_enemies (id, current_json, original_json, updated_at) VALUES (?, ?, ?, ?)').run(r.id, json, json, now); continue; }
      if (old.original_json === json) continue;
      const cur = JSON.parse(old.current_json), orig = JSON.parse(old.original_json);
      let next = { ...r };
      for (const f of fieldsOf(r.id)) if (cur[f.key] !== undefined && !same(cur[f.key], orig[f.key])) next[f.key] = cur[f.key];
      if (lock) next.Faction = lock;
      if (check(next, lock)) next = r; // modifiche non più compatibili con i nuovi valori
      db.prepare('UPDATE new_enemies SET current_json = ?, original_json = ? WHERE id = ?').run(JSON.stringify(next), json, r.id);
    }
    renumber(db, get);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return new Set(rows.map(r => r.id));
}

// Moltiplicatori di danno dei proiettili per bersaglio, letti da Unreal. Una voce assente vale 1 nel gioco, 0 = immune.
const DAMAGE_PATH = path.join(__dirname, '..', 'data', 'projectile_damage.json');
const DAMAGE_TARGETS = ['SHIELD', 'HULL', 'ORGANIC', 'GHOST']; // ENTDamageBodyType
function readDamage(file = DAMAGE_PATH) {
  if (!fs.existsSync(file)) return { source: '', projectiles: [], bodies: [] };
  const d = JSON.parse(fs.readFileSync(file, 'utf8')), owner = {};
  for (const p of d.projectiles) {
    if (!p.id || !p.group) throw new Error('data/projectile_damage.json: riga senza id o group');
    for (const [k, v] of Object.entries(p.damage)) if (!DAMAGE_TARGETS.includes(k) || !(v >= 0)) throw new Error(`data/projectile_damage.json, ${p.id}: ${k} non valido`);
    // velocità in cm/s, durata in secondi, modules = ID dei moduli del giocatore che lo sparano
    for (const k of ['startSpeed', 'maxSpeed', 'lifetime']) if (p[k] !== undefined && !(p[k] > 0)) throw new Error(`data/projectile_damage.json, ${p.id}: ${k} non valido`);
    for (const m of p.modules = p.modules || []) { if (owner[m]) throw new Error(`data/projectile_damage.json: il modulo ${m} è sia in ${owner[m]} sia in ${p.id}`); owner[m] = p.id; }
  }
  // tipo di corpo delle creature, misurato in gioco
  for (const b of d.bodies = d.bodies || []) if (!b.id || !DAMAGE_TARGETS.includes(b.body) || b.body === 'SHIELD') throw new Error(`data/projectile_damage.json: tipo di corpo non valido per ${b.id || '(senza id)'}`);
  return d;
}

// Schede lette da Unreal: { source, fields: [{ key, label, group }], items: [{ id, ... }] }. File assente = scheda vuota.
function readSheet(name, dir = path.dirname(JSON_PATH)) {
  const file = path.join(dir, name + '.json');
  if (!fs.existsSync(file)) return { source: '', fields: [], items: [] };
  const d = JSON.parse(fs.readFileSync(file, 'utf8')), seen = new Set();
  for (const f of d.fields) if (!f.key || !f.label || !f.group) throw new Error(`data/${name}.json: colonna senza key, label o group`);
  for (const r of d.items) {
    if (!r.id || seen.has(r.id)) throw new Error(`data/${name}.json: id mancante o doppio ${r.id || ''}`);
    seen.add(r.id);
    const k = Object.keys(r).find(x => x !== 'id' && !d.fields.some(f => f.key === x));
    if (k) throw new Error(`data/${name}.json, ${r.id}: campo senza colonna ${k}`);
  }
  return d;
}

// Contenuto delle regole del bottino, letto da Unreal: chance = probabilità che lasci qualcosa, drops = voci possibili (ne cade una).
function readLoot(file = path.join(path.dirname(JSON_PATH), 'loot.json')) {
  if (!fs.existsSync(file)) return { source: '', rules: [] };
  const d = JSON.parse(fs.readFileSync(file, 'utf8')), prob = v => typeof v === 'number' && v >= 0 && v <= 1;
  for (const r of d.rules) {
    if (r.id === 'None' || !OPTIONS.LootRule[r.id]) throw new Error(`data/loot.json: regola ${r.id} assente da new_enemy_options.json`);
    if (!prob(r.chance) || !r.drops.length || r.drops.some(x => !x.item || !x.name || !prob(x.chance) || !(x.min >= 0) || !(x.max >= x.min))) throw new Error(`data/loot.json, ${r.id}: valori non validi`);
  }
  return d;
}

// Parametri di difficoltà del gioco (DA_DifficultyConfig): easy, normal, hard; normal null = resta il valore proprio.
const DIFFICULTY_EDIT = ['easy', 'hard'];
function difficultyProblem(p, v) { const k = DIFFICULTY_EDIT.find(x => typeof v[x] !== 'number' || !Number.isFinite(v[x]) || v[x] < p.min || v[x] > p.max); return k ? `${k === 'easy' ? 'Facile' : 'Difficile'}: serve un numero da ${p.min} a ${p.max}` : ''; }
function readDifficulty(file = path.join(path.dirname(JSON_PATH), 'difficulty.json')) {
  const d = JSON.parse(fs.readFileSync(file, 'utf8')), seen = new Set(), num = v => typeof v === 'number' && v >= 0;
  for (const p of d.parameters) {
    const id = p.group + '.' + p.key, ok = ['Enemies', 'Turrets', 'Player', 'Economy'].includes(p.group) && p.label && p.effect && p.appliesTo && ['yes', 'partial', 'no'].includes(p.status) && ['up', 'down'].includes(p.harderWhen)
      && p.type === 'float' && num(p.min) && p.max > p.min && !difficultyProblem(p, p) && ['easy', 'hard'].every(k => p.unreal && p.unreal[k] === id + '.' + (k === 'easy' ? 'Easy' : 'Hard')) && (p.mode === 'multiply' ? p.normal === 1 : p.mode === 'override' && p.normal === null) && Array.isArray(p.usedBy) && (p.status === 'no') === !p.usedBy.length;
    if (!ok || seen.has(id)) throw new Error(`data/difficulty.json: parametro non valido o doppio ${id}`);
    seen.add(id);
  }
  return d;
}

// ---- Stili di combattimento: una riga per stile, più Common per i valori comuni. Un valore è un numero o, con pair, [minimo, massimo]. ----
const STYLES_PATH = path.join(__dirname, '..', 'data', 'combat_styles.json');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const styleParams = (d, id) => (id === 'Common' ? d.commonParams : d.styleParams);
function styleProblem(params, row) {
  for (const p of params) {
    const v = row[p.key], list = p.pair ? v : [v];
    if (p.pair && (!Array.isArray(v) || v.length !== 2)) return `${p.label}: servono due numeri, minimo e massimo`;
    for (const n of list) { const e = problem({ ...p, pair: false }, n); if (e) return e; }
    if (p.pair && v[0] > v[1]) return `${p.label}: il primo numero supera il secondo`;
  }
  return row.PassDistance !== undefined && row.PassDistance >= row.AttackDistance ? 'la distanza di passaggio deve restare sotto la distanza di attacco' : '';
}
function migrateStyles(db, file = STYLES_PATH) {
  db.exec('CREATE TABLE IF NOT EXISTS combat_styles (id TEXT PRIMARY KEY, current_json TEXT NOT NULL, original_json TEXT NOT NULL, updated_at TEXT NOT NULL)');
  const d = JSON.parse(fs.readFileSync(file, 'utf8')), now = new Date().toISOString();
  for (const s of d.styles) if (!OPTIONS.CombatStyle[s.id]) throw new Error(`data/combat_styles.json: stile ${s.id} assente da new_enemy_options.json`);
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const r of d.rows) {
      const params = styleParams(d, r.id), err = styleProblem(params, r); if (err) throw new Error(`data/combat_styles.json, ${r.id}: ${err}`);
      const old = db.prepare('SELECT * FROM combat_styles WHERE id = ?').get(r.id), json = JSON.stringify(r);
      if (!old) { db.prepare('INSERT INTO combat_styles (id, current_json, original_json, updated_at) VALUES (?, ?, ?, ?)').run(r.id, json, json, now); continue; }
      if (old.original_json === json) continue;
      // valori nuovi alla fonte: restano i campi cambiati nell'app, se ancora validi
      const cur = JSON.parse(old.current_json), orig = JSON.parse(old.original_json); let next = { ...r };
      for (const p of params) if (cur[p.key] !== undefined && !same(cur[p.key], orig[p.key])) next[p.key] = cur[p.key];
      if (styleProblem(params, next)) next = r;
      db.prepare('UPDATE combat_styles SET current_json = ?, original_json = ? WHERE id = ?').run(JSON.stringify(next), json, r.id);
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return d;
}

// ---- Fazioni: nome, colore e icona modificabili; unreal e hostile arrivano dalla fonte. ----
const FACTIONS_PATH = path.join(__dirname, '..', 'data', 'factions.json');
const FACTION_EDIT = ['Name', 'Color', 'Icon', 'IconTint'];
const HOSTILE = ['always', 'rival', 'never', 'undecided'];
function factionProblem(f) {
  if (typeof f.Name !== 'string' || !f.Name.trim() || f.Name.length > 40) return 'Nome: serve un testo di al massimo 40 caratteri';
  if (!/^#[0-9a-f]{6}$/i.test(f.Color)) return 'Colore: serve un valore come #e5484d';
  if (typeof f.IconTint !== 'boolean') return 'IconTint: serve sì o no';
  if (f.Icon !== '' && !(typeof f.Icon === 'string' && f.Icon.length <= 200000 && /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(f.Icon))) return 'Icona: serve un\'immagine PNG di al massimo 150 KB';
  return '';
}
function migrateFactions(db, file = FACTIONS_PATH) {
  db.exec('CREATE TABLE IF NOT EXISTS factions (id TEXT PRIMARY KEY, current_json TEXT NOT NULL, original_json TEXT NOT NULL, updated_at TEXT NOT NULL)');
  const { rows } = JSON.parse(fs.readFileSync(file, 'utf8')), now = new Date().toISOString();
  for (const r of rows) {
    const err = NAME_FACTIONS[r.id] !== r.unreal ? 'valore di Unreal diverso da NAME_FACTIONS' : !HOSTILE.includes(r.hostile) ? 'hostile non valido' : factionProblem(r); if (err) throw new Error(`data/factions.json, ${r.id}: ${err}`);
    const old = db.prepare('SELECT * FROM factions WHERE id = ?').get(r.id), json = JSON.stringify(r);
    if (!old) { db.prepare('INSERT INTO factions (id, current_json, original_json, updated_at) VALUES (?, ?, ?, ?)').run(r.id, json, json, now); continue; }
    if (old.original_json === json) continue;
    const cur = JSON.parse(old.current_json), orig = JSON.parse(old.original_json), next = { ...r };
    for (const k of FACTION_EDIT) if (!same(cur[k], orig[k])) next[k] = cur[k];
    db.prepare('UPDATE factions SET current_json = ?, original_json = ? WHERE id = ?').run(JSON.stringify(next), json, r.id);
  }
  // tolte dalla fonte (E-Was non è una fazione): via anche dal database
  for (const { id } of db.prepare('SELECT id FROM factions').all()) if (!rows.some(r => r.id === id)) db.prepare('DELETE FROM factions WHERE id = ?').run(id);
  return rows.map(r => r.id);
}

// Una riga per parametro con i soli valori modificabili; se la fonte cambia restano le modifiche fatte nell'app.
function migrateDifficulty(db, file) {
  db.exec('CREATE TABLE IF NOT EXISTS game_difficulty (id TEXT PRIMARY KEY, current_json TEXT NOT NULL, original_json TEXT NOT NULL, updated_at TEXT NOT NULL)');
  const d = readDifficulty(file), now = new Date().toISOString(), ids = d.parameters.map(p => p.group + '.' + p.key);
  d.parameters.forEach((p, i) => {
    const id = ids[i], r = { id, easy: p.easy, hard: p.hard }, json = JSON.stringify(r), old = db.prepare('SELECT * FROM game_difficulty WHERE id = ?').get(id);
    if (!old) { db.prepare('INSERT INTO game_difficulty (id, current_json, original_json, updated_at) VALUES (?, ?, ?, ?)').run(id, json, json, now); return; }
    if (old.original_json === json) return;
    const cur = JSON.parse(old.current_json), orig = JSON.parse(old.original_json), next = { ...r };
    for (const k of DIFFICULTY_EDIT) if (cur[k] !== orig[k]) next[k] = cur[k];
    db.prepare('UPDATE game_difficulty SET current_json = ?, original_json = ? WHERE id = ?').run(JSON.stringify(next), json, id);
  });
  for (const { id } of db.prepare('SELECT id FROM game_difficulty').all()) if (!ids.includes(id)) db.prepare('DELETE FROM game_difficulty WHERE id = ?').run(id);
  return d;
}

function create({ db, sendJson, readJsonBody }) {
  const seeded = migrate(db), styles = migrateStyles(db), factionIds = migrateFactions(db), difficulty = migrateDifficulty(db);
  const now = () => new Date().toISOString();
  const get = id => db.prepare('SELECT * FROM new_enemies WHERE id = ?').get(id);
  function payload() {
    const items = [], originals = {};
    for (const r of db.prepare('SELECT * FROM new_enemies ORDER BY id').all()) { items.push(JSON.parse(r.current_json)); originals[r.id] = JSON.parse(r.original_json); }
    return { items, originals, seeded: [...seeded], fields: FIELDS, attackFields: ATTACK_FIELDS, kinds: KINDS, factions: NAME_FACTIONS };
  }
  const fail = (res, status, error) => { sendJson(res, status, { error }); return true; };
  const done = res => { sendJson(res, 200, payload()); return true; };

  function stylesPayload() {
    const items = {}, originals = {};
    for (const { id } of styles.rows) { const r = db.prepare('SELECT * FROM combat_styles WHERE id = ?').get(id); items[id] = JSON.parse(r.current_json); originals[id] = JSON.parse(r.original_json); }
    return { styles: styles.styles, styleParams: styles.styleParams, commonParams: styles.commonParams, items, originals };
  }
  async function handleStyles(req, res, urlPath) {
    const base = '/api/combat-styles', ok = () => { sendJson(res, 200, stylesPayload()); return true; };
    if (urlPath === base && req.method === 'GET') return ok();
    if (urlPath === base + '/reset-all' && req.method === 'POST') { db.prepare('UPDATE combat_styles SET current_json = original_json, updated_at = ? WHERE current_json <> original_json').run(now()); return ok(); }
    const m = urlPath.match(/^\/api\/combat-styles\/([A-Za-z]+)(\/revert)?$/);
    if (!m || req.method !== (m[2] ? 'POST' : 'PUT')) return false;
    const row = styles.rows.some(r => r.id === m[1]) && db.prepare('SELECT * FROM combat_styles WHERE id = ?').get(m[1]);
    if (!row) return fail(res, 404, 'stile non trovato: ' + m[1]);
    let json = row.original_json;
    if (!m[2]) {
      const params = styleParams(styles, m[1]), fields = (await readJsonBody(req)).fields || {}, keys = Object.keys(fields), unknown = keys.find(k => !params.some(p => p.key === k));
      if (!keys.length || unknown) return fail(res, 400, unknown ? 'campo non valido: ' + unknown : 'nessun campo da modificare');
      const next = { ...JSON.parse(row.current_json), ...fields }, err = styleProblem(params, next);
      if (err) return fail(res, 400, err);
      json = JSON.stringify(next);
    }
    db.prepare('UPDATE combat_styles SET current_json = ?, updated_at = ? WHERE id = ?').run(json, now(), m[1]);
    return ok();
  }

  async function handleFactions(req, res, urlPath) {
    const base = '/api/factions', row = id => db.prepare('SELECT * FROM factions WHERE id = ?').get(id);
    const ok = () => { const items = [], originals = {}; for (const id of factionIds) { const r = row(id); items.push(JSON.parse(r.current_json)); originals[id] = JSON.parse(r.original_json); } sendJson(res, 200, { items, originals }); return true; };
    if (urlPath === base && req.method === 'GET') return ok();
    if (urlPath === base + '/reset-all' && req.method === 'POST') { db.prepare('UPDATE factions SET current_json = original_json, updated_at = ? WHERE current_json <> original_json').run(now()); return ok(); }
    const m = urlPath.match(/^\/api\/factions\/([A-Za-z]+)(\/revert)?$/);
    if (!m || req.method !== (m[2] ? 'POST' : 'PUT')) return false;
    if (!factionIds.includes(m[1])) return fail(res, 404, 'fazione non trovata: ' + m[1]);
    let json = row(m[1]).original_json;
    if (!m[2]) {
      const fields = (await readJsonBody(req)).fields || {}, keys = Object.keys(fields), unknown = keys.find(k => !FACTION_EDIT.includes(k));
      if (!keys.length || unknown) return fail(res, 400, unknown ? 'campo non valido: ' + unknown : 'nessun campo da modificare');
      const next = { ...JSON.parse(row(m[1]).current_json), ...fields }, err = factionProblem(next); if (err) return fail(res, 400, err);
      json = JSON.stringify(next);
    }
    db.prepare('UPDATE factions SET current_json = ?, updated_at = ? WHERE id = ?').run(json, now(), m[1]);
    return ok();
  }

  async function handleDifficulty(req, res, urlPath) {
    const base = '/api/game-difficulty', row = id => db.prepare('SELECT * FROM game_difficulty WHERE id = ?').get(id);
    const ok = () => { sendJson(res, 200, { ...difficulty, parameters: difficulty.parameters.map(p => { const id = p.group + '.' + p.key, r = row(id), c = JSON.parse(r.current_json), o = JSON.parse(r.original_json); return { ...p, id, easy: c.easy, hard: c.hard, original: { easy: o.easy, hard: o.hard } }; }) }); return true; };
    if (urlPath === base && req.method === 'GET') return ok();
    if (urlPath === base + '/reset-all' && req.method === 'POST') { db.prepare('UPDATE game_difficulty SET current_json = original_json, updated_at = ? WHERE current_json <> original_json').run(now()); return ok(); }
    const m = urlPath.match(/^\/api\/game-difficulty\/([A-Za-z.]+)(\/revert)?$/);
    if (!m || req.method !== (m[2] ? 'POST' : 'PUT')) return false;
    const p = difficulty.parameters.find(x => x.group + '.' + x.key === m[1]);
    if (!p) return fail(res, 404, 'parametro non trovato: ' + m[1]);
    let json = row(m[1]).original_json;
    if (!m[2]) {
      const fields = (await readJsonBody(req)).fields || {}, keys = Object.keys(fields), unknown = keys.find(k => !DIFFICULTY_EDIT.includes(k));
      if (!keys.length || unknown) return fail(res, 400, unknown ? 'campo non modificabile: ' + unknown : 'nessun campo da modificare');
      const next = { ...JSON.parse(row(m[1]).current_json), ...fields }, err = difficultyProblem(p, next); if (err) return fail(res, 400, err);
      json = JSON.stringify(next);
    }
    db.prepare('UPDATE game_difficulty SET current_json = ?, updated_at = ? WHERE id = ?').run(json, now(), m[1]);
    return ok();
  }

  // true se la richiesta è stata gestita qui
  return async function handle(req, res, urlPath) {
    const base = '/api/new-enemies';
    if (urlPath === '/api/projectile-damage' && req.method === 'GET') { sendJson(res, 200, readDamage()); return true; }
    if (/^\/api\/game-difficulty(\/|$)/.test(urlPath)) return handleDifficulty(req, res, urlPath);
    if (urlPath === '/api/new-enemy-sheets' && req.method === 'GET') { sendJson(res, 200, { weapons: readSheet('new_weapons'), pawns: readSheet('new_pawns'), loot: readLoot() }); return true; }
    if (/^\/api\/combat-styles(\/|$)/.test(urlPath)) return handleStyles(req, res, urlPath);
    if (/^\/api\/factions(\/|$)/.test(urlPath)) return handleFactions(req, res, urlPath);
    if (urlPath === base && req.method === 'GET') return done(res);
    if (urlPath === base && req.method === 'POST') {
      const b = await readJsonBody(req), id = String(b.id || '').trim();
      const bad = nameProblem(id); if (bad) return fail(res, 400, bad);
      if (db.prepare('SELECT 1 FROM new_enemies WHERE id = ? COLLATE NOCASE').get(id)) return fail(res, 409, 'questo pawn esiste già');
      const src = b.from ? get(String(b.from)) : null;
      if (b.from && !src) return fail(res, 404, 'pawn da copiare non trovato');
      const from = src ? JSON.parse(src.current_json) : {}, e = { id };
      for (const f of fieldsOf(id)) e[f.key] = from[f.key] === undefined || problem(f, from[f.key]) ? f.def : from[f.key]; // copiando fra tipi diversi restano solo i campi in comune
      e.Name = /^(RD|CR)_[A-Za-z]+$/.test(id) ? id.slice(3) : ''; // unici: nome proprio; gli altri si scrivono nella tabella
      if (nameFaction(id)) e.Faction = nameFaction(id);
      else if (kindOf(id) === 'CR' && kindOf(from.id) !== 'CR') e.Faction = 'FACTION_AGGRESSIVECREATURE';
      else if (kindOf(id) === 'GH' && kindOf(from.id) !== 'GH') Object.assign(e, { Faction: 'FACTION_GHOST', bAlwaysHostileToPlayer: true });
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
    if (!row) return fail(res, 404, 'pawn non trovato: ' + id);
    const save = json => { db.prepare('UPDATE new_enemies SET current_json = ?, updated_at = ? WHERE id = ?').run(json, now(), id); return done(res); };
    if (m[2]) return save(row.original_json);
    if (req.method === 'DELETE') {
      if (seeded.has(id)) return fail(res, 400, 'questo pawn viene da Unreal: non si elimina dall\'app');
      db.prepare('DELETE FROM new_enemies WHERE id = ?').run(id);
      return done(res);
    }
    const fields = (await readJsonBody(req)).fields || {}, keys = Object.keys(fields);
    const unknown = keys.find(k => !fieldsOf(id).some(f => f.key === k));
    if (!keys.length || unknown) return fail(res, 400, unknown ? 'campo non valido: ' + unknown : 'nessun campo da modificare');
    const next = { ...JSON.parse(row.current_json), ...fields }, err = check(next, nameFaction(id) && JSON.parse(row.original_json).Faction);
    return err ? fail(res, 400, err) : save(JSON.stringify(next));
  };
}

module.exports = { difficultyProblem, migrateDifficulty, readDifficulty, create, migrate, check, nameFaction, nameProblem, kindOf, fieldsOf, FIELDS, ATTACK_FIELDS, JSON_PATH, readDamage, readSheet, readLoot, migrateStyles, migrateFactions, factionProblem, styleProblem, OPTIONS };
