// Aggiorna i dati di Pawns, Weapons e Combat Styles (sotto New Enemies) dai file letti nell'Editor Unreal.
//   node scripts/import_new_enemies.js "<cartella con armi.json, pawn.json e stili.json>"
// Scrive data/new_enemies.json, new_weapons.json, new_pawns.json, loot.json e combat_styles.json; un file mancante nella cartella non cambia nulla.
// Per aggiungere un pawn basta quindi rifare la lettura e lanciare lo script. Le chiavi nuove di armi, suoni, scie e bottino
// vanno prima in data/new_enemy_options.json. I pawn con setAside restano fuori. Nome, replaces e previous già scritti si conservano.
// Strumento da usare sul PC: non serve nel contenitore Docker.
'use strict';
const fs = require('fs');
const path = require('path');
const { fieldsOf, kindOf, nameFaction, ATTACK_FIELDS } = require('./new_enemies.js');

const DATA = path.join(__dirname, '..', 'data');
const base = v => (v ? String(v).split('/').pop().split('.')[0] : null);
const uniq = a => [...new Set(a.filter(Boolean))];
const range = v => { const a = Array.isArray(v) ? v : JSON.parse(v); return a.map(n => n.toLocaleString('it-IT')).join(' – '); };
const works = f => !!f && f.effective !== false && !/^no\b/i.test(String(f.effective)); // "effective" falso o "no: ..." = campo senza effetto nel gioco

function weaponsSheet(src) {
  const fields = [
    ['Name', 'Nome', 'Arma'],
    ['Projectile', 'Proiettile', 'Proiettile'], ['Mesh', 'Mesh', 'Proiettile'], ['Materials', 'Materiali', 'Proiettile'], ['Scale', 'Scala', 'Proiettile'],
    ['MuzzleVfx', 'VFX di sparo', 'Effetti visivi'], ['FlightVfx', 'VFX di volo', 'Effetti visivi'], ['ImpactVfx', 'VFX di impatto', 'Effetti visivi'], ['Light', 'Luce', 'Effetti visivi'],
    ['FireSound', 'Suono di sparo', 'Suono'], ['FireSoundDistance', 'Distanza suono (m)', 'Suono'],
    ['MaxSpeed', 'Velocità (cm/s)', 'Volo'], ['Lifetime', 'Durata (s)', 'Volo'], ['Range', 'Distanza di tiro (cm)', 'Volo'], ['Homing', 'Insegue il bersaglio', 'Volo'], ['Destructible', 'Si può abbattere', 'Volo'],
    ['Radius', 'Raggio esplosione (cm)', 'Esplosione'],
    ['Shared', 'Usata anche da', 'Condivisa', true],
  ].map(([key, label, group, wide]) => ({ key, label, group, wide }));
  const items = src.weapons.map(w => {
    const f = w.fields, v = k => (f[k] ? f[k].value : null), meshes = (v('meshes') || []).filter(m => m.visible !== false);
    const flight = uniq([...(v('flightVfx') || []).map(x => x.effect), v('HaveSmoke') && v('smokeBlueprint'), v('EnableTrail') && v('TrailEmitter')]);
    return {
      id: w.key, Name: w.name, Projectile: v('projectileBlueprint'), Mesh: uniq(meshes.map(m => m.mesh)), Materials: uniq(meshes.flatMap(m => (Array.isArray(m.materials) ? m.materials : []))), Scale: v('scale')[0],
      MuzzleVfx: v('muzzleVfx') || 'nessuno', FlightVfx: flight.length ? flight : 'nessuno', ImpactVfx: works(f.impactVfx) ? [v('impactVfx')] : uniq(v('explosionClasses') || []), Light: v('light'),
      FireSound: v('fireSound'), FireSoundDistance: range(v('fireSoundDistance')),
      MaxSpeed: v('maxSpeed'), Lifetime: v('lifetime'), Range: f.rocket_range ? range(v('rocket_range')) : v('fireRange'), Homing: v('homing'), Destructible: v('destructible'),
      Radius: v('radialDamage') ? v('radialRadius') : null,
      Shared: Object.entries((f.projectileBlueprint && f.projectileBlueprint.shared) || {}).map(([k, s]) => `${k}: ${s.n}`),
    };
  });
  return { source: 'DA_HsWeaponCatalog e Blueprint dei proiettili, letti da Unreal', fields, items };
}

// Quello che la tabella Pawns mostra nei suggerimenti: ostilità effettiva, misure, punti di sparo (servono anche al calcolo dei danni) e contenuto del bottino.
function pawnsSheet(src) {
  const fields = [['Hostility', 'Ostilità'], ['Size', 'Dimensioni (m)'], ['Muzzles', 'Punti di sparo'], ['Loot', 'Bottino']].map(([key, label]) => ({ key, label, group: 'Dettagli' }));
  const pct = n => (n * 100).toLocaleString('it-IT', { maximumFractionDigits: 1 }) + '%';
  const items = src.pawns.filter(p => !p.setAside).map(p => {
    const w = p.weaponPoints || {}, s = p.sizeMetres, loot = p.loot || {}, drops = loot.drops || [];
    return {
      id: p.id, Hostility: String(p.hostility || '').replace('l altra', 'l\'altra') || null, Size: s ? [s.length, s.width, s.height].map(n => n.toLocaleString('it-IT')).join(' × ') : null,
      Muzzles: ((w.muzzleSockets || []).length || (w.muzzleOffsets || []).length) || null,
      Loot: loot.dropChance && drops.length ? `Lascia qualcosa: ${pct(loot.dropChance)}. Una sola voce: ` + drops.map(d => `${pct(d.chance)} ${base(d.loot).replace(/^BP_ACS_(Loot_)?(COL-)?/, '')} ${uniq(d.amount).join('-')}`).join(', ') : null,
    };
  });
  return { source: 'Blueprint e Data Asset dei pawn, letti da Unreal', fields, items };
}

// Contenuto delle regole del bottino usate dai pawn (pagina Bottino). names = ID entità -> nome del foglio ENTITIES.
function lootFile(src, names = {}) {
  const rules = new Map();
  for (const { loot } of src.pawns) if (loot && loot.rule && !rules.has(base(loot.rule))) rules.set(base(loot.rule), { id: base(loot.rule), chance: loot.dropChance, drops: loot.drops.map(d => {
    const item = base(d.loot).replace(/^BP_ACS_(Loot_)?/, '');
    return { item, name: names[item] || item.replace(/^COL-/, '').replace(/_NG_/, ' ').replace(/([a-z])([A-Z])/g, '$1 $2'), chance: d.chance, min: Math.min(...d.amount), max: Math.max(...d.amount) };
  }) });
  return { source: 'Regole DA_CR_* in 4_LVLPRESETS/CollectablesRules, lette da Unreal', rules: [...rules.values()].sort((a, b) => a.id.localeCompare(b.id)) };
}

// Spiegazioni riscritte per l'app (un pawn può essere un raider o una creatura, anche alleato); senza voce qui vale il testo di stili.json.
const TEXTS = {
  AttackDistance: 'A questa distanza dal bersaglio la squadriglia apre la formazione e attacca. Più alta = attacca da più lontano.',
  PassDistance: 'Arrivato così vicino al bersaglio, il pawn chiude il passaggio e si allontana. Più bassa = passa più vicino. Deve restare sotto la distanza di attacco.',
  AttackTime: 'Quanto può durare un attacco prima di allontanarsi. Più lunga = pressione più continua.',
  BreakAwayTime: 'Per quanto tempo si allontana dopo un attacco. Più lunga = effetto mordi e fuggi più marcato.',
  RegroupTime: 'Pausa in formazione prima del prossimo attacco. Più breve = più insistente.',
  BattleRadius: 'Quanto lontano dal centro dello scontro la squadriglia si raduna fra un attacco e l\'altro.',
  HitsToEvade: 'Colpi ricevuti prima di schivare. Più basso = schiva prima. Le creature usano invece lo Scatto, nella tabella Pawns.',
  SquadSize: ['Pawn per squadriglia', 'Quanti pawn attaccano insieme.'],
  TimeToMaxSpeed: 'Secondi per passare da fermo alla velocità massima.',
  TurnResponse: 'Quanto è deciso nel correggere la rotta verso il punto da raggiungere.',
  TurnInertia: 'Quanto in fretta entra in virata. Basso = pesante; 2 = virata piena in mezzo secondo.',
  Grip: 'Basso = in curva scivola verso l\'esterno.',
  BankStrength: 'Quanto si inclina di lato quando vira.',
  MaxRollRate: 'Quanto in fretta può ruotare su se stesso.',
  MinSpeedFraction: 'Parte della velocità massima sotto cui non scende mai. 0,45 = 45%.',
  PlayerAvoidRadius: 'Spazio attorno al giocatore che i pawn cercano di non attraversare.',
  EvadeTime: 'Quanto dura una schivata.', EvadeCooldown: 'Tempo fra due schivate dello stesso pawn.',
  FireRange: 'Distanza massima a cui spara con l\'arma principale.',
  FireConeAngle: 'Può sparare solo se il bersaglio è entro questo angolo dal muso.',
  MaxSpreadAngle: 'Errore di mira con precisione 0. Con precisione 100% l\'errore è zero.',
  ShipRetreatScale: ['Allontanamento delle navi', 'Quanto le navi si allontanano dal bersaglio fra due attacchi. Più basso = restano più vicine.'],
  FormationSpacing: 'Distanza fra i pawn della stessa formazione.',
  EngageRange: 'I pawn attaccano il giocatore entro questa distanza.',
  SpawnDistance: 'I pawn compaiono fra queste due distanze dal giocatore, mai più vicino della prima.',
};
const UNITS = { numero: '', navi: 'pawn' };
function stylesFile(src) {
  const text = s => String(s).replace(/\b([Dd]ell|[Ll]|[Aa]ll) (?=[aeiouh])/g, '$1\'').replace(/\bcosi\b/g, 'così').replace(/\b([Pp])iu\b/g, '$1iù').replace(/\b([Vv]elocit)a\b/g, '$1à');
  const param = (p, group) => ({ key: p.field, label: text([].concat(TEXTS[p.field] || '').length > 1 ? TEXTS[p.field][0] : p.name), help: [].concat(TEXTS[p.field] || text(p.description)).pop(), group, unit: UNITS[p.unit] === undefined ? p.unit : UNITS[p.unit], pair: /Vector2D/.test(p.type) || undefined, int: /^int/.test(p.type) || undefined, min: p.min, max: p.max === null ? undefined : p.max, suggestedMax: p.suggestedMax === null ? undefined : p.suggestedMax });
  const row = (id, list, val) => ({ id, ...Object.fromEntries(list.map(p => [p.field, val(p)])) });
  return {
    source: 'DA_HsStyle_* e DA_HsEnemyDefaults, letti da Unreal',
    styles: src.styles.map(s => ({ id: s.key, name: s.name, help: text(s.description) })),
    styleParams: src.parameters.map(p => param(p, 'Stile')), commonParams: src.common.parameters.map(p => param(p, p.category)),
    rows: [...src.styles.map(s => row(s.key, src.parameters, p => p.values[s.key])), row('Common', src.common.parameters, p => p.value)],
  };
}

const snake = k => k.replace(/^b(?=[A-Z])/, '').replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase(); // nome del C++ -> chiave di pawn.json
const attack = a => Object.fromEntries(ATTACK_FIELDS.map(f => [f.key, a[snake(f.key)]]));
const LATER = ['AttackFrequency', 'bRepeatPasses', 'RetreatScale', 'FormationSpacing', 'SpawnDistance', 'AttackPause', 'HiddenOpacity', 'VanishEnabled', 'VanishInterval', 'VanishDuration', 'VanishOpacity']; // campi della v0.2.28 e v0.2.29: le letture più vecchie non li hanno
const NOT_STATS = ['Name', 'Faction', 'bAlwaysHostileToPlayer', 'BodyType', 'SpecialAttacks', 'RocketWeapon', 'CombatStyle', 'EngineSound', 'EngineVolume', 'EngineSoundDistance', 'TrailEffect', 'LootRule'];
// Righe di data/new_enemies.json: i pawn letti sostituiscono i propri valori, le righe non lette restano come sono.
function enemyRows(src, styles, prev, oldIds, warn = () => {}) {
  const rows = new Map(prev.map(r => [r.id, r]));
  for (const p of src.pawns.filter(x => !x.setAside)) {
    const old = rows.get(p.id) || {}, replaced = String(p.deathEvent || '').replace(/^DE_/, '');
    const r = { id: p.id, ...(old.previous ? { previous: old.previous } : {}), Name: old.Name === undefined ? p.markerName || '' : old.Name };
    const missing = [], replaces = old.replaces || (oldIds.has(replaced) ? replaced : ''); if (replaces) r.replaces = replaces;
    // i valori di combattimento del tipo di pawn, con i nomi del C++; gli altri campi sono letti sotto
    for (const f of fieldsOf(p.id)) if (!NOT_STATS.includes(f.key)) {
      r[f.key] = p.stats[snake(f.key)]; if (r[f.key] === undefined && LATER.includes(f.key)) { r[f.key] = old[f.key] === undefined ? f.def : old[f.key]; missing.push(snake(f.key)); }
      if (r[f.key] === undefined) throw new Error(`${p.id}: manca ${snake(f.key)}`);
      if (f.options && r[f.key] === null) r[f.key] = 'None';
    }
    if (missing.length) warn(`${p.id}: in pawn.json mancano ${missing.join(', ')}, tenuti i valori di prima`);
    const kind = kindOf(p.id); if (kind !== 'RD') r.BodyType = p.bodyType; if (kind === 'CR') r.SpecialAttacks = (p.specialAttacks || []).map(attack);
    r.Faction = p.faction; if (nameFaction(p.id) && nameFaction(p.id) !== p.faction) warn(`${p.id}: in Unreal la fazione è ${p.faction}, diversa da quella del nome`);
    r.bAlwaysHostileToPlayer = p.alwaysHostileToPlayer === undefined ? old.bAlwaysHostileToPlayer : p.alwaysHostileToPlayer;
    if (r.bAlwaysHostileToPlayer === undefined) { r.bAlwaysHostileToPlayer = false; warn(`${p.id}: alwaysHostileToPlayer non c'è in pawn.json, scritto false: controllare`); }
    r.CombatStyle = styles[p.id] || old.CombatStyle; if (!r.CombatStyle) throw new Error(p.id + ': manca lo stile in stili.json');
    r.LootRule = base(p.loot && p.loot.rule) || 'None';
    // "Rocket" è il razzo comune: nel Data Asset il campo resta None
    if (kind === 'RD') r.RocketWeapon = !p.rocketWeapon || p.rocketWeapon === 'Rocket' ? 'None' : p.rocketWeapon;
    r.TrailEffect = (p.trail && p.trail.key) || 'None'; r.EngineSound = (p.sound && p.sound.key) || 'None';
    r.EngineVolume = p.sound ? p.sound.volume : 1.5; r.EngineSoundDistance = p.sound ? p.sound.distanceMetres : 280;
    rows.set(p.id, r);
  }
  return [...rows.values()].sort((a, b) => a.id.localeCompare(b.id));
}

function run(dir) {
  const read = f => { const p = path.join(dir, f); return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null; };
  const lines = a => '[\n' + a.map(x => '    ' + JSON.stringify(x)).join(',\n') + '\n  ]';
  const write = (name, o) => { fs.writeFileSync(path.join(DATA, name), '{\n' + Object.entries(o).map(([k, v]) => `  ${JSON.stringify(k)}: ${Array.isArray(v) ? lines(v) : JSON.stringify(v)}`).join(',\n') + '\n}\n'); console.log('scritto data/' + name); };
  const armi = read('armi.json'), pawn = read('pawn.json'), stili = read('stili.json');
  if (armi) write('new_weapons.json', weaponsSheet(armi));
  if (stili) write('combat_styles.json', stylesFile(stili));
  if (pawn) {
    write('new_pawns.json', pawnsSheet(pawn));
    const ent = fs.readFileSync(path.join(DATA, 'HS - Entity - ENTITIES.csv'), 'utf8').split(/\r?\n/).map(l => l.split(',')).filter(c => /^COL-/.test(c[0]));
    write('loot.json', lootFile(pawn, Object.fromEntries(ent.map(c => [c[0], c[1]]))));
    const cur = JSON.parse(fs.readFileSync(path.join(DATA, 'new_enemies.json'), 'utf8')), old = new Set(JSON.parse(fs.readFileSync(path.join(DATA, 'enemies.json'), 'utf8')).enemies.map(e => e.id));
    write('new_enemies.json', { source: cur.source, enemies: enemyRows(pawn, (stili || {}).pawns || {}, cur.enemies, old, m => console.warn('ATTENZIONE ' + m)) });
  }
}

module.exports = { weaponsSheet, pawnsSheet, lootFile, stylesFile, enemyRows };
if (require.main === module) { if (!process.argv[2]) { console.error('Uso: node scripts/import_new_enemies.js "<cartella>"'); process.exit(1); } run(process.argv[2]); }
