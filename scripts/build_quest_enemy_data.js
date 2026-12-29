// Genera data/quest_enemy.json: unisce il lavoro di HS Data Editor (grafo quest, passi, ricompense,
// nemici per passo, statistiche per archetipo, armi, controlli) con le quest già estratte dal foglio
// (data/quests.json) e i nemici (data/enemies.json).
//
// Uso: node scripts/build_quest_enemy_data.js "<cartella raider_interface>"
// Serve solo per rigenerare il file: l'app usa il JSON già pronto.
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = process.argv[2];
if (!SRC) { console.error('Uso: node scripts/build_quest_enemy_data.js "<cartella raider_interface>"'); process.exit(1); }
const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const local = n => readJson(path.join(ROOT, 'data', n));
const graph = readJson(path.join(SRC, 'quest_graph_data.json'));
const scores = readJson(path.join(SRC, 'quest_difficulty_scores.json')).quests;
const orphans = readJson(path.join(SRC, '_quest_manual_quests_orphan_scan.json'));
const html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
const embedded = id => JSON.parse(html.match(new RegExp('<script id="' + id + '" type="application/json">([\\s\\S]*?)</script>'))[1]);
const combat = embedded('embedded-data');
const player = embedded('embedded-data-entity');
const sheetQuests = local('quests.json').quests;
const enemies = local('enemies.json').enemies;

// Nomi del censimento (AI_KO_WHALE, EN-Zanion, BP_...) → ID del nemico nell'app.
const key = s => String(s || '').replace(/EN-|AI_|KO-|KO_|BP_/g, '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
const enemyByKey = new Map(enemies.map(e => [key(e.id), e]));
const base = p => String(p || '').split('/').pop();
const clean = v => (v === null || v === undefined || v === '//' || v === '#REF!' ? '' : v);

// ---- quest: una riga per ID; se il foglio ne ha due diverse, la seconda resta come variante da decidere ----
const nodes = new Map(graph.nodes.map(n => [n.id, n]));
const quests = [];
for (const q of sheetQuests) {
  const dup = quests.find(x => x.id === q.id);
  if (dup) { dup.variants = [{ giver: dup.giver, preRequisite: dup.preRequisite }, { giver: q.giver, preRequisite: q.preRequisite }]; continue; }
  const { stepCount, ...rest } = q;
  quests.push({ ...rest, variants: [], variantDecided: false });
}

// ---- passi, con i nemici trovati nelle mappe ----
const steps = [];
const toEnemies = id => {
  const s = scores[id]; if (!s) return { enemies: [], unknown: [] };
  const list = [];
  for (const u of s.nemici_usati) {
    const e = enemyByKey.get(key(u.nome_originale));
    const old = list.find(x => x.id === e.id && x.tier === u.tier_usato);
    if (old) old.qty += u.quantita; else list.push({ id: e.id, qty: u.quantita, tier: u.tier_usato });
  }
  return { enemies: list, unknown: s.contributi_non_mappati.map(u => ({ name: u.nome_o_tattica || '', qty: u.quantita })) };
};
// ---- compiti ed eventi attesi da ogni passo (scheda ManualQuests del foglio) ----
function parseCsv(txt) {
  const out = [[]]; let cell = '', q = false;
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i];
    if (q) { if (c === '"') { if (txt[i + 1] === '"') { cell += c; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { out[out.length - 1].push(cell); cell = ''; }
    else if (c === '\n') { out[out.length - 1].push(cell); cell = ''; out.push([]); }
    else if (c !== '\r') cell += c;
  }
  out[out.length - 1].push(cell);
  return out;
}
const csv = parseCsv(fs.readFileSync(path.join(ROOT, 'data', 'HS - Quests - ManualQuests.csv'), 'utf8').replace(/^\uFEFF/, ''));
const listens = {}; let lastStep = '';
// "EV_SE_COL-Gold(50, SS-MugaiBabe)" -> { ev, arg: "50, SS-MugaiBabe" }
const events = cell => String(cell || '').split(/\n|\s+(?=EV_)/).map(x => x.trim()).filter(x => x && x !== '//' && x !== 'NONE')
  .map(x => { const m = x.match(/^([^(]+?)\s*(?:\(([^)]*)\))?$/); return { ev: m ? m[1] : x, arg: (m && m[2]) || '' }; });
for (const r of csv.slice(1)) {
  const x = Object.fromEntries(csv[0].map((h, i) => [h.trim(), (r[i] || '').trim()]));
  if (x.QuestID) lastStep = x.QuestID; // una riga senza ID continua il passo precedente
  if (!lastStep) continue;
  const l = listens[lastStep] = listens[lastStep] || { tasks: [], fail: [], wait: [], timerEnd: [] };
  for (let i = 0; i < 5; i++) { const ev = events(x['Task' + i]); if (ev.length) l.tasks.push({ events: ev, text: clean(x['Task' + i + 'Text']) }); }
  l.fail.push(...events(x.FailEvent)); l.wait.push(...events(x.WaitEventBeforePanel)); l.timerEnd.push(...events(x.OnEndTimerEvent));
}
for (const n of graph.nodes) (n.step_catena || []).forEach((s, i) => {
  const st = { id: s.id, questId: n.id, ord: i, title: s.titolo || '', description: s.descrizione || '',
    onActivate: s.azioni_attivazione || [], onComplete: s.azioni_completamento || [], ...(listens[s.id] || { tasks: [], fail: [], wait: [], timerEnd: [] }), ...toEnemies(s.id) };
  // Gruppi con tattica generica (AI_AMBUSH/AI_PATROL) la cui specie è stata poi letta dal vivo in Unreal.
  for (const d of n.nemici_dettaglio) {
    if (d.fonte !== 'enemygroup' || !/RISOLTO/.test(d.note || '') || !st.onActivate.includes('LD_' + base(d.da_sublevel))) continue;
    const at = st.unknown.findIndex(u => u.name === d.nome_raw), e = enemyByKey.get(d.specie_canon);
    if (at < 0 || !e) continue;
    st.unknown.splice(at, 1); st.enemies.push({ id: e.id, qty: d.quantita, tier: e.tier });
  }
  steps.push(st);
});

// ---- archetipi (RuleId) e armi ----
const ARCH = ['Integrity', 'ShieldIntegrity', 'ShieldRechargingDelay', 'ShieldRecharge', 'PrimaryAttackRate', 'MinDamageRange', 'MaxDamageRange', 'Accuracy',
  'AttackRateSecondary', 'MinDamageRangeSecondary', 'MaxDamageRangeSecondary', 'AccuracySecondary', 'MaxSpeed', 'BoostSpeed', 'MaxLinearAcceleration',
  'MaxPitchAcceleration', 'MaxYawAcceleration', 'MaxRollAcceleration', 'Maneuverability', 'MinShootToStartEvasion', 'DistanceToStartEvasion', 'PerceptionRange', 'AidRange'];
const archetypes = combat.GeneralEnemies.filter((g, i, all) => g.RuleId && g.RuleId !== 'None' && all.findIndex(x => x.RuleId === g.RuleId) === i)
  .map(g => ({ id: g.RuleId, ...Object.fromEntries(ARCH.map(k => [k, typeof g[k] === 'number' ? g[k] : null])) }));
const weapons = [];
for (const w of combat.EnemyWeapons) for (const raw of String(w.IdentityId || '').split(',')) {
  const e = enemies.find(x => x.id === raw.trim()); if (!e) continue;
  const row = { enemy: e.id, primary: clean(w['P Weapon']), primaryProjectile: clean(w['P Projectile']), fireRate: w['P FireRate'], secondary: clean(w['S Weapon']),
    secondaryProjectile: clean(w['S Projectile']), flavor: clean(w['P Flavor']), audio: clean(w['Note audio']) };
  if (!weapons.some(x => x.enemy === e.id) && (row.primary || row.secondary)) weapons.push(row);
}
const projectiles = combat.WeaponMultiplier.filter(p => p.ProjectileID).map(p => ({ id: p.ProjectileID, blueprint: clean(p.ProjectileBP), accuracy: p.AccuracyMultiplier, damage: p.DamageMultiplier, rate: p.RateMultiplier }));

// ---- presenze nel mondo aperto (fuori dalle quest) ----
const open = {};
const world = graph.scollegati.A_mondo_aperto;
for (const g of [...world.enemygroup_instances, ...world.wavecontroller_instances]) for (const x of g.nemici) {
  const e = enemyByKey.get(key(x.nome)); if (!e || !x.nome) continue;
  const o = open[e.id] = open[e.id] || { groups: 0, qty: 0, levels: [] };
  o.groups++; o.qty += x.quantita || 0;
  if (!o.levels.includes(base(g.livello))) o.levels.push(base(g.livello));
}

// ---- esiti dei controlli su Unreal (fotografia del 23-24/12/2026) ----
const stepIds = new Set(steps.map(s => s.id));
const canon = new Set(nodes.keys());
const chainOf = id => [...canon].filter(c => id.startsWith(c)).sort((a, b) => b.length - a.length)[0] || '';
const checks = {
  sheetOnlySteps: Object.keys(listens).filter(id => !stepIds.has(id)).map(id => ({ id, quest: chainOf(id), detail: listens[id].tasks.map(t => t.text).filter(Boolean).join(' · ') })),
  brokenLevels: graph.scollegati.B_azioni_LD_ULD_rotte.entries.map(e => ({ id: e.id, quest: chainOf(e.id), detail: e.sublevels_non_risolti.map(s => s.azione).join(', ') })),
  outsideSheet: graph.scollegati.E_contenuto_quest_orfano_dal_foglio.entries.map(e => ({ id: e.id, quest: '', detail: '' })),
  excludedWithEnemies: Object.keys(scores).filter(id => !stepIds.has(id)).map(id => ({ id, quest: chainOf(id), detail: toEnemies(id).enemies.map(e => e.qty + '× ' + e.id).join(', ') })),
  orphanAssets: Object.entries(orphans.catene_con_orfani).map(([c, o]) => ({ id: c, quest: canon.has(c) ? c : '', detail: o.asset.map(a => a.name).join(', '), count: o.n_orfani })),
  legacy: graph.scollegati.C_asset_quest_legacy.entries.map(e => ({ id: e.id, quest: '', detail: e.tipo === 'chain' ? 'catena' : 'passo' })),
  sheetVsUnreal: graph.discrepanze_vs_foglio_nemici_stale.map(d => ({ id: d.chain_id, quest: d.chain_id, onlySheet: d.specie_solo_nel_foglio_nemici_stale, onlyUnreal: d.specie_solo_dal_censimento_unreal }))
    .filter(d => d.onlySheet.length || d.onlyUnreal.length)
    .map(d => ({ id: d.id, quest: d.quest, detail: [d.onlySheet.length ? 'solo nel foglio: ' + d.onlySheet.map(nice).join(', ') : '', d.onlyUnreal.length ? 'solo in Unreal: ' + d.onlyUnreal.map(nice).join(', ') : ''].filter(Boolean).join(' · ') })),
};
function nice(k) { const e = enemyByKey.get(key(k)); return e ? e.id : k; }

// ---- giver letti nei cinque livelli persistenti (attori QGS piazzati, IsGlobal, QuestChains) ----
const unreal = local('unreal_quest_givers.json');

const out = { generatedAt: new Date().toISOString(), quests, steps, archetypes,
  reference: { givers: unreal.givers, giversReadAt: unreal.readAt, unrealUnlock: unreal.doubles, weapons, projectiles, openWorld: open, checks, checkedAt: '2026-12-24',
    tierScaling: { hp: combat.TierScaling.Integrity, damage: combat.TierScaling.Damage, damageSecondary: combat.TierScaling.DamageSecondary },
    playerTiers: player.tierShips.rows.map(t => ({ id: t.Tier.replace('StartingShip6Dof_', ''), integrity: t.Integrity, shield: t.Shield, dps: Math.round(t.DpsGatling + t.DpsLaser), speed: t.Speed })) } };
fs.writeFileSync(path.join(ROOT, 'data', 'quest_enemy.json'), JSON.stringify(out, null, 1));
console.log(`Quest ${quests.length} (con varianti: ${quests.filter(q => q.variants.length).length}), passi ${steps.length}, archetipi ${archetypes.length}, armi ${weapons.length}, proiettili ${projectiles.length}`);
console.log('Controlli: ' + Object.entries(checks).map(([k, v]) => k + ' ' + v.length).join(', '));
