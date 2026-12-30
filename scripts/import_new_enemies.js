// Aggiorna i dati di New Enemies, Weapons, Pawns e Combat Styles dai file letti nell'Editor Unreal.
//   node scripts/import_new_enemies.js "<cartella con armi.json, pawn.json e stili.json>"
// Scrive data/new_enemies.json, new_weapons.json, new_pawns.json e combat_styles.json; un file mancante nella cartella non cambia nulla.
// Per aggiungere un pawn basta quindi rifare la lettura e lanciare lo script. Le chiavi nuove di armi, suoni, scie e bottino
// vanno prima in data/new_enemy_options.json. I pawn con setAside restano fuori. Nome, replaces e previous già scritti si conservano.
// Strumento da usare sul PC: non serve nel contenitore Docker.
'use strict';
const fs = require('fs');
const path = require('path');

const DATA = path.join(__dirname, '..', 'data');
const base = v => (v ? String(v).split('/').pop().split('.')[0] : null);
const uniq = a => [...new Set(a.filter(Boolean))];
const range = v => { const a = Array.isArray(v) ? v : JSON.parse(v); return a.map(n => n.toLocaleString('it-IT')).join(' – '); };
const works = f => !!f && f.effective !== false && !/^no\b/i.test(String(f.effective)); // "effective" falso o "no: ..." = campo senza effetto nel gioco
const BODY = { HULL: 'Scafo', ORGANIC: 'Creatura', GHOST: 'Fantasma' };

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

function pawnsSheet(src) {
  const fields = [
    ['GameName', 'Nome nel gioco', 'Identità'], ['Body', 'Tipo di corpo', 'Identità'], ['Hostility', 'Ostilità', 'Identità'], ['Original', 'Vecchio pawn', 'Identità'],
    ['Mesh', 'Mesh', 'Aspetto'], ['Parts', 'Parti aggiunte', 'Aspetto'], ['Materials', 'Materiali', 'Aspetto'], ['Scale', 'Scala', 'Aspetto'], ['Size', 'Dimensioni (m)', 'Aspetto'],
    ['Muzzles', 'Punti di sparo', 'Armi'],
    ['TrailWidth', 'Larghezza', 'Scia'], ['TrailColor', 'Colore RGB', 'Scia'],
    ['LootChance', 'Probabilità', 'Bottino'], ['Loot', 'Contenuto', 'Bottino', true],
  ].map(([key, label, group, wide]) => ({ key, label, group, wide })); // wide = colonna più larga, per i testi lunghi
  const pct = n => (n * 100).toLocaleString('it-IT', { maximumFractionDigits: 1 }) + '%';
  const items = src.pawns.filter(p => !p.setAside).map(p => {
    const w = p.weaponPoints || {}, s = p.sizeMetres, loot = p.loot || {}, t = p.trail || {};
    return {
      id: p.id, GameName: p.markerName, Body: BODY[p.bodyType || (p.id.startsWith('RD_') ? 'HULL' : '')] || null, Hostility: String(p.hostility || '').replace('l altra', 'l\'altra') || null, Original: p.original,
      Mesh: p.hullMesh, Parts: uniq((p.parts || []).map(x => x.mesh)), Materials: uniq(p.hullMaterials || []), Scale: p.scale, Size: s ? [s.length, s.width, s.height].map(n => n.toLocaleString('it-IT')).join(' × ') : null,
      Muzzles: ((w.muzzleSockets || []).length || (w.muzzleOffsets || []).length) || null,
      TrailWidth: t.width === undefined ? null : t.width, TrailColor: t.color ? t.color.slice(0, 3).join(' / ') : null,
      LootChance: pct(loot.dropChance || 0), Loot: (loot.drops || []).map(d => `${pct(d.chance)} ${base(d.loot).replace(/^BP_ACS_Loot_(COL-)?/, '')} ${uniq(d.amount).join('-')}`),
    };
  });
  return { source: 'Blueprint e Data Asset dei pawn, letti da Unreal', fields, items };
}

// Spiegazioni riscritte per l'app (un pawn può essere un raider o una creatura, anche alleato); senza voce qui vale il testo di stili.json.
const TEXTS = {
  AttackDistance: 'A questa distanza dal bersaglio la squadriglia apre la formazione e attacca. Più alta = attacca da più lontano.',
  PassDistance: 'Arrivato così vicino al bersaglio, il pawn chiude il passaggio e si allontana. Più bassa = passa più vicino. Deve restare sotto la distanza di attacco.',
  AttackTime: 'Quanto può durare un attacco prima di allontanarsi. Più lunga = pressione più continua.',
  BreakAwayTime: 'Per quanto tempo si allontana dopo un attacco. Più lunga = effetto mordi e fuggi più marcato.',
  RegroupTime: 'Pausa in formazione prima del prossimo attacco. Più breve = più insistente.',
  BattleRadius: 'Quanto lontano dal centro dello scontro la squadriglia si raduna fra un attacco e l\'altro.',
  HitsToEvade: 'Colpi ricevuti prima di schivare. Più basso = schiva prima.',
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

const STATS = { Integrity: 'integrity', Shield: 'shield', ShieldRechargeDelay: 'shield_recharge_delay', ShieldRechargeRate: 'shield_recharge_rate', MainWeapon: 'main_weapon', MinDamage: 'min_damage', MaxDamage: 'max_damage', ShotsPerSecond: 'shots_per_second', Accuracy: 'accuracy',
  RocketsPerLaunch: 'rockets_per_launch', RocketDamage: 'rocket_damage', RocketInterval: 'rocket_interval', MaxSpeed: 'max_speed', TurnRate: 'turn_rate' };
// Righe di data/new_enemies.json: i pawn letti sostituiscono i propri valori, le righe non lette restano come sono.
function enemyRows(src, styles, prev, oldIds, warn = () => {}) {
  const rows = new Map(prev.map(r => [r.id, r]));
  for (const p of src.pawns.filter(x => !x.setAside)) {
    const old = rows.get(p.id) || {}, replaced = String(p.deathEvent || '').replace(/^DE_/, '');
    const r = { id: p.id, ...(old.previous ? { previous: old.previous } : {}), Name: old.Name === undefined ? p.markerName || '' : old.Name };
    const replaces = old.replaces || (oldIds.has(replaced) ? replaced : ''); if (replaces) r.replaces = replaces;
    for (const k in STATS) { r[k] = p.stats[STATS[k]]; if (r[k] === undefined) throw new Error(`${p.id}: manca ${STATS[k]}`); }
    r.Faction = p.faction;
    r.bAlwaysHostileToPlayer = p.alwaysHostileToPlayer === undefined ? old.bAlwaysHostileToPlayer : p.alwaysHostileToPlayer;
    if (r.bAlwaysHostileToPlayer === undefined) { r.bAlwaysHostileToPlayer = false; warn(`${p.id}: alwaysHostileToPlayer non c'è in pawn.json, scritto false: controllare`); }
    r.CombatStyle = styles[p.id] || old.CombatStyle; if (!r.CombatStyle) throw new Error(p.id + ': manca lo stile in stili.json');
    r.LootRule = base(p.loot && p.loot.rule) || 'None';
    // "Rocket" è il razzo comune: nel Data Asset il campo resta None
    r.RocketWeapon = !p.rocketWeapon || p.rocketWeapon === 'Rocket' ? 'None' : p.rocketWeapon;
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
    const cur = JSON.parse(fs.readFileSync(path.join(DATA, 'new_enemies.json'), 'utf8')), old = new Set(JSON.parse(fs.readFileSync(path.join(DATA, 'enemies.json'), 'utf8')).enemies.map(e => e.id));
    write('new_enemies.json', { source: cur.source, enemies: enemyRows(pawn, (stili || {}).pawns || {}, cur.enemies, old, m => console.warn('ATTENZIONE ' + m)) });
  }
}

module.exports = { weaponsSheet, pawnsSheet, stylesFile, enemyRows };
if (require.main === module) { if (!process.argv[2]) { console.error('Uso: node scripts/import_new_enemies.js "<cartella>"'); process.exit(1); } run(process.argv[2]); }
