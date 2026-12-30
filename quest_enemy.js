/* Schede Quest, Enemies (archetipi, armi, calcolatore) ed Events di HellGalaxyDB.
   Unisce il lavoro di HS Data Editor (grafo a tasselli, passi, difficoltà, calcolatore, controlli) a quello dell'app.
   Va caricato PRIMA dello script di hellgalaxy.html: qui ci sono solo dichiarazioni; le funzioni comuni
   (apiGet, apiSend, escapeHtml, showToast, ENEMIES…) vengono usate quando la pagina è pronta.
   Le parti senza DOM (qeParseEvent, qeLinks, qeLayout, qeDifficulty…) sono provate in tests/tool_tests.js (T51). */

/* ============================== DIZIONARI ============================== */
const QE_SYSTEMS = { SY00:'Limbo', SY01:'The Core', SY02:'The Hole', SY03:'Neterunian Tree', SY04:'Kingdom', QMIN:'Mining' };
const QE_GIVER_NAMES = { 'QGS1-OldJoe':'Old Joe', 'QGS1-SSMarianan':'Marianan Station' };
// Azioni eseguite dai passi (inizio / fine): prefisso → [nome, gruppo]
const QE_ACTIONS = {
  LD:['Carica livello','livelli'], ULD:['Scarica livello','livelli'],
  CS:['Filmato','filmati'], CSF:['Filmato di fallimento','filmati'],
  MSAE:['Avvia evento musicale','musica'], MSOE:['Ferma evento musicale','musica'], MSAT:['Attiva tipo di musica','musica'], MSOT:['Disattiva tipo di musica','musica'],
  MMAUTO:['Controllo manuale della musica','musica'], MPAR:['Parametro musicale','musica'],
  CI:['Aggiungi al cargo','oggetti'], CIR:['Togli dal cargo','oggetti'], CR:['Crediti','ricompense'],
  MAPD:['Scopri sulla mappa','mappa'], FM:['Reputazione','ricompense'], GAL:['Reputazione GAL','ricompense'], IAL:['Reputazione IAL','ricompense'], MAL:['Reputazione MAL','ricompense'], EAL:['Reputazione EAL','ricompense'],
};
const QE_CHECKS = {
  sheetOnlySteps:['Passi presenti solo nel foglio','Sono nella scheda ManualQuests ma non tra i passi analizzati in Unreal.'],
  brokenLevels:['Livelli caricati o scaricati che non esistono','Un passo carica o scarica un livello che non è stato trovato nel progetto.'],
  sheetVsUnreal:['Nemici diversi tra foglio e Unreal','Le specie indicate nel foglio non coincidono con quelle trovate nelle mappe.'],
  excludedWithEnemies:['Passi con nemici fuori dalle quest attuali','Contengono nemici nelle mappe, ma il passo non è nell\'elenco delle quest.'],
  outsideSheet:['Passi in Unreal assenti dal foglio','L\'asset esiste nel progetto ma il foglio non lo riporta.'],
  orphanAssets:['Asset di quest non collegati','Esistono nel progetto ma nessuna catena li usa.'],
  legacy:['Quest vecchie','Asset con la vecchia numerazione, probabilmente da archiviare.'],
};
const QE_ARCH_BASE = ['Integrity','ShieldIntegrity','PrimaryAttackRate','MinDamageRange','MaxDamageRange','Accuracy']; // si modificano in Nemici
const QE_ARCH_GROUPS = [
  ['Valori base (tier 0)', [['Integrity','Integrità'],['ShieldIntegrity','Scudo'],['PrimaryAttackRate','Cadenza'],['MinDamageRange','Danno min'],['MaxDamageRange','Danno max'],['Accuracy','Precisione']]],
  ['Arma secondaria', [['AttackRateSecondary','Cadenza'],['MinDamageRangeSecondary','Danno min'],['MaxDamageRangeSecondary','Danno max'],['AccuracySecondary','Precisione']]],
  ['Ricarica scudo', [['ShieldRechargingDelay','Attesa (s)'],['ShieldRecharge','Ricarica']]],
  ['Movimento', [['MaxSpeed','Velocità'],['BoostSpeed','Boost'],['MaxLinearAcceleration','Accelerazione'],['MaxPitchAcceleration','Beccheggio'],['MaxYawAcceleration','Imbardata'],['MaxRollAcceleration','Rollio'],['Maneuverability','Manovrabilità']]],
  ['Comportamento', [['PerceptionRange','Percezione'],['AidRange','Raggio aiuto'],['MinShootToStartEvasion','Colpi per schivare'],['DistanceToStartEvasion','Distanza per schivare']]],
];
const QE_CARD_W = 268, QE_CARD_H = 156;

/* ============================== LOGICA SENZA DOM ============================== */
// "EV_QE_SY00Q03-NO" → { raw, prefix:'QE', id:'SY00Q03', neg:true, disabled:false }
function qeParseEvent(raw){
  // le attese prima del pannello sono scritte senza "EV_" (DC_TST_…)
  const m = String(raw || '').match(/^(?:EV_(none-)?|(?=DC_))([A-Za-z0-9]+)_(.+)$/);
  if(!m) return { raw: String(raw || ''), prefix:'', id: String(raw || ''), neg:false, disabled: /^EV_none/.test(raw || '') };
  const neg = m[2] === 'QE' && /-NO$/.test(m[3]);
  return { raw, prefix: m[2], id: neg ? m[3].slice(0, -3) : m[3], neg, disabled: !!m[1] };
}
// Più condizioni nello stesso campo sono separate da spazi o a capo.
function qeTokens(v){ return String(v || '').split(/\s+/).filter(Boolean); }
// Ordine di trama: SY00…SY04, poi le quest di mining.
function qeByQuest(a, b){ const k = x => x.replace(/^QMIN/, 'ZZ'); return k(a) < k(b) ? -1 : k(a) > k(b) ? 1 : 0; }
function qeSplitId(id){ const m = String(id).match(/^(SY\d\d|QMIN)(.+)$/); return m ? { sys: m[1], num: m[2] } : { sys:'', num: String(id) }; }
// Quest a cui si riferisce un evento (fine/inizio quest, inizio/fine/fallimento di un passo); '' se non riguarda una quest.
function qeEventQuest(ev, questIds, stepQuest){
  if(['QE','QS'].includes(ev.prefix)) return questIds.has(ev.id) ? ev.id : '';
  if(['TC','TST','QF'].includes(ev.prefix)) return stepQuest.get(ev.id) || (questIds.has(ev.id) ? ev.id : '');
  return '';
}
// I collegamenti del grafo si leggono sempre dalle condizioni: non esiste un secondo elenco da tenere allineato.
function qeLinks(quests, steps){
  const ids = new Set(quests.map(q => q.id)), stepQuest = new Map(steps.map(s => [s.id, s.questId])), out = [];
  for(const q of quests) for(const field of ['preRequisite','lockConditions']) for(const raw of qeTokens(q[field])){
    const ev = qeParseEvent(raw); if(ev.disabled) continue;
    const from = qeEventQuest(ev, ids, stepQuest);
    if(from && from !== q.id) out.push({ from, to: q.id, raw, field, prefix: ev.prefix, neg: ev.neg, step: ['TC','TST','QF'].includes(ev.prefix) ? ev.id : '' });
  }
  return out;
}
// Aggiungere from → to chiuderebbe un anello?
function qeWouldLoop(links, from, to){
  const next = new Map(); for(const l of links){ if(!next.has(l.from)) next.set(l.from, []); next.get(l.from).push(l.to); }
  const seen = new Set(), stack = [to];
  while(stack.length){ const x = stack.pop(); if(x === from) return true; if(seen.has(x)) continue; seen.add(x); stack.push(...(next.get(x) || [])); }
  return false;
}
// Disposizione a colonne da sinistra a destra; i gruppi separati si affiancano. Gli anelli non bloccano il calcolo.
function qeLayout(ids, links, w, h){
  const GX = 84, GY = 22, set = new Set(ids), out = new Map(ids.map(i => [i, []])), inn = new Map(ids.map(i => [i, []]));
  const seenPair = new Set();
  for(const l of links){ const k = l.from + '>' + l.to; if(!set.has(l.from) || !set.has(l.to) || l.from === l.to || seenPair.has(k)) continue; seenPair.add(k); out.get(l.from).push(l.to); inn.get(l.to).push(l.from); }
  // toglie gli archi che tornano indietro (visita in profondità)
  const state = new Map(), back = new Set();
  const visit = n => { state.set(n, 1); for(const m of out.get(n)){ if(state.get(m) === 1) back.add(n + '>' + m); else if(!state.get(m)) visit(m); } state.set(n, 2); };
  [...ids].sort((a, b) => inn.get(a).length - inn.get(b).length || (a < b ? -1 : 1)).forEach(n => { if(!state.get(n)) visit(n); });
  const next = n => out.get(n).filter(m => !back.has(n + '>' + m)), prev = n => inn.get(n).filter(m => !back.has(m + '>' + n));
  const layer = new Map(); const depth = n => { if(layer.has(n)) return layer.get(n); const p = prev(n); const d = p.length ? Math.max(...p.map(depth)) + 1 : 0; layer.set(n, d); return d; };
  ids.forEach(depth);
  // gruppi collegati
  const group = new Map(), groups = [];
  for(const n of [...ids].sort()){ if(group.has(n)) continue; const g = [], st = [n]; group.set(n, g); while(st.length){ const x = st.pop(); g.push(x); for(const m of [...out.get(x), ...inn.get(x)]) if(!group.has(m)){ group.set(m, g); st.push(m); } } groups.push(g); }
  const pos = new Map(), boxes = [];
  for(const g of groups){
    const cols = []; g.sort().forEach(n => { (cols[layer.get(n)] = cols[layer.get(n)] || []).push(n); });
    for(let i = 0; i < cols.length; i++) cols[i] = cols[i] || [];
    const y = new Map(); cols.forEach(c => c.forEach((n, i) => y.set(n, i * (h + GY))));
    const settle = (c, near) => {
      const want = new Map(c.map(n => { const v = near(n).map(m => y.get(m)); return [n, v.length ? v.reduce((a, b) => a + b, 0) / v.length : y.get(n)]; }));
      c.sort((a, b) => want.get(a) - want.get(b) || (a < b ? -1 : 1));
      let sum = 0; c.forEach((n, i) => { y.set(n, i ? Math.max(want.get(n), y.get(c[i - 1]) + h + GY) : want.get(n)); sum += y.get(n) - want.get(n); });
      const shift = c.length ? sum / c.length : 0; c.forEach(n => y.set(n, y.get(n) - shift));
    };
    for(let k = 0; k < 6; k++){ for(let i = 1; i < cols.length; i++) settle(cols[i], prev); for(let i = cols.length - 2; i >= 0; i--) settle(cols[i], next); }
    const min = Math.min(...g.map(n => y.get(n)));
    boxes.push({ g, w: cols.length * (w + GX) - GX, h: Math.max(...g.map(n => y.get(n))) - min + h, y, min });
  }
  boxes.sort((a, b) => b.g.length - a.g.length || (a.g[0] < b.g[0] ? -1 : 1));
  const area = boxes.reduce((s, b) => s + (b.w + GX) * (b.h + 70), 0), maxW = Math.max(6 * (w + GX), Math.sqrt(area * 2.6), ...boxes.map(b => b.w)); let x = 0, top = 0, rowH = 0;
  for(const b of boxes){
    if(x && x + b.w > maxW){ x = 0; top += rowH + 70; rowH = 0; }
    b.g.forEach(n => pos.set(n, { x: Math.round(x + layer.get(n) * (w + GX)), y: Math.round(top + b.y.get(n) - b.min) }));
    x += b.w + GX; rowH = Math.max(rowH, b.h);
  }
  return pos;
}
// Punti vita e danni al secondo di un nemico portato a un certo tier. I valori della scheda Nemici includono già il suo tier.
function qeEnemyAtTier(e, arch, tier, sc){
  const t0 = Number(e.tier) || 0, T = tier === null || tier === undefined ? t0 : Number(tier) || 0;
  const second = arch ? (arch.AttackRateSecondary || 0) * ((arch.MinDamageRangeSecondary || 0) + (arch.MaxDamageRangeSecondary || 0)) / 2 * (arch.AccuracySecondary || 0) : 0;
  return { hp: ((Number(e.integrity) || 0) + (Number(e.shield) || 0)) / (1 + sc.hp * t0) * (1 + sc.hp * T),
    dps: (Number(e.dps) || 0) / (1 + sc.damage * t0) * (1 + sc.damage * T) + second * (1 + sc.damageSecondary * T) };
}
function qeGroupTotals(list, enemyById, archById, sc){
  let hp = 0, dps = 0, qty = 0;
  for(const x of list){ const e = enemyById.get(x.id); if(!e) continue; const v = qeEnemyAtTier(e, archById.get(e.ruleId), x.tier, sc); hp += v.hp * x.qty; dps += v.dps * x.qty; qty += x.qty; }
  return { hp, dps, qty };
}
// Difficoltà 1-100 di ogni passo con nemici: posizione in classifica di √(vita totale × danni al secondo totali).
function qeDifficulty(steps, enemyById, archById, sc){
  const rows = steps.filter(s => s.enemies.length).map(s => { const t = qeGroupTotals(s.enemies, enemyById, archById, sc); return { id: s.id, raw: Math.sqrt(t.hp * t.dps), partial: s.unknown.length > 0 }; });
  const sorted = rows.map(r => r.raw).sort((a, b) => a - b), n = sorted.length, out = new Map();
  for(const r of rows){ const first = sorted.indexOf(r.raw), last = sorted.lastIndexOf(r.raw), rank = (first + last) / 2 + 1; out.set(r.id, { score: n > 1 ? Math.round(1 + 99 * (rank - 1) / (n - 1)) : 1, raw: r.raw, partial: r.partial }); }
  return out;
}
const QE_CALC_LEVELS = [['Facile', .6], ['Normale', 1], ['Difficile', 1.4], ['Molto difficile', 2]];
// Scontro tarato sulle 12 battaglie di prova del 29/12/2026 (Plinio, Tier 1, Normale): i nemici si eliminano uno alla volta e il giudizio
// dipende dalla parte di vita persa. Solo la soglia di Facile è sostenuta dai voti; le altre due sono provvisorie.
const QE_FIGHT = { engage: 12, hit: .025, easy: .35, even: .5, lost: 1 };
function qeFight(player, list, enemyById, archById, sc, mult){
  const rows = list.map(x => { const e = enemyById.get(x.id); if(!e || !(x.qty > 0)) return null; const v = qeEnemyAtTier(e, archById.get(e.ruleId), x.tier, sc);
    return { qty: x.qty, time: QE_FIGHT.engage + (player.dps > 0 ? v.hp / player.dps : Infinity), dps: v.dps * mult }; }).filter(Boolean);
  // prima chi si elimina più in fretta in rapporto ai danni che fa
  rows.sort((a, b) => a.time * b.dps - b.time * a.dps);
  let time = 0, damage = 0;
  for(const r of rows){ if(r.dps > 0) damage += r.dps * QE_FIGHT.hit * (r.qty * time + r.time * r.qty * (r.qty + 1) / 2); time += r.qty * r.time; }
  const life = player.integrity + player.shield, loss = life > 0 ? damage / life : Infinity;
  return { time, damage, loss, verdict: loss < QE_FIGHT.easy ? 'Facile' : loss < QE_FIGHT.even ? 'Equilibrato' : loss < QE_FIGHT.lost ? 'Difficile' : 'Probabile sconfitta' };
}
// Tutti gli eventi citati dalle quest, con chi li usa.
function qeEventCatalog(quests, steps){
  const map = new Map();
  const add = (raw, use) => { const p = qeParseEvent(raw); const e = map.get(raw) || { ...p, uses: [] }; e.uses.push(use); map.set(raw, e); };
  for(const q of quests){ qeTokens(q.preRequisite).forEach(t => add(t, { quest: q.id, how:'sblocca la quest' })); qeTokens(q.lockConditions).forEach(t => add(t, { quest: q.id, how:'condizione di blocco' })); }
  for(const s of steps){
    (s.tasks || []).forEach(t => t.events.forEach(e => add(e.ev, { quest: s.questId, step: s.id, how:'compito', text: t.text, arg: e.arg })));
    (s.fail || []).forEach(e => add(e.ev, { quest: s.questId, step: s.id, how:'fa fallire il passo' }));
    (s.wait || []).forEach(e => add(e.ev, { quest: s.questId, step: s.id, how:'attesa prima del pannello' }));
    (s.timerEnd || []).forEach(e => add(e.ev, { quest: s.questId, step: s.id, how:'fine del timer' }));
  }
  return [...map.values()].sort((a, b) => !a.prefix - !b.prefix || a.prefix.localeCompare(b.prefix) || a.raw.localeCompare(b.raw));
}
if(typeof module !== 'undefined') module.exports = { qeParseEvent, qeTokens, qeSplitId, qeLinks, qeWouldLoop, qeLayout, qeEnemyAtTier, qeGroupTotals, qeDifficulty, QE_FIGHT, qeFight, qeEventCatalog };

/* ============================== STATO E SALVATAGGIO ============================== */
let QUESTS = [], QE_STEPS = [], QE_ARCH = [], QE_ORIG = { quests:{}, 'quest-steps':{}, archetypes:{} }, QE_REF = null;
let QE_X = null; // indici ricavati dai dati, rifatti a ogni modifica
let questUi = { search:'', chapterFilter:'Tutti', labelFilter:'Tutti', areaFilter:'Tutti', giver:'Tutti', showPlaceholders:false, sortKey:'id', sortDir:1 };
let qeStepUi = { search:'', onlyEnemies:false, onlyUnknown:false };
let qeGraph = { x:24, y:24, k:.8, sel:'', edge:null, alone:false, drag:null, ready:false };
let qeEvUi = { search:'', prefix:'Tutti' }, qeArchUi = { search:'' }, qeWeaponUi = { search:'' };
let qeCalc = { player:'', step:'', level:1, list:[] };
const qeUndo = [];
let qeOpen = null; // { kind:'quest'|'enemy', id } nel pannello laterale

function qeList(kind){ return kind === 'quests' ? QUESTS : kind === 'quest-steps' ? QE_STEPS : QE_ARCH; }
function qeTake(data){
  QUESTS = data.quests.items; QE_STEPS = data.steps.items; QE_ARCH = data.archetypes.items; QE_REF = data.reference;
  QE_ORIG = { quests: data.quests.originals, 'quest-steps': data.steps.originals, archetypes: data.archetypes.originals };
  QUESTS.sort((a, b) => qeByQuest(a.id, b.id));
  qeIndex();
}
async function loadQuestEnemy(){ qeTake(await apiGet('/api/quest-enemy')); }
async function apiResetAllQuestEnemy(){ qeTake(await apiSend('/api/quest-enemy/reset-all', 'POST')); qeUndo.length = 0; }
function qeIndex(){
  if(!QE_REF) return;
  const x = QE_X = { quest: new Map(QUESTS.map(q => [q.id, q])), step: new Map(QE_STEPS.map(s => [s.id, s])), steps: new Map(), arch: new Map(QE_ARCH.map(a => [a.id, a])), enemy: new Map(ENEMIES.map(e => [e.id, e])) };
  x.stepQuest = new Map(QE_STEPS.map(s => [s.id, s.questId])); x.ids = new Set(QUESTS.map(q => q.id));
  for(const s of QE_STEPS){ if(!x.steps.has(s.questId)) x.steps.set(s.questId, []); x.steps.get(s.questId).push(s); }
  x.steps.forEach(l => l.sort((a, b) => a.ord - b.ord));
  x.links = qeLinks(QUESTS, QE_STEPS);
  x.diff = qeDifficulty(QE_STEPS, x.enemy, x.arch, QE_REF.tierScaling);
  x.info = new Map(QUESTS.map(q => {
    const steps = x.steps.get(q.id) || [], en = new Map(); let top = null, partial = false, unknown = 0;
    steps.forEach(s => { s.enemies.forEach(e => en.set(e.id, (en.get(e.id) || 0) + e.qty)); unknown += s.unknown.length; if(s.unknown.length) partial = true; const d = x.diff.get(s.id); if(d && (!top || d.score > top)) top = d.score; });
    return [q.id, { steps, enemies: [...en].map(([id, qty]) => ({ id, qty })), count: [...en.values()].reduce((a, b) => a + b, 0), diff: top, partial, unknown, unlocks: [...new Set(x.links.filter(l => l.from === q.id).map(l => l.to))] }];
  }));
  x.enemyUse = new Map();
  for(const s of QE_STEPS) for(const e of s.enemies){ if(!x.enemyUse.has(e.id)) x.enemyUse.set(e.id, []); x.enemyUse.get(e.id).push({ step: s, qty: e.qty, tier: e.tier }); }
  x.events = null;
}
function qeEvents(){ if(!QE_X) return []; return QE_X.events || (QE_X.events = qeEventCatalog(QUESTS, QE_STEPS)); }
function qeChanged(kind, r){ const o = QE_ORIG[kind][r.id]; return !!o && Object.keys(o).some(k => JSON.stringify(o[k]) !== JSON.stringify(r[k])); }
function qeDirtyCount(){ return ['quests','quest-steps','archetypes'].reduce((n, k) => n + qeList(k).filter(r => qeChanged(k, r)).length, 0); }
function qeLocalChanges(add, diff){
  [['quests','DATABASE › Quest'],['quest-steps','DATABASE › Quest › Passi'],['archetypes','DATABASE › Enemies › Archetipi']].forEach(([kind, label]) =>
    qeList(kind).forEach(r => { const o = QE_ORIG[kind][r.id]; if(o && qeChanged(kind, r)) add(label, r.id, diff(r, o, Object.keys(o).filter(k => typeof o[k] !== 'object' || o[k] === null)), '/api/' + kind + '/' + encodeURIComponent(r.id) + '/revert'); }));
}
function qeReplace(kind, row){ const l = qeList(kind), i = l.findIndex(r => r.id === row.id); if(i >= 0) l[i] = row; qeIndex(); }
async function qeSave(kind, id, fields, noUndo){
  const cur = qeList(kind).find(r => r.id === id); if(!cur) return false;
  const prev = {}; let changed = false;
  for(const k of Object.keys(fields)){ prev[k] = cur[k] === undefined ? null : cur[k]; if(JSON.stringify(prev[k]) !== JSON.stringify(fields[k])) changed = true; }
  if(!changed) return true;
  try{ const r = await apiSend('/api/' + kind + '/' + encodeURIComponent(id), 'PUT', { fields }); qeReplace(kind, r.current); if(!noUndo) qeUndo.push({ kind, id, fields: prev }); }
  catch(e){ showToast('Modifica non salvata: valore non valido o server non raggiungibile'); qeRefresh(); return false; }
  qeRefresh(); return true;
}
async function qeRevert(kind, id){
  try{ const cur = { ...qeList(kind).find(r => r.id === id) }, r = await apiSend('/api/' + kind + '/' + encodeURIComponent(id) + '/revert', 'POST'); const back = {}; Object.keys(r.current).forEach(k => { if(k !== 'id' && JSON.stringify(cur[k]) !== JSON.stringify(r.current[k])) back[k] = cur[k]; }); qeReplace(kind, r.current); if(Object.keys(back).length) qeUndo.push({ kind, id, fields: back }); qeRefresh(); showToast('Valori originali ripristinati'); }
  catch(e){ showToast('Impossibile ripristinare'); }
}
async function qeUndoLast(){ const u = qeUndo.pop(); if(!u){ showToast('Niente da annullare'); return; } if(await qeSave(u.kind, u.id, u.fields, true)) showToast('Modifica annullata: ' + u.id); }
function qeRefresh(){ renderAll(); qeRenderDrawer(); }

/* ============================== TASSELLI ============================== */
const QE_ICON_SEARCH = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none"><circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="2"/><path d="M21 21l-4-4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
function qeNum(n, d){ return n === null || n === undefined || n === '' ? '—' : Number(n).toLocaleString('it-IT', { maximumFractionDigits: d || 0 }); }
const QE_SYS_COLOR = { SY00:'var(--sys-limbo)', SY01:'var(--sys-core)', SY02:'var(--sys-hole)', SY03:'var(--sys-tree)', SY04:'var(--sys-kingdom)', QMIN:'var(--sys-mining)' };
function qeColor(id){ return QE_SYS_COLOR[qeSplitId(id).sys] || 'var(--text-faint)'; }
function qeIdChips(id, plain){
  const q = QE_X && QE_X.quest.get(id), s = qeSplitId(id), c = qeColor(id);
  return '<span class="qc-id" style="--c:' + c + '"' + (plain ? '' : ' data-quest="' + escapeHtml(id) + '"') + ' title="' + escapeHtml(id + (q ? ' · ' + q.title : '') + (QE_SYSTEMS[s.sys] ? ' · ' + QE_SYSTEMS[s.sys] : '')) + '">' + (s.sys ? '<b>' + escapeHtml(s.sys) + '</b>' : '') + '<i>' + escapeHtml(s.num) + '</i></span>';
}
function qeGiver(g){
  if(!g) return { sys:'', name:'Nessuno' };
  const m = g.match(/^QGS(\d)-?(.*)$/), name = QE_GIVER_NAMES[g] || (m ? m[2] : g).replace(/^SS(?=[A-Z])/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^Global$/, 'Globale' + (m ? ' SY0' + m[1] : ''));
  return { sys: m ? 'SY0' + m[1] : '', name: name || g };
}
// Il giver come risulta dai livelli di Unreal: globale (IsGlobal attivo) oppure legato ai punti in cui è piazzato.
function qeGiverInfo(g){ return (QE_REF && QE_REF.givers && QE_REF.givers[g]) || null; }
function qeGiverLabel(g){ const i = qeGiverInfo(g), n = qeGiver(g).name; return i && i.global ? (/^Globale/.test(n) ? n : 'Globale · ' + n) : n; }
function qeGiverHint(g){ const i = qeGiverInfo(g); return !i ? g + ' · non trovato nei livelli di Unreal' : g + ' · livello ' + i.level + ' · ' + (i.global ? 'globale' : 'non globale, piazzato in ' + i.placed + (i.placed === 1 ? ' punto' : ' punti')); }
function qeGiverCell(g){
  const i = qeGiverInfo(g), n = qeGiver(g).name;
  return '<div class="qe-giver" title="' + escapeHtml(qeGiverHint(g)) + '">' + (i && i.global ? '<span>Globale</span>' + (/^Globale/.test(n) ? '' : '<small>da ' + escapeHtml(n) + '</small>') : '<span class="local">' + escapeHtml(n) + '</span><small>' + (i ? 'solo da qui' : 'non trovato in Unreal') + '</small>') + '</div>';
}
function qeEventName(prefix){ const t = (typeof EVENT_TYPES !== 'undefined' ? EVENT_TYPES : []).find(x => x.prefix === prefix); return t && t.name ? t.name : prefix; }
// Evento composto a tasselli: [tipo][a cosa si riferisce]
function qeEventChip(raw, extra){
  const e = qeParseEvent(raw), quest = QE_X ? qeEventQuest(e, QE_X.ids, QE_X.stepQuest) : '';
  const value = quest && ['QE','QS'].includes(e.prefix) ? qeIdChips(quest) : '<i class="qc-v"' + (quest ? ' data-quest="' + escapeHtml(quest) + '"' : '') + '>' + escapeHtml(e.id) + '</i>';
  const bad = e.id === 'sbav' || !e.prefix;
  return '<span class="qc-ev' + (e.disabled ? ' off' : '') + (bad ? ' bad' : '') + (e.neg ? ' neg' : '') + '" title="' + escapeHtml(raw + (e.disabled ? ' · condizione disattivata' : '') + (e.id === 'sbav' ? ' · segnaposto: la quest non ha ancora uno sblocco vero' : '')) + '">'
    + (e.prefix ? '<b>' + escapeHtml(qeEventName(e.prefix) + (e.neg ? ' (fallita)' : '')) + '</b>' : '') + (e.id === 'sbav' ? '<i class="qc-v">da definire</i>' : value) + (extra || '') + '</span>';
}
function qeActionChip(a){
  const t = String(a).trim(); if(!t) return '';
  const m = t.match(/^([A-Z]+)_(.+)$/), d = m && QE_ACTIONS[m[1]];
  return '<span class="qc-ev act" title="' + escapeHtml(t) + '">' + (d ? '<b>' + escapeHtml(d[0]) + '</b><i class="qc-v">' + escapeHtml(m[2]) + '</i>' : '<i class="qc-v">' + escapeHtml(t) + '</i>') + '</span>';
}
function qeEnemyChip(e){ return '<span class="qc-en" data-enemy="' + escapeHtml(e.id) + '" title="Apri ' + escapeHtml(e.id) + '">' + qeNum(e.qty) + '× ' + escapeHtml(e.id.replace(/^(EN|KO)-/, '')) + (e.tier ? ' <small>T' + e.tier + '</small>' : '') + '</span>'; }
function qeDiffBadge(score, partial){
  if(!score) return partial ? '<span class="qc-df" title="Ci sono nemici non identificati">?</span>' : '<span class="qe-dim">—</span>';
  const c = score < 34 ? 'var(--good)' : score < 67 ? 'var(--r-legendary)' : 'var(--danger)';
  return '<span class="qc-df" style="--c:' + c + '" title="Difficoltà ' + score + ' su 100' + (partial ? '. Stima parziale: alcuni nemici non sono identificati' : '') + '">' + score + (partial ? '*' : '') + '</span>';
}
// [etichetta, valore, accento, colore]: il colore si usa solo se il valore non è zero.
function qeStat(items){ return items.map(i => '<div class="stat' + (i[2] ? ' accent' : '') + '"' + (i[3] && i[1] ? ' style="border-color:' + i[3] + '"' : '') + '><div class="n mono"' + (i[3] && i[1] ? ' style="color:' + i[3] + '"' : '') + '>' + i[1] + '</div><div class="l">' + escapeHtml(i[0]) + '</div></div>').join(''); }
function qeSearch(id, ph, val){ return '<div class="search">' + QE_ICON_SEARCH + '<input type="text" class="searchInput" id="' + id + '" placeholder="' + ph + '" value="' + escapeHtml(val || '') + '"></div>'; }
function qeOpts(list, cur){ return list.map(([v, l]) => '<option value="' + escapeHtml(v) + '"' + (String(v) === String(cur) ? ' selected' : '') + '>' + escapeHtml(l) + '</option>').join(''); }
function qeGiverOpts(cur){
  const by = {}; [...new Set(QUESTS.map(q => q.giver).filter(Boolean))].sort().forEach(g => { const s = qeGiver(g).sys; (by[s] = by[s] || []).push(g); });
  return Object.keys(by).sort().map(s => '<optgroup label="' + escapeHtml(s ? s + ' ' + (QE_SYSTEMS[s] || '') : 'Altro') + '">' + qeOpts(by[s].map(g => [g, qeGiverLabel(g)]), cur) + '</optgroup>').join('');
}

/* ============================== QUEST: FILTRI ED ELENCO ============================== */
function questFilteredList(){
  let rows = QUESTS.slice(); const u = questUi;
  if(!u.showPlaceholders && u.giver !== '*locali') rows = rows.filter(q => !q.isPlaceholder);
  if(u.chapterFilter !== 'Tutti') rows = rows.filter(q => q.chapter === u.chapterFilter);
  if(u.labelFilter !== 'Tutti') rows = rows.filter(q => (q.label || 'Non specificato') === u.labelFilter);
  if(u.areaFilter !== 'Tutti') rows = rows.filter(q => (q.area || 'Nessuna') === u.areaFilter);
  if(u.giver !== 'Tutti') rows = rows.filter(q => u.giver === '*globali' ? (qeGiverInfo(q.giver) || {}).global : u.giver === '*locali' ? !(qeGiverInfo(q.giver) || {}).global : q.giver === u.giver);
  const s = u.search.trim().toLowerCase();
  if(s) rows = rows.filter(q => [q.id, q.title, q.description, q.giver, qeGiver(q.giver).name, q.preRequisite, q.lockConditions].some(v => String(v || '').toLowerCase().includes(s)));
  return rows;
}
function qeQuestToolbar(pre, extra){
  const chap = ['Tutti', ...CHAPTER_ORDER.filter(c => QUESTS.some(q => q.chapter === c))], areas = [...new Set(QUESTS.map(q => q.area || 'Nessuna'))].sort();
  return qeSearch(pre + 'Search', 'Cerca per titolo, ID, giver o evento&hellip;', questUi.search)
    + '<div class="chips">' + chap.map(c => '<button class="chip ' + (questUi.chapterFilter === c ? 'active' : '') + '" data-chapter="' + c + '">' + (c === 'Tutti' ? '' : '<span class="qe-sw" style="background:' + CHAPTER_COLOR[c] + '"></span>') + escapeHtml(c === 'Tutti' ? 'Tutti i capitoli' : CHAPTER_LABEL[c]) + ' <span class="cnt">' + (c === 'Tutti' ? QUESTS.length : QUESTS.filter(q => q.chapter === c).length) + '</span></button>').join('') + '</div>'
    + '<select class="selbox" data-qf="labelFilter">' + qeOpts([['Tutti','Tutti i tipi'],['MANDATORY','Primarie'],['SECONDARY','Secondarie'],['Non specificato','Non specificato']], questUi.labelFilter) + '</select>'
    + '<select class="selbox" data-qf="giver">' + qeOpts([['Tutti','Tutti i giver'],['*globali','Solo globali'],['*locali','Solo non globali']], questUi.giver) + qeGiverOpts(questUi.giver) + '</select>'
    + '<select class="selbox" data-qf="areaFilter">' + qeOpts([['Tutti','Tutte le aree'], ...areas.map(a => [a, a])], questUi.areaFilter) + '</select>'
    + '<button class="chip ' + (questUi.showPlaceholders ? 'active' : '') + '" data-ph title="Quest con testo provvisorio">Mostra segnaposto</button>' + (extra || '');
}
function qeLabelName(l){ return l === 'MANDATORY' ? 'Primaria' : l === 'SECONDARY' ? 'Secondaria' : 'Non specificato'; }
function qeLabelBadge(l){ return '<span class="badge-type' + (l === 'MANDATORY' ? ' qe-primary' : '') + '">' + qeLabelName(l) + '</span>'; }
function qeConds(q){ const t = [...qeTokens(q.preRequisite), ...qeTokens(q.lockConditions).map(x => x)]; return [...new Set(t)]; }
const QE_COLS = [['id','ID'],['title','Titolo'],['label','Tipo'],['giver','Giver'],['conds','Si sblocca con'],['unlocks','Sblocca'],['steps','Passi'],['enemies','Nemici'],['diff','Difficoltà'],['level','Livello'],['credits','Crediti'],['rewards','Altre ricompense']];
function qeSortVal(q, k){ const i = QE_X.info.get(q.id); return k === 'conds' ? qeConds(q).join(' ') : k === 'unlocks' ? i.unlocks.length : k === 'steps' ? i.steps.length : k === 'enemies' ? i.count : k === 'diff' ? i.diff || 0 : k === 'rewards' ? q.blueprintRewards.length + q.reputationRewards.length : k === 'giver' ? qeGiverLabel(q.giver) : q[k]; }
function qeKeepFocus(root, html){
  // ridisegna senza far perdere il cursore a chi sta scrivendo nella ricerca
  const a = document.activeElement, id = a && root.contains(a) ? a.id : '', at = id && a.selectionStart;
  const left = [...root.querySelectorAll('.table-scroll')].map(t => t.scrollLeft); // le tabelle larghe restano dove erano
  root.style.minHeight = root.offsetHeight + 'px'; setTimeout(() => { root.style.minHeight = ''; }, 0); // i grafici si disegnano dopo: intanto la pagina non si accorcia e non salta
  root.innerHTML = html;
  root.querySelectorAll('.table-scroll').forEach((t, i) => { if(left[i]) t.scrollLeft = left[i]; });
  if(id){ const n = document.getElementById(id); if(n){ n.focus(); try{ n.setSelectionRange(at, at); }catch(e){} } }
}
function renderQuests(){
  const root = document.getElementById('panel-quest'); if(!QE_REF) return;
  const wasOpen = root.querySelector('details.qe-charts') && root.querySelector('details.qe-charts').open;
  const u = questUi, rows = questFilteredList().sort((a, b) => { if(u.sortKey === 'id') return qeByQuest(a.id, b.id) * u.sortDir; const x = qeSortVal(a, u.sortKey), y = qeSortVal(b, u.sortKey); return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x || '').localeCompare(String(y || ''), 'it')) * u.sortDir || (a.id < b.id ? -1 : 1); });
  qeKeepFocus(root, '<div class="stats">' + qeStat([['Quest', QUESTS.length, true], ['Primarie', QUESTS.filter(q => q.label === 'MANDATORY').length], ['Secondarie', QUESTS.filter(q => q.label === 'SECONDARY').length], ['Passi', qeNum(QE_STEPS.length)], ['Crediti totali', qeNum(QUESTS.reduce((s, q) => s + (q.credits || 0), 0))]]) + '</div>'
    + '<div class="toolbar">' + qeQuestToolbar('questList') + '</div>'
    + '<div class="table-shell"><div class="table-scroll"><table class="qe-table"><thead><tr>' + QE_COLS.map(([k, l]) => '<th data-sort="' + k + '" class="' + (u.sortKey === k ? 'sorted' : '') + '">' + l + '<span class="arrow">' + (u.sortKey === k ? (u.sortDir > 0 ? '↑' : '↓') : '') + '</span></th>').join('') + '</tr></thead><tbody>'
    + (rows.map(q => { const i = QE_X.info.get(q.id); return '<tr data-row="' + escapeHtml(q.id) + '"><td class="nowrap">' + (qeChanged('quests', q) ? '<span class="dot-edit" style="display:inline-block;margin-right:6px" title="Modificata"></span>' : '') + qeIdChips(q.id, true) + '</td><td class="qe-title">' + escapeHtml(q.title || '(senza titolo)') + (q.variants.length && !q.variantDecided ? ' <span class="qe-warn" title="Il foglio ha due righe diverse per questa quest">doppia</span>' : '') + '</td><td>' + qeLabelBadge(q.label) + '</td><td>' + qeGiverCell(q.giver) + '</td><td><div class="qe-chips">' + (qeConds(q).map(t => qeEventChip(t)).join('') || '<span class="qe-dim">—</span>') + '</div></td>'
      + '<td class="num-cell" title="' + escapeHtml(i.unlocks.join(', ')) + '">' + (i.unlocks.length || '—') + '</td><td class="num-cell">' + (i.steps.length || '—') + '</td><td class="num-cell" title="' + escapeHtml(i.enemies.map(e => e.qty + '× ' + e.id).join(', ')) + '">' + (i.count || '—') + '</td><td>' + qeDiffBadge(i.diff, i.partial) + '</td><td class="num-cell">' + qeNum(q.level) + '</td><td class="num-cell">' + (q.credits ? qeNum(q.credits) : '—') + '</td><td class="qe-small">' + (escapeHtml([...q.blueprintRewards, ...q.reputationRewards.map(r => r.faction + ' ' + (r.delta > 0 ? '+' : '') + r.delta)].join(', ')) || '—') + '</td></tr>'; }).join('') || '<tr class="empty-row"><td colspan="12">Nessuna quest corrisponde ai filtri.</td></tr>') + '</tbody></table></div></div>'
    + '<div class="qe-note">' + rows.length + ' quest mostrate. Clicca una riga per vedere e modificare tutto. La difficoltà è quella del passo più duro, da 1 a 100 rispetto agli altri passi con nemici; l\'asterisco indica una stima parziale.</div>'
    + '<details class="qe-charts"' + (wasOpen ? ' open' : '') + '><summary>Grafici: missioni per capitolo e ricompense in crediti</summary><div class="chart-row"><div class="chart-card"><div class="chart-head"><div class="chart-title">Missioni per capitolo</div></div><div class="chart-legend" id="questLabelLegend"></div><div class="chart-scroll"><svg id="questChapterChart"></svg></div></div><div class="chart-card"><div class="chart-head"><div class="chart-title">Ricompensa in crediti</div></div><div class="chart-legend" id="questChapterLegend"></div><div class="chart-scroll"><svg id="questCreditsChart"></svg></div></div></div></details>');
  if(wasOpen){ renderQuestChapterChart(); renderQuestCreditsChart(); }
  root.querySelector('details.qe-charts').addEventListener('toggle', e => { if(e.target.open){ renderQuestChapterChart(); renderQuestCreditsChart(); } });
}

/* ============================== QUEST: GRAFO ============================== */
function renderQuestGraph(){
  const root = document.getElementById('panel-questgraph'); if(!QE_REF) return;
  const g = qeGraph, rowsAll = questFilteredList(), ids0 = new Set(rowsAll.map(q => q.id)), links = QE_X.links.filter(l => ids0.has(l.from) && ids0.has(l.to));
  const linked = new Set(links.flatMap(l => [l.from, l.to])), rows = g.alone ? rowsAll : rowsAll.filter(q => linked.has(q.id)), aloneN = rowsAll.length - rowsAll.filter(q => linked.has(q.id)).length;
  g.pos = qeLayout(rows.map(q => q.id), links, QE_CARD_W, QE_CARD_H); g.links = links;
  const sel = g.sel && g.pos.has(g.sel) ? g.sel : '', near = new Set(sel ? [sel, ...links.filter(l => l.from === sel).map(l => l.to), ...links.filter(l => l.to === sel).map(l => l.from)] : []);
  const card = q => { const p = g.pos.get(q.id), i = QE_X.info.get(q.id), c = qeConds(q);
    return '<div class="qg-card' + (sel ? (near.has(q.id) ? (q.id === sel ? ' sel' : '') : ' dim') : '') + '" data-card="' + escapeHtml(q.id) + '" style="left:' + p.x + 'px;top:' + p.y + 'px;--c:' + qeColor(q.id) + '"><div class="qg-top">' + qeIdChips(q.id, true) + '<select class="qg-giver" data-giver="' + escapeHtml(q.id) + '" title="' + escapeHtml(qeGiverHint(q.giver)) + '">' + qeGiverOpts(q.giver) + '</select><button class="qg-label' + (q.label === 'MANDATORY' ? ' qe-primary' : '') + '" data-label="' + escapeHtml(q.id) + '" title="Clicca per cambiare tipo">' + (q.label ? qeLabelName(q.label) : 'Tipo?') + '</button></div>'
      + '<div class="qg-title" title="Doppio clic per cambiare il titolo">' + escapeHtml(q.title || '(senza titolo)') + (qeChanged('quests', q) ? ' <span class="dot-edit" style="display:inline-block" title="Modificata"></span>' : '') + '</div><div class="qe-chips qg-conds">' + (c.slice(0, 2).map(t => qeEventChip(t)).join('') + (c.length > 2 ? '<span class="qe-dim">+' + (c.length - 2) + '</span>' : '') || '<span class="qe-dim">Nessuna condizione</span>') + '</div>'
      + '<div class="qg-foot"><span>' + i.steps.length + (i.steps.length === 1 ? ' passo' : ' passi') + '</span><span title="' + escapeHtml(i.enemies.map(e => e.qty + '× ' + e.id).join(', ')) + '">' + (i.count ? i.count + ' nemici' : 'nessun nemico') + '</span><span style="margin-left:auto">' + (i.diff || i.partial ? 'Difficoltà ' + qeDiffBadge(i.diff, i.partial) : '') + '</span></div><span class="qg-port" data-port="' + escapeHtml(q.id) + '" title="Trascina su un\'altra quest per farla sbloccare da questa"></span></div>'; };
  const path = l => { const a = g.pos.get(l.from), b = g.pos.get(l.to), x1 = a.x + QE_CARD_W, y1 = a.y + QE_CARD_H / 2, x2 = b.x, y2 = b.y + QE_CARD_H / 2, d = Math.max(40, Math.abs(x2 - x1) / 2); return 'M' + x1 + ' ' + y1 + 'C' + (x1 + d) + ' ' + y1 + ' ' + (x2 - d) + ' ' + y2 + ' ' + x2 + ' ' + y2; };
  const P = [...g.pos.values()], W = Math.max(400, ...P.map(p => p.x + QE_CARD_W)) + 80, H = Math.max(300, ...P.map(p => p.y + QE_CARD_H)) + 80; g.W = W; g.H = H;
  const edges = links.map((l, n) => { const on = g.edge && g.edge.to === l.to && g.edge.raw === l.raw, dim = sel && l.from !== sel && l.to !== sel, d = path(l); return '<g class="qg-edge' + (l.neg ? ' neg' : '') + (l.prefix !== 'QE' ? ' part' : '') + (on ? ' on' : '') + (dim ? ' dim' : '') + '" data-edge="' + n + '"><path class="hit" d="' + d + '"/><path class="ln" d="' + d + '" marker-end="url(#qgArrow)"/></g>'; }).join('');
  const e = g.edge && links.find(l => l.to === g.edge.to && l.raw === g.edge.raw);
  const bar = e ? '<span class="qe-chips">Collegamento ' + qeIdChips(e.from) + ' &rarr; ' + qeIdChips(e.to) + ' ' + qeEventChip(e.raw) + '</span><button class="btn small danger" data-g="unlink">Rimuovi collegamento</button><button class="btn small ghost" data-g="noedge">Chiudi</button>'
    : '<span class="qe-dim">Trascina il pallino a destra di una quest su un\'altra per collegarle. Clicca una linea per rimuoverla, una quest per aprirla. Ctrl+Z annulla.</span>';
  qeKeepFocus(root, '<div class="toolbar">' + qeQuestToolbar('questGraph', '<button class="chip ' + (g.alone ? 'active' : '') + '" data-g="alone">Quest senza collegamenti <span class="cnt">' + aloneN + '</span></button>') + '</div><div class="qg-bar">' + bar + '<span class="qg-tools"><button class="btn small" data-g="undo"' + (qeUndo.length ? '' : ' disabled') + '>Annulla</button><button class="btn small" data-g="out" title="Rimpicciolisci">&minus;</button><button class="btn small" data-g="in" title="Ingrandisci">+</button><button class="btn small" data-g="fit">Vedi tutto</button></span></div>'
    + '<div class="qg-view" id="qgView">' + (rows.length ? '' : '<div class="chart-empty">Nessuna quest corrisponde ai filtri.</div>') + '<div class="qg-world" id="qgWorld" style="width:' + W + 'px;height:' + H + 'px"><svg width="' + W + '" height="' + H + '"><defs><marker id="qgArrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8z" fill="context-stroke"/></marker></defs>' + edges + '<path id="qgGhost" class="qg-ghost" d=""/></svg>' + rows.map(card).join('') + '</div></div>'
    + '<div class="qe-note"><span class="qg-key"></span> si sblocca alla fine della quest &nbsp; <span class="qg-key part"></span> si sblocca durante la quest (inizio o passo) &nbsp; <span class="qg-key neg"></span> si sblocca se la quest fallisce</div>');
  if(!g.ready){ g.ready = true; qeGraphHome(); } else qeGraphMove();
}
// Da lontano la card mostra solo targhetta e titolo, più grandi; da molto lontano solo la targhetta.
function qeGraphMove(){ const w = document.getElementById('qgWorld'); if(w) w.className = 'qg-world' + (qeGraph.k < .3 ? ' far vfar' : qeGraph.k < .6 ? ' far' : ''); if(w) w.style.transform = 'translate(' + qeGraph.x + 'px,' + qeGraph.y + 'px) scale(' + qeGraph.k + ')'; }
function qeGraphZoom(f, cx, cy){ const g = qeGraph, v = document.getElementById('qgView').getBoundingClientRect(); if(cx === undefined){ cx = v.width / 2; cy = v.height / 2; } const k = Math.min(1.6, Math.max(.08, g.k * f)); g.x = cx - (cx - g.x) * k / g.k; g.y = cy - (cy - g.y) * k / g.k; g.k = k; qeGraphMove(); }
function qeGraphFit(){ const g = qeGraph, v = document.getElementById('qgView').getBoundingClientRect(); g.k = Math.min(1, Math.max(.08, Math.min((v.width - 40) / (g.W - 80), (v.height - 40) / (g.H - 80)))); g.x = 20; g.y = 20; qeGraphMove(); }
// Punto di partenza: la prima quest del gruppo più grande, a sinistra e a metà altezza.
function qeGraphHome(){ const g = qeGraph, v = document.getElementById('qgView'); if(!v || !g.pos || !g.pos.size) return; const first = [...g.pos.values()].sort((a, b) => a.x - b.x || a.y - b.y)[0]; g.k = .8; g.x = 24 - first.x * g.k; g.y = Math.min(24, v.clientHeight / 2 - (first.y + QE_CARD_H / 2) * g.k); qeGraphMove(); }
function qeGraphCenter(id){ const g = qeGraph, p = g.pos && g.pos.get(id), v = document.getElementById('qgView'); if(!p || !v) return; const r = v.getBoundingClientRect(); g.k = Math.max(g.k, .7); g.x = r.width * .4 - (p.x + QE_CARD_W / 2) * g.k; g.y = r.height / 2 - (p.y + QE_CARD_H / 2) * g.k; qeGraphMove(); }
async function qeConnect(from, to){
  if(from === to) return;
  if(QE_X.links.some(l => l.from === from && l.to === to && l.prefix === 'QE' && !l.neg)){ showToast('Le due quest sono già collegate'); return; }
  if(qeWouldLoop(QE_X.links, from, to)){ showToast('Collegamento non possibile: ' + to + ' viene già prima di ' + from + ', si creerebbe un anello'); return; }
  const q = QE_X.quest.get(to), old = qeTokens(q.preRequisite).filter(t => t !== 'EV_QE_sbav');
  if(await qeSave('quests', to, { preRequisite: [...old, 'EV_QE_' + from].join(' ') })) showToast(to + ' ora si sblocca alla fine di ' + from);
}
async function qeRemoveCond(id, field, raw){ const q = QE_X.quest.get(id); await qeSave('quests', id, { [field]: qeTokens(q[field]).filter(t => t !== raw).join(' ') || null }); }

/* ============================== QUEST: PASSI E CONTROLLI ============================== */
function qeTasks(s){ return s.tasks.map(t => '<div class="qe-task">' + t.events.map(e => qeEventChip(e.ev, e.arg ? '<em>' + escapeHtml(e.arg) + '</em>' : '')).join('') + (t.text && t.text !== s.title ? '<span>' + escapeHtml(t.text) + '</span>' : '') + '</div>').join('')
  + [['fail','Fallisce con'],['wait','Attende'],['timerEnd','A fine timer']].map(([k, l]) => s[k].length ? '<div class="qe-task"><span>' + l + '</span>' + s[k].map(e => qeEventChip(e.ev)).join('') + '</div>' : '').join(''); }
function qeUnknown(s){ return s.unknown.length ? '<span class="qe-warn" title="Gruppo di nemici con una tattica generica: la specie non è stata trovata">' + s.unknown.reduce((n, u) => n + (u.qty || 0), 0) + ' non identificati</span>' : ''; }
function renderQuestSteps(){
  const root = document.getElementById('panel-queststeps'); if(!QE_REF) return;
  const ok = new Set(questFilteredList0().map(q => q.id)), t = qeStepUi.search.trim().toLowerCase();
  let rows = QE_STEPS.filter(s => ok.has(s.questId)); if(qeStepUi.onlyEnemies) rows = rows.filter(s => s.enemies.length || s.unknown.length); if(qeStepUi.onlyUnknown) rows = rows.filter(s => s.unknown.length);
  if(t) rows = rows.filter(s => JSON.stringify([s.id, s.title, s.description, s.onActivate, s.onComplete, s.tasks, s.enemies]).toLowerCase().includes(t));
  rows.sort((a, b) => qeByQuest(a.questId, b.questId) || a.ord - b.ord);
  const chap = ['Tutti', ...CHAPTER_ORDER.filter(c => QUESTS.some(q => q.chapter === c))]; let last = '';
  qeKeepFocus(root, '<div class="stats">' + qeStat([['Passi', qeNum(QE_STEPS.length), true], ['Con nemici', QE_STEPS.filter(s => s.enemies.length).length], ['Con nemici non identificati', QE_STEPS.filter(s => s.unknown.length).length], ['Mostrati', rows.length]]) + '</div><div class="toolbar">' + qeSearch('qeStepSearch', 'Cerca passo, evento, azione o nemico&hellip;', qeStepUi.search)
    + '<div class="chips">' + chap.map(c => '<button class="chip ' + (questUi.chapterFilter === c ? 'active' : '') + '" data-chapter="' + c + '">' + escapeHtml(c === 'Tutti' ? 'Tutti i capitoli' : CHAPTER_LABEL[c]) + '</button>').join('') + '</div><button class="chip ' + (qeStepUi.onlyEnemies ? 'active' : '') + '" data-sf="onlyEnemies">Solo con nemici</button><button class="chip ' + (qeStepUi.onlyUnknown ? 'active' : '') + '" data-sf="onlyUnknown">Solo con nemici non identificati</button></div>'
    + '<div class="table-shell"><div class="table-scroll"><table class="qe-table qe-top"><thead><tr><th>Passo</th><th>Titolo</th><th>Compiti ed eventi attesi</th><th>Azioni all\'inizio</th><th>Azioni alla fine</th><th>Nemici</th><th>Difficoltà</th></tr></thead><tbody>'
    + (rows.map(s => { const d = QE_X.diff.get(s.id), q = QE_X.quest.get(s.questId), head = s.questId !== last ? '<tr class="qe-group" data-row="' + escapeHtml(s.questId) + '"><td colspan="7">' + qeIdChips(s.questId, true) + ' <strong>' + escapeHtml(q ? q.title : '') + '</strong></td></tr>' : ''; last = s.questId;
      return head + '<tr data-row="' + escapeHtml(s.questId) + '"><td class="mono qe-small nowrap">' + escapeHtml(s.id) + '</td><td>' + escapeHtml(s.title || '—') + (qeChanged('quest-steps', s) ? ' <span class="dot-edit" style="display:inline-block"></span>' : '') + '</td><td>' + (qeTasks(s) || '<span class="qe-dim">—</span>') + '</td><td><div class="qe-chips">' + s.onActivate.map(qeActionChip).join('') + '</div></td><td><div class="qe-chips">' + s.onComplete.map(qeActionChip).join('') + '</div></td><td><div class="qe-chips">' + s.enemies.map(qeEnemyChip).join('') + qeUnknown(s) + '</div></td><td>' + (d ? qeDiffBadge(d.score, d.partial) : qeDiffBadge(0, s.unknown.length > 0)) + '</td></tr>'; }).join('') || '<tr class="empty-row"><td colspan="7">Nessun passo corrisponde ai filtri.</td></tr>') + '</tbody></table></div></div>');
}
// Per i passi vale solo il filtro del capitolo (gli altri filtri dell'elenco non si vedono in questa pagina).
function questFilteredList0(){ return QUESTS.filter(q => questUi.chapterFilter === 'Tutti' || q.chapter === questUi.chapterFilter); }
function qeLiveChecks(){
  const out = [], x = QE_X, row = (q, detail, id) => ({ quest: q, id: id || q, detail });
  out.push(['Quest con due righe diverse nel foglio', 'Apri la quest e scegli quale riga vale. Finché non decidi, l\'app mostra la prima.', QUESTS.filter(q => q.variants.length && !q.variantDecided).map(q => row(q.id, q.variants.map(v => qeGiver(v.giver).name + ' con ' + v.preRequisite).join(' oppure ')))]);
  out.push(['Sblocco ancora da definire', 'La condizione è il segnaposto EV_QE_sbav, che non corrisponde a nessuna quest.', QUESTS.filter(q => qeConds(q).some(t => /_sbav$/.test(t))).map(q => row(q.id, q.title))]);
  out.push(['Condizioni disattivate', 'La condizione contiene "none": non viene ascoltata.', QUESTS.filter(q => qeConds(q).some(t => qeParseEvent(t).disabled)).map(q => row(q.id, qeConds(q).filter(t => qeParseEvent(t).disabled).join(', ')))]);
  const lost = QUESTS.map(q => row(q.id, qeConds(q).filter(t => { const e = qeParseEvent(t); return !e.disabled && e.id !== 'sbav' && ['QE','QS','TC','TST','QF'].includes(e.prefix) && !qeEventQuest(e, x.ids, x.stepQuest); }).join(', '))).filter(r => r.detail);
  out.push(['Condizioni che indicano quest o passi inesistenti', 'L\'evento si riferisce a un ID che non è nell\'elenco.', lost]);
  const loops = QUESTS.filter(q => x.links.some(l => l.from === q.id && qeWouldLoop(x.links.filter(k => k !== l), l.from, l.to) && l.to !== q.id)).map(q => row(q.id, x.links.filter(l => l.to === q.id).map(l => 'aspetta ' + l.from).join(', ')));
  out.push(['Quest che si aspettano a vicenda', 'Il collegamento forma un anello. Può essere voluto, se una parte durante l\'altra.', loops]);
  out.push(['Quest con testo provvisorio', 'Il titolo o la descrizione sono segnaposto.', QUESTS.filter(q => q.isPlaceholder).map(q => row(q.id, q.title))]);
  out.push(['Eventi scritti in modo diverso dagli altri', 'Manca "EV_" oppure il tipo di evento: potrebbero non essere riconosciuti.', qeEvents().filter(e => !e.prefix && !/^FAIL$/.test(e.raw)).map(e => row(e.uses[0].quest, e.raw, e.uses[0].step))]);
  out.push(['Passi con nemici non identificati', 'Il gruppo usa una tattica generica, quindi la difficoltà è parziale.', QE_STEPS.filter(s => s.unknown.length).map(s => row(s.questId, s.unknown.map(u => qeNum(u.qty) + '× ' + (u.name || 'senza nome')).join(', '), s.id))]);
  const real = q => Object.keys(QE_REF.givers || {}).filter(g => QE_REF.givers[g].quests.includes(q.id));
  out.push(['Giver diverso da quello nei livelli di Unreal', 'Confronto con i giver piazzati nei cinque livelli, letti il ' + String(QE_REF.giversReadAt || '').split('-').reverse().join('/') + '.', QUESTS.filter(q => real(q).join() !== q.giver).map(q => row(q.id, 'app: ' + q.giver + ', Unreal: ' + (real(q).join(' e ') || 'nessuno')))]);
  const sc = QE_REF.tierScaling; // stesso archetipo, valori diversi
  out.push(['Nemici con valori diversi dal loro archetipo', 'Nella scheda Nemici i danni al secondo non corrispondono a quelli calcolati dall\'archetipo.', ENEMIES.map(e => { const a = x.arch.get(e.ruleId); if(!a) return null; const v = a.PrimaryAttackRate * (a.MinDamageRange + a.MaxDamageRange) / 2 * a.Accuracy * (1 + sc.damage * (e.tier || 0)); return Math.abs(v - e.dps) > Math.max(2, v * .02) ? { enemy: e.id, id: e.id, detail: 'Nemici: ' + qeNum(e.dps) + ', archetipo ' + a.id + ': ' + qeNum(v) } : null; }).filter(Boolean)]);
  return out;
}
function renderQuestChecks(){
  const root = document.getElementById('panel-questcheck'); if(!QE_REF) return;
  const open = new Set([...root.querySelectorAll('details[open]')].map(d => d.dataset.k)), live = qeLiveChecks(), snap = Object.entries(QE_CHECKS).map(([k, [t, d]]) => [t, d, QE_REF.checks[k] || []]);
  const block = ([t, d, rows]) => '<details class="qe-check' + (rows.length ? '' : ' ok') + '" data-k="' + escapeHtml(t) + '"' + (open.has(t) ? ' open' : '') + '><summary><strong>' + escapeHtml(t) + '</strong><span class="cnt">' + (rows.length || 'tutto a posto') + '</span><span class="qe-dim">' + escapeHtml(d) + '</span></summary>' + (rows.length ? '<div class="qe-rows">' + rows.map(r => '<div' + (r.quest && QE_X.quest.has(r.quest) ? ' data-quest="' + escapeHtml(r.quest) + '"' : r.enemy ? ' data-enemy="' + escapeHtml(r.enemy) + '"' : '') + '><span class="mono">' + escapeHtml(r.id) + '</span><span>' + escapeHtml(r.detail || '') + '</span></div>').join('') + '</div>' : '') + '</details>';
  root.innerHTML = '<div class="stats">' + qeStat([['Da sistemare adesso', live.reduce((n, c) => n + c[2].length, 0), true], ['Dal confronto con Unreal', snap.reduce((n, c) => n + c[2].length, 0)]]) + '</div><h3 class="qe-h">Sui dati attuali</h3><div class="qe-note">Questi controlli si aggiornano a ogni modifica.</div>' + live.map(block).join('')
    + '<h3 class="qe-h">Dal confronto con il progetto Unreal</h3><div class="qe-note">Fotografia del ' + escapeHtml(QE_REF.checkedAt.split('-').reverse().join('/')) + ', presa dall\'analisi di HS Data Editor: non si aggiorna da sola.</div>' + snap.map(block).join('');
}

/* ============================== QUEST: GRAFICI ============================== */
function renderQuestChapterChart(){
  const rows = questFilteredList();
  const svg = document.getElementById('questChapterChart');
  const legend = document.getElementById('questLabelLegend');
  if(!rows.length){ svg.style.display = 'none'; legend.innerHTML = ''; return; }
  svg.style.display = '';

  const labelKeys = ['MANDATORY','SECONDARY','Non specificato'];
  const labelColors = { MANDATORY:'var(--qe-yellow)', SECONDARY:'var(--text-dim)', 'Non specificato':'var(--text-faint)' };
  legend.innerHTML = labelKeys.map(l => `<div class="lg-item"><span class="lg-sw" style="background:${labelColors[l]}"></span>${escapeHtml(qeLabelName(l))}</div>`).join('');

  const chapters = CHAPTER_ORDER.filter(c => rows.some(q => q.chapter === c));
  const counts = chapters.map(c => {
    const qs = rows.filter(q => q.chapter === c);
    return { chapter:c, MANDATORY: qs.filter(q=>q.label==='MANDATORY').length, SECONDARY: qs.filter(q=>q.label==='SECONDARY').length, 'Non specificato': qs.filter(q=>!q.label).length };
  });
  const dataMax = Math.max(...counts.map(c => labelKeys.reduce((s,k)=>s+c[k],0)), 1);
  const chartMax = dataMax;
  const barW = 32, gap = 16, plotH = 190, axisW = 40, topPad = 26, labelPad = 34;
  const width = axisW + counts.length * (barW + gap) + gap;
  const height = topPad + plotH + labelPad;
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('width', width);
  svg.setAttribute('height', height);

  const step = niceStep(chartMax);
  const ticks = [];
  for(let v = 0; v <= chartMax + 1e-9; v += step) ticks.push(v);
  if(ticks.length < 2) ticks.push(chartMax);

  let parts = [];
  ticks.forEach(t => {
    const y = topPad + plotH - (t/chartMax) * plotH;
    parts.push(`<line x1="${axisW}" y1="${y}" x2="${width}" y2="${y}" stroke="var(--border-soft)" stroke-width="1"/>`);
    parts.push(`<text x="${axisW-8}" y="${y+3}" text-anchor="end" font-size="9.5" fill="var(--text-faint)" font-family="IBM Plex Mono, monospace">${Math.round(t)}</text>`);
  });
  parts.push(`<line x1="${axisW}" y1="${topPad+plotH}" x2="${width}" y2="${topPad+plotH}" stroke="var(--border)" stroke-width="1"/>`);

  counts.forEach((c,i) => {
    const x = axisW + gap + i*(barW+gap);
    let yCursor = topPad + plotH;
    labelKeys.forEach(l => {
      const h = (c[l]/chartMax) * plotH;
      if(h > 0) parts.push(`<rect x="${x}" y="${yCursor-h}" width="${barW}" height="${h}" fill="${labelColors[l]}"/>`);
      yCursor -= h;
    });
    const cx = x + barW/2, baseY = topPad + plotH;
    parts.push(`<text x="${cx}" y="${baseY+16}" text-anchor="middle" font-size="10" fill="var(--text-dim)" font-family="IBM Plex Sans, sans-serif">${escapeHtml(CHAPTER_LABEL[c.chapter]||c.chapter)}</text>`);
  });

  svg.innerHTML = parts.join('');

  const tooltip = document.getElementById('chartTooltip');
  svg.querySelectorAll('rect').forEach((el, idx) => {
    const c = counts[Math.floor(idx/labelKeys.length)];
    const show = (x,y) => {
      const total = labelKeys.reduce((s,k)=>s+c[k],0);
      tooltip.innerHTML = `<div class="tt-val">${total} missioni</div><div class="tt-name">${escapeHtml(CHAPTER_LABEL[c.chapter]||c.chapter)}</div><div class="tt-rarity">Primarie ${c.MANDATORY} &middot; Secondarie ${c.SECONDARY}</div>`;
      tooltip.style.left = x+'px'; tooltip.style.top = (y-12)+'px'; tooltip.classList.add('show');
    };
    el.addEventListener('pointerenter', e => show(e.clientX, e.clientY));
    el.addEventListener('pointermove', e => show(e.clientX, e.clientY));
    el.addEventListener('pointerleave', () => tooltip.classList.remove('show'));
  });
}

function renderQuestCreditsChart(){
  const rows = questFilteredList().filter(q => q.credits > 0).slice().sort((a,b) => b.credits - a.credits);
  const svg = document.getElementById('questCreditsChart');
  const legend = document.getElementById('questChapterLegend');
  if(!rows.length){ svg.style.display = 'none'; legend.innerHTML = ''; return; }
  svg.style.display = '';

  const usedChapters = Array.from(new Set(rows.map(r => r.chapter)));
  legend.innerHTML = usedChapters.map(c => `<div class="lg-item"><span class="lg-sw" style="background:${CHAPTER_COLOR[c]}"></span>${escapeHtml(CHAPTER_LABEL[c]||c)}</div>`).join('');

  const chartMax = Math.max(...rows.map(r => r.credits), 1);
  const angle = rows.length > 20 ? 90 : (rows.length > 9 ? 45 : 0);
  const LABEL_SPEC = { 0: {pad:34, len:9}, 45: {pad:92, len:17}, 90: {pad:146, len:24} }[angle];
  const barW = 14, gap = 7, plotH = 190, axisW = 56, topPad = 26;
  const width = axisW + rows.length * (barW + gap) + gap;
  const height = topPad + plotH + LABEL_SPEC.pad;
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('width', width);
  svg.setAttribute('height', height);

  const step = niceStep(chartMax);
  const ticks = [];
  for(let v = 0; v <= chartMax + 1e-9; v += step) ticks.push(v);
  if(ticks.length < 2) ticks.push(chartMax);

  let parts = [];
  ticks.forEach(t => {
    const y = topPad + plotH - (t/chartMax) * plotH;
    parts.push(`<line x1="${axisW}" y1="${y}" x2="${width}" y2="${y}" stroke="var(--border-soft)" stroke-width="1"/>`);
    parts.push(`<text x="${axisW-8}" y="${y+3}" text-anchor="end" font-size="9.5" fill="var(--text-faint)" font-family="IBM Plex Mono, monospace">${Math.round(t).toLocaleString('it-IT')}</text>`);
  });
  parts.push(`<line x1="${axisW}" y1="${topPad+plotH}" x2="${width}" y2="${topPad+plotH}" stroke="var(--border)" stroke-width="1"/>`);

  rows.forEach((r,i) => {
    const h = (r.credits/chartMax) * plotH;
    const x = axisW + gap + i*(barW+gap);
    const y = topPad + plotH - h;
    const color = CHAPTER_COLOR[r.chapter] || 'var(--text-faint)';
    const path = roundedTopBarPath(x, y, barW, h, 3);
    parts.push(`<path class="chart-bar quest-bar" data-idx="${i}" d="${path}" fill="${color}"></path>`);
    const cx = x + barW/2, baseY = topPad + plotH;
    const nameLabel = escapeHtml(truncate(r.title, LABEL_SPEC.len));
    if(angle === 0){
      parts.push(`<text x="${cx}" y="${baseY+13}" text-anchor="middle" font-size="9" fill="var(--text-faint)" font-family="IBM Plex Sans, sans-serif">${nameLabel}</text>`);
    } else {
      parts.push(`<text x="${cx}" y="${baseY+9}" text-anchor="end" font-size="9" fill="var(--text-faint)" font-family="IBM Plex Sans, sans-serif" transform="rotate(-${angle} ${cx} ${baseY+9})">${nameLabel}</text>`);
    }
  });

  svg.innerHTML = parts.join('');

  const tooltip = document.getElementById('chartTooltip');
  svg.querySelectorAll('.quest-bar').forEach(el => {
    const r = rows[Number(el.dataset.idx)];
    const show = (x,y) => {
      tooltip.innerHTML = `<div class="tt-val">${r.credits.toLocaleString('it-IT')} crediti</div><div class="tt-name">${escapeHtml(r.title)}</div><div class="tt-rarity">${escapeHtml(CHAPTER_LABEL[r.chapter]||r.chapter)} &middot; ${escapeHtml(r.id)}</div>`;
      tooltip.style.left = x+'px'; tooltip.style.top = (y-12)+'px'; tooltip.classList.add('show');
    };
    el.addEventListener('pointerenter', e => show(e.clientX, e.clientY));
    el.addEventListener('pointermove', e => show(e.clientX, e.clientY));
    el.addEventListener('pointerleave', () => tooltip.classList.remove('show'));
  });
}


/* ============================== PANNELLO LATERALE (quest e nemico) ============================== */
function qeOpenDrawer(kind, id){ qeOpen = { kind, id }; qeRenderDrawer(true); }
function qeCloseDrawer(){ qeOpen = null; const d = document.getElementById('qeDrawer'); if(d) d.classList.remove('show'); }
function qeField(label, name, val, type){
  const n = 'data-f="' + name + '"';
  return '<div class="field"><label>' + label + '</label>' + (type === 'area' ? '<textarea ' + n + '>' + escapeHtml(val || '') + '</textarea>' : type === 'num' ? '<input type="number" min="0" step="any" ' + n + ' value="' + escapeHtml(val === null || val === undefined ? '' : val) + '">' : '<input type="text" ' + n + ' value="' + escapeHtml(val || '') + '">') + '</div>';
}
function qeCondEditor(q, field, label){
  const t = qeTokens(q[field]);
  return '<div><div class="drawer-section-title">' + label + '</div><div class="qe-chips" style="margin-top:10px">' + (t.map(x => qeEventChip(x, '<button class="qc-x" data-cond-del="' + escapeHtml(x) + '" data-field="' + field + '" title="Rimuovi questa condizione">&times;</button>')).join('') || '<span class="qe-dim">Nessuna condizione</span>') + '</div></div>';
}
function qeCondValueInput(prefix){
  if(['QE','QS'].includes(prefix)) return '<select id="qeCondVal">' + qeOpts([['','Scegli la quest'], ...QUESTS.map(q => [q.id, q.id + ' · ' + q.title])], '') + '</select>';
  const known = ['TC','TST','QF'].includes(prefix) ? QE_STEPS.map(s => s.id) : [...new Set(qeEvents().filter(e => e.prefix === prefix).map(e => e.id))];
  return '<input id="qeCondVal" type="text" list="qeCondKnown" placeholder="Scrivi o scegli"><datalist id="qeCondKnown">' + known.map(k => '<option value="' + escapeHtml(k) + '">').join('') + '</datalist>';
}
function qeQuestDrawer(q){
  const i = QE_X.info.get(q.id), dirty = qeChanged('quests', q), prefixes = (typeof EVENT_TYPES !== 'undefined' ? EVENT_TYPES : []).filter(t => t.prefix);
  const variant = q.variants.length && !q.variantDecided ? '<div class="callout warn" style="margin-top:0"><strong>Il foglio ha due righe per questa quest.</strong> Scegli quale vale:<div class="qe-variants">' + q.variants.map((v, n) => '<button class="btn small" data-variant="' + n + '"><span>' + escapeHtml(qeGiver(v.giver).name) + '</span>' + qeTokens(v.preRequisite).map(t => qeEventChip(t)).join('') + '</button>').join('') + '</div>' + (QE_REF.unrealUnlock && QE_REF.unrealUnlock[q.id] ? '<div style="margin-top:9px">In Unreal la assegnano entrambi i giver e si sblocca con ' + qeEventChip(QE_REF.unrealUnlock[q.id]) + '</div>' : '') + '</div>' : '';
  return ['<div class="idline">' + qeIdChips(q.id, true) + '</div><h2>' + escapeHtml(q.title || '(senza titolo)') + '</h2>', variant
    + qeField('Titolo', 'title', q.title) + qeField('Descrizione', 'description', q.description, 'area')
    + '<div class="field-grid"><div class="field"><label>Giver</label><select data-f="giver">' + qeGiverOpts(q.giver) + '</select><div class="hint">' + escapeHtml(qeGiverHint(q.giver)) + '</div></div><div class="field"><label>Tipo</label><select data-f="label">' + (q.label ? '' : '<option value="" selected disabled>Non specificato</option>') + qeOpts([['MANDATORY','Primaria'],['SECONDARY','Secondaria']], q.label) + '</select></div>' + qeField('Luogo mostrato', 'motto', q.motto) + qeField('Area', 'area', q.area) + qeField('Livello', 'level', q.level, 'num') + qeField('Crediti', 'credits', q.credits, 'num') + '</div>'
    + '<div class="qe-checks">' + [['repeatable','Ripetibile'],['autoAccept','Accettata da sola'],['autoTrack','Seguita da sola']].map(([k, l]) => '<label><input type="checkbox" data-f="' + k + '"' + (q[k] ? ' checked' : '') + '> ' + l + '</label>').join('') + '</div>'
    + qeCondEditor(q, 'preRequisite', 'Si sblocca con') + (q.lockConditions ? qeCondEditor(q, 'lockConditions', 'Condizioni di blocco') : '')
    + '<div class="qe-addcond"><select id="qeCondType" title="Tipo di evento">' + qeOpts(prefixes.map(t => [t.prefix, (t.name || t.prefix) + ' (' + t.prefix + ')']), 'QE') + '</select><span id="qeCondValBox">' + qeCondValueInput('QE') + '</span><button class="btn small" data-cond-add>Aggiungi</button></div>'
    + '<div><div class="drawer-section-title">Sblocca</div><div class="qe-chips" style="margin-top:10px">' + (i.unlocks.map(u => qeIdChips(u)).join('') || '<span class="qe-dim">Nessuna quest</span>') + '</div></div>'
    + (q.blueprintRewards.length || q.reputationRewards.length ? '<div><div class="drawer-section-title">Altre ricompense</div><div class="qe-small" style="margin-top:10px">' + escapeHtml([...q.blueprintRewards, ...q.reputationRewards.map(r => 'Reputazione ' + r.faction + ' ' + (r.delta > 0 ? '+' : '') + r.delta)].join(', ')) + '</div></div>' : '')
    + '<div><div class="drawer-section-title">Passi (' + i.steps.length + ')</div>' + i.steps.map(s => { const d = QE_X.diff.get(s.id); return '<details class="qe-step" data-step="' + escapeHtml(s.id) + '"><summary><span class="mono qe-small">' + escapeHtml(s.id.replace(q.id + '_', '')) + '</span><span>' + escapeHtml(s.title || '(senza titolo)') + '</span>' + (d ? qeDiffBadge(d.score, d.partial) : '') + '</summary><div class="qe-stepbody">'
      + '<div class="field"><label>Titolo del passo</label><input type="text" data-sfield="title" value="' + escapeHtml(s.title) + '"></div><div class="field"><label>Descrizione del passo</label><textarea data-sfield="description" style="min-height:52px">' + escapeHtml(s.description) + '</textarea></div>'
      + (qeTasks(s) ? '<div><div class="qe-dim">Compiti ed eventi attesi</div>' + qeTasks(s) + '</div>' : '') + (s.onActivate.length ? '<div><div class="qe-dim">All\'inizio</div><div class="qe-chips">' + s.onActivate.map(qeActionChip).join('') + '</div></div>' : '') + (s.onComplete.length ? '<div><div class="qe-dim">Alla fine</div><div class="qe-chips">' + s.onComplete.map(qeActionChip).join('') + '</div></div>' : '')
      + (s.enemies.length || s.unknown.length ? '<div><div class="qe-dim">Nemici</div><div class="qe-chips">' + s.enemies.map(qeEnemyChip).join('') + qeUnknown(s) + '</div>' + (s.enemies.length ? '<button class="btn small ghost" data-calc="' + escapeHtml(s.id) + '" style="margin-top:8px">Prova nel calcolatore</button>' : '') + '</div>' : '') + '</div></details>'; }).join('') + '</div>',
    '<button class="btn small ghost" data-graph="' + escapeHtml(q.id) + '">Mostra nel grafo</button><button class="btn small danger" data-rev="quests"' + (dirty ? '' : ' disabled') + '>Ripristina i valori originali</button>'];
}
function qeEnemyDrawer(e){
  const a = QE_X.arch.get(e.ruleId), use = QE_X.enemyUse.get(e.id) || [], w = QE_REF.weapons.find(x => x.enemy === e.id), o = QE_REF.openWorld[e.id], by = new Map();
  use.forEach(u => { if(!by.has(u.step.questId)) by.set(u.step.questId, []); by.get(u.step.questId).push(u); });
  const ro = items => '<div class="readonly-grid" style="margin-top:10px">' + items.map(([k, v]) => '<div class="ro-item"><div class="k">' + k + '</div><div class="v">' + escapeHtml(v) + '</div></div>').join('') + '</div>';
  return ['<div class="idline">' + escapeHtml(e.ruleId) + ' · tier ' + e.tier + '</div><h2>' + escapeHtml(e.id) + '</h2>',
    ro([['Integrità', qeNum(e.integrity)], ['Scudo', qeNum(e.shield)], ['Danni al secondo', qeNum(e.dps)], ['Precisione', Math.round(e.accuracy * 100) + '%']])
    + '<div><div class="drawer-section-title">Nelle quest (' + by.size + ')</div>' + ([...by].map(([q, l]) => '<div class="qe-use">' + qeIdChips(q) + '<span>' + escapeHtml((QE_X.quest.get(q) || {}).title || '') + '<br><span class="qe-dim">' + l.map(u => u.qty + ' nel passo ' + escapeHtml(u.step.id.replace(q + '_', '')) + ' (T' + (u.tier || 0) + ')').join(', ') + '</span></span></div>').join('') || '<div class="qe-dim" style="margin-top:10px">Non compare in nessun passo analizzato.</div>') + '</div>'
    + '<div><div class="drawer-section-title">Nel mondo aperto</div><div class="qe-small" style="margin-top:10px">' + (o ? qeNum(o.qty) + ' in ' + o.groups + ' gruppi, su ' + o.levels.length + ' livelli<div class="qe-dim">' + escapeHtml(o.levels.join(', ')) + '</div>' : '<span class="qe-dim">Nessuna presenza trovata.</span>') + '</div></div>'
    + (w ? '<div><div class="drawer-section-title">Armi</div>' + ro([['Primaria', w.primary || '—'], ['Proiettile', w.primaryProjectile || '—'], ['Secondaria', w.secondary || '—'], ['Proiettile', w.secondaryProjectile || '—']]) + '</div>' : '')
    + (e.abilities.length ? '<div><div class="drawer-section-title">Abilità</div><div class="qe-small" style="margin-top:10px">' + escapeHtml(e.abilities.map(x => x.name).join(', ')) + '</div></div>' : ''),
    a ? '<button class="btn small ghost" data-arch="' + escapeHtml(a.id) + '">Vedi l\'archetipo</button>' : ''];
}
function qeRenderDrawer(fresh){
  if(!qeOpen || !QE_X) return;
  let d = document.getElementById('qeDrawer');
  if(!d){ d = document.createElement('aside'); d.id = 'qeDrawer'; d.className = 'drawer qe-drawer'; document.body.appendChild(d); qeWireDrawer(d); }
  const item = qeOpen.kind === 'quest' ? QE_X.quest.get(qeOpen.id) : QE_X.enemy.get(qeOpen.id); if(!item){ qeCloseDrawer(); return; }
  const [head, body, foot] = qeOpen.kind === 'quest' ? qeQuestDrawer(item) : qeEnemyDrawer(item), old = d.querySelector('.drawer-body'), top = !fresh && old ? old.scrollTop : 0, open = fresh ? [] : [...d.querySelectorAll('details[open]')].map(x => x.dataset.step);
  d.innerHTML = '<div class="drawer-head"><div>' + head + '</div><button class="drawer-close" data-close title="Chiudi">&times;</button></div><div class="drawer-body">' + body + '</div>' + (foot ? '<div class="drawer-foot">' + foot + '</div>' : '');
  d.querySelectorAll('details[data-step]').forEach(x => { if(open.includes(x.dataset.step)) x.open = true; });
  d.querySelector('.drawer-body').scrollTop = top; void d.offsetWidth; d.classList.add('show');
}
function qeWireDrawer(d){
  d.addEventListener('change', e => {
    const t = e.target, id = qeOpen && qeOpen.id;
    if(t.id === 'qeCondType'){ document.getElementById('qeCondValBox').innerHTML = qeCondValueInput(t.value); return; }
    if(t.dataset.sfield){ qeSave('quest-steps', t.closest('[data-step]').dataset.step, { [t.dataset.sfield]: t.value.trim() }); return; }
    if(!t.dataset.f) return;
    const v = t.type === 'checkbox' ? t.checked : t.type === 'number' ? Number(t.value || 0) : t.value.trim();
    qeSave('quests', id, { [t.dataset.f]: t.dataset.f === 'area' ? v || null : v });
  });
  d.addEventListener('click', async e => {
    const t = e.target.closest('button,[data-quest],[data-enemy]'); if(!t) return; const id = qeOpen && qeOpen.id;
    if(t.hasAttribute('data-close')) qeCloseDrawer();
    else if(t.dataset.condDel) qeRemoveCond(id, t.dataset.field, t.dataset.condDel);
    else if(t.hasAttribute('data-cond-add')){
      const p = document.getElementById('qeCondType').value, v = document.getElementById('qeCondVal').value.trim(), q = QE_X.quest.get(id);
      if(!/^[A-Za-z0-9_.-]+$/.test(v)){ showToast('Indica a cosa si riferisce l\'evento (lettere, numeri, - _ .)'); return; }
      if(p === 'QE' && !/-NO$/.test(v)){ qeConnect(v, id); return; }
      const raw = 'EV_' + p + '_' + v, from = qeEventQuest(qeParseEvent(raw), QE_X.ids, QE_X.stepQuest), have = qeTokens(q.preRequisite).filter(x => x !== 'EV_QE_sbav');
      if(from === id){ showToast('Una quest non può aspettare sé stessa'); return; } if(have.includes(raw)){ showToast('Condizione già presente'); return; }
      qeSave('quests', id, { preRequisite: [...have, raw].join(' ') });
    }
    else if(t.dataset.variant){ const v = QE_X.quest.get(id).variants[Number(t.dataset.variant)]; if(await qeSave('quests', id, { giver: v.giver, preRequisite: v.preRequisite, variantDecided: true })) showToast('Riga scelta per ' + id); }
    else if(t.dataset.rev) qeRevert(t.dataset.rev, id);
    else if(t.dataset.graph){ activeSection = 'questgraph'; questUi.search = ''; ['chapterFilter','labelFilter','areaFilter','giver'].forEach(k => questUi[k] = 'Tutti'); questUi.showPlaceholders = true; qeGraph.alone = !QE_X.links.some(l => l.from === id || l.to === id); qeGraph.sel = id; qeGraph.ready = true; renderAll(); qeGraphCenter(id); }
    else if(t.dataset.calc){ qeCalcLoad(t.dataset.calc); qeCloseDrawer(); activeSection = 'enemycalc'; renderAll(); }
    else if(t.dataset.arch){ qeArchUi.search = t.dataset.arch; qeCloseDrawer(); activeSection = 'enemyarch'; renderAll(); }
    else if(t.dataset.quest) qeOpenDrawer('quest', t.dataset.quest);
    else if(t.dataset.enemy) qeOpenDrawer('enemy', t.dataset.enemy);
  });
}

/* ============================== ENEMIES: ARCHETIPI, ARMI, CALCOLATORE ============================== */
function qeEnemyPresence(id){ if(!QE_X) return '—'; const n = new Set((QE_X.enemyUse.get(id) || []).map(u => u.step.questId)).size, o = QE_REF.openWorld[id]; return [n ? n + ' quest' : '', o ? o.groups + ' gruppi' : ''].filter(Boolean).join(' · ') || '—'; }
function renderEnemyArch(){
  const root = document.getElementById('panel-enemyarch'); if(!QE_REF) return;
  const t = qeArchUi.search.trim().toLowerCase(), users = a => ENEMIES.filter(e => e.ruleId === a.id), rows = QE_ARCH.filter(a => !t || a.id.toLowerCase().includes(t) || users(a).some(e => e.id.toLowerCase().includes(t))).sort((a, b) => a.id.localeCompare(b.id));
  const cols = QE_ARCH_GROUPS.flatMap(([, c], n) => c.map(([k, l], i) => ({ k, l, first: i === 0 })));
  qeKeepFocus(root, '<div class="stats">' + qeStat([['Archetipi', QE_ARCH.length, true], ['Usati da nemici', QE_ARCH.filter(a => users(a).length).length], ['Modificati', QE_ARCH.filter(a => qeChanged('archetypes', a)).length]]) + '</div><div class="toolbar">' + qeSearch('qeArchSearch', 'Cerca archetipo o nemico&hellip;', qeArchUi.search) + '<span class="qe-dim">Un archetipo dà i valori a tutti i nemici che lo usano. I valori base si modificano nemico per nemico nella pagina Nemici; gli altri si cambiano qui cliccando la cella.</span></div>'
    + '<div class="table-shell"><div class="table-scroll"><table class="qe-table"><thead><tr class="qe-over"><th></th><th></th>' + QE_ARCH_GROUPS.map(([g, c]) => '<th colspan="' + c.length + '" class="qe-first">' + g + '</th>').join('') + '</tr><tr><th>Archetipo</th><th>Nemici</th>' + cols.map(c => '<th class="' + (c.first ? 'qe-first' : '') + '">' + c.l + '</th>').join('') + '</tr></thead><tbody>'
    + (rows.map(a => { const u = users(a); return '<tr data-arch-row="' + escapeHtml(a.id) + '"><td class="nowrap"><strong>' + escapeHtml(a.id) + '</strong>' + (qeChanged('archetypes', a) ? ' <button class="btn ghost small" data-arch-rev="' + escapeHtml(a.id) + '" style="padding:2px 6px;font-size:10px" title="Ripristina i valori originali">↺</button>' : '') + '</td><td class="num-cell" title="' + escapeHtml(u.map(e => e.id).join(', ')) + '">' + (u.length || '—') + '</td>'
      + cols.map(c => '<td class="num-cell ' + (c.first ? 'qe-first ' : '') + (QE_ARCH_BASE.includes(c.k) || a[c.k] === null ? '' : 'editable-cell') + '" data-k="' + c.k + '">' + qeNum(a[c.k], 2) + '</td>').join('') + '</tr>'; }).join('') || '<tr class="empty-row"><td colspan="25">Nessun archetipo trovato.</td></tr>') + '</tbody></table></div></div>');
}
// Mette il campo di modifica SOPRA la cella: il vecchio contenuto resta sotto, invisibile, così righe e colonne non si spostano.
// Restituisce il campo; per chiudere basta rimettere il vecchio innerHTML.
function cellOverlay(td, html){
  const keep = document.createElement('span'); keep.className = 'cell-keep'; keep.append(...td.childNodes);
  td.append(keep); td.insertAdjacentHTML('beforeend', html); const i = td.lastElementChild; i.classList.add('cell-over');
  i.focus = () => HTMLElement.prototype.focus.call(i, { preventScroll: true }); // la tabella non scorre da sola
  return i;
}
// nullable: la cella vuota vale null (valore non usato)
function qeEditCell(td, value, save, nullable){
  if(td.querySelector('input')) return; const old = td.innerHTML; const i = cellOverlay(td, '<input class="cell-input" type="number" step="any" value="' + (value === null ? '' : value) + '">'); i.focus(); i.select(); let done = false;
  const end = ok => { if(done) return; done = true; const v = Number(i.value); if(ok && nullable && i.value === '' && !i.validity.badInput && value !== null) save(null); else if(ok && i.value !== '' && Number.isFinite(v) && v !== value) save(v); else td.innerHTML = old; };
  i.addEventListener('blur', () => end(true)); i.addEventListener('keydown', e => { if(e.key === 'Enter') end(true); if(e.key === 'Escape') end(false); });
}
function renderEnemyWeapons(){
  const root = document.getElementById('panel-enemyweapons'); if(!QE_REF) return;
  const t = qeWeaponUi.search.trim().toLowerCase(), hit = o => !t || JSON.stringify(o).toLowerCase().includes(t), c = v => escapeHtml(v || '—');
  qeKeepFocus(root, '<div class="toolbar">' + qeSearch('qeWeaponSearch', 'Cerca nemico, arma o proiettile&hellip;', qeWeaponUi.search) + '<span class="qe-dim">Armi e proiettili letti dal foglio Enemies. Sola lettura.</span></div><h3 class="qe-h">Armi dei nemici</h3><div class="table-shell"><div class="table-scroll"><table class="qe-table"><thead><tr><th>Nemico</th><th>Arma primaria</th><th>Proiettile</th><th>Cadenza</th><th>Arma secondaria</th><th>Proiettile</th><th>Effetto</th><th>Note audio</th></tr></thead><tbody>'
    + QE_REF.weapons.filter(hit).map(w => '<tr data-enemy="' + escapeHtml(w.enemy) + '"><td class="mono">' + c(w.enemy) + '</td><td>' + c(w.primary) + '</td><td>' + c(w.primaryProjectile) + '</td><td class="num-cell">' + c(w.fireRate) + '</td><td>' + c(w.secondary) + '</td><td>' + c(w.secondaryProjectile) + '</td><td>' + c(w.flavor) + '</td><td>' + c(w.audio) + '</td></tr>').join('') + '</tbody></table></div></div><h3 class="qe-h">Moltiplicatori dei proiettili</h3><div class="table-shell"><div class="table-scroll"><table class="qe-table"><thead><tr><th>Proiettile</th><th>Blueprint</th><th>Precisione</th><th>Danno</th><th>Cadenza</th></tr></thead><tbody>'
    + QE_REF.projectiles.filter(hit).map(p => '<tr><td><strong>' + c(p.id) + '</strong></td><td class="mono qe-small">' + c(p.blueprint) + '</td>' + ['accuracy','damage','rate'].map(k => '<td class="num-cell">&times; ' + qeNum(p[k], 2) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div></div>');
}
function qeCalcLoad(stepId){ const s = QE_X.step.get(stepId); qeCalc.step = s ? stepId : ''; if(s) qeCalc.list = s.enemies.map(e => ({ id: e.id, qty: e.qty, tier: e.tier || 0 })); }
function qeTime(s){ return !Number.isFinite(s) ? 'mai' : s < 90 ? qeNum(s, s < 10 ? 1 : 0) + ' s' : Math.floor(s / 60) + ' min ' + Math.round(s % 60) + ' s'; }
function renderEnemyCalc(){
  const root = document.getElementById('panel-enemycalc'); if(!QE_REF) return; const c = qeCalc, tiers = QE_REF.playerTiers;
  if(!c.player) c.player = tiers[0].id; const p = tiers.find(t => t.id === c.player), mult = QE_CALC_LEVELS[c.level][1], tot = qeGroupTotals(c.list, QE_X.enemy, QE_X.arch, QE_REF.tierScaling), f = qeFight(p, c.list, QE_X.enemy, QE_X.arch, QE_REF.tierScaling, mult);
  const col = f.loss < QE_FIGHT.easy ? 'var(--good)' : f.loss < QE_FIGHT.even ? 'var(--accent)' : f.loss < QE_FIGHT.lost ? 'var(--r-legendary)' : 'var(--danger)', steps = QE_STEPS.filter(s => s.enemies.length).sort((a, b) => a.id < b.id ? -1 : 1), cur = c.step && QE_X.step.get(c.step);
  root.innerHTML = '<div class="qe-calc"><div class="card"><h3>Giocatore</h3><div class="field"><label>Nave</label><select data-calc-f="player">' + qeOpts(tiers.map(t => [t.id, t.id.replace(/^Tier/, 'Tier ')]), c.player) + '</select></div><div class="field"><label>Difficoltà del gioco</label><select data-calc-f="level">' + qeOpts(QE_CALC_LEVELS.map(([l, m], n) => [n, l + ' (danni nemici × ' + qeNum(m, 1) + ')']), c.level) + '</select></div><div class="readonly-grid">' + [['Integrità', p.integrity], ['Scudo', p.shield], ['Danni al secondo', p.dps], ['Velocità', p.speed]].map(([k, v]) => '<div class="ro-item"><div class="k">' + k + '</div><div class="v">' + qeNum(v) + '</div></div>').join('') + '</div></div>'
    + '<div class="card"><h3>Nemici</h3><div class="field"><label>Parti da un passo di una quest</label><select data-calc-f="step">' + qeOpts([['','Gruppo libero'], ...steps.map(s => [s.id, s.id + ' · ' + (s.title || (QE_X.quest.get(s.questId) || {}).title || '')])], c.step) + '</select></div>' + (cur && cur.unknown.length ? '<div class="qe-warn">Questo passo ha anche nemici non identificati, non contati.</div>' : '')
    + '<div class="qe-calclist">' + c.list.map((x, n) => '<div><span class="mono">' + escapeHtml(x.id) + '</span><label>Quanti <input type="number" min="1" max="999" value="' + x.qty + '" data-ci="' + n + '" data-cf="qty"></label><label>Tier <input type="number" min="0" max="10" value="' + x.tier + '" data-ci="' + n + '" data-cf="tier"></label><button class="btn small ghost" data-cdel="' + n + '" title="Togli">&times;</button></div>').join('') + '</div><select class="selbox" data-calc-f="add"><option value="">+ Aggiungi un nemico</option>' + qeOpts(ENEMIES.map(e => [e.id, e.id]).sort((a, b) => a[0] < b[0] ? -1 : 1), '') + '</select></div>'
    + '<div class="card"><h3>Risultato</h3>' + (c.list.length ? '<div class="qe-verdict" style="--c:' + col + '">' + f.verdict + '</div>' + '<div class="qe-bar"><div><span>Vita che perdi</span><strong>' + (Number.isFinite(f.loss) ? qeNum(f.loss * 100) + '%' : 'tutta') + '</strong></div><i style="width:' + Math.min(100, Math.max(1, f.loss * 100)) + '%"></i></div><div class="readonly-grid"><div class="ro-item"><div class="k">Durata stimata</div><div class="v">' + qeTime(f.time) + '</div></div><div class="ro-item"><div class="k">Vita totale nemici</div><div class="v">' + qeNum(tot.hp) + '</div></div><div class="ro-item"><div class="k">Danni al secondo nemici</div><div class="v">' + qeNum(tot.dps * mult) + '</div></div></div>' : '<div class="qe-dim">Scegli un passo o aggiungi dei nemici.</div>')
    + '<div class="qe-note" style="margin-top:14px">Stima tarata su 12 battaglie di prova di un giocatore esperto, con nave Tier 1 a difficoltà Normale. Conta 12 secondi per raggiungere ogni nemico, più il tempo per abbatterlo, e il 2,5% dei danni nemici a segno. Facile sotto il 35% di vita persa, Equilibrato fino al 50%, Difficile fino al 100%. Le soglie del 50% e del 100% e i moltiplicatori delle altre difficoltà sono provvisori. La ricarica degli scudi non è contata.</div></div></div>';
}

/* ============================== EVENTS ============================== */
let dbeFocus = null;
function qeEventUses(prefix){ return qeEvents().filter(e => e.prefix === prefix); }
function renderDbEvents(){
  const root = document.getElementById('panel-dbevents'), known = new Set(EVENT_TYPES.map(t => t.prefix)), missing = [...new Set(qeEvents().filter(e => e.prefix && !known.has(e.prefix)).map(e => e.prefix))];
  const rows = EVENT_TYPES.map(t => { const ev = t.prefix ? qeEventUses(t.prefix) : []; return { t, n: ev.reduce((s, e) => s + e.uses.length, 0), ex: ev.filter(e => e.id !== 'sbav' && !e.disabled).sort((a, b) => b.uses.length - a.uses.length)[0] }; }).sort((a, b) => b.n - a.n || a.t.id - b.t.id);
  const inp = (t, f, w, ph, mono) => '<input type="text" class="cell-input dbe-in' + (mono ? ' mono' : '') + '" data-f="' + f + '" value="' + escapeHtml(t[f] || '') + '" placeholder="' + ph + '" style="min-width:' + w + 'px">';
  qeKeepFocus(root, '<div class="stats">' + qeStat([['Tipi di evento', EVENT_TYPES.length, true], ['Usati dalle quest', rows.filter(r => r.n).length], ['Da confermare', EVENT_TYPES.filter(t => !t.verified).length], ['Eventi diversi nelle quest', qeNum(qeEvents().length)]]) + '</div><div class="toolbar"><button class="btn primary" id="dbeAdd">+ Nuovo tipo di evento</button><span class="qe-dim">Un evento si scrive <span class="mono">EV_&lt;prefisso&gt;_&lt;riferimento&gt;</span>. Le modifiche si salvano uscendo dalla cella. I tipi da confermare sono ricavati dai testi delle quest: quando il significato è giusto, spunta la casella.</span>' + (missing.length ? '<span class="qe-warn">Prefissi usati ma non in elenco: ' + escapeHtml(missing.join(', ')) + '</span>' : '') + '</div>'
    + '<div class="table-shell"><div class="table-scroll"><table class="qe-table"><thead><tr><th>Prefisso</th><th>Nome evento</th><th>Quando scatta</th><th>Si riferisce a</th><th>Esempio</th><th>Usi</th><th>Confermato</th><th></th></tr></thead><tbody id="dbeTbody">'
    + rows.map(({ t, n, ex }) => '<tr data-id="' + t.id + '"' + (t.verified ? '' : ' class="qe-unsure"') + '><td>' + inp(t, 'prefix', 80, 'XX', true) + '</td><td>' + inp(t, 'name', 190, 'Nome da definire') + '</td><td style="min-width:320px">' + '<textarea rows="1" class="cell-input dbe-in" data-f="description" placeholder="Significato da definire">' + escapeHtml(t.description || '') + '</textarea>' + '</td><td>' + inp(t, 'target', 150, '') + '</td><td>' + (ex ? qeEventChip(ex.raw) : '<span class="qe-dim">—</span>') + '</td><td class="num-cell">' + (n ? '<button class="btn ghost small" data-uses="' + escapeHtml(t.prefix) + '" title="Vedi gli eventi">' + n + '</button>' : '—') + '</td><td style="text-align:center"><input type="checkbox" data-verified' + (t.verified ? ' checked' : '') + ' title="Significato confermato"></td><td><button class="btn ghost small" data-del title="Elimina">&#128465;</button></td></tr>').join('') + '</tbody></table></div></div>');
  if(dbeFocus){ const el = root.querySelector('tr[data-id="' + dbeFocus + '"] input[data-f="name"]'); if(el){ el.scrollIntoView({ block:'center' }); el.focus(); } dbeFocus = null; }
}
function renderDbEventsUsed(){
  const root = document.getElementById('panel-dbevents_used'), all = qeEvents(), t = qeEvUi.search.trim().toLowerCase(), prefixes = [...new Set(all.map(e => e.prefix))].sort();
  const rows = all.filter(e => (qeEvUi.prefix === 'Tutti' || e.prefix === qeEvUi.prefix) && (!t || (e.raw + ' ' + e.uses.map(u => u.quest + ' ' + (u.step || '') + ' ' + (u.text || '')).join(' ')).toLowerCase().includes(t)));
  qeKeepFocus(root, '<div class="stats">' + qeStat([['Eventi diversi', qeNum(all.length), true], ['Usi totali', qeNum(all.reduce((n, e) => n + e.uses.length, 0))], ['Che sbloccano quest', all.filter(e => e.uses.some(u => /sblocca|blocco/.test(u.how))).length], ['Mostrati', rows.length]]) + '</div><div class="toolbar">' + qeSearch('qeEvSearch', 'Cerca evento, quest o testo del compito&hellip;', qeEvUi.search) + '<select class="selbox" data-evprefix>' + qeOpts([['Tutti','Tutti i tipi'], ...prefixes.map(p => [p, p ? qeEventName(p) + (qeEventName(p) === p ? '' : ' (' + p + ')') : 'Senza EV_'])], qeEvUi.prefix) + '</select></div>'
    + '<div class="table-shell"><div class="table-scroll"><table class="qe-table qe-top"><thead><tr><th>Evento</th><th>Nome completo</th><th>Usato da</th></tr></thead><tbody>' + (rows.map(e => '<tr><td>' + qeEventChip(e.raw) + '</td><td class="mono qe-small">' + escapeHtml(e.raw) + '</td><td>' + e.uses.slice(0, 8).map(u => '<div class="qe-usedby">' + qeIdChips(u.quest) + '<span>' + escapeHtml(u.how) + (u.step ? ' ' + escapeHtml(u.step.replace(u.quest + '_', '')) : '') + (u.arg ? ' (' + escapeHtml(u.arg) + ')' : '') + (u.text ? ': ' + escapeHtml(u.text) : '') + '</span></div>').join('') + (e.uses.length > 8 ? '<div class="qe-dim">e altri ' + (e.uses.length - 8) + '</div>' : '') + '</td></tr>').join('') || '<tr class="empty-row"><td colspan="3">Nessun evento corrisponde ai filtri.</td></tr>') + '</tbody></table></div></div>');
}
function renderDbEventsActions(){
  const root = document.getElementById('panel-dbevents_actions'), map = new Map();
  for(const s of QE_STEPS) for(const [k, l] of [['onActivate','inizio'],['onComplete','fine']]) for(const raw of s[k]){ const m = String(raw).trim().match(/^([A-Z]+)_/); if(!m) continue; const e = map.get(m[1]) || { p: m[1], inizio: 0, fine: 0, ex: raw, quests: new Set() }; e[l]++; e.quests.add(s.questId); map.set(m[1], e); }
  const rows = [...map.values()].sort((a, b) => b.inizio + b.fine - a.inizio - a.fine);
  root.innerHTML = '<div class="qe-note">Un passo di una quest, quando inizia o finisce, può eseguire delle azioni. Non sono eventi da ascoltare: sono cose che la quest fa succedere.</div><div class="table-shell"><div class="table-scroll"><table class="qe-table"><thead><tr><th>Prefisso</th><th>Azione</th><th>Gruppo</th><th>Esempio</th><th>All\'inizio</th><th>Alla fine</th><th>Quest</th></tr></thead><tbody>'
    + rows.map(r => { const d = QE_ACTIONS[r.p]; return '<tr><td class="mono"><strong>' + r.p + '</strong></td><td>' + escapeHtml(d ? d[0] : 'Da definire') + '</td><td>' + escapeHtml(d ? d[1] : '—') + '</td><td>' + qeActionChip(r.ex) + '</td><td class="num-cell">' + (r.inizio || '—') + '</td><td class="num-cell">' + (r.fine || '—') + '</td><td class="num-cell">' + r.quests.size + '</td></tr>'; }).join('') + '</tbody></table></div></div>';
}

/* ============================== PAGINE E INTERAZIONI ============================== */
const QE_PAGES = { quest: () => renderQuests(), questgraph: () => { renderQuestGraph(); }, queststeps: () => renderQuestSteps(), questcheck: () => renderQuestChecks(), enemyarch: () => renderEnemyArch(), enemyweapons: () => renderEnemyWeapons(), enemycalc: () => renderEnemyCalc(), dbevents: () => renderDbEvents(), dbevents_used: () => renderDbEventsUsed(), dbevents_actions: () => renderDbEventsActions() };
const QE_WITH_DRAWER = ['quest','questgraph','queststeps','questcheck','enemies','enemyarch','enemyweapons','enemycalc','dbevents','dbevents_used','dbevents_actions'];
// Chiamata da renderAll: disegna la pagina se è una di queste. Dopo il cambio di pagina il pannello laterale resta solo dove ha senso.
function qeRenderPage(page){
  if(qeOpen && !QE_WITH_DRAWER.includes(page)) qeCloseDrawer();
  if(!QE_PAGES[page]) return false;
  if(QE_REF && QE_X && QE_X.enemy.size !== ENEMIES.length) qeIndex();
  QE_PAGES[page](); return true;
}
function qeRerender(){ if(QE_PAGES[activeSection]) QE_PAGES[activeSection](); }
function qeInit(){
  const st = document.createElement('style'); st.textContent = QE_CSS; document.head.appendChild(st);
  const panels = Object.keys(QE_PAGES).map(p => document.getElementById('panel-' + p));
  const G = qeGraph, within = el => panels.find(p => p.contains(el));
  document.addEventListener('input', e => {
    const id = e.target.id, v = e.target.value;
    if(id === 'questListSearch' || id === 'questGraphSearch') questUi.search = v; else if(id === 'qeStepSearch') qeStepUi.search = v; else if(id === 'qeArchSearch') qeArchUi.search = v; else if(id === 'qeWeaponSearch') qeWeaponUi.search = v; else if(id === 'qeEvSearch') qeEvUi.search = v; else return;
    if(id === 'questGraphSearch') G.ready = false; qeRerender();
  });
  document.addEventListener('change', async e => {
    const t = e.target; if(!within(t)) return;
    if(t.dataset.qf){ questUi[t.dataset.qf] = t.value; G.ready = false; qeRerender(); }
    else if(t.dataset.giver) qeSave('quests', t.dataset.giver, { giver: t.value });
    else if(t.hasAttribute('data-evprefix')){ qeEvUi.prefix = t.value; qeRerender(); }
    else if(t.dataset.calcF){ const f = t.dataset.calcF; if(f === 'step') qeCalcLoad(t.value); else if(f === 'add'){ if(t.value){ const en = QE_X.enemy.get(t.value); qeCalc.list.push({ id: t.value, qty: 1, tier: en ? en.tier : 0 }); qeCalc.step = ''; } } else qeCalc[f] = f === 'level' ? Number(t.value) : t.value; qeRerender(); }
    else if(t.dataset.ci){ const r = qeCalc.list[Number(t.dataset.ci)], min = t.dataset.cf === 'qty' ? 1 : 0; r[t.dataset.cf] = Math.max(min, Math.round(Number(t.value) || min)); qeCalc.step = ''; qeRerender(); }
    else if(t.classList.contains('dbe-in') || t.hasAttribute('data-verified')){
      const tr = t.closest('tr'), r = EVENT_TYPES.find(x => String(x.id) === tr.dataset.id); if(!r) return;
      const body = { name: r.name, prefix: r.prefix, ...(t.hasAttribute('data-verified') ? { verified: t.checked } : { [t.dataset.f]: t.value }) };
      try{ await apiSend('/api/event-types/' + r.id, 'PUT', body); await loadEventTypes(); if(t.hasAttribute('data-verified') || t.dataset.f === 'prefix') renderDbEvents(); }
      catch(err){ showToast('Non salvato: il prefisso può contenere solo lettere, numeri e _'); await loadEventTypes(); renderDbEvents(); }
    }
  });
  document.addEventListener('click', async e => {
    const root = within(e.target); if(!root) return; const at = s => e.target.closest(s); let t;
    if((t = at('[data-chapter]'))){ questUi.chapterFilter = t.dataset.chapter; G.ready = false; G.sel = ''; qeRerender(); }
    else if(at('[data-ph]')){ questUi.showPlaceholders = !questUi.showPlaceholders; qeRerender(); }
    else if((t = at('[data-sf]'))){ qeStepUi[t.dataset.sf] = !qeStepUi[t.dataset.sf]; qeRerender(); }
    else if((t = at('[data-sort]'))){ const k = t.dataset.sort; if(questUi.sortKey === k) questUi.sortDir *= -1; else { questUi.sortKey = k; questUi.sortDir = ['unlocks','steps','enemies','diff','level','credits','rewards'].includes(k) ? -1 : 1; } qeRerender(); }
    else if((t = at('[data-g]'))){ const a = t.dataset.g; if(a === 'in') qeGraphZoom(1.25); else if(a === 'out') qeGraphZoom(.8); else if(a === 'fit') qeGraphFit(); else if(a === 'undo') qeUndoLast(); else if(a === 'alone'){ G.alone = !G.alone; qeRerender(); } else if(a === 'noedge'){ G.edge = null; qeRerender(); } else if(a === 'unlink' && G.edge){ const l = G.edge; G.edge = null; await qeRemoveCond(l.to, l.field, l.raw); showToast('Collegamento rimosso. Ctrl+Z per annullare'); } }
    else if((t = at('[data-label]'))) qeSave('quests', t.dataset.label, { label: QE_X.quest.get(t.dataset.label).label === 'MANDATORY' ? 'SECONDARY' : 'MANDATORY' });
    else if((t = at('[data-edge]'))){ if(G.moved) return; G.edge = G.links[Number(t.dataset.edge)]; G.sel = ''; qeRerender(); }
    else if((t = at('[data-cdel]'))){ qeCalc.list.splice(Number(t.dataset.cdel), 1); qeCalc.step = ''; qeRerender(); }
    else if((t = at('[data-arch-rev]'))) qeRevert('archetypes', t.dataset.archRev);
    else if((t = at('[data-arch-row] td.editable-cell'))){ const id = t.closest('tr').dataset.archRow, k = t.dataset.k; qeEditCell(t, QE_X.arch.get(id)[k], v => qeSave('archetypes', id, { [k]: v })); }
    else if((t = at('[data-uses]'))){ qeEvUi.prefix = t.dataset.uses; qeEvUi.search = ''; activeSection = 'dbevents_used'; renderAll(); }
    else if(at('#dbeAdd')){ try{ const r = await apiSend('/api/event-types', 'POST', { name:'', prefix:'' }); await loadEventTypes(); dbeFocus = r.id; renderDbEvents(); }catch(err){ showToast('Impossibile creare la riga'); } }
    else if((t = at('[data-del]'))){ const id = t.closest('tr').dataset.id, r = EVENT_TYPES.find(x => String(x.id) === id); if((r.name || r.prefix) && !confirm('Eliminare il tipo di evento "' + (r.name || r.prefix) + '"?')) return; try{ await apiSend('/api/event-types/' + id, 'DELETE'); await loadEventTypes(); renderDbEvents(); }catch(err){ showToast('Impossibile eliminare la riga'); } }
    else if((t = at('[data-enemy]'))) qeOpenDrawer('enemy', t.dataset.enemy);
    else if((t = at('[data-quest]'))) qeOpenDrawer('quest', t.dataset.quest);
    else if((t = at('[data-card]'))){ if(G.moved || at('select,input,button')) return; G.sel = t.dataset.card; G.edge = null; qeRerender(); qeOpenDrawer('quest', G.sel); }
    else if((t = at('tr[data-row]'))) qeOpenDrawer('quest', t.dataset.row);
    else if(at('#qgView') && !G.moved && (G.sel || G.edge)){ G.sel = ''; G.edge = null; qeRerender(); }
  });
  document.addEventListener('dblclick', e => {
    const t = e.target.closest('.qg-title'); if(!t) return; const id = t.closest('[data-card]').dataset.card, q = QE_X.quest.get(id);
    t.innerHTML = '<input class="cell-input" maxlength="200">'; const i = t.firstChild; i.value = q.title; i.focus(); i.select(); let done = false;
    const end = ok => { if(done) return; done = true; if(ok && i.value.trim() && i.value.trim() !== q.title) qeSave('quests', id, { title: i.value.trim() }); else qeRerender(); };
    i.addEventListener('blur', () => end(true)); i.addEventListener('keydown', x => { if(x.key === 'Enter') end(true); if(x.key === 'Escape') end(false); });
  });
  // grafo: spostamento, zoom e creazione dei collegamenti
  const gp = document.getElementById('panel-questgraph');
  gp.addEventListener('pointerdown', e => {
    const v = e.target.closest('#qgView'); G.moved = false; if(!v || e.button || e.target.closest('select,input,button')) return;
    const port = e.target.closest('[data-port]'); G.drag = { x: e.clientX, y: e.clientY, ox: G.x, oy: G.y, port: port ? port.dataset.port : '' }; if(port) e.preventDefault();
  });
  document.addEventListener('pointermove', e => {
    const d = G.drag; if(!d) return; const dx = e.clientX - d.x, dy = e.clientY - d.y; if(Math.abs(dx) + Math.abs(dy) > 4) G.moved = true; if(!G.moved) return;
    if(d.port){ const r = document.getElementById('qgView').getBoundingClientRect(), a = G.pos.get(d.port), x = (e.clientX - r.left - G.x) / G.k, y = (e.clientY - r.top - G.y) / G.k; document.getElementById('qgGhost').setAttribute('d', 'M' + (a.x + QE_CARD_W) + ' ' + (a.y + QE_CARD_H / 2) + 'L' + x + ' ' + y); const over = e.target.closest && e.target.closest('[data-card]'); gp.querySelectorAll('.qg-card.over').forEach(c => c.classList.remove('over')); if(over && over.dataset.card !== d.port) over.classList.add('over'); }
    else { G.x = d.ox + dx; G.y = d.oy + dy; qeGraphMove(); }
  });
  document.addEventListener('pointerup', e => { const d = G.drag; G.drag = null; if(!d || !d.port) return; const g = document.getElementById('qgGhost'); if(g) g.setAttribute('d', ''); const over = document.elementFromPoint(e.clientX, e.clientY), c = over && over.closest('[data-card]'); gp.querySelectorAll('.qg-card.over').forEach(x => x.classList.remove('over')); if(G.moved && c) qeConnect(d.port, c.dataset.card); });
  gp.addEventListener('wheel', e => { const v = e.target.closest('#qgView'); if(!v) return; e.preventDefault(); const r = v.getBoundingClientRect(); qeGraphZoom(Math.exp(-e.deltaY * .0015), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  document.addEventListener('keydown', e => {
    if(e.key === 'Escape' && qeOpen && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) qeCloseDrawer();
    if((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && QE_WITH_DRAWER.includes(activeSection) && qeUndo.length && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)){ e.preventDefault(); qeUndoLast(); }
  });
}
const QE_CSS = `
:root{ --sys-limbo:#b07a4a; --sys-core:#4cc3f0; --sys-hole:#ec5a5a; --sys-tree:#4fc37d; --sys-kingdom:#ab7bea; --sys-mining:#8b939c; --qe-yellow:#ffd23f; }
html[data-theme="sheets"]{ --sys-limbo:#8a5a2b; --sys-core:#1ba3d6; --sys-hole:#d93025; --sys-tree:#188038; --sys-kingdom:#8430ce; --sys-mining:#80868b; --qe-yellow:#f2b90c; }
.badge-type.qe-primary, .qg-label.qe-primary{ background:#ffd23f !important; border-color:#c99700 !important; color:#3a2c00 !important; font-weight:700; }
.qe-giver{ line-height:1.3; white-space:nowrap; } .qe-giver small{ display:block; color:var(--text-faint); font-size:11px; } .qe-giver .local{ font-weight:700; color:var(--sys-hole); }
.qe-dim{ color:var(--text-faint); font-size:12px; } .qe-small{ font-size:12px; } .qe-note{ color:var(--text-dim); font-size:12.5px; line-height:1.5; max-width:1000px; } .nowrap{ white-space:nowrap; }
.qe-h{ margin:6px 0 -6px; font-size:14px; } .qe-sw{ width:7px; height:7px; border-radius:2px; display:inline-block; } .qe-title{ min-width:180px; font-weight:500; }
.qe-warn{ display:inline-block; font-size:11px; font-weight:600; padding:2px 7px; border-radius:6px; background:var(--temp-bg); border:1px solid var(--temp-border); color:var(--temp-text); }
.qe-chips{ display:flex; gap:5px; flex-wrap:wrap; align-items:center; }
.qc-id, .qc-ev, .qc-en{ display:inline-flex; align-items:stretch; max-width:100%; border-radius:6px; overflow:hidden; font-size:11.5px; line-height:1; border:1px solid var(--border); background:var(--surface-2); color:var(--text); vertical-align:middle; }
.qc-id b, .qc-id i, .qc-ev > b, .qc-v, .qc-ev em{ padding:4px 6px; font-style:normal; display:inline-flex; align-items:center; }
.qc-id{ border-color:color-mix(in srgb, var(--c) 55%, var(--border)); font-family:'IBM Plex Mono', monospace; } .qc-id b{ background:color-mix(in srgb, var(--c) 26%, var(--surface-2)); font-weight:600; } .qc-id i{ font-weight:600; }
.qc-ev > b{ background:var(--surface-3); color:var(--text-dim); font-weight:600; white-space:nowrap; } .qc-v{ font-family:'IBM Plex Mono', monospace; overflow-wrap:anywhere; } .qc-ev em{ color:var(--text-dim); border-left:1px solid var(--border); }
.qc-ev .qc-id{ border:0; border-radius:0; } .qc-ev.neg > b{ color:var(--danger); } .qc-ev.off{ opacity:.55; text-decoration:line-through; } .qc-ev.bad{ border-style:dashed; border-color:var(--temp-border); } .qc-ev.bad .qc-v{ color:var(--temp-text); background:var(--temp-bg); } .qc-ev.act{ border-color:var(--border-soft); }
.qc-x{ border:0; border-left:1px solid var(--border); background:transparent; color:var(--text-dim); padding:0 7px; font-size:14px; } .qc-x:hover{ background:var(--danger); color:#fff; }
.qc-en{ padding:4px 7px; border-color:color-mix(in srgb, var(--danger) 35%, var(--border)); } .qc-en small{ color:var(--text-dim); margin-left:4px; } [data-quest], [data-enemy]{ cursor:pointer; } .qc-id[data-quest]:hover, .qc-en:hover{ filter:brightness(1.12); text-decoration:underline; }
.qc-df{ --c:var(--text-faint); display:inline-block; min-width:26px; text-align:center; padding:3px 6px; border-radius:6px; font-size:12px; font-weight:700; font-family:'IBM Plex Mono', monospace; color:var(--text); border:1px solid var(--c); background:color-mix(in srgb, var(--c) 20%, var(--surface)); }
.qe-top td{ vertical-align:top !important; } .qe-group td{ background:var(--surface-2); padding-top:10px !important; } .qe-task{ display:flex; gap:6px; flex-wrap:wrap; align-items:center; padding:2px 0; font-size:12px; color:var(--text-dim); }
.qe-over th{ border-bottom:0; } .qe-first{ border-left:2px solid var(--border) !important; } .qe-unsure td:first-child{ box-shadow:inset 3px 0 0 var(--temp-border); }
.qe-charts > summary{ cursor:pointer; padding:8px 0; color:var(--text-dim); font-size:13px; } .qe-charts .chart-row{ margin-bottom:12px; }
.qg-bar{ display:flex; gap:10px; align-items:center; flex-wrap:wrap; min-height:32px; } .qg-tools{ margin-left:auto; display:flex; gap:6px; }
.qg-view{ position:relative; overflow:hidden; height:max(480px, calc(100vh - 330px)); border:1px solid var(--border-soft); border-radius:10px; background:var(--bg); cursor:grab; touch-action:none; user-select:none; } .qg-view:active{ cursor:grabbing; }
.qg-world{ position:absolute; transform-origin:0 0; } .qg-world svg{ position:absolute; inset:0; overflow:visible; }
.qg-card{ position:absolute; box-sizing:border-box; width:${QE_CARD_W}px; height:${QE_CARD_H}px; padding:9px 11px; border-radius:10px; background:var(--surface); border:1px solid var(--border); border-top:3px solid var(--c); display:flex; flex-direction:column; gap:7px; cursor:pointer; color:var(--text); }
.qg-card:hover{ border-color:var(--c); } .qg-card.sel, .qg-card.over{ outline:2px solid var(--accent); outline-offset:2px; } .qg-card.dim, .qg-edge.dim{ opacity:.28; }
.qg-top{ display:flex; gap:6px; align-items:center; } .qg-giver{ flex:1; min-width:0; font-size:11px; padding:3px 2px; border:1px solid var(--border); border-radius:6px; background:var(--surface-2); color:var(--text); }
.qg-label{ font-size:10.5px; padding:4px 6px; border-radius:6px; border:1px solid var(--border); background:var(--surface-2); color:var(--text-dim); }
.qg-title{ font-weight:600; font-size:13.5px; line-height:1.25; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; min-height:18px; } .qg-conds{ flex:1; align-content:flex-start; overflow:hidden; } .qg-conds .qc-ev{ font-size:10.5px; }
.qg-foot{ display:flex; gap:10px; align-items:center; font-size:11px; color:var(--text-dim); }
.qg-port{ position:absolute; right:-8px; top:${QE_CARD_H / 2 - 10}px; width:14px; height:14px; border-radius:50%; background:var(--surface); border:2px solid var(--c); cursor:crosshair; } .qg-port:hover{ background:var(--c); transform:scale(1.25); }
.qg-edge .ln{ fill:none; stroke:var(--text-faint); stroke-width:1.8; } .qg-edge .hit{ fill:none; stroke:transparent; stroke-width:14; cursor:pointer; pointer-events:stroke; } .qg-edge:hover .ln, .qg-edge.on .ln{ stroke:var(--accent); stroke-width:3; } .qg-edge.part .ln{ stroke-dasharray:7 5; } .qg-edge.neg .ln{ stroke:var(--danger); } .qg-ghost{ fill:none; stroke:var(--accent); stroke-width:2.5; stroke-dasharray:6 5; }
.qg-world.far .qg-giver, .qg-world.far .qg-label, .qg-world.far .qg-conds, .qg-world.far .qg-foot{ display:none; }
.qg-world.far .qc-id{ font-size:25px; border-width:2px; } .qg-world.far .qc-id b, .qg-world.far .qc-id i{ padding:5px 10px; } .qg-world.far .qg-title{ font-size:28px; line-height:1.12; white-space:normal; display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:3; }
.qg-world.far .qg-card{ border-width:2px; border-top-width:6px; } .qg-world.far .qg-edge .ln{ stroke-width:3.5; } .qg-world.far .qg-port{ width:22px; height:22px; right:-12px; }
.qg-world.vfar .qg-title, .qg-world.vfar .qg-port{ display:none; } .qg-world.vfar .qg-card{ padding:0; border-width:4px; border-color:var(--c); } .qg-world.vfar .qg-top{ height:100%; } .qg-world.vfar .qc-id{ flex:1; height:100%; flex-direction:column; border:0; border-radius:4px; font-size:62px; } .qg-world.vfar .qc-id b, .qg-world.vfar .qc-id i{ flex:1; justify-content:center; padding:0; } .qg-world.vfar .qg-edge .ln{ stroke-width:7; }
.qg-key{ display:inline-block; width:26px; border-top:2px solid var(--text-faint); vertical-align:middle; margin-right:4px; } .qg-key.part{ border-top-style:dashed; } .qg-key.neg{ border-color:var(--danger); }
.qe-check{ border:1px solid var(--border-soft); border-left:3px solid var(--temp-border); border-radius:8px; background:var(--surface); } .qe-check.ok{ border-left-color:var(--good); } .qe-check > summary{ cursor:pointer; padding:11px 14px; display:flex; gap:10px; align-items:baseline; flex-wrap:wrap; font-size:13.5px; } .qe-check .cnt{ font-family:'IBM Plex Mono', monospace; font-size:12px; color:var(--text-dim); }
.qe-rows{ max-height:380px; overflow:auto; border-top:1px solid var(--border-soft); } .qe-rows > div{ display:grid; grid-template-columns:minmax(150px, 230px) 1fr; gap:12px; padding:6px 14px; font-size:12.5px; border-bottom:1px solid var(--border-soft); overflow-wrap:anywhere; } .qe-rows > div[data-quest]:hover, .qe-rows > div[data-enemy]:hover{ background:var(--surface-2); }
.drawer:not(.show){ box-shadow:none; } .qe-drawer{ width:min(520px, 100vw); } .qe-variants{ display:grid; gap:7px; margin-top:9px; } .qe-variants .btn{ justify-content:flex-start; flex-wrap:wrap; white-space:normal; }
.qe-checks{ display:flex; gap:16px; flex-wrap:wrap; font-size:13px; } .qe-addcond{ display:grid; grid-template-columns:1fr 1.3fr auto; gap:7px; } .qe-addcond select, .qe-addcond input{ width:100%; min-width:0; background:var(--surface-2); color:var(--text); border:1px solid var(--border); border-radius:7px; padding:7px; font-size:12.5px; }
.qe-step{ border-bottom:1px solid var(--border-soft); } .qe-step > summary{ display:flex; gap:10px; align-items:center; padding:9px 0; cursor:pointer; font-size:13px; } .qe-step > summary span:nth-child(2){ flex:1; } .qe-step > summary::before{ content:'▸'; color:var(--text-faint); } .qe-step[open] > summary::before{ content:'▾'; } .qe-stepbody{ display:grid; gap:12px; padding:4px 0 14px 18px; }
.qe-use{ display:flex; gap:10px; align-items:flex-start; padding:8px 0; border-bottom:1px solid var(--border-soft); font-size:13px; } .qe-use .qc-id{ flex-shrink:0; } .qe-usedby{ display:flex; gap:8px; align-items:center; padding:2px 0; font-size:12.5px; } .qe-usedby .qc-id{ flex-shrink:0; }
.qe-calc{ display:grid; grid-template-columns:repeat(auto-fit, minmax(300px, 1fr)); gap:14px; align-items:start; } .qe-calc .field{ margin:12px 0; } .qe-calclist > div{ display:flex; gap:8px; align-items:center; padding:6px 0; font-size:12.5px; border-bottom:1px solid var(--border-soft); } .qe-calclist .mono{ flex:1; overflow-wrap:anywhere; } .qe-calclist input{ width:54px; background:var(--surface-2); color:var(--text); border:1px solid var(--border); border-radius:6px; padding:5px; } .qe-calclist + select{ margin-top:10px; width:100%; }
.qe-verdict{ font-size:20px; font-weight:700; padding:12px 14px; margin:12px 0; border-radius:9px; border:1px solid var(--c); background:color-mix(in srgb, var(--c) 16%, var(--surface)); } .qe-bar{ margin:12px 0; font-size:12.5px; } .qe-bar div{ display:flex; justify-content:space-between; margin-bottom:5px; } .qe-bar i{ display:block; height:8px; border-radius:4px; background:var(--accent); }
textarea.dbe-in{ field-sizing:content; resize:none; line-height:1.4; display:block; }
.dbe-in{ border-color:transparent !important; background:transparent !important; } .dbe-in:hover, .dbe-in:focus{ border-color:var(--accent-dim) !important; background:var(--surface) !important; }
`;
