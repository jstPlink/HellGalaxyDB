/* Scheda DATABASE › New Enemies: Pawns (raider, creature e fantasmi, un Data Asset ciascuno, senza tier), Weapons, Abilities (attacchi speciali delle creature), Combat Styles, Fazioni, Bottino e Danno proiettili.
   Va caricato PRIMA dello script di hellgalaxy.html (solo dichiarazioni, come quest_enemy.js).
   Le colonne arrivano dal server (FIELDS in scripts/new_enemies.js); i grafici sono gli stessi di Enemies. */
// Moltiplicatori di vita e scudo dei nemici: all'avvio arrivano da data/difficulty.json (pagina Difficoltà), questi sono i valori di riserva.
const NE_LEVELS = [['Facile', .5, .25], ['Normale', 1, 1], ['Difficile', 3, 2]];
let NE = { items: [], originals: {}, seeded: [], fields: [], attackFields: [], kinds: {}, factions: {} };
let neUi = { search: '', kind: '', level: 1, sortKey: 'threatIndex', sortDir: -1, form: null };

async function loadNewEnemies(){ [NE, CS, FA] = await Promise.all([apiGet('/api/new-enemies'), apiGet('/api/combat-styles'), apiGet('/api/factions')]); await loadDifficulty(); }
// Tipo di pawn dal prefisso dell'ID e campi di quel tipo.
function neKind(id){ const k = id.slice(0, 3); return k === 'CR_' ? 'CR' : k === 'GH_' ? 'GH' : 'RD'; }
function neFields(kind){ return NE.fields.filter(f => f.kinds.includes(kind)); }
function neField(id, key){ return neFields(neKind(id)).find(f => f.key === key); }
function neDirty(e){ const o = NE.originals[e.id]; return !!o && neFields(neKind(e.id)).some(f => !csSame(o[f.key], e[f.key])); }
function neDirtyCount(){ return NE.items.filter(neDirty).length + csDirtyIds().length + FA.items.filter(faDirty).length + DF.parameters.filter(dfDirty).length; }
function neLocalChanges(add, diff){ NE.items.filter(neDirty).forEach(e => add('New Enemies › Pawns', e.id, diff(neFlat(e), neFlat(NE.originals[e.id]), neFields(neKind(e.id)).map(f => f.key)), '/api/new-enemies/' + encodeURIComponent(e.id) + '/revert'));
  csDirtyIds().forEach(id => add('New Enemies › Combat Styles', csName(id), diff(CS.items[id], CS.originals[id], Object.keys(CS.items[id])), '/api/combat-styles/' + id + '/revert'));
  const flat = f => ({ ...f, Icon: f.Icon ? 'immagine' + f.Icon.length : 'nessuna' }); FA.items.filter(faDirty).forEach(f => add('New Enemies › Fazioni', f.Name, diff(flat(f), flat(FA.originals[f.id]), ['Name', 'Color', 'Icon']), '/api/factions/' + f.id + '/revert'));
  DF.parameters.filter(dfDirty).forEach(p => add('Difficoltà', p.label, diff({ Facile: p.easy, Difficile: p.hard }, { Facile: p.original.easy, Difficile: p.original.hard }, ['Facile', 'Difficile']), '/api/game-difficulty/' + p.id + '/revert')); }
function neFlat(e){ return e.SpecialAttacks ? { ...e, SpecialAttacks: JSON.stringify(e.SpecialAttacks) } : e; }
async function neResetAll(){ NE = await apiSend('/api/new-enemies/reset-all', 'POST'); CS = await apiSend('/api/combat-styles/reset-all', 'POST'); FA = await apiSend('/api/factions/reset-all', 'POST'); DF = await apiSend('/api/game-difficulty/reset-all', 'POST'); dfApplyLevels(DF); }
const NE_LOCAL = '<button class="btn go small" data-ue-open title="Confronta i valori con l\'Editor aperto e scegli cosa inviare">Confronta con Unreal</button>';
// Armi usate da un pawn: la principale, quella dello scatto e, se lancia razzi, il suo tipo di razzo (None = quello comune).
function neWeaponsOf(e){ return [...new Set([e.MainWeapon, e.DashWeapon].filter(w => w && w !== 'None'))].concat(e.RocketsPerLaunch > 0 ? [!e.RocketWeapon || e.RocketWeapon === 'None' ? 'Rocket' : e.RocketWeapon] : []); }

// Danni al secondo. Raider: arma principale più razzi (danno di una salva diviso l'intervallo).
// Creature: somma degli attacchi possibili alla distanza migliore; il raggio colpisce 5 volte al secondo. Fantasmi: null, tolgono anima e non vita.
function neAttackDps(a){ return a.Damage * (a.Type === 'BEAM' ? 5 * a.Duration : 1) / Math.max(a.Interval, .1); }
function neDps(e, muzzles = 1){
  const kind = neKind(e.id), avg = (e.MinDamage + e.MaxDamage) / 2, per = s => Math.max(s, .1);
  if(kind === 'GH') return null;
  if(kind === 'RD') return avg * e.ShotsPerSecond * e.Accuracy + e.RocketsPerLaunch * e.RocketDamage / e.RocketInterval;
  const list = (e.SpecialAttacks || []).map(a => ({ range: a.Range, dps: neAttackDps(a) }));
  if(e.MainWeapon !== 'None' && e.AttackInterval !== null) list.push({ range: [0, e.AttackRange || 0], dps: avg * (e.BurstDuration > 0 ? e.BurstDuration * e.BurstShotsPerSecond : muzzles) / per(e.AttackInterval) });
  return Math.max(0, ...list.map(x => (x.range[0] + x.range[1]) / 2).map(d => list.filter(x => x.range[0] <= d && d <= x.range[1]).reduce((s, x) => s + x.dps, 0)));
}
// Aree di difficoltà del grafico vita/danni: [nome, minaccia minima, colore]. Soglie scelte nei vuoti fra i gruppi di pawn del 30/12/2026, uguali a ogni difficoltà del gioco.
const NE_AREAS = [['Bassa', 0, '#35b56a'], ['Media', 1000, '#ecd51c'], ['Alta', 2500, '#f0781f'], ['Estrema', 6000, '#e02f4f']];
function neAreaRange(i){ const a = NE_AREAS[i][1], b = NE_AREAS[i + 1]; return !i ? 'sotto ' + qeNum(b[1]) : b ? qeNum(a) + ' – ' + qeNum(b[1]) : 'da ' + qeNum(a); }
function neArea(threat){ return NE_AREAS.filter(a => threat >= a[1]).pop()[0]; }
function neInfo(id){ return NS.pawns.items.find(x => x.id === id) || {}; }
// Valori dei grafici, con le formule di Enemies.
function neStats(e, level, muzzles){
  const [, hp, sh] = NE_LEVELS[level === undefined ? 1 : level], ehp = e.Integrity * hp + e.Shield * sh, dps = neDps(e, muzzles);
  return { ehp, dps, threatIndex: dps === null ? null : Math.round(Math.sqrt(ehp * Math.max(dps, 1))) };
}
// Fazione scritta nel nome (RD_<Fazione>_<classe e numero>): in quel caso il campo Fazione è bloccato.
function neNameFaction(id, factions){ const m = id.match(/^RD_([A-Za-z]+)_[ABC]\d{2}$/); return (m && factions[m[1]]) || ''; }
// La lettera è la classe di pericolosità, con i numeri che può usare.
const NE_CLASSES = [['A', 'Leggera (A01-A39)', 1, 39], ['B', 'Media (B40-B69)', 40, 69], ['C', 'Pesante (C70-C99)', 70, 99]];
// Prossimo numero libero nella fascia della classe: a scaglioni di 10 dopo il più alto (A10 = il più debole); '' se la fascia è piena.
function neNextNumber(ids, prefix, cls){
  const [letter, , lo, hi] = NE_CLASSES.find(c => c[0] === (cls || 'A')), used = ids.filter(i => i.startsWith(prefix + '_' + letter)).map(i => i.slice(prefix.length + 2)).filter(n => /^\d{2}$/.test(n)).map(Number);
  let n = used.length ? (Math.floor(Math.max(...used) / 10) + 1) * 10 : Math.ceil(lo / 10) * 10;
  if(n > hi){ n = lo; while(used.includes(n)) n++; }
  return n <= hi ? letter + String(n).padStart(2, '0') : '';
}
function neNumberOk(num){ const c = NE_CLASSES.find(x => x[0] === num[0]), n = Number(num.slice(1)); return !!c && /^[ABC]\d{2}$/.test(num) && n >= c[2] && n <= c[3]; }
const NE_PREFIX = { raider: 'RD_', creature: 'CR_', ghost: 'GH_', unique: 'RD_' };
function neFormName(f){ const who = f.who.trim(); return !who ? '' : f.kind === 'unique' ? 'RD_' + who : NE_PREFIX[f.kind] + who + '_' + f.num; }
function neFormNumber(f){ f.num = neNextNumber(NE.items.map(e => e.id), NE_PREFIX[f.kind] + f.who.trim(), f.cls); }
function neOpenForm(from){
  const m = (from || '').match(/^(RD|CR|GH)_([A-Za-z]+)(_[ABC]\d{2})?$/), src = NE.items.find(e => e.id === from);
  const kind = m && m[1] === 'CR' ? 'creature' : m && m[1] === 'GH' ? 'ghost' : m && !m[3] ? 'unique' : 'raider';
  const byFaction = src && kind === 'raider' && (NE.factions[m[2]] === src.Faction ? m[2] : neGroup(src));
  neUi.form = { from: from || '', kind, who: kind === 'raider' ? (byFaction || 'Iron') : kind === 'creature' || kind === 'ghost' ? m[2] : '', cls: m && m[3] ? m[3][1] : 'A', num: 'A10' };
  neFormNumber(neUi.form); renderNewEnemies(); document.getElementById('neForm').scrollIntoView({ block: 'center' });
}
// Nomi usabili negli ID dei raider: le fazioni, più i gruppi che non sono una fazione (EWas ed EmpireTutorial sono Enemy).
function neNameOptions(){ return [...FA.items.map(x => [x.id, x.Name]), ...Object.keys(NE.factions).filter(k => !faGet(k)).map(k => [k, k + ' (fazione ' + neFaction(NE.factions[k]) + ')'])]; }
function neFormHtml(){
  const f = neUi.form; if(!f) return ''; const name = neFormName(f);
  return '<div class="chart-card" id="neForm"><div class="chart-head"><div class="chart-title">' + (f.from ? 'Duplica ' + escapeHtml(f.from) : 'Nuovo pawn') + '</div></div><div class="toolbar">'
    + '<select class="selbox" data-nf="kind">' + qeOpts([['raider', 'Raider di una fazione'], ['creature', 'Creatura'], ['ghost', 'Fantasma'], ['unique', 'Raider unico']], f.kind) + '</select>'
    + (f.kind === 'raider' ? '<select class="selbox" data-nf="who" title="Fazione">' + qeOpts(neNameOptions(), f.who) + '</select>'
      : '<input type="text" class="cell-input" style="width:auto;border:1px solid var(--border);border-radius:6px;padding:7px 9px" id="neFormWho" data-nf="who" maxlength="40" placeholder="' + ({ creature: 'Specie, es. Zanion', ghost: 'Tipo, es. Mask' }[f.kind] || 'Nome proprio, es. Jammer') + '" value="' + escapeHtml(f.who) + '">')
    + (f.kind === 'unique' ? '' : '<select class="selbox" data-nf="cls" title="Classe di pericolosità">' + qeOpts(NE_CLASSES, f.cls) + '</select><input type="text" class="cell-input" style="width:auto;border:1px solid var(--border);border-radius:6px;padding:7px 9px" data-nf="num" id="neFormNum" maxlength="3" size="4" title="Lettera della classe e due cifre: A01-A39 leggere, B40-B69 medie, C70-C99 pesanti" value="' + escapeHtml(f.num) + '">')
    + '<span class="mono" id="neFormName">' + escapeHtml(name ? 'ID ' + name : '—') + '</span><button class="btn primary" data-ne="create">Crea</button><button class="btn ghost" data-ne="cancel">Annulla</button></div>'
    + '<div class="qe-dim">' + (f.kind === 'raider' ? 'La fazione del nome resta fissa: per cambiarla si duplica il pawn.' : f.kind !== 'unique' ? 'Lettera e numero indicano classe e forza: A10 è il più debole.' : 'Per i raider unici: la fazione resta modificabile.') + '</div></div>';
}
// Vecchio nemico sostituito ("replaces" in data/new_enemies.json) e dove compare oggi: serve a sapere dove rimpiazzarlo.
function neWhere(e){
  if(!e.replaces) return '<span class="qe-dim">—</span>';
  if(!ENEMIES.some(x => x.id === e.replaces)) return '<span class="mono">' + escapeHtml(e.replaces) + '</span> <span class="qe-dim">non trovato in Enemies</span>';
  const use = (QE_X && QE_X.enemyUse.get(e.replaces)) || [], o = QE_REF && QE_REF.openWorld[e.replaces];
  return '<details><summary style="cursor:pointer"><span class="mono">' + escapeHtml(e.replaces) + '</span> <span class="qe-dim">' + escapeHtml(qeEnemyPresence(e.replaces)) + '</span></summary>'
    + use.map(u => { const w = neWaves(u.step); return '<div class="qe-small"><strong>' + escapeHtml(u.step.id) + '</strong>: ' + u.qty + (w.length ? ' · wave ' + escapeHtml(w.join(', ')) : '') + '</div>'; }).join('')
    + (o ? '<div class="qe-small">Mondo aperto: ' + o.qty + ' in ' + o.groups + ' gruppi (' + escapeHtml(o.levels.join(', ')) + ')</div>' : '') + '</details>';
}
// Wave citate dagli eventi del passo (EV_WO_... finita, EV_WS_... iniziata).
function neWaves(step){ return [...new Set((JSON.stringify(step).match(/EV_W[OS]_[A-Za-z0-9_-]+/g) || []).map(x => x.slice(6)))];
}
// Nome visibile; se più pawn hanno lo stesso nome si aggiunge l'ID.
function neLabel(e, all = NE.items){ return !e.Name ? e.id : all.filter(x => x.Name === e.Name).length > 1 ? e.Name + ' (' + e.id + ')' : e.Name; }
function neWeaponClass(w){ return !w || w === 'None' ? 'Attacchi speciali' : /^Gatling/.test(w) ? 'Gatling' : w; }
function neRows(){
  const q = neUi.search.trim().toLowerCase(), k = neUi.sortKey;
  return NE.items.map(e => ({ ...e, ...neStats(e, neUi.level, neInfo(e.id).Muzzles || 1), weaponClass: neWeaponClass(e.MainWeapon), ...neChart(e) }))
    .filter(e => (!neUi.kind || neKind(e.id) === neUi.kind) && (!q || [e.id, e.Name, neFactionName(e), e.MainWeapon, e.CombatStyle].some(v => String(v || '').toLowerCase().includes(q))))
    .sort((a, b) => (typeof a[k] === 'string' ? a[k].localeCompare(b[k]) : a[k] - b[k]) * neUi.sortDir || a.id.localeCompare(b.id));
}
// Nome di un valore del C++, dalla pagina Fazioni (FACTION_PIRATES = Batiki, FACTION_GENERALENEMY = Enemy).
function neFaction(v){ const f = FA.items.find(x => x.unreal === v); return f ? f.Name : v === 'FACTION_NONE' ? 'nessuna' : v.replace('FACTION_', ''); }
// Fazione di un raider, dal valore del C++. Creature e fantasmi non hanno fazione.
function neGroup(e){ const f = neKind(e.id) === 'RD' && FA.items.find(x => x.unreal === e.Faction); return f ? f.id : ''; }
function faGet(id){ return FA.items.find(f => f.id === id); }
function neFactionName(e){ const f = faGet(neGroup(e)); return f ? f.Name : ''; }
function neChart(e){ const k = neKind(e.id), f = faGet(neGroup(e)); return f ? { chartName: f.Name, chartColor: f.Color, tickColor: f.Color } : { chartName: k === 'CR' ? 'Creature' : 'Senza fazione', chartColor: k === 'CR' ? '#c9a27a' : '#8a939c' }; }
function neShow(f, v){ return v === null ? '—' : f.zero && ![].concat(v).some(Boolean) ? '<span class="qe-dim">' + f.zero + '</span>' : f.pair ? csShow(v) : f.text ? escapeHtml(v || '—') : f.bool ? (v ? 'sì' : 'no') : f.names ? escapeHtml(f.names[v] || v) : f.options ? escapeHtml(f.key === 'Faction' ? neFaction(v) : v) : f.pct ? qeNum(v * 100, 1) + '%' : qeNum(v, 2); }

// Intestazione stretta: una parola per riga.
function neHead(l){ return l.split(' '); }
function neHeadHtml(l){ return neHead(l).map(escapeHtml).join('<br>'); }

function neKindName(k, many){ return !many ? NE.kinds[k] || k : { RD: 'Raider', CR: 'Creature', GH: 'Fantasmi' }[k]; }
function neCell(f, v, cls, data, extra){
  const id = escapeHtml;
  return '<td class="editable-cell' + (f.text ? '' : f.options || f.bool ? ' nowrap' : ' num-cell') + (f.pair ? ' nowrap' : '') + (cls || '') + '" ' + data + ' title="' + id([f.key + (f.names && f.names[v] !== v ? ': ' + v : ''), f.help, v === null ? 'Non usato da questo pawn' : '', extra].filter(Boolean).join(' · ')) + '">' + neShow(f, v);
}
// Una tabella per tipo di pawn, così ognuna ha solo le colonne che servono.
function neTable(kind, rows){
  const F = neFields(kind).filter(f => !f.hidden && !f.ability), groups = [], id = escapeHtml, threat = kind !== 'GH', at = neUi.level === 1 ? '' : ' a ' + NE_LEVELS[neUi.level][0];
  F.forEach((f, i) => { const g = groups[groups.length - 1]; if(g && g.name === f.group) g.n++; else groups.push({ name: f.group, n: 1, at: i }); });
  const first = new Set(groups.map(g => g.at));
  const th = (k, l, cls) => '<th data-ne-sort="' + k + '" class="' + (cls || '') + (neUi.sortKey === k ? ' sorted' : '') + '" style="cursor:pointer">' + neHeadHtml(l) + '<span class="arrow">' + (neUi.sortKey === k ? (neUi.sortDir === 1 ? '↑' : '↓') : '') + '</span></th>';
  const fixed = (e, f, cls) => { const same = neNameFaction(e.id, NE.factions) === e[f.key]; return '<td class="nowrap' + cls + '" title="' + id((same ? 'Fissa: è nel nome. Per cambiarla duplica il pawn.' : 'Fissa. In Unreal è diversa da quella del nome.')) + '">' + neBadge(e) + '</td>'; };
  const cell = (e, f, i) => {
    const cls = first.has(i) ? ' qe-first' : '', info = neInfo(e.id), o = NE.originals[e.id] || {};
    if(f.key === 'Faction' && neNameFaction(e.id, NE.factions)) return fixed(e, f, cls);
    if(f.key === 'Faction') return neCell(f, e[f.key], cls, 'data-k="Faction"').replace(/>[^>]*$/, () => '>' + neBadge(e)) + '</td>';
    if(f.attacks) return '<td class="qe-small' + cls + '">' + (e[f.key].length ? e[f.key].map(a => id(neAttackName(a))).join('<br>') + ' <button class="btn ghost small" data-ne="abilities" style="padding:0 5px;font-size:10px" title="Apri questi attacchi in Abilities">&#8599;</button>' : '—') + '</td>';
    const extra = f.key === 'LootRule' && o.LootRule === e.LootRule ? info.Loot : '';
    return neCell(f, e[f.key], cls, 'data-k="' + f.key + '"', extra) + (f.key === 'MainWeapon' && e.MainWeapon !== 'None' ? ' <button class="btn ghost small" data-ne="weapon" style="padding:0 5px;font-size:10px" title="Apri i dati di quest\'arma in Weapons">&#8599;</button>' : '') + '</td>';
  };
  const about = e => { const x = neInfo(e.id); return [x.Size && 'Dimensioni ' + x.Size + ' m', x.Muzzles && x.Muzzles + ' punti di sparo'].filter(Boolean).join(' · '); };
  return '<h3 class="qe-h">' + neKindName(kind, true) + ' <span class="qe-dim">' + rows.length + '</span></h3><div class="table-shell"><div class="table-scroll"><table class="qe-table ne-table"><thead><tr class="qe-over"><th></th>' + groups.map(g => '<th colspan="' + g.n + '" class="qe-first">' + (g.n > 1 ? escapeHtml(g.name) : neHeadHtml(g.name)) + '</th>').join('') + (threat ? '<th class="qe-first">Calcolata' + at + '</th>' : '') + '<th class="qe-first">Sostituisce</th><th></th></tr><tr>'
    + th('id', 'ID') + F.map((f, i) => th(f.key, f.attacks ? 'Tipo' : f.label, first.has(i) ? 'qe-first' : '')).join('') + (threat ? th('threatIndex', 'Minaccia', 'qe-first') : '') + '<th class="qe-first">' + neHeadHtml('Dove si trova') + '</th><th></th></tr></thead><tbody>'
    + rows.map(e => '<tr data-ne-row="' + id(e.id) + '"><td class="nowrap" title="' + id(about(e)) + '"><strong>' + id(e.id) + '</strong>' + ' <button class="btn ghost small" data-ne="revert" style="padding:2px 6px;font-size:10px' + (neDirty(e) ? '' : ';visibility:hidden') + '" title="Ripristina i valori originali">↺</button>' + '</td>' + F.map((f, i) => cell(e, f, i)).join('')
      + (threat ? '<td class="num-cell qe-first" title="Vita totale ' + qeNum(e.ehp) + ' · danni al secondo ' + qeNum(e.dps) + '" style="color:var(--accent);font-weight:600">' + qeNum(e.threatIndex) + '</td>' : '') + '<td class="qe-first ne-where">' + neWhere(e) + '</td>'
      + '<td class="nowrap"><button class="btn ghost small" data-ne="copy" title="Crea un nuovo pawn con questi valori">Duplica</button>' + (NE.seeded.includes(e.id) ? '' : ' <button class="btn ghost small" data-ne="delete" title="Elimina">&#128465;</button>') + '</td></tr>').join('') + '</tbody></table></div></div>';
}
function renderNewEnemies(){
  const root = document.getElementById('panel-newenemies'), rows = neRows(), charted = rows.filter(e => e.threatIndex !== null), kinds = Object.keys(NE.kinds);
  const level = NE_LEVELS[neUi.level][0], at = neUi.level === 1 ? '' : ' a ' + level;
  qeKeepFocus(root, '<div class="stats">' + qeStat([['Pawn', NE.items.length, true], ...kinds.map(k => [neKindName(k, true), NE.items.filter(e => neKind(e.id) === k).length]), ['Modificati', NE.items.filter(neDirty).length, false, 'var(--r-legendary)']]) + '</div>'
    + '<div class="toolbar">' + qeSearch('neSearch', 'Cerca nome, fazione, arma o stile&hellip;', neUi.search)
    + '<select class="selbox" data-ne-kind title="Tipo di pawn">' + qeOpts([['', 'Tutti i pawn'], ...kinds.map(k => [k, neKindName(k, true)])], neUi.kind) + '</select>'
    + '<select class="selbox" data-ne-level title="Difficoltà del gioco usata per minaccia e grafici">' + qeOpts(NE_LEVELS.map((l, i) => [i, 'Difficoltà: ' + l[0]]), neUi.level) + '</select><button class="btn primary" data-ne="new">+ Nuovo pawn</button>'
    + '<span class="qe-dim">Il Nome è quello visibile in gioco. Nell\'ID lettera e numero indicano la classe: A01-A39 leggere, B40-B69 medie, C70-C99 pesanti. Clicca una cella per modificarla; — = il pawn non usa quel valore.</span>' + NE_LOCAL + '</div>'
    + neFormHtml()
    + '<div class="chart-row"><div class="chart-card"><div class="chart-head"><div class="chart-title">Indice di minaccia<span class="sub">&nbsp;&middot; &radic;(vita totale &times; danni al secondo), difficoltà ' + level + '. I fantasmi mancano: tolgono anima, non vita</span></div></div><div class="chart-legend" id="neClassLegend"></div><div class="chart-scroll"><svg id="neThreatChart"></svg></div></div>'
    + '<div class="chart-card"><div class="chart-head"><div class="chart-title">Sopravvivenza vs potenza di fuoco<span class="sub">&nbsp;&middot; EHP = vita totale (integrit&agrave; + scudo), DPS = danni al secondo, scala logaritmica, difficoltà ' + level + '</span></div></div><div class="chart-legend" id="neAreaLegend"><span class="qe-dim" style="font-size:11px">Difficoltà del pawn, per indice di minaccia:</span>' + NE_AREAS.map((a, i) => '<div class="lg-item"><span class="lg-sw" style="background:' + a[2] + '"></span>' + a[0] + ' (' + neAreaRange(i) + ')</div>').join('') + '<div style="flex-basis:100%;height:0"></div><span class="qe-dim" style="font-size:11px">Pallini, fazione:</span>' + [...new Map(charted.map(e => [e.chartName, e.chartColor]))].map(([n, c]) => '<div class="lg-item"><span class="lg-sw" style="border-radius:50%;background:' + c + '"></span>' + escapeHtml(n) + '</div>').join('') + '</div><div class="chart-scroll"><svg id="neScatterChart"></svg></div></div></div>'
    + (kinds.map(k => { const r = rows.filter(e => neKind(e.id) === k); return !r.length ? '' : neTable(k, r); }).join('') || '<div class="qe-note">Nessun pawn trovato.</div>'));
  renderEnemyThreatChart(charted, 'neThreatChart', 'neClassLegend');
  renderEnemyScatterChart(charted, 'neScatterChart', NE_AREAS);
}
function neRenderPage(page){ if(page === 'difficulty') renderDifficulty(); else if(page === 'nefactions') renderFactions(); else if(page === 'neloot') renderLoot(); else if(page === 'neabilities') renderAbilities(); else if(page === 'projdamage') renderProjectileDamage(); else if(page === 'nestyles') renderCombatStyles(); else if(page === 'neweapons') renderNewWeapons(); else if(page === 'newenemies') renderNewEnemies(); else return false; return true; }

/* ---- New Enemies › Danno proiettili (sola lettura): quanto vale un colpo su ogni tipo di bersaglio ---- */
const PD_TARGETS = [['SHIELD', 'Scudo'], ['HULL', 'Scafo'], ['ORGANIC', 'Creature'], ['GHOST', 'Fantasmi']];
let PD = { source: '', projectiles: [], bodies: [] }, pdUi = { search: '' };
async function loadProjectileDamage(){ PD = await apiGet('/api/projectile-damage'); }
// Effetto del moltiplicatore: più danno, meno danno, immune o danno pieno.
function pdEffect(v){ return v === undefined || v === 1 ? '' : v === 0 ? 'immune' : v > 1 ? 'più danno' : 'meno danno'; }
function pdCell(v){
  const e = pdEffect(v), c = { 'più danno': 'var(--good)', 'meno danno': 'var(--r-legendary)', immune: 'var(--danger)' }[e];
  return '<td class="num-cell nowrap qe-first" title="' + (v === undefined ? 'Non indicato nei dati: il gioco usa 1' : e || 'danno pieno') + '"' + (c ? ' style="color:' + c + ';font-weight:600"' : '') + '>&times; ' + qeNum(v === undefined ? 1 : v, 2) + (e ? ' <span class="qe-dim">' + e + '</span>' : '') + '</td>';
}
// Pawn che sparano questo proiettile ("weapons" = chiavi del catalogo armi).
function pdUsers(p, enemies){ const w = p.weapons || []; return enemies.filter(e => neWeaponsOf(e).some(k => w.includes(k))); }
// Moduli del giocatore: gli stessi dati, con le modifiche fatte nell'app, delle pagine Primary e Secondary.
function pdModules(){ return [...PRIMARY_ITEMS, ...SECONDARY_ITEMS]; }
// Danno al secondo di un modulo, con la stessa formula della colonna DPS: danno medio ÷ secondi tra i colpi × precisione × critici.
// Si parte sempre dal danno perché per le SHO-Gun la colonna DPS è vuota. Danno 0 o 1 = dati mai compilati: null.
function pdDps(m){
  const n = k => Number(m[k]) || 0; if(!(n('BaseDamageMax') > 1 && n('Rate') > 0)) return null;
  return (n('BaseDamageMin') + n('BaseDamageMax')) / 2 / n('Rate') * n('ProjectileAccuracy') * (1 + n('CritChance') * Math.max(0, n('CritDamage') - 1));
}
function pdModuleName(m){ return !m.Name || m.Name === '[C]' || m.Name === 'Not Found' ? m.ID : m.Name; }
// Il tipo del modulo e quello del proiettile non corrispondono (per esempio un laser che spara proiettili da gatling).
function pdMismatch(m, p){ const re = { Gatling: /^(Gatling|Gold)/, Laser: /^Laser/, Rocket: /^Rocket/, SonicShooter: /^SonicMatter/ }[m.WeaponClass]; return !!re && !re.test(p.id); }
function pdSpeed(p){ return !p.maxSpeed ? '—' : (p.startSpeed < p.maxSpeed ? qeNum(p.startSpeed) + ' → ' : '') + qeNum(p.maxSpeed); }
// Copia di un modulo che spara un altro proiettile (copyOf): in Unreal ha lo stesso nome e lo stesso ID dell'originale.
function pdCopyName(p, all){ const m = all.find(x => x.ID === p.copyOf); return (m ? pdModuleName(m) : p.copyOf) + ' (copia)'; }
// Moduli di un proiettile: in chiaro quelli con i dati compilati, gli altri contati (elenco nel suggerimento).
function pdModulesCell(p, all){
  if(p.copyOf) return '<td class="qe-first ne-where">' + escapeHtml(pdCopyName(p, all)) + '<div class="qe-dim">non è in negozi o inventario</div></td>';
  const mine = all.filter(m => p.modules.includes(m.ID)), ok = mine.filter(m => pdDps(m) !== null), rest = p.modules.filter(id => !ok.some(m => m.ID === id));
  const names = rest.map(id => { const m = mine.find(x => x.ID === id); return m && pdModuleName(m) !== id ? m.Name + ' (' + id + ')' : id; });
  return '<td class="qe-first ne-where">' + (ok.map(m => '<span title="' + escapeHtml(m.ID) + '">' + escapeHtml(pdModuleName(m)) + '</span>').join(', ') || (rest.length ? '' : '—'))
    + (rest.length ? '<div class="qe-dim" title="' + escapeHtml(names.join('\n')) + '">' + (ok.length ? '+ ' : '') + rest.length + ' senza danno compilato</div>' : '') + '</td>';
}
function renderProjectileDamage(){
  const root = document.getElementById('panel-projdamage'), q = pdUi.search.trim().toLowerCase(), all = pdModules(), mods = p => all.filter(m => p.modules.includes(m.ID));
  const hit = p => !q || JSON.stringify([p.id, p.name, p.group, p.weapons, p.modules, mods(p).map(m => m.Name), pdUsers(p, NE.items).map(e => [e.id, e.Name])]).toLowerCase().includes(q);
  const groups = [...new Set(PD.projectiles.map(p => p.group))], rows = PD.projectiles.filter(hit), th = l => '<th class="qe-first">' + neHeadHtml(l) + '</th>';
  qeKeepFocus(root, '<div class="toolbar">' + qeSearch('pdSearch', 'Cerca proiettile, modulo, arma o pawn&hellip;', pdUi.search)
    + '<span class="qe-dim">Danno di un colpo = danno dell\'arma &times; il valore del bersaglio. &times; 1 è il danno pieno, &times; 0 nessun danno. Vale per il giocatore e per i nemici. Quando lo scudo cede, il danno rimasto passa al corpo con il valore del corpo. Valori letti dal gioco, sola lettura.</span></div>'
    + (groups.map(g => { const r = rows.filter(p => p.group === g); return !r.length ? '' : '<h3 class="qe-h">' + escapeHtml(g) + '</h3><div class="table-shell"><div class="table-scroll"><table class="qe-table ne-table"><thead><tr><th>Proiettile</th>' + PD_TARGETS.map(t => th(t[1])).join('') + th('Velocità (cm/s)') + '<th>' + neHeadHtml('Durata (s)') + '</th>' + th('Moduli del giocatore') + th('Armi dei pawn') + th('Pawn che lo usano') + '</tr></thead><tbody>'
      + r.map(p => '<tr><td><strong>' + escapeHtml(p.name || p.id) + '</strong>' + (p.name ? '<div class="qe-dim mono">' + escapeHtml(p.id) + '</div>' : '') + '</td>' + PD_TARGETS.map(t => pdCell(p.damage[t[0]])).join('')
        + '<td class="num-cell nowrap qe-first"' + (p.startSpeed < p.maxSpeed ? ' title="Parte alla prima velocità e accelera fino alla seconda"' : '') + '>' + pdSpeed(p) + '</td><td class="num-cell" title="Dopo questo tempo il proiettile sparisce">' + qeNum(p.lifetime, 2) + '</td>' + pdModulesCell(p, all)
        + '<td class="qe-first">' + ((p.weapons || []).map(escapeHtml).join(', ') || '—') + '</td><td class="qe-first ne-where">' + (pdUsers(p, NE.items).map(e => escapeHtml(neLabel(e))).join(', ') || '—') + '</td></tr>').join('') + '</tbody></table></div></div>'; }).join('')
      || '<div class="qe-note">' + (PD.projectiles.length ? 'Nessun proiettile trovato.' : 'Dati non ancora letti dal gioco.') + '</div>') + pdModuleTables(q, all) + pdBodies(q));
}
// Danno al secondo di ogni modulo su ogni bersaglio, dal più forte; in fondo, chiusi, i moduli senza dati.
function pdModuleTables(q, all){
  const rows = all.map(m => ({ m, p: PD.projectiles.find(p => p.modules.includes(m.ID)), dps: pdDps(m) }))
    .concat(PD.projectiles.filter(p => p.copyOf).flatMap(p => all.filter(m => m.ID === p.copyOf).map(m => ({ m, p, dps: pdDps(m) }))))
    .filter(r => r.p && (!q || JSON.stringify([r.m.ID, r.m.Name, r.m.WeaponClass, r.p.id, r.p.name]).toLowerCase().includes(q)));
  const ok = rows.filter(r => r.dps !== null).sort((a, b) => b.dps - a.dps), no = rows.filter(r => r.dps === null); if(!rows.length) return '';
  const first = r => '<td class="nowrap"><strong>' + escapeHtml(r.p.copyOf ? pdCopyName(r.p, all) : pdModuleName(r.m)) + '</strong>' + (pdModuleName(r.m) !== r.m.ID ? '<div class="qe-dim mono">' + escapeHtml(r.m.ID) + '</div>' : '') + '</td><td>' + escapeHtml(r.m.WeaponClass) + '</td>'
    + '<td' + (pdMismatch(r.m, r.p) ? ' style="color:var(--r-legendary);font-weight:600" title="Il tipo del modulo non corrisponde al proiettile che spara"' : '') + '>' + escapeHtml(r.p.name || r.p.id) + (pdMismatch(r.m, r.p) ? ' (diverso dal tipo)' : '') + '</td>';
  const table = (head, body) => '<div class="table-shell"><div class="table-scroll"><table class="qe-table ne-table"><thead><tr><th>Modulo</th><th>Tipo</th><th>Proiettile</th>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div></div>';
  return '<h3 class="qe-h">Danno al secondo dei moduli del giocatore</h3><div class="qe-dim" style="margin-bottom:8px">Danno al secondo di un solo modulo &times; il valore del bersaglio. Conta danno medio, cadenza, precisione e colpi critici; non conta surriscaldamento, munizioni e ricarica, quindi nel gioco può essere più basso. La colonna Fantasmi vale per i nuovi GH_; i fantasmi originali contano come Scafo. Segue le modifiche fatte in Modules.</div>'
    + (ok.length ? table('<th class="qe-first">' + neHeadHtml('Danno pieno') + '</th>' + PD_TARGETS.map(t => '<th class="qe-first">' + t[1] + '</th>').join(''), ok.map(r => '<tr>' + first(r) + '<td class="num-cell qe-first">' + qeNum(r.dps) + '</td>' + PD_TARGETS.map(t => pdDpsCell(r.dps, r.p.damage[t[0]])).join('') + '</tr>').join('')) : '')
    + (no.length ? '<details class="pd-empty"' + (q ? ' open' : '') + ' style="margin-top:10px"><summary class="qe-dim" style="cursor:pointer">Moduli senza danno compilato (' + no.length + ')</summary><div class="qe-dim" style="margin:8px 0">Nei dati il danno è 0 o 1: non è un valore reale, va ancora scritto.</div>' + table('', no.map(r => '<tr>' + first(r) + '</tr>').join('')) + '</details>' : '');
}
function pdDpsCell(dps, mult){
  const v = mult === undefined ? 1 : mult, e = pdEffect(mult), c = { 'più danno': 'var(--good)', 'meno danno': 'var(--r-legendary)', immune: 'var(--danger)' }[e];
  return '<td class="num-cell nowrap qe-first" title="' + qeNum(dps) + ' × ' + qeNum(v, 2) + '"' + (c ? ' style="color:' + c + ';font-weight:600"' : '') + '>' + qeNum(dps * v) + '</td>';
}
// Quale colonna dei danni vale per ogni creatura (tipo di corpo misurato in gioco).
function pdBodies(q){
  const rows = PD.bodies.filter(b => !q || (b.id + ' ' + pdBodyName(b.body)).toLowerCase().includes(q)); if(!rows.length) return '';
  return '<h3 class="qe-h">Tipo di corpo delle creature</h3><div class="qe-dim" style="margin-bottom:8px">Dice quale colonna usare quando si colpisce il corpo. Misurato in gioco il 30/12/2026. I raider nuovi hanno tutti corpo Scafo. I fantasmi originali contano come Scafo; quelli nuovi (GH_) usano la colonna Fantasmi. Non misurati: Whale, Snake, Jellyfish e navi capitali.</div>'
    + '<div class="table-shell" style="width:fit-content;min-width:min(520px,100%);max-width:100%"><div class="table-scroll"><table class="qe-table"><thead><tr><th>Creatura</th><th class="qe-first">Colonna dei danni</th></tr></thead><tbody>' + rows.map(b => '<tr><td><strong>' + escapeHtml(b.id.replace(/_/g, ' ')) + '</strong></td><td class="qe-first">' + pdBodyName(b.body) + '</td></tr>').join('') + '</tbody></table></div></div>';
}
function pdBodyName(b){ return (PD_TARGETS.find(t => t[0] === b) || ['', b])[1]; }

/* ---- New Enemies › Weapons (sola lettura): una riga per arma del catalogo ---- */
let NS = { weapons: { fields: [], items: [] }, pawns: { fields: [], items: [] }, loot: { rules: [] } }, nsUi = { search: '' }; // pawns = dettagli nei suggerimenti della tabella Pawns
async function loadNewSheets(){ NS = await apiGet('/api/new-enemy-sheets'); }
// Valore leggibile: degli asset si vede solo il nome (percorso intero nel suggerimento), gli elenchi vanno una voce per riga.
function nsText(v){
  if(v === undefined || v === null || v === '') return '—';
  if(Array.isArray(v)) return v.length ? v.map(nsText).join('\n') : '—';
  if(typeof v === 'boolean') return v ? 'sì' : 'no';
  if(typeof v === 'number') return v.toLocaleString('it-IT', { maximumFractionDigits: 3 });
  if(typeof v === 'object') return Object.entries(v).map(([k, x]) => k + ' ' + nsText(x)).join(', ');
  return /^\/(Game|Engine)\//.test(v) ? v.split('/').pop().split('.')[0].replace(/^(BP|DA)_/, '') : v; // mai i prefissi degli asset
}
function nsCell(v, f){ return '<td class="' + (typeof v === 'number' ? 'num-cell' : f && f.wide ? 'ne-where' : '') + '" title="' + escapeHtml(typeof v === 'string' ? v : Array.isArray(v) ? v.join('\n') : '') + '">' + escapeHtml(nsText(v)).replace(/\n/g, '<br>') + '</td>'; }
function renderNewWeapons(){
  const d = NS.weapons, root = document.getElementById('panel-neweapons'), q = nsUi.search.trim().toLowerCase(), groups = [];
  d.fields.forEach(f => { const g = groups[groups.length - 1]; if(g && g.name === f.group) g.n++; else groups.push({ name: f.group, n: 1 }); });
  const rows = d.items.filter(r => !q || JSON.stringify(r).toLowerCase().includes(q)), head = neHeadHtml;
  const dmg = r => (PD.projectiles.find(p => (p.weapons || []).includes(r.id)) || { damage: {} }).damage;
  qeKeepFocus(root, '<div class="toolbar">' + qeSearch('nsSearch', 'Cerca arma, proiettile o effetto&hellip;', nsUi.search)
    + '<span class="qe-dim">Una riga per ogni arma che si può scegliere in Pawns. Danno minimo, massimo e colpi al secondo sono di ogni pawn e si cambiano lì. Valori letti da Unreal, sola lettura.</span></div>'
    + (!d.items.length ? '<div class="qe-note">Dati non ancora letti dal gioco.</div>' : '<div class="table-shell"><div class="table-scroll"><table class="qe-table ne-table"><thead><tr class="qe-over"><th></th>' + groups.map(g => '<th colspan="' + g.n + '" class="qe-first">' + (g.n > 1 ? escapeHtml(g.name) : head(g.name)) + '</th>').join('') + '<th colspan="4" class="qe-first">Danno per bersaglio</th><th class="qe-first"></th></tr><tr><th>Arma</th>'
      + d.fields.map(f => '<th>' + head(f.label) + '</th>').join('') + PD_TARGETS.map(t => '<th class="qe-first">' + t[1] + '</th>').join('') + '<th class="qe-first">' + head('Pawn che la usano') + '</th></tr></thead><tbody>'
      + (rows.map(r => '<tr><td class="nowrap"><strong>' + escapeHtml(r.id) + '</strong></td>' + d.fields.map(f => nsCell(r[f.key], f)).join('') + PD_TARGETS.map(t => pdCell(dmg(r)[t[0]])).join('')
        + '<td class="qe-first ne-where">' + (NE.items.filter(e => neWeaponsOf(e).includes(r.id)).map(e => escapeHtml(neLabel(e))).join(', ') || '—') + '</td></tr>').join('')
        || '<tr class="empty-row"><td colspan="' + (d.fields.length + 6) + '">Nessuna arma trovata.</td></tr>') + '</tbody></table></div></div>'));
}

/* ---- New Enemies › Abilities: attacchi speciali delle creature (SpecialAttacks), una riga per attacco, modificabili ---- */
let naUi = { search: '' };
function neAttackName(a){ const f = NE.attackFields.find(x => x.key === 'Type'); return (f && f.names[a.Type]) || a.Type; }
// Abilità dei fantasmi: per ora solo la sparizione, un campo di ogni fantasma.
function neGhostAbilities(q){
  const F = neFields('GH').filter(f => f.ability), id = escapeHtml, rows = NE.items.filter(e => neKind(e.id) === 'GH' && (!q || [e.id, e.Name, 'Sparizione'].some(v => String(v || '').toLowerCase().includes(q))));
  return !rows.length ? '' : '<h3 class="qe-h" style="margin:16px 0 4px">Fantasmi: sparizione</h3><div class="qe-dim" style="margin-bottom:8px">Ogni tanto il fantasma sparisce per poco tempo. Un attacco, un colpo o il radar lo fanno tornare.</div><div class="table-shell" style="width:fit-content;max-width:100%"><div class="table-scroll"><table class="qe-table ne-table"><thead><tr><th>Fantasma</th>'
    + F.map(f => '<th class="qe-first" title="' + id(f.help) + '">' + neHeadHtml(f.label) + '</th>').join('') + '</tr></thead><tbody>'
    + rows.map(e => '<tr data-ne-row="' + id(e.id) + '"><td class="nowrap"><strong>' + id(neLabel(e)) + '</strong></td>' + F.map(f => neCell(f, e[f.key], ' qe-first', 'data-ghost data-k="' + f.key + '"') + '</td>').join('') + '</tr>').join('') + '</tbody></table></div></div>';
}
function renderAbilities(){
  const root = document.getElementById('panel-neabilities'), q = naUi.search.trim().toLowerCase(), F = NE.attackFields, groups = [], id = escapeHtml;
  F.forEach((f, i) => { const g = groups[groups.length - 1]; if(g && g.name === f.group) g.n++; else groups.push({ name: f.group, n: 1, at: i }); });
  const first = new Set(groups.map(g => g.at)), all = NE.items.flatMap(e => (e.SpecialAttacks || []).map((a, n) => ({ e, a, n }))).sort((x, y) => x.e.id.localeCompare(y.e.id) || x.n - y.n);
  const rows = all.filter(({ e, a }) => !q || [e.id, e.Name, neAttackName(a)].some(v => String(v || '').toLowerCase().includes(q)));
  const changed = e => !!NE.originals[e.id] && !csSame(e.SpecialAttacks, NE.originals[e.id].SpecialAttacks);
  qeKeepFocus(root, '<div class="toolbar">' + qeSearch('naSearch', 'Cerca creatura o attacco&hellip;', naUi.search)
    + '<span class="qe-dim">Una riga per ogni attacco speciale di una creatura. Clicca una cella per modificarla; — = l\'attacco non usa quel valore. Contano nella Minaccia in Pawns.</span>' + NE_LOCAL + '</div>'
    + '<div class="table-shell" style="width:fit-content;max-width:100%"><div class="table-scroll"><table class="qe-table ne-table"><thead><tr class="qe-over"><th></th>' + groups.map(g => '<th colspan="' + g.n + '" class="qe-first">' + (g.n > 1 ? id(g.name) : '') + '</th>').join('') + '<th colspan="2" class="qe-first">Calcolata</th></tr><tr><th>Creatura</th>'
    + F.map((f, i) => '<th class="' + (first.has(i) ? 'qe-first' : '') + '" title="' + id(f.help || '') + '">' + neHeadHtml(f.label) + '</th>').join('') + '<th class="qe-first" title="Danno diviso l\'intervallo; per il raggio danno × 5 × durata. Stima, non misurata in gioco">' + neHeadHtml('Danni al secondo') + '</th><th title="Indice di minaccia della creatura a difficoltà Normale, con tutti i suoi attacchi">' + neHeadHtml('Minaccia creatura') + '</th></tr></thead><tbody>'
    + (rows.map(({ e, a, n }) => '<tr data-ne-row="' + id(e.id) + '" data-attack="' + n + '"><td class="nowrap" title="' + id(e.Name || '') + '"><strong>' + id(e.id) + '</strong> <button class="btn ghost small" data-na="pawn" style="padding:0 5px;font-size:10px" title="Apri questa creatura in Pawns">&#8599;</button> <button class="btn ghost small" data-na="revert" style="padding:2px 6px;font-size:10px' + (changed(e) ? '' : ';visibility:hidden') + '" title="Ripristina gli attacchi originali di questa creatura">↺</button></td>'
      + F.map((f, i) => neCell(f, a[f.key], first.has(i) ? ' qe-first' : '', 'data-k="' + f.key + '"') + '</td>').join('') + '<td class="num-cell qe-first">' + qeNum(neAttackDps(a)) + '</td><td class="num-cell" style="color:var(--accent);font-weight:600">' + qeNum(neStats(e, 1, neInfo(e.id).Muzzles || 1).threatIndex) + '</td></tr>').join('')
      || '<tr class="empty-row"><td colspan="' + (F.length + 3) + '">Nessun attacco trovato.</td></tr>') + '</tbody></table></div></div>' + neGhostAbilities(q));
}

/* ---- New Enemies › Fazioni: nome, colore e icona di ogni fazione, usati in Pawns e nei grafici ---- */
let FA = { items: [], originals: {} };
const FA_HOSTILE = { always: 'Sempre', rival: 'Solo se il giocatore ha scelto l\'altra fazione', never: 'No, all\'inizio il giocatore è dell\'Impero', undecided: 'No, regola non ancora decisa in Unreal' };
function faDirty(f){ return !csSame(f, FA.originals[f.id]); }
// Icona: sagoma riempita con il colore della fazione, oppure l'immagine com'è se non ha trasparenza; senza icona, l'iniziale su un tondo.
function faIcon(f, size){
  const box = 'display:inline-block;flex:none;vertical-align:-2px;width:' + size + 'px;height:' + size + 'px;';
  if(!f.Icon) return '<span aria-hidden="true" style="' + box + 'border-radius:50%;background:' + f.Color + ';color:' + hgContrast(f.Color) + ';font:700 ' + Math.round(size * .62) + 'px/' + size + 'px sans-serif;text-align:center">' + escapeHtml(f.Name[0].toUpperCase()) + '</span>';
  return '<span aria-hidden="true" style="' + box + (f.IconTint ? 'background:' + f.Color + ';-webkit-mask:url(' + f.Icon + ') center/contain no-repeat;mask:url(' + f.Icon + ') center/contain no-repeat' : 'background:url(' + f.Icon + ') center/contain no-repeat') + '"></span>';
}
function neBadge(e){ const f = faGet(neGroup(e)); if(!f) return '<span class="qe-dim">' + escapeHtml(neFaction(e.Faction)) + '</span>'; return '<span class="nowrap" title="' + escapeHtml('Ostile al giocatore: ' + FA_HOSTILE[f.hostile]) + '">' + faIcon(f, 15) + ' <span style="font-weight:600">' + escapeHtml(f.Name) + '</span></span>'; }
function renderFactions(){
  const root = document.getElementById('panel-nefactions'), used = FA.items.filter(f => NE.items.some(e => neGroup(e) === f.id));
  qeKeepFocus(root, '<div class="toolbar"><span class="qe-dim">Colore e icona si vedono in Pawns e nei suoi grafici. Clicca nome o colore per cambiarli. Creature e fantasmi non hanno fazione: attaccano sempre.</span><span class="ne-local">Nomi, colori e icone restano nell\'app</span>' + '</div>'
    + [['Usate dai pawn', used], ['Non usate da nessun pawn', FA.items.filter(f => !used.includes(f))]].filter(g => g[1].length).map(([title, list]) => '<h3 class="qe-h">' + title + ' <span class="qe-dim">' + list.length + '</span></h3><div class="table-shell" style="width:fit-content;max-width:100%"><div class="table-scroll"><table class="qe-table ne-table"><thead><tr><th>Fazione</th><th>Colore</th><th>Icona</th><th class="qe-first">Ostile al giocatore</th><th class="qe-first">Nell\'ID</th><th>In Unreal</th><th class="qe-first">Pawn</th><th></th></tr></thead><tbody>'
    + list.map(f => '<tr data-fa="' + f.id + '"><td class="editable-cell nowrap" title="Nome mostrato nell\'app"><strong>' + escapeHtml(f.Name) + '</strong></td><td><input type="color" value="' + f.Color + '" title="Colore di ' + escapeHtml(f.Name) + '" aria-label="Colore di ' + escapeHtml(f.Name) + '" style="width:38px;height:24px;padding:0;border:1px solid var(--border);border-radius:5px;background:none;cursor:pointer"> <span class="mono qe-dim">' + f.Color + '</span></td>'
      + '<td class="nowrap">' + faIcon(f, 26) + ' <button class="btn ghost small" data-fa-do="pick" title="Scegli un\'immagine: con lo sfondo trasparente prende il colore della fazione">' + (f.Icon ? 'Cambia' : 'Aggiungi') + '</button>' + (f.Icon ? ' <button class="btn ghost small" data-fa-do="clear" title="Togli l\'icona">Togli</button>' : '') + '<input type="file" accept="image/*" hidden></td>'
      + '<td class="qe-first">' + FA_HOSTILE[f.hostile] + '</td><td class="qe-first mono nowrap">' + Object.keys(NE.factions).filter(k => NE.factions[k] === f.unreal).sort((a, b) => (b === f.id) - (a === f.id)).map(k => 'RD_' + k).join('<br>') + '</td><td class="mono nowrap">' + f.unreal.replace('FACTION_', '') + '</td><td class="qe-first num-cell">' + (NE.items.filter(e => neGroup(e) === f.id).length || '—') + '</td>'
      + '<td><button class="btn ghost small" data-fa-do="revert" style="padding:2px 6px;font-size:10px' + (faDirty(f) ? '' : ';visibility:hidden') + '" title="Ripristina i valori originali">↺</button></td></tr>').join('') + '</tbody></table></div></div>').join(''));
}
async function faSend(url, method, body){
  try{
    const res = await apiFetch('/api/factions/' + url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), d = await res.json();
    if(res.ok) FA = d; else showToast('Modifica non riuscita: ' + (d.error || 'errore del server'));
  }catch(err){ showToast('Impossibile salvare la modifica'); }
  renderFactions(); renderDirtyPill();
}
// L'immagine scelta diventa un PNG di al massimo 96 pixel; con trasparenza vale come sagoma da colorare.
async function faUpload(id, file){
  try{
    const url = URL.createObjectURL(file), img = new Image(); await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
    const w = img.naturalWidth || 96, h = img.naturalHeight || 96, k = 96 / Math.max(w, h), c = document.createElement('canvas'); c.width = c.height = 96;
    const x = c.getContext('2d'), dw = w * k, dh = h * k, dx = (96 - dw) / 2, dy = (96 - dh) / 2; x.drawImage(img, dx, dy, dw, dh); URL.revokeObjectURL(url);
    const px = x.getImageData(Math.ceil(dx), Math.ceil(dy), Math.max(1, Math.floor(dw) - 1), Math.max(1, Math.floor(dh) - 1)).data; let clear = false; for(let i = 3; i < px.length; i += 4) if(px[i] < 128){ clear = true; break; }
    await faSend(id, 'PUT', { fields: { Icon: c.toDataURL('image/png'), IconTint: clear } });
  }catch(err){ showToast('Immagine non leggibile'); renderFactions(); }
}

/* ---- New Enemies › Bottino (temporanea): cosa lascia ogni pawn. Si sceglie la regola; il contenuto delle regole è quello di Unreal ---- */
let nlUi = { search: '' };
function nlRule(e, rules){ return e.LootRule === 'None' ? null : rules.find(r => r.id === e.LootRule) || { id: e.LootRule, chance: null, drops: [] }; }
function nlSum(r){ return r.drops.length ? r.drops.reduce((s, d) => s + d.chance, 0) : 1; }
function nlAmount(d){ return d.min === d.max ? qeNum(d.min) : qeNum(d.min) + ' – ' + qeNum(d.max); }
function renderLoot(){
  const root = document.getElementById('panel-neloot'), q = nlUi.search.trim().toLowerCase(), id = escapeHtml, rules = NS.loot.rules, pct = v => qeNum(v * 100, 1) + '%';
  const all = NE.items.map(e => ({ e, f: neField(e.id, 'LootRule'), r: nlRule(e, rules) })).filter(({ e, f, r }) => !q || [e.id, e.Name, f.names[e.LootRule], ...(r ? r.drops.map(d => d.name) : [])].some(v => String(v || '').toLowerCase().includes(q)));
  const yes = all.filter(x => x.r), no = all.filter(x => !x.r);
  const pawn = (e, n) => '<td class="nowrap"' + n + '><strong>' + id(e.id) + '</strong></td><td' + n + '>' + id(e.Name || '—') + '</td>', rule = (e, f, n) => neCell(f, e.LootRule, ' qe-first', 'data-k="LootRule"' + n) + '</td>';
  const table = (title, n, head, body) => !n ? '' : '<h3 class="qe-h">' + title + ' <span class="qe-dim">' + n + '</span></h3><div class="table-shell" style="width:fit-content;max-width:100%"><div class="table-scroll"><table class="qe-table ne-table"><thead><tr><th>Pawn</th><th>Nome</th><th class="qe-first">Regola</th>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div></div>';
  qeKeepFocus(root, '<div class="toolbar">' + qeSearch('nlSearch', 'Cerca pawn, regola o oggetto&hellip;', nlUi.search)
    + '<span class="qe-dim">Per ogni uccisione cade al massimo una voce, chiunque distrugga il pawn. Clicca la regola per cambiarla; le probabilità e le quantità arrivano da Unreal.</span>' + NE_LOCAL + '</div>'
    + table('Lasciano bottino', yes.length, '<th class="qe-first">' + neHeadHtml('Lascia qualcosa') + '</th><th class="qe-first">Oggetto</th><th>Probabilità</th><th>Quantità</th>', yes.map(({ e, f, r }) => {
      const drops = r.drops.length ? r.drops : [null], n = drops.length > 1 ? ' rowspan="' + drops.length + '"' : '';
      return drops.map((d, i) => '<tr data-ne-row="' + id(e.id) + '">' + (i ? '' : pawn(e, n) + rule(e, f, n) + '<td class="num-cell qe-first"' + n + '>' + (r.chance === null ? '—' : pct(r.chance)) + (nlSum(r) < .999 ? '<div class="qe-dim" title="Come il gioco usa il resto non è ancora verificato">voci: ' + pct(nlSum(r)) + ' in tutto</div>' : '') + '</td>')
        + (d ? '<td class="qe-first" title="' + id(d.item) + '">' + id(d.name) + '</td><td class="num-cell">' + pct(d.chance) + '</td><td class="num-cell nowrap">' + nlAmount(d) + '</td>' : '<td class="qe-first qe-dim" colspan="3">Contenuto non letto da Unreal</td>') + '</tr>').join('');
    }).join(''))
    + table('Senza bottino', no.length, '', no.map(({ e, f }) => '<tr data-ne-row="' + id(e.id) + '">' + pawn(e, '') + rule(e, f, '') + '</tr>').join(''))
    + (all.length ? '' : '<div class="qe-note">Nessun pawn trovato.</div>'));
}

/* ---- DATABASE › Difficoltà: parametri di DA_DifficultyConfig, cosa cambiano e se il gioco li legge. Si modificano Facile e Difficile; Normale è la base ---- */
let DF = { parameters: [] };
const DF_GROUPS = [['Enemies', 'Nemici'], ['Turrets', 'Torrette'], ['Player', 'Giocatore'], ['Economy', 'Economia']];
const DF_STATUS = { yes: ['Sì', 'var(--r-uncommon)'], partial: ['In parte', 'var(--text-dim)'], no: ['No', 'var(--text-dim)'] };
const DF_LEVELS = [['easy', 'Facile'], ['normal', 'Normale'], ['hard', 'Difficile']];
async function loadDifficulty(){ DF = await apiGet('/api/game-difficulty'); dfApplyLevels(DF); }
// Pawns usa gli stessi moltiplicatori di scafo e scudo mostrati qui.
function dfApplyLevels(d){ const get = k => d.parameters.find(p => p.group === 'Enemies' && p.key === k), hp = get('IntegrityMultiplier'), sh = get('ShieldMultiplier'); if(hp && sh) DF_LEVELS.forEach(([k], i) => { NE_LEVELS[i][1] = hp[k]; NE_LEVELS[i][2] = sh[k]; }); }
function dfGet(id){ return DF.parameters.find(p => p.id === id) || {}; }
function dfDirty(p){ return p.easy !== p.original.easy || p.hard !== p.original.hard; }
function dfShow(p, k){ const v = p[k]; return v === null ? 'valore proprio' : p.mode === 'override' ? Math.round(v * 100) + '%' : '×' + v.toLocaleString('it-IT', { maximumFractionDigits: 2 }); }
function renderDifficulty(){
  const id = escapeHtml, all = DF.parameters, st = s => all.filter(p => p.status === s).length;
  const cell = (p, k) => '<td' + (k === 'normal' ? '' : ' data-df="' + id(p.id) + '" data-k="' + k + '" title="' + id(p.unreal[k]) + ' · da ' + dfShow({ ...p, [k]: p.min }, k) + ' a ' + dfShow({ ...p, [k]: p.max }, k) + (p[k] !== p.original[k] ? ' · originale: ' + dfShow({ ...p, [k]: p.original[k] }, k) : '') + '"') + ' class="num-cell' + (k === 'normal' ? '' : ' editable-cell') + (k === 'easy' ? ' qe-first' : '') + (p[k] === null || p[k] === 1 && p.mode === 'multiply' && (k === 'normal' || p.original[k] === 1) ? ' qe-dim"' : '" style="font-weight:600;color:var(--' + (k !== 'normal' && p[k] !== p.original[k] ? 'accent' : 'text') + ')"') + '>' + dfShow(p, k) + '</td>';
  const row = p => '<tr><td title="' + id(p.group + '.' + p.key) + '"><strong>' + id(p.label) + '</strong>' + (dfDirty(p) ? ' <button class="btn ghost small" data-df-revert="' + id(p.id) + '" style="padding:2px 6px;font-size:10px" title="Ripristina i valori originali">↺</button>' : '') + '</td>' + DF_LEVELS.map(([k]) => cell(p, k)).join('')
    + '<td class="qe-first" style="white-space:normal">' + id(p.effect) + '</td><td class="qe-first nowrap"' + (p.usedBy.length ? ' title="Letto da: ' + id(p.usedBy.map(u => u.split('/').pop()).join(', ')) + '"' : '') + '><strong style="color:' + DF_STATUS[p.status][1] + '">' + DF_STATUS[p.status][0] + '</strong></td><td style="white-space:normal">' + id(p.appliesTo) + '</td></tr>';
  document.getElementById('panel-difficulty').innerHTML = '<div class="stats">' + qeStat([['Parametri', all.length, true], ['Con effetto', st('yes')], ['In parte', st('partial')], ['Senza effetto', st('no')], ['Modificati', all.filter(dfDirty).length]]) + '</div>'
    + '<div class="toolbar"><span class="qe-dim">Normale è la base del gioco. × moltiplica il valore di partenza; una percentuale lo sostituisce. Clicca Facile o Difficile per modificare. "Effetto oggi" viene dalla lettura dei file del gioco, non da una prova in gioco. Il gioco attuale usa questi valori: inviarli a Unreal e salvarli cambia la partita.</span>' + NE_LOCAL.replace('data-ue-open', 'data-ue-open="difficulty"') + '</div>'
    + DF_GROUPS.map(([g, name]) => '<h3 class="qe-h">' + name + ' <span class="qe-dim">' + all.filter(p => p.group === g).length + '</span></h3><div class="table-shell"><div class="table-scroll"><table class="qe-table" style="width:100%;table-layout:fixed"><colgroup><col style="width:17%"><col style="width:8%"><col style="width:9%"><col style="width:10%"><col style="width:26%"><col style="width:12%"><col style="width:18%"></colgroup><thead><tr><th>Parametro</th>' + DF_LEVELS.map(([k, n]) => '<th' + (k === 'easy' ? ' class="qe-first"' : '') + '>' + n + '</th>').join('') + '<th class="qe-first">Cosa cambia</th><th class="qe-first">Effetto oggi</th><th>Su chi</th></tr></thead><tbody>' + all.filter(p => p.group === g).map(row).join('') + '</tbody></table></div></div>').join('');
}

async function dfSend(url, method, body){
  try{
    const res = await apiFetch('/api/game-difficulty/' + url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), d = await res.json();
    if(res.ok){ DF = d; dfApplyLevels(DF); } else showToast('Modifica non riuscita: ' + (d.error || 'errore del server'));
  }catch(err){ showToast('Impossibile salvare la modifica'); }
  renderDifficulty(); renderDirtyPill();
}
// Le percentuali si scrivono come si leggono (65), nel database e in Unreal restano 0,65.
function dfEdit(td){ const p = DF.parameters.find(x => x.id === td.dataset.df), k = td.dataset.k, s = p.mode === 'override' ? 100 : 1; qeEditCell(td, Math.round(p[k] * s * 1e4) / 1e4, v => dfSend(p.id, 'PUT', { fields: { [k]: Math.round(v / s * 1e6) / 1e6 } })); }

/* ---- New Enemies › Combat Styles: numeri di ogni stile, valori comuni a tutti i pawn e stile di ogni pawn ---- */
let CS = { styles: [], styleParams: [], commonParams: [], items: {}, originals: {} };
function csSame(a, b){ return JSON.stringify(a) === JSON.stringify(b); }
function csDirtyIds(){ return Object.keys(CS.items).filter(id => Object.keys(CS.items[id]).some(k => !csSame(CS.items[id][k], CS.originals[id][k]))); }
function csName(id){ return (CS.styles.find(s => s.id === id) || { name: 'Valori comuni' }).name; }
function csShow(v){ return [].concat(v).map(n => qeNum(n, 2)).join(' – '); }
// Due numeri scritti in un campo solo ("10 - 15", "0,8 1,2"); null se non sono due.
function csPair(t){ const n = String(t).trim().split(/\s*[-–;]\s*|\s+/).map(x => x === '' ? NaN : Number(x.replace(',', '.'))); return n.length === 2 && n.every(Number.isFinite) ? n : null; }
function csLimits(p){ return p.max !== undefined ? 'Da ' + qeNum(p.min, 2) + ' a ' + qeNum(p.max, 2) : 'Minimo ' + qeNum(p.min, 2) + (p.suggestedMax !== undefined ? ', consigliato fino a ' + qeNum(p.suggestedMax, 2) : ''); }
function csCell(id, p){
  const v = CS.items[id][p.key], o = CS.originals[id][p.key], ch = !csSame(v, o);
  return '<td class="num-cell nowrap editable-cell qe-first" data-cs="' + id + '" data-k="' + p.key + '" title="' + p.key + ' · ' + csLimits(p) + (ch ? ' · originale: ' + csShow(o) : '') + '"' + (ch ? ' style="color:var(--accent);font-weight:600"' : '') + '>' + csShow(v) + '</td>';
}
function csRevert(id){ return '<button class="btn ghost small" data-cs-revert="' + id + '" style="padding:2px 6px;font-size:10px' + (csDirtyIds().includes(id) ? '' : ';visibility:hidden') + '" title="Ripristina i valori originali">↺</button>'; }
function csWhat(p){ return '<td><strong>' + escapeHtml(p.label) + '</strong>' + (p.pair ? '<div class="qe-dim">minimo – massimo</div>' : '') + '</td>'; }
function csHelp(p){ return '<td class="qe-first ne-help">' + escapeHtml(p.help) + '</td>'; }
function renderCombatStyles(){
  const root = document.getElementById('panel-nestyles'), f = NE.fields.find(x => x.key === 'CombatStyle'); if(!f) return;
  const table = (head, body) => '<div class="table-shell"><div class="table-scroll"><table class="qe-table ne-table"><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div></div>';
  qeKeepFocus(root, '<div class="toolbar"><span class="qe-dim">Lo stile decide come si muove un pawn in combattimento. Cambiare un numero cambia tutti i pawn con quello stile. Clicca una cella per modificarla; dove i numeri sono due, scrivi per esempio 10 - 15.</span>' + NE_LOCAL + '</div>'
    + '<h3 class="qe-h">Stili</h3>' + table('<th>Parametro</th>' + CS.styles.map(s => '<th class="qe-first">' + escapeHtml(s.name) + ' ' + csRevert(s.id) + '</th>').join('') + '<th>Unità</th><th class="qe-first">Cosa fa</th>',
      '<tr><td class="qe-dim">In breve</td>' + CS.styles.map(s => '<td class="qe-first ne-brief">' + escapeHtml(s.help) + '</td>').join('') + '<td></td><td class="qe-first"></td></tr>'
      + CS.styleParams.map(p => '<tr>' + csWhat(p) + CS.styles.map(s => csCell(s.id, p)).join('') + '<td>' + escapeHtml(p.unit) + '</td>' + csHelp(p) + '</tr>').join(''))
    + '<h3 class="qe-h">Stile di ogni pawn</h3>' + table('<th>Pawn</th><th>Nome</th><th class="qe-first">Stile</th>',
      NE.items.map(e => '<tr data-ne-row="' + escapeHtml(e.id) + '"><td class="nowrap"><strong>' + escapeHtml(e.id) + '</strong></td><td>' + escapeHtml(e.Name || '—') + '</td><td class="qe-first nowrap editable-cell" data-style title="Lo stesso campo di Pawns">' + neShow(f, e.CombatStyle) + '</td></tr>').join('')) + '<div class="qe-dim">I fantasmi usano lo stile solo per girare in gruppo: attacco, pausa e fuga sono nella tabella Pawns.</div>'
    + '<h3 class="qe-h">Valori comuni a tutti i pawn ' + csRevert('Common') + '</h3><div class="qe-dim" style="margin-bottom:8px">Valgono per ogni pawn, qualunque sia il suo stile.</div>'
    + table('<th>Parametro</th><th class="qe-first">Valore</th><th>Unità</th><th class="qe-first">Cosa fa</th>', [...new Set(CS.commonParams.map(p => p.group))].map(g => '<tr class="ne-group"><td colspan="4">' + escapeHtml(g) + '</td></tr>'
      + CS.commonParams.filter(p => p.group === g).map(p => '<tr>' + csWhat(p) + csCell('Common', p) + '<td>' + escapeHtml(p.unit) + '</td>' + csHelp(p) + '</tr>').join('')).join('')));
}
async function csSend(url, method, body){
  try{
    const res = await apiFetch('/api/combat-styles/' + url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), d = await res.json();
    if(res.ok) CS = d; else showToast('Modifica non riuscita: ' + (d.error || 'errore del server'));
  }catch(err){ showToast('Impossibile salvare la modifica'); }
  renderCombatStyles(); renderDirtyPill();
}
function csEdit(td){
  const id = td.dataset.cs, p = (id === 'Common' ? CS.commonParams : CS.styleParams).find(x => x.key === td.dataset.k), v = CS.items[id][p.key], save = x => csSend(id, 'PUT', { fields: { [p.key]: x } });
  if(!p.pair) return qeEditCell(td, v, save);
  neEditPair(td, v, save, renderCombatStyles);
}
function neEditPair(td, v, save, redraw){
  neEditText(td, v.map(n => String(n).replace('.', ',')).join(' - '), 40, t => { const n = csPair(t); if(n) save(n); else { showToast('Servono due numeri, per esempio 10 - 15'); redraw(); } });
}

// Invia una modifica e ridisegna; se il server la rifiuta mostra il motivo.
async function neSend(url, method, body){
  let ok = false;
  try{
    const res = await apiFetch('/api/new-enemies' + url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), d = await res.json();
    if(res.ok){ NE = d; ok = true; } else showToast('Modifica non riuscita: ' + (d.error || 'errore del server'));
  }catch(err){ showToast('Impossibile salvare la modifica'); }
  neRenderPage(activeSection); renderDirtyPill(); return ok;
}
function neEditText(td, value, max, save){
  if(td.querySelector('input')) return;
  const old = td.innerHTML, i = cellOverlay(td, '<input class="cell-input" type="text" maxlength="' + max + '" style="min-width:150px">'); let done = false; i.value = value; i.focus(); i.select();
  const end = ok => { if(done) return; done = true; const v = i.value.trim(); if(ok && v !== value) save(v); else td.innerHTML = old; };
  i.addEventListener('blur', () => end(true)); i.addEventListener('keydown', k => { if(k.key === 'Enter') end(true); if(k.key === 'Escape') end(false); });
}
// attack = posizione nell'elenco degli attacchi speciali, se la cella è di quella tabella.
function neEdit(td, id, f, attack){
  const e = NE.items.find(x => x.id === id), was0 = attack === undefined ? e[f.key] : e.SpecialAttacks[attack][f.key];
  const save = v => neSend('/' + encodeURIComponent(id), 'PUT', { fields: attack === undefined ? { [f.key]: v } : { SpecialAttacks: e.SpecialAttacks.map((a, i) => i === attack ? { ...a, [f.key]: v } : a) } });
  if(f.text) return neEditText(td, e[f.key], f.max, save);
  if(f.pair) return neEditPair(td, was0, save, () => neRenderPage(activeSection));
  if(!f.options && !f.bool) return qeEditCell(td, was0, save, f.nullable);
  const opts = f.bool ? [['true', 'sì'], ['false', 'no']] : f.options.map(o => [o, f.names ? f.names[o] : neFaction(o)]), was = String(was0);
  if(td.querySelector('select')) return;
  const old = td.innerHTML, s = cellOverlay(td, '<select class="cell-input">' + qeOpts(opts, was) + '</select>'); let done = false; s.focus();
  const end = ok => { if(done) return; done = true; if(ok && s.value !== was) save(f.bool ? s.value === 'true' : s.value); else td.innerHTML = old; };
  s.addEventListener('change', () => end(true)); s.addEventListener('blur', () => end(true)); s.addEventListener('keydown', k => { if(k.key === 'Escape') end(false); });
}
async function neAction(a, id){
  if(a === 'new' || a === 'copy') neOpenForm(id);
  else if(a === 'weapon') { nsUi.search = NE.items.find(e => e.id === id).MainWeapon; activeSection = 'neweapons'; renderAll(); }
  else if(a === 'abilities'){ naUi.search = id; activeSection = 'neabilities'; renderAll(); }
  else if(a === 'cancel'){ neUi.form = null; renderNewEnemies(); }
  else if(a === 'create'){
    const f = neUi.form, name = neFormName(f); if(!name) return showToast('Manca il nome');
    if(f.kind !== 'unique' && !neNumberOk(f.num)) return showToast('Lettera e numero non vanno insieme: A01-A39 leggere, B40-B69 medie, C70-C99 pesanti');
    if(await neSend('', 'POST', f.from ? { id: name, from: f.from } : { id: name })){ neUi.form = null; renderNewEnemies(); showToast('Aggiunto ' + name); }
  } else if(a === 'revert') neSend('/' + encodeURIComponent(id) + '/revert', 'POST');
  else if(a === 'delete' && confirm('Eliminare ' + id + ' dai pawn?')) neSend('/' + encodeURIComponent(id), 'DELETE');
}
/* ---- Confronto con Unreal (via agente): una riga per ogni valore diverso, con la direzione da scegliere ---- */
const UE_SIDES = { app: ['Cambiati nell\'app', 'send'], unreal: ['Cambiati in Unreal', 'take'], both: ['Cambiati in entrambi: scegli tu', ''] };
// Due fonti con lo stesso riquadro: i pawn e la difficoltà (quest'ultima cambia il gioco attuale, quindi porta un avviso).
const UE_SRC = { pawns: { url: '/api/new-enemies/unreal/', title: 'Pawn, attacchi e stili: app e Unreal', head: 'Pawn o stile' }, difficulty: { url: '/api/game-difficulty/unreal/', title: 'Difficoltà: app e Unreal', head: 'Parametro', warn: '<strong>Questi valori li usa il gioco attuale.</strong> Se li invii e salvi in Unreal, la partita cambia per tutti i nemici e per il giocatore.' },
  data: { url: '/api/unreal-data/', title: 'Dati del gioco: app e Unreal', head: 'ID', warn: '<strong>Questi dati li usa il gioco attuale.</strong> Se li invii e salvi in Unreal, la partita cambia. I pulsanti di Unreal che importano dal foglio Google li sovrascrivono.' } };
let ueState = null; // { src: 'pawns'|'difficulty'|'data', area (solo data: sezione mostrata), busy, error, data, choice: [''|'send'|'take'], done }
async function ueCall(url, body){
  const r = await apiFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }), d = await r.json().catch(() => ({}));
  if(!r.ok) throw Object.assign(new Error(d.error || 'Richiesta non riuscita'), { code: d.code });
  return d;
}
function ueValue(d, v){
  if(v === null || v === undefined) return '—';
  if(ueState.src === 'data') return typeof v === 'boolean' ? (v ? 'sì' : 'no') : typeof v === 'number' ? qeNum(v, 4) : escapeHtml(Array.isArray(v) ? v.join(', ') || '(vuoto)' : String(v) || '(vuoto)');
  if(d.kind === 'difficulty') return dfShow({ ...dfGet(d.id), value: v }, 'value');
  const f = d.kind === 'style' ? null : neField(d.id, d.key);
  if(f && f.attacks) return v.length + (v.length === 1 ? ' attacco' : ' attacchi');
  return f ? neShow(f, v) : csShow(v);
}
// Attacchi speciali: solo i valori diversi, uno per riga.
function ueAttackDiff(d){
  if(d.app.length !== d.unreal.length) return [];
  return d.app.flatMap((a, i) => NE.attackFields.filter(f => a[f.key] !== null && !csSame(a[f.key], d.unreal[i][f.key])).map(f => neAttackName(a) + ', ' + f.label + ': ' + [a, d.unreal[i]].map(x => f.pair ? csShow(x[f.key]) : f.names ? f.names[x[f.key]] || x[f.key] : qeNum(x[f.key], 2)).join(' nell\'app, ') + ' in Unreal'));
}
function ueRow(d, i, choice){
  const sub = d.key === 'SpecialAttacks' ? ueAttackDiff(d).map(t => '<div class="qe-dim">' + escapeHtml(t) + '</div>').join('') : '';
  const diff = d.kind === 'difficulty', name = diff ? (DF_GROUPS.find(g => g[0] === d.id.split('.')[0]) || [])[1] + ' · ' + d.label : d.kind === 'style' ? csName(d.id) : d.id;
  const wrap = ueState.src === 'data' ? 'ue-wrap' : 'nowrap';
  return '<tr><td' + (diff ? '' : ' class="nowrap"') + '><strong>' + escapeHtml(name) + '</strong></td><td>' + escapeHtml(diff ? d.group : [d.group !== d.label && d.group, d.label].filter(Boolean).join(' · ')) + (d.status === 'no' ? '<div class="qe-dim">oggi il gioco non lo legge</div>' : '') + sub + '</td><td class="num-cell ' + wrap + ' qe-first">' + ueValue(d, d.app) + '</td><td class="num-cell ' + wrap + '">' + ueValue(d, d.unreal) + '</td>'
    + '<td class="qe-first"><select class="selbox" data-ue-pick="' + i + '" title="Cosa fare di questo valore">' + qeOpts([d.canSend !== false && ['send', 'Invia a Unreal'], d.canTake !== false && ['take', 'Prendi da Unreal'], ['', 'Lascia così']].filter(Boolean), choice) + '</select></td></tr>';
}
// Con più sezioni si vede e si applica una sezione alla volta: non parte mai qualcosa che non è sullo schermo.
function ueSeen(d){ return !ueState.area || d.kind === ueState.area; }
function ueCount(){ const n = k => ueState.choice.filter((c, i) => c === k && ueSeen(ueState.data.diffs[i])).length; return [n('send'), n('take')]; }
function ueApplyLabel(){ const [s, t] = ueCount(); return !s && !t ? 'Nulla da applicare' : [s && 'Invia ' + s + ' a Unreal', t && 'prendi ' + t + ' da Unreal'].filter(Boolean).join(' e ').replace(/^p/, 'P'); }
function ueBody(){
  const u = ueState, d = u.data && u.area ? { ...u.data, ...u.data.parts.find(p => p.area === u.area), diffs: u.data.diffs } : u.data, note = (t, c) => '<p' + (c ? ' style="color:var(' + c + ')"' : '') + '>' + t + '</p>';
  if(u.busy) return note(u.busy);
  const agent = /^agent_(offline|rejected)$/.test(u.code || '') ? '<button class="btn primary small" data-ue="agent">Come collegare l\'agente</button>' : '';
  if(u.error) return note(escapeHtml(u.error), '--danger') + agent;
  const done = u.done ? note((u.done.written.length ? '<strong>' + u.done.written.length + ' valori scritti in Unreal, non ancora salvati.</strong> Per tenerli premi Ctrl+Maiusc+S nell\'Editor. ' : '') + (u.done.taken.length ? u.done.taken.length + ' valori presi da Unreal.' : ''), '--good')
    + (u.done.skipped.length ? note('Non applicati: ' + u.done.skipped.map(s => escapeHtml(s.id + ', ' + s.key + ': ' + s.reason)).join('; '), '--danger') : '')
    + (u.done.notDirty.length ? note('Attenzione: Unreal non segna come modificati ' + escapeHtml(u.done.notDirty.join(', ')) + '. Salvali a mano.', '--danger') : '') : '';
  const table = Object.entries(UE_SIDES).map(([side, [title]]) => { const r = d.diffs.map((x, i) => [x, i]).filter(([x]) => x.side === side && ueSeen(x)); return !r.length ? '' : '<h3 class="qe-h" style="margin:16px 0 10px">' + title + ' <span class="qe-dim">' + r.length + '</span></h3><div class="table-shell"><div class="table-scroll"><table class="qe-table ne-table"><thead><tr><th>' + UE_SRC[u.src].head + '</th><th>Valore</th><th class="qe-first">App</th><th>Unreal</th><th class="qe-first">Cosa fare</th></tr></thead><tbody>' + r.map(([x, i]) => ueRow(x, i, u.choice[i])).join('') + '</tbody></table></div></div>'; }).join('');
  if(d.error) d.compared = 0;
  const tabs = u.area ? '<div class="chips" style="margin:10px 0">' + u.data.parts.map(p => '<button class="chip' + (p.area === u.area ? ' active' : '') + '" data-ue-area="' + p.area + '">' + p.title + ' ' + (p.error ? '!' : p.diffs) + '</button>').join('') + '</div>' : '';
  const ids = (label, list, end) => !list.length ? '' : list.length < 20 ? note(label + ': ' + escapeHtml(list.join(', ')) + end) : '<details style="margin:0 0 12px"><summary>' + label + ': ' + list.length + '</summary>' + note(escapeHtml(list.join(', ')) + end) + '</details>';
  const intro = (d.note ? '<p class="qe-dim">' + escapeHtml(d.note) + '</p>' : '') + (d.error ? note(escapeHtml(d.error), '--danger') : '');
  return tabs + intro + (UE_SRC[u.src].warn && d.diffs.length ? note(UE_SRC[u.src].warn, '--r-legendary') : '') + done + (d.error ? '' : table || note(d.compared + ' valori confrontati: app e Unreal sono uguali.', u.done ? '' : '--good'))
    + ids('Solo nell\'app, senza Data Asset in Unreal', d.absent, '. Vanno creati in Unreal.')
    + ids('Solo in Unreal, non ancora nell\'app', d.extra, '.')
    + ids('Scritti male nell\'app, non confrontati', d.invalid || [], '.') + ids('Nomi doppi in Unreal', d.duplicates || [], '. Se non è chiaro quale sia quello giusto, non lo confronto.')
    + ids('Senza item interni in Unreal, non confrontati', d.empty || [], '.') + ids('Testi senza un posto riconosciuto in Unreal', d.other || [], '.')
    + (d.missing.length ? note('Campi non trovati in Unreal: ' + escapeHtml(d.missing.join(', ')) + '.') : '')
    + (d.unsaved.length && !u.done ? note('Modifiche non salvate nell\'Editor: ' + escapeHtml(d.unsaved.join(', ')) + '.') : '');
}
function ueRender(){
  let o = document.getElementById('ueOverlay'); if(!ueState){ if(o) o.remove(); return; }
  if(!o){ o = document.createElement('div'); o.id = 'ueOverlay'; o.style.cssText = 'position:fixed;inset:0;z-index:9400;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;padding:16px'; document.body.appendChild(o); }
  const list = ueState.data && !ueState.busy && !ueState.error && ueState.data.diffs.length, [s, t] = list ? ueCount() : [0, 0];
  o.innerHTML = '<div role="dialog" aria-label="Confronto con Unreal" style="background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:22px;width:100%;max-width:980px;max-height:90vh;display:flex;flex-direction:column;color:var(--text);line-height:1.5"><h3 style="margin:0 0 4px">' + UE_SRC[ueState.src].title + '</h3><div style="overflow:auto;flex:1">' + ueBody() + '</div>'
    + '<div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">' + (list ? '<button class="btn primary" data-ue="apply"' + (s + t ? '' : ' disabled') + '>' + ueApplyLabel() + '</button>' : '') + '<button class="btn ghost" data-ue="again"' + (ueState.busy ? ' disabled' : '') + '>Confronta di nuovo</button><button class="btn ghost" data-ue="close">Chiudi</button></div></div>';
}
// Una sezione per volta: ogni lettura è breve e, se una non riesce, le altre si vedono lo stesso. only = rilegge solo quella e tiene le altre.
async function ueReadAll(me, only){
  const old = me.old, areas = (await apiGet('/api/unreal-data/areas')).areas, out = { parts: [], diffs: [], compared: 0, missing: [], unsaved: [] };
  for(const [i, a] of areas.entries()){
    let d = old && only && a.id !== only ? { parts: old.parts.filter(p => p.area === a.id), diffs: old.diffs.filter(x => x.kind === a.id) } : null;
    if(!d){
      if(ueState !== me) return out; me.busy = 'Leggo da Unreal ' + escapeHtml(a.title) + ' (' + (i + 1) + ' di ' + areas.length + ')&hellip;'; ueRender();
      try{ d = await ueCall('/api/unreal-data/preview', { areas: [a.id] }); }
      catch(err){ if(/^agent_|^play$/.test(err.code || '') || !out.parts.length && !i) throw err; d = { parts: [{ area: a.id, title: a.title, rows: 0, compared: 0, diffs: 0, invalid: [], absent: [], extra: [], duplicates: [], missing: [], unsaved: [], error: err.message }], diffs: [] }; }
    }
    out.parts.push(...d.parts); out.diffs.push(...d.diffs);
  }
  return out;
}
async function ueCompare(src, done){
  const prev = ueState && ueState.src === src ? ueState : {}, was = prev.area || '', me = ueState = { src, old: prev.data || prev.old, reload: prev.reload, busy: 'Leggo i valori da Unreal&hellip;', done }; ueRender();
  try{ const data = src === 'data' ? await ueReadAll(me, was && done ? was : '') : await ueCall(UE_SRC[src].url + 'preview'); if(ueState !== me) return; Object.assign(me, { busy: '', data, area: data.parts ? was || (data.parts.find(p => p.diffs) || data.parts[0]).area : '', choice: data.diffs.map(d => { const c = UE_SIDES[d.side][1]; return c === 'send' && d.canSend === false || c === 'take' && (d.canTake === false || d.emptyInUnreal) ? '' : c; }) }); }
  catch(err){ if(ueState !== me) return; Object.assign(me, { busy: '', error: (done && done.written.length ? done.written.length + ' valori scritti in Unreal, ma la rilettura non è riuscita. ' : '') + err.message, code: err.code }); }
  ueRender();
}
async function ueApply(){
  const me = ueState, pick = k => me.data.diffs.filter((d, i) => me.choice[i] === k && ueSeen(d)).map(({ kind, id, key, was }) => ({ kind, id, key, was })), body = { send: pick('send'), take: pick('take') };
  me.busy = 'Applico le scelte&hellip;'; ueRender();
  try{ const done = await ueCall(UE_SRC[me.src].url + 'apply', body); if(done.taken.length){ if(me.src === 'data') await ueReload(me.area); else if(me.src === 'difficulty'){ await loadDifficulty(); renderDifficulty(); } else { await loadNewEnemies(); neRefresh(); } renderDirtyPill(); } if(ueState === me) await ueCompare(me.src, done); }
  catch(err){ Object.assign(me, { busy: '', error: err.message, code: err.code }); if(ueState === me) ueRender(); }
}
async function ueReload(area){
  if(area === 'entities') await loadEntities(); else if(area === 'modules') await loadModulesSheet(); else if(!['cargo', 'items'].includes(area)){ ueState.reload = true; return; } else for(const v of Object.values(TAB_VIEWS)) if(v.tab === area) await v.load();
  renderAll();
}
function neRefresh(){ renderNewEnemies(); renderAbilities(); renderCombatStyles(); renderLoot(); }
function ueInit(){
  document.addEventListener('click', e => {
    const open = e.target.closest('[data-ue-open]'); if(open) return ueCompare(open.dataset.ueOpen || 'pawns');
    const ar = e.target.closest('#ueOverlay [data-ue-area]'); if(ar){ ueState.area = ar.dataset.ueArea; ueState.done = null; return ueRender(); }
    const b = e.target.closest('#ueOverlay [data-ue]'); if(!b) return; const a = b.dataset.ue;
    if(a === 'close'){ const reload = ueState.reload; ueState = null; ueRender(); if(reload) location.reload(); } else if(a === 'again') ueCompare(ueState.src); else if(a === 'apply') ueApply(); else if(a === 'agent'){ ueState = null; ueRender(); showAgentHelp(); }
  });
  document.addEventListener('change', e => { const s = e.target.closest('#ueOverlay [data-ue-pick]'); if(!s) return; ueState.choice[Number(s.dataset.uePick)] = s.value; const [x, y] = ueCount(), b = document.querySelector('#ueOverlay [data-ue="apply"]'); b.textContent = ueApplyLabel(); b.disabled = !(x + y); });
}
function neInit(){
  ueInit();
  const p = document.getElementById('panel-newenemies');
  document.getElementById('panel-projdamage').addEventListener('input', e => { if(e.target.id === 'pdSearch'){ pdUi.search = e.target.value; renderProjectileDamage(); } });
  document.getElementById('panel-neweapons').addEventListener('input', e => { if(e.target.id === 'nsSearch'){ nsUi.search = e.target.value; renderNewWeapons(); } });
  const fa = document.getElementById('panel-nefactions');
  fa.addEventListener('change', e => { const row = e.target.closest('[data-fa]'); if(!row) return;
    if(e.target.type === 'color') faSend(row.dataset.fa, 'PUT', { fields: { Color: e.target.value } });
    else if(e.target.type === 'file' && e.target.files[0]) faUpload(row.dataset.fa, e.target.files[0]); });
  fa.addEventListener('click', e => { const row = e.target.closest('[data-fa]'), b = e.target.closest('[data-fa-do]'), td = e.target.closest('td.editable-cell'); if(!row) return; const id = row.dataset.fa;
    if(b && b.dataset.faDo === 'revert') faSend(id + '/revert', 'POST');
    else if(b && b.dataset.faDo === 'clear') faSend(id, 'PUT', { fields: { Icon: '' } });
    else if(b) row.querySelector('input[type=file]').click();
    else if(td && !e.target.closest('input')) neEditText(td, faGet(id).Name, 40, v => v ? faSend(id, 'PUT', { fields: { Name: v } }) : renderFactions()); });
  document.getElementById('panel-difficulty').addEventListener('click', e => { const b = e.target.closest('[data-df-revert]'), td = e.target.closest('td[data-df]'); if(b) dfSend(b.dataset.dfRevert + '/revert', 'POST'); else if(td && !e.target.closest('input')) dfEdit(td); });
  const nl = document.getElementById('panel-neloot');
  nl.addEventListener('input', e => { if(e.target.id === 'nlSearch'){ nlUi.search = e.target.value; renderLoot(); } });
  nl.addEventListener('click', e => { const td = e.target.closest('td.editable-cell'); if(td && !e.target.closest('input,select')){ const id = td.closest('[data-ne-row]').dataset.neRow; neEdit(td, id, neField(id, 'LootRule')); } });
  const ab = document.getElementById('panel-neabilities');
  ab.addEventListener('input', e => { if(e.target.id === 'naSearch'){ naUi.search = e.target.value; renderAbilities(); } });
  ab.addEventListener('click', e => {
    const row = e.target.closest('[data-ne-row]'), b = e.target.closest('[data-na]'), td = e.target.closest('td.editable-cell'); if(!row) return;
    const id = row.dataset.neRow;
    if(b && b.dataset.na === 'revert') neSend('/' + encodeURIComponent(id), 'PUT', { fields: { SpecialAttacks: NE.originals[id].SpecialAttacks } });
    else if(b){ neUi.search = id; neUi.kind = ''; activeSection = 'newenemies'; renderAll(); }
    else if(td && !e.target.closest('input,select')) neEdit(td, id, 'ghost' in td.dataset ? neField(id, td.dataset.k) : NE.attackFields.find(f => f.key === td.dataset.k), 'ghost' in td.dataset ? undefined : Number(row.dataset.attack));
  });
  document.getElementById('panel-nestyles').addEventListener('click', e => {
    const r = e.target.closest('[data-cs-revert]'), td = e.target.closest('td.editable-cell');
    if(r) csSend(r.dataset.csRevert + '/revert', 'POST');
    else if(!td || e.target.closest('input,select')) return;
    else if(td.dataset.cs) csEdit(td); else neEdit(td, td.closest('[data-ne-row]').dataset.neRow, NE.fields.find(f => f.key === 'CombatStyle'));
  });
  p.addEventListener('input', e => {
    const k = e.target.dataset.nf;
    if(k && neUi.form){ neUi.form[k] = e.target.value; if(k === 'kind') neUi.form.who = e.target.value === 'raider' ? 'Iron' : ''; if(k !== 'num') neFormNumber(neUi.form); else { neUi.form.num = e.target.value.toUpperCase(); if(/^[ABC]/.test(neUi.form.num)) neUi.form.cls = neUi.form.num[0]; } renderNewEnemies(); return; }
    if(e.target.id === 'neSearch'){ neUi.search = e.target.value; renderNewEnemies(); } });
  p.addEventListener('change', e => { if(e.target.hasAttribute('data-ne-level')){ neUi.level = Number(e.target.value); renderNewEnemies(); } if(e.target.hasAttribute('data-ne-kind')){ neUi.kind = e.target.value; renderNewEnemies(); } });
  p.addEventListener('click', e => {
    const row = e.target.closest('[data-ne-row]'), id = row && row.dataset.neRow, b = e.target.closest('[data-ne]'), s = e.target.closest('[data-ne-sort]'), td = e.target.closest('td.editable-cell');
    if(b) neAction(b.dataset.ne, id);
    else if(s){ const k = s.dataset.neSort; if(neUi.sortKey === k) neUi.sortDir *= -1; else { neUi.sortKey = k; neUi.sortDir = k === 'id' ? 1 : -1; } renderNewEnemies(); }
    else if(td && !e.target.closest('input,select')) neEdit(td, id, neField(id, td.dataset.k));
  });
}
if(typeof module !== 'undefined') module.exports = { NE_LEVELS, dfShow, dfApplyLevels, neNumberOk, NE_AREAS, neArea, neAttackDps, neStats, neKind, neWeaponClass, neNextNumber, neFormName, neHead, pdEffect, pdUsers, pdDps, pdMismatch, nsText, csPair, neWeaponsOf, neLabel, nlRule, nlSum };
