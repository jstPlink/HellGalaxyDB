/* Scheda DATABASE › Progressione: difficoltà delle battaglie della storia principale e crescita della nave del giocatore, passo per passo.
   Va caricato PRIMA dello script di hellgalaxy.html (solo dichiarazioni, come new_enemies.js) e DOPO quest_enemy.js, di cui usa le formule.
   Nessun dato proprio: tutto viene da quest, passi, nemici, moduli e regole di sblocco dell'app. Le uniche aggiunte a mano sono PG_STATIONS e PG_CENSUS. */
if(typeof module !== 'undefined') Object.assign(globalThis, (({ qeGroupTotals, qeTokens }) => ({ qeGroupTotals, qeTokens }))(require('./quest_enemy.js')));

// Stazioni la cui registrazione non compare in nessun passo: passo della storia dopo il quale si considerano raggiunte (stima).
const PG_STATIONS = { 'SS-CageStation': 'SY00Q13_I', 'SS-GoldLastStand': 'SY01Q16_G4', 'SS-IronLastStand': 'SY01Q16_G4', 'SS-AsteroidDump': 'SY01Q16_G4', 'SS-Galilean': 'SY01Q16_H5' };
// Nemici piazzati nei livelli che i passi dell'app non elencano (censimento Unreal del 29-30/12/2026). Valgono solo finché il passo è vuoto.
// Per l'evento della discarica (SY00Q05_A1) il censimento non riporta il tier: qui è 0.
const PG_CENSUS = {
  SY00Q05_A1: [['EN-ZombieShip_01', 9, 0], ['EN-ZombieShip_00', 3, 0]],
  SY01Q00_C: [['EN-BatikiMining', 4, 1]],
  SY01Q00_C2: [['EN-BatikiMining', 6, 0]],
  SY01Q16_G6: [['EN-Murena', 3, 1]],
  SY01Q16_H3: [['EN-ArmedScalped', 3, 1], ['EN-ScalpedRaider', 2, 1]],
  SY01Q19_C: [['EN-Zanion', 9, 1], ['EN-Murena', 6, 1]],
};
// Bersaglio di riferimento per il danno (la nave più comune fra i nemici nuovi di The Core) e armi montate di serie su ogni corpo.
const PG_TARGET = { hull: 5500, shield: 5000 }, PG_BUILTIN = ['MOD15-Gatling_00', 2];

// Passi della storia principale nell'ordine in cui si giocano, seguendo i requisiti a partire dalla prima quest.
// Le quest principali che la catena non raggiunge restano fuori (left).
function pgStory(quests, steps){
  const main = quests.filter(q => q.label === 'MANDATORY').sort((a, b) => (a.id < b.id ? -1 : 1)), byId = new Map(main.map(q => [q.id, q])), of = new Map();
  for(const s of steps){ if(!of.has(s.questId)) of.set(s.questId, []); of.get(s.questId).push(s); }
  of.forEach(l => l.sort((a, b) => a.ord - b.ord));
  const done = new Set(), seen = new Set(), order = [];
  const evs = s => (s.tasks || []).flatMap(t => t.events.map(e => e.ev.replace(/,$/, '')));
  const open = q => { const t = qeTokens(q.preRequisite); return t.length > 0 && t.every(e => done.has(e)); };
  const play = q => {
    seen.add(q.id);
    for(const s of of.get(q.id) || []){
      // un passo che aspetta altre quest le fa giocare prima
      for(const e of evs(s)){ const w = byId.get(e.replace(/^EV_QE_/, '')); if(w && !seen.has(w.id) && open(w)) play(w); }
      order.push(s); evs(s).forEach(e => done.add(e)); done.add('EV_TC_' + s.id);
    }
    done.add('EV_QE_' + q.id);
  };
  if(main.length) play(main[0]);
  for(let q; (q = main.find(x => !seen.has(x.id) && open(x)));) play(q);
  return { order, evs, quest: byId, left: main.filter(q => !seen.has(q.id)).map(q => q.id) };
}

// Da quale posizione della storia vale ogni evento di sblocco: -1 = dall'inizio, assente = mai nella storia principale.
function pgWhen(story, stations){
  const at = new Map(), last = new Map(), pos = new Map(), set = (e, i) => { if(!at.has(e)) at.set(e, { i }); };
  story.order.forEach((s, i) => { pos.set(s.id, i); last.set(s.questId, i); story.evs(s).forEach(e => set(e, i)); set('EV_TC_' + s.id, i); });
  last.forEach((i, q) => set('EV_QE_' + q, i));
  for(const st of stations){
    if(!st.event || at.has(st.event)) continue;
    const i = story.order.findIndex(s => story.evs(s).some(e => e.endsWith('_' + st.id)));
    if(i >= 0) at.set(st.event, { i, guess: true }); else if(pos.has(PG_STATIONS[st.id])) at.set(st.event, { i: pos.get(PG_STATIONS[st.id]), guess: true });
  }
  return at;
}

// Danno al secondo su un bersaglio con scudo e scafo: tempo per togliere prima l'uno e poi l'altro.
function pgEffective(hull, shield){ return hull > 0 && shield > 0 ? (PG_TARGET.hull + PG_TARGET.shield) / (PG_TARGET.hull / hull + PG_TARGET.shield / shield) : 0; }

// Armi migliori per un corpo. Con gli splitter un socket M vale due S e uno L quattro: contano i totali del corpo (SocketValue, MaxP2, MaxP3) e la potenza.
// Restano liberi i posti di un motore e di un lanciarazzi (keep). Per ogni numero di posti e di potenza si tengono tutte le combinazioni non battute
// sia sullo scafo sia sullo scudo: il massimo è esatto, non approssimato.
function pgFront(a, b){
  const out = []; let top = -1;
  for(const x of a.concat(b).sort((m, n) => n.hull - m.hull || n.shield - m.shield)) if(x.shield > top + 1e-9){ out.push(x); top = x.shield; }
  return out;
}
function pgLoadout(body, guns, base, keep){
  const slots = body.SocketValue - keep.slots, power = body.Power - keep.power; if(!(slots >= 0 && power >= 0)) return null;
  const good = guns.filter((g, i) => !guns.some((h, j) => j !== i && h.size <= g.size && h.power <= g.power && h.hull >= g.hull && h.shield >= g.shield && (j < i || h.size < g.size || h.power < g.power || h.hull > g.hull || h.shield > g.shield)));
  const F = Array.from({ length: slots + 1 }, () => Array.from({ length: power + 1 }, () => [{ hull: base.hull, shield: base.shield }]));
  for(const [z, size, max] of [[3, 4, 4 * body.MaxP3], [2, 2, 2 * body.MaxP2], [1, 1, slots]]){
    const cap = Math.min(slots, max);
    for(const g of good.filter(x => x.size === z)) for(let s = size; s <= cap; s++) for(let p = g.power; p <= power; p++)
      F[s][p] = pgFront(F[s][p], F[s - size][p - g.power].map(x => ({ hull: x.hull + g.hull, shield: x.shield + g.shield, g, prev: x })));
    for(let s = cap + 1; s <= slots; s++) F[s] = F[cap].slice(); // i posti non usati dalle armi grandi passano alle più piccole
  }
  let best = null; for(const x of F[slots][power]){ const eff = pgEffective(x.hull, x.shield); if(!best || eff > best.eff) best = { eff, x }; }
  const use = []; for(let n = best.x; n.g; n = n.prev) use.push(n.g);
  return { eff: best.eff, use };
}

// d: quests, steps, enemies, archetypes, tierScaling, stations [{id, event}], modules [{category, item, rules, sold}], projectiles
function pgCompute(d){
  const story = pgStory(d.quests, d.steps), when = pgWhen(story, d.stations), enemy = new Map(d.enemies.map(e => [e.id, e])), arch = new Map(d.archetypes.map(a => [a.id, a]));
  const mult = id => { const p = d.projectiles.find(x => x.modules.includes(id)); return p ? p.damage : {}; }, one = v => (v === undefined ? 1 : v);
  const from = m => { if(!m.sold) return null; if(!m.rules.length) return { i: -1 }; const l = m.rules.map(r => when.get(r)).filter(Boolean); return l.length ? l.reduce((a, b) => (b.i < a.i ? b : a)) : null; };
  const all = d.modules.map(m => ({ category: m.category, item: m.item, at: from(m) })), inStory = all.filter(m => m.at);
  const gunOf = x => { const k = mult(x.ID); return { id: x.ID, name: x.Name, size: x.Socket, power: x.PowerConsumption || 0, hull: x.DPS * one(k.HULL), shield: x.DPS * one(k.SHIELD) }; };
  const b0 = d.modules.find(m => m.item.ID === PG_BUILTIN[0]), g0 = b0 ? gunOf(b0.item) : { hull: 0, shield: 0 }, base = { hull: g0.hull * PG_BUILTIN[1], shield: g0.shield * PG_BUILTIN[1] };
  const cache = new Map();
  const ship = i => {
    const has = inStory.filter(m => m.at.i < i), key = has.map(m => m.item.ID).join(); if(cache.has(key)) return cache.get(key);
    const guns = has.filter(m => m.category === 'primary' && m.item.Socket > 0 && m.item.DPS > 0).map(m => gunOf(m.item)), least = c => Math.min(...has.filter(m => m.category === c && m.item.Socket === 1).map(m => m.item.PowerConsumption || 0));
    const keep = { slots: 0, power: 0 }; for(const c of ['engine', 'secondary']){ const p = least(c); if(p < Infinity){ keep.slots++; keep.power += p; } }
    let best = null;
    for(const m of has.filter(m => m.category === 'body')){
      const l = pgLoadout(m.item, guns, base, keep), life = (m.item.HullIntegrity || 0) + (m.item.Shield || 0); if(!l || !life) continue;
      const force = Math.sqrt(l.eff * life); if(!best || force > best.force){ const n = new Map(); l.use.forEach(g => n.set(g.name, (n.get(g.name) || 0) + 1)); best = { body: m.item.Name, bodyId: m.item.ID, damage: l.eff, life, force, guns: [...n] }; }
    }
    cache.set(key, best); return best;
  };
  const battles = [], unknown = new Set(); let prev = -1;
  story.order.forEach((s, i) => {
    const census = !(s.enemies || []).length && PG_CENSUS[s.id], raw = census ? census.map(([id, qty, tier]) => ({ id, qty, tier })) : s.enemies || [];
    const foes = raw.filter(e => { const x = enemy.get(e.id); if(!x) unknown.add(e.id); return x && !/^Ally/.test(x.ruleId); }); if(!foes.length) return;
    const t = qeGroupTotals(foes, enemy, arch, d.tierScaling), p = ship(i); if(!p) return;
    battles.push({ step: s, quest: story.quest.get(s.questId), foes, census: !!census, life: t.hp, damage: t.dps, qty: t.qty, force: Math.sqrt(t.hp * t.dps), player: p, news: inStory.filter(m => ['body', 'primary'].includes(m.category) && m.at.i >= prev && m.at.i < i && (m.at.i >= 0 || prev < 0)).map(m => ({ name: m.item.Name, guess: !!m.at.guess })) });
    prev = i;
  });
  return { battles, left: story.left, unknown: [...unknown], never: all.filter(m => !m.at && ['body', 'primary'].includes(m.category) && d.modules.find(x => x.item === m.item).sold).map(m => m.item.Name) };
}
if(typeof module !== 'undefined') module.exports = { pgStory, pgWhen, pgLoadout, pgEffective, pgCompute, PG_STATIONS, PG_CENSUS };

/* ============================== PAGINA ============================== */
const PG_COLORS = { battle: '#e07b2a', player: '#199e97', damage: '#d6568a', life: '#9a6cf0' };
const PG_ZONES = { 0: 'Limbo', 1: 'The Core', 4: 'Rovine' };
let pgLast = null, pgTimer = 0;

function pgData(){
  const g = GRID_VIEWS['stn_locks'], r = GRID_VIEWS['stn_rules']; if(!QE_REF || !ENEMIES.length || !PD.projectiles.length || !g || !g.rows || !g.rows.length || !r || !r.rows) return null;
  const sold = new Set(), rules = new Map(); let c = null;
  for(const x of [g.headers].concat(g.rows)){
    const id = String(x[0] || '').trim(); if(id === 'EntityID'){ const at = n => x.findIndex(v => String(v).trim() === n); c = { start: at('isGenericPY(orStarter)'), rules: at('UnlockRules') }; continue; }
    if(!c || !id) continue; if(String(x[c.start]).toUpperCase() === 'TRUE') sold.add(id);
    rules.set(id, (rules.get(id) || []).concat(qeTokens(x[c.rules])));
  }
  const own = id => { const u = UNLOCKS[id], l = u && (u.events || []); return l && l.length ? l.map(e => 'EV_' + e) : rules.get(id) || []; };
  const evCol = 9; // SpaceStationRules: colonna dell'evento di registrazione
  return { quests: QUESTS, steps: QE_STEPS, enemies: ENEMIES, archetypes: QE_ARCH, tierScaling: QE_REF.tierScaling, projectiles: PD.projectiles,
    stations: r.rows.filter(x => /^SS-/.test(x[0])).flatMap(x => { const u = STATION_UNLOCKS[x[0]], l = u && (u.events || []); return (l && l.length ? l.map(e => 'EV_' + e) : [String(x[evCol] || '').trim()]).map(event => ({ id: x[0], event })); }),
    modules: ['body', 'engine', 'primary', 'secondary'].flatMap(k => CAT_BY_ID[k].items.map(item => ({ category: k, item, sold: sold.has(item.ID), rules: own(item.ID) }))) };
}
// Media di ogni battaglia con le due prima e le due dopo: mostra l'andamento senza i singoli picchi.
function pgSmooth(v, r = 2){ return v.map((x, i) => { const l = v.slice(Math.max(0, i - r), i + r + 1); return l.reduce((a, b) => a + b, 0) / l.length; }); }
function pgZone(b){ return PG_ZONES[b.quest.chapter] || 'Capitolo ' + b.quest.chapter; }
function pgGroups(list, key){ const out = []; list.forEach((b, i) => { const k = key(b), l = out[out.length - 1]; if(l && l.k === k) l.to = i; else out.push({ k, from: i, to: i }); }); return out; }
function pgShip(p){ return escapeHtml(p.body) + (p.guns.length ? ': ' + p.guns.map(([n, q]) => q + '× ' + escapeHtml(n)).join(', ') : ', solo armi di serie'); }

// lines: { color, values, step (a gradini), soft (linea sottile con un punto per battaglia) }
function pgChart(svgId, rows, lines, fmt, tip, width){
  const svg = document.getElementById(svgId), L = 54, R = 12, T = 30, H = 260, B = 66, w = width - L - R, col = w / rows.length, height = T + H + B, x = i => L + (i + .5) * col;
  const step = niceStep(Math.max(...lines.flatMap(l => l.values))), max = Math.ceil(Math.max(...lines.flatMap(l => l.values)) / step) * step, y = v => T + H - v / max * H, out = [];
  svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height); svg.setAttribute('width', width); svg.setAttribute('height', height);
  for(let v = 0; v <= max + 1e-9; v += step) out.push('<line x1="' + L + '" y1="' + y(v) + '" x2="' + (width - R) + '" y2="' + y(v) + '" stroke="var(--border-soft)"/><text x="' + (L - 8) + '" y="' + (y(v) + 3) + '" text-anchor="end" font-size="10" fill="var(--text-faint)" font-family="IBM Plex Mono, monospace">' + fmt(v) + '</text>');
  pgGroups(rows, pgZone).forEach((g, n) => { const x0 = L + g.from * col; if(n) out.push('<line x1="' + x0 + '" y1="' + (T - 18) + '" x2="' + x0 + '" y2="' + (T + H) + '" stroke="var(--border)"/>');
    if((g.to - g.from + 1) * col > g.k.length * 6.5) out.push('<text x="' + (x0 + 5) + '" y="' + (T - 9) + '" font-size="11" fill="var(--text-dim)">' + escapeHtml(g.k) + '</text>'); });
  pgGroups(rows, b => b.quest.id).forEach(g => { const c = (x(g.from) + x(g.to)) / 2; out.push('<line x1="' + (L + g.from * col + 2) + '" y1="' + (T + H + 5) + '" x2="' + (L + (g.to + 1) * col - 2) + '" y2="' + (T + H + 5) + '" stroke="var(--border)" stroke-width="2"/><text x="' + (c + 3) + '" y="' + (T + H + 11) + '" text-anchor="end" font-size="9.5" fill="var(--text-faint)" transform="rotate(-90 ' + (c + 3) + ' ' + (T + H + 11) + ')">' + escapeHtml(g.k) + '</text>'); });
  for(const l of lines){
    const d = l.values.map((v, i) => !i ? 'M' + x(i) + ' ' + y(v) : l.step ? 'H' + (L + i * col) + 'V' + y(v) + 'H' + x(i) : 'L' + x(i) + ' ' + y(v)).join('');
    out.push('<path d="' + d + '" fill="none" stroke="' + l.color + '" stroke-width="' + (l.soft ? 1 : 2.5) + '" stroke-opacity="' + (l.soft ? .45 : 1) + '" stroke-linejoin="round" stroke-linecap="round"/>');
    if(l.soft) l.values.forEach((v, i) => out.push('<circle cx="' + x(i) + '" cy="' + y(v) + '" r="4" fill="' + (rows[i].census ? 'var(--surface)' : l.color) + '" stroke="' + (rows[i].census ? l.color : 'var(--surface)') + '" stroke-width="' + (rows[i].census ? 1.5 : 1) + '"/>'));
  }
  out.push('<line class="pg-cross" y1="' + T + '" y2="' + (T + H) + '" stroke="var(--text-dim)" visibility="hidden"/>' + rows.map((b, i) => '<rect class="pg-hit" data-i="' + i + '" x="' + (L + i * col) + '" y="' + T + '" width="' + col + '" height="' + (H + B) + '" fill="transparent"/>').join(''));
  svg.innerHTML = out.join('');
  const tt = document.getElementById('chartTooltip'), cross = svg.querySelector('.pg-cross');
  svg.onpointermove = e => { const h = e.target.closest('.pg-hit'); if(!h) return; const i = Number(h.dataset.i); cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
    tt.innerHTML = tip(rows[i], i); tt.style.left = Math.max(150, Math.min(innerWidth - 150, e.clientX)) + 'px'; tt.style.top = (e.clientY - 12) + 'px'; tt.classList.add('show'); };
  svg.onpointerleave = () => { cross.setAttribute('visibility', 'hidden'); tt.classList.remove('show'); };
}

function renderProgression(){
  const root = document.getElementById('panel-progression'), d = pgData();
  if(!d){ root.innerHTML = '<div class="table-shell"><p class="pg-empty">Dati non ancora disponibili.</p></div>'; return; }
  const r = pgLast = pgCompute(d), B = r.battles, k = v => qeNum(Math.round(v / 100) / 10, 1), x = (a, b) => '×\u00a0' + qeNum(a / b, 1);
  if(!B.length){ root.innerHTML = '<div class="table-shell"><p class="pg-empty">Nessuna battaglia nella storia principale.</p></div>'; return; }
  const p0 = B[0].player, dmg = B.map(b => b.player.damage / p0.damage), life = B.map(b => b.player.life / p0.life), lg = (c, t, hollow) => '<div class="lg-item"><span class="lg-sw" style="' + (hollow ? 'border:1.5px solid ' + c + ';border-radius:50%' : 'background:' + c) + '"></span>' + t + '</div>';
  const n = v => qeNum(Math.round(v)), foes = b => b.foes.map(e => e.qty + '× ' + escapeHtml(e.id.replace(/^(EN|KO)-/, '')) + (e.tier ? ' T' + e.tier : '')).join(', '), C = PG_COLORS;
  const wide = root.clientWidth >= 1400, W = Math.max(620, Math.floor((root.clientWidth - (wide ? 14 : 0)) / (wide ? 2 : 1)) - 40);
  root.innerHTML = '<style>.pg-empty{padding:28px;margin:0;text-align:center;color:var(--text-dim)} #panel-progression .chart-row{margin-bottom:14px} #panel-progression td{vertical-align:top} .pg-w{white-space:normal;min-width:170px} .pg-note{color:var(--text-dim);font-size:12.5px;line-height:1.5;margin:0 0 14px;max-width:none}</style><div class="chart-row">'
    + '<div class="chart-card"><div class="chart-head"><div class="chart-title">Battaglie e giocatore<span class="sub">forza = √(vita × danni al secondo), in migliaia</span></div></div><div class="chart-legend">' + lg(C.battle, 'Difficoltà delle battaglie, andamento') + lg(C.battle, 'Singola battaglia') + lg(C.battle, 'Nemici presi dal censimento', true) + lg(C.player, 'Giocatore, nave migliore') + '</div><div class="chart-scroll"><svg id="pgForce" role="img" aria-label="Difficoltà delle battaglie e forza del giocatore lungo la storia"></svg></div></div>'
    + '<div class="chart-card"><div class="chart-head"><div class="chart-title">Danno e vita del giocatore<span class="sub">quante volte i valori della nave iniziale</span></div></div><div class="chart-legend">' + lg(C.damage, 'Danno') + lg(C.life, 'Vita (scafo + scudo)') + '</div><div class="chart-scroll"><svg id="pgPlayer" role="img" aria-label="Crescita di danno e vita del giocatore lungo la storia"></svg></div></div></div>'
    + '<p class="pg-note">Storia principale nell\'ordine dei requisiti, a Normale, senza ricompense delle secondarie. La nave è la più forte montabile con i corpi e i moduli sbloccati fino a quel momento, senza limite di crediti; razzi e SHO-Gun non contano nel danno. Il danno è contro un bersaglio con ' + n(PG_TARGET.hull) + ' di scafo e ' + n(PG_TARGET.shield) + ' di scudo. Una battaglia somma tutte le ondate del passo, quindi stare sopra il giocatore non vuol dire impossibile: conta come cambia la distanza. I nemici sono quelli che ci sono oggi nei livelli, non i nuovi pawn. Con * i valori stimati: nemici presi dal censimento, o stazioni la cui registrazione non è un passo di quest.'
    + (r.left.length ? ' Fuori dai grafici le ' + r.left.length + ' quest principali non collegate alla catena (' + [...new Set(r.left.map(q => q.slice(0, 4)))].join(', ') + ').' : '') + (r.unknown.length ? ' Nemici senza dati: ' + r.unknown.map(escapeHtml).join(', ') + '.' : '') + ' Mancano anche il serpente di SY01Q32 e le navi capitali di SY01Q35, che i passi non elencano.</p>'
    + '<div class="table-shell"><div class="table-scroll"><table class="qe-table"><thead><tr>' + ['Quest', 'Battaglia', 'Nemici', 'Difficoltà', 'Giocatore', 'Battaglia / giocatore', 'Danno', 'Vita', 'Nave migliore', 'Sbloccati da poco'].map(h => '<th>' + h + '</th>').join('') + '</tr></thead><tbody>'
    + B.map(b => '<tr><td class="pg-w"><span class="mono">' + escapeHtml(b.quest.id) + '</span><br><span class="qe-dim">' + escapeHtml(b.quest.title) + '</span></td><td class="pg-w">' + escapeHtml(b.step.title || b.step.id) + '</td><td class="pg-w">' + foes(b) + (b.census ? ' *' : '') + '</td><td class="num-cell">' + n(b.force) + '</td><td class="num-cell">' + n(b.player.force) + '</td><td class="num-cell">' + x(b.force, b.player.force) + '</td><td class="num-cell">' + n(b.player.damage) + '</td><td class="num-cell">' + n(b.player.life) + '</td><td class="pg-w">' + pgShip(b.player) + '</td><td class="pg-w">' + (b.news.map(m => escapeHtml(m.name) + (m.guess ? ' *' : '')).join(', ') || '—') + '</td></tr>').join('') + '</tbody></table></div></div>';
  const head = b => '<div class="tt-name">' + escapeHtml(b.quest.id + ' · ' + (b.step.title || b.step.id)) + '</div>';
  pgChart('pgForce', B, [{ color: C.battle, values: B.map(b => b.force), soft: true }, { color: C.battle, values: pgSmooth(B.map(b => b.force)) }, { color: C.player, values: B.map(b => b.player.force), step: true }], v => qeNum(v / 1000, 1),
    b => '<div class="tt-val">Battaglia ' + k(b.force) + ' · giocatore ' + k(b.player.force) + '</div>' + head(b) + '<div class="tt-rarity">' + foes(b) + (b.census ? ' (censimento)' : '') + '</div>', W);
  pgChart('pgPlayer', B, [{ color: C.damage, values: dmg, step: true }, { color: C.life, values: life, step: true }], v => '×' + qeNum(v, 1),
    (b, i) => '<div class="tt-val">Danno ×' + qeNum(dmg[i], 1) + ' · vita ×' + qeNum(life[i], 1) + '</div>' + head(b) + '<div class="tt-rarity">' + n(b.player.damage) + ' danni al secondo, ' + n(b.player.life) + ' di vita<br>' + pgShip(b.player) + '</div>', W);
}
function pgRenderPage(page){ if(page !== 'progression') return false; renderProgression(); return true; }
function pgInit(){ window.addEventListener('resize', () => { clearTimeout(pgTimer); pgTimer = setTimeout(() => { if(activeSection === 'progression') renderProgression(); }, 150); }); }
