/* Scheda DATABASE › New Enemies: Pawns (raider, creature e fantasmi, un Data Asset ciascuno, senza tier), Weapons, Combat Styles e Danno proiettili.
   Va caricato PRIMA dello script di hellgalaxy.html (solo dichiarazioni, come quest_enemy.js).
   Le colonne arrivano dal server (FIELDS in scripts/new_enemies.js); i grafici sono gli stessi di Enemies. */
// Moltiplicatori di vita e scudo misurati in gioco il 29/12/2026 (DA_DifficultyConfig); i danni non cambiano.
const NE_LEVELS = [['Facile', .5, .25], ['Normale', 1, 1], ['Difficile', 3, 2]];
let NE = { items: [], originals: {}, seeded: [], fields: [], attackFields: [], kinds: {}, factions: {} };
let neUi = { search: '', kind: '', level: 1, sortKey: 'threatIndex', sortDir: -1, form: null };

async function loadNewEnemies(){ [NE, CS] = await Promise.all([apiGet('/api/new-enemies'), apiGet('/api/combat-styles')]); }
// Tipo di pawn dal prefisso dell'ID e campi di quel tipo.
function neKind(id){ const k = id.slice(0, 3); return k === 'CR_' ? 'CR' : k === 'GH_' ? 'GH' : 'RD'; }
function neFields(kind){ return NE.fields.filter(f => f.kinds.includes(kind)); }
function neField(id, key){ return neFields(neKind(id)).find(f => f.key === key); }
function neDirty(e){ const o = NE.originals[e.id]; return !!o && neFields(neKind(e.id)).some(f => !csSame(o[f.key], e[f.key])); }
function neDirtyCount(){ return NE.items.filter(neDirty).length + csDirtyIds().length; }
function neLocalChanges(add, diff){ NE.items.filter(neDirty).forEach(e => add('New Enemies › Pawns', e.id, diff(neFlat(e), neFlat(NE.originals[e.id]), neFields(neKind(e.id)).map(f => f.key)), '/api/new-enemies/' + encodeURIComponent(e.id) + '/revert'));
  csDirtyIds().forEach(id => add('New Enemies › Combat Styles', csName(id), diff(CS.items[id], CS.originals[id], Object.keys(CS.items[id])), '/api/combat-styles/' + id + '/revert')); }
function neFlat(e){ return e.SpecialAttacks ? { ...e, SpecialAttacks: JSON.stringify(e.SpecialAttacks) } : e; }
async function neResetAll(){ NE = await apiSend('/api/new-enemies/reset-all', 'POST'); CS = await apiSend('/api/combat-styles/reset-all', 'POST'); }
const NE_LOCAL = '<span class="ne-local" title="L\'invio dei valori a Unreal non è ancora attivo">Solo nell\'app: le modifiche non arrivano ancora in Unreal</span>';
// Armi usate da un pawn: la principale, quella dello scatto e, se lancia razzi, il suo tipo di razzo (None = quello comune).
function neWeaponsOf(e){ return [...new Set([e.MainWeapon, e.DashWeapon].filter(w => w && w !== 'None'))].concat(e.RocketsPerLaunch > 0 ? [!e.RocketWeapon || e.RocketWeapon === 'None' ? 'Rocket' : e.RocketWeapon] : []); }

// Danni al secondo. Raider: arma principale più razzi (danno di una salva diviso l'intervallo).
// Creature: somma degli attacchi possibili alla distanza migliore; il raggio colpisce 5 volte al secondo. Fantasmi: null, tolgono anima e non vita.
function neDps(e, muzzles = 1){
  const kind = neKind(e.id), avg = (e.MinDamage + e.MaxDamage) / 2, per = s => Math.max(s, .1);
  if(kind === 'GH') return null;
  if(kind === 'RD') return avg * e.ShotsPerSecond * e.Accuracy + e.RocketsPerLaunch * e.RocketDamage / e.RocketInterval;
  const list = (e.SpecialAttacks || []).map(a => ({ range: a.Range, dps: a.Damage * (a.Type === 'BEAM' ? 5 * a.Duration : 1) / per(a.Interval) }));
  if(e.MainWeapon !== 'None' && e.AttackInterval !== null) list.push({ range: [0, e.AttackRange || 0], dps: avg * (e.BurstDuration > 0 ? e.BurstDuration * e.BurstShotsPerSecond : muzzles) / per(e.AttackInterval) });
  return Math.max(0, ...list.map(x => (x.range[0] + x.range[1]) / 2).map(d => list.filter(x => x.range[0] <= d && d <= x.range[1]).reduce((s, x) => s + x.dps, 0)));
}
function neInfo(id){ return NS.pawns.items.find(x => x.id === id) || {}; }
// Valori dei grafici, con le formule di Enemies.
function neStats(e, level, muzzles){
  const [, hp, sh] = NE_LEVELS[level === undefined ? 1 : level], ehp = e.Integrity * hp + e.Shield * sh, dps = neDps(e, muzzles);
  return { ehp, dps, threatIndex: dps === null ? null : Math.round(Math.sqrt(ehp * Math.max(dps, 1))) };
}
// Fazione scritta nel nome (RD_<Fazione>_<numero>): in quel caso il campo Fazione è bloccato.
function neNameFaction(id, factions){ const m = id.match(/^RD_([A-Za-z]+)_\d{3}$/); return (m && factions[m[1]]) || ''; }
// La prima cifra del numero è la classe di pericolosità.
const NE_CLASSES = [['0', 'Leggera (0xx)'], ['1', 'Media (1xx)'], ['2', 'Pesante (2xx)']];
// Prossimo numero libero nella fascia della classe: a scaglioni di 10 dopo il più alto (010 = il più debole); '' se la fascia è piena.
function neNextNumber(ids, prefix, cls){
  const base = Number(cls || 0) * 100, used = ids.filter(i => i.startsWith(prefix + '_')).map(i => i.slice(prefix.length + 1)).filter(n => /^\d{3}$/.test(n)).map(Number).filter(n => n >= base && n < base + 100);
  let n = (Math.floor(Math.max(base, ...used) / 10) + 1) * 10;
  if(n >= base + 100){ n = base + 1; while(used.includes(n)) n++; }
  return n < base + 100 ? String(n).padStart(3, '0') : '';
}
const NE_PREFIX = { raider: 'RD_', creature: 'CR_', ghost: 'GH_', unique: 'RD_' };
function neFormName(f){ const who = f.who.trim(); return !who ? '' : f.kind === 'unique' ? 'RD_' + who : NE_PREFIX[f.kind] + who + '_' + f.num; }
function neFormNumber(f){ f.num = neNextNumber(NE.items.map(e => e.id), NE_PREFIX[f.kind] + f.who.trim(), f.cls); }
function neOpenForm(from){
  const m = (from || '').match(/^(RD|CR|GH)_([A-Za-z]+)(_\d{3})?$/), src = NE.items.find(e => e.id === from);
  const kind = m && m[1] === 'CR' ? 'creature' : m && m[1] === 'GH' ? 'ghost' : m && !m[3] ? 'unique' : 'raider';
  const byFaction = src && Object.keys(NE.factions).find(k => NE.factions[k] === src.Faction);
  neUi.form = { from: from || '', kind, who: kind === 'raider' ? (byFaction || 'Iron') : kind === 'creature' || kind === 'ghost' ? m[2] : '', cls: m && m[3] && m[3][1] < '3' ? m[3][1] : '0', num: '010' };
  neFormNumber(neUi.form); renderNewEnemies(); document.getElementById('neForm').scrollIntoView({ block: 'center' });
}
function neFormHtml(){
  const f = neUi.form; if(!f) return ''; const name = neFormName(f);
  return '<div class="chart-card" id="neForm"><div class="chart-head"><div class="chart-title">' + (f.from ? 'Duplica ' + escapeHtml(f.from) : 'Nuovo pawn') + '</div></div><div class="toolbar">'
    + '<select class="selbox" data-nf="kind">' + qeOpts([['raider', 'Raider di una fazione'], ['creature', 'Creatura'], ['ghost', 'Fantasma'], ['unique', 'Raider unico']], f.kind) + '</select>'
    + (f.kind === 'raider' ? '<select class="selbox" data-nf="who" title="Fazione">' + qeOpts(Object.keys(NE.factions).map(k => [k, k]), f.who) + '</select>'
      : '<input type="text" class="cell-input" style="width:auto;border:1px solid var(--border);border-radius:6px;padding:7px 9px" id="neFormWho" data-nf="who" maxlength="40" placeholder="' + ({ creature: 'Specie, es. Zanion', ghost: 'Tipo, es. Mask' }[f.kind] || 'Nome proprio, es. Jammer') + '" value="' + escapeHtml(f.who) + '">')
    + (f.kind === 'unique' ? '' : '<select class="selbox" data-nf="cls" title="Classe di pericolosità">' + qeOpts(NE_CLASSES, f.cls) + '</select><input type="text" class="cell-input" style="width:auto;border:1px solid var(--border);border-radius:6px;padding:7px 9px" data-nf="num" id="neFormNum" maxlength="3" size="4" title="Tre cifre, a scaglioni di 10: la prima è la classe, le altre due la forza nella classe" value="' + escapeHtml(f.num) + '">')
    + '<span class="mono" id="neFormName">' + escapeHtml(name ? 'ID ' + name : '—') + '</span><button class="btn primary" data-ne="create">Crea</button><button class="btn ghost" data-ne="cancel">Annulla</button></div>'
    + '<div class="qe-dim">' + (f.kind === 'raider' ? 'La fazione del nome resta fissa: per cambiarla si duplica il pawn.' : f.kind !== 'unique' ? 'Il numero indica classe e forza: 010 è il più debole.' : 'Per i raider unici: la fazione resta modificabile.') + '</div></div>';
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
  return NE.items.map(e => ({ ...e, ...neStats(e, neUi.level, neInfo(e.id).Muzzles || 1), weaponClass: neWeaponClass(e.MainWeapon) }))
    .filter(e => (!neUi.kind || neKind(e.id) === neUi.kind) && (!q || [e.id, e.Name, neFaction(e.Faction), e.MainWeapon, e.CombatStyle].some(v => String(v || '').toLowerCase().includes(q))))
    .sort((a, b) => (typeof a[k] === 'string' ? a[k].localeCompare(b[k]) : a[k] - b[k]) * neUi.sortDir || a.id.localeCompare(b.id));
}
function neFaction(v){ return v === 'FACTION_PIRATES' ? 'BATIKI' : v.replace('FACTION_', ''); } // stessa fazione, nome scelto dal progetto
function neShow(f, v){ return v === null ? '—' : f.pair ? csShow(v) : f.text ? escapeHtml(v || '—') : f.bool ? (v ? 'sì' : 'no') : f.names ? escapeHtml(f.names[v] || v) : f.options ? escapeHtml(f.key === 'Faction' ? neFaction(v) : v) : f.pct ? qeNum(v * 100, 1) + '%' : qeNum(v, 2); }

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
  const F = neFields(kind).filter(f => !f.attacks), groups = [], id = escapeHtml, threat = kind !== 'GH', at = neUi.level === 1 ? '' : ' a ' + NE_LEVELS[neUi.level][0];
  F.forEach((f, i) => { const g = groups[groups.length - 1]; if(g && g.name === f.group) g.n++; else groups.push({ name: f.group, n: 1, at: i }); });
  const first = new Set(groups.map(g => g.at));
  const th = (k, l, cls) => '<th data-ne-sort="' + k + '" class="' + (cls || '') + (neUi.sortKey === k ? ' sorted' : '') + '" style="cursor:pointer">' + neHeadHtml(l) + '<span class="arrow">' + (neUi.sortKey === k ? (neUi.sortDir === 1 ? '↑' : '↓') : '') + '</span></th>';
  const fixed = (e, f, cls) => { const same = neNameFaction(e.id, NE.factions) === e[f.key]; return '<td class="nowrap' + cls + '" title="' + id((same ? 'Fissa: è nel nome. Per cambiarla duplica il pawn.' : 'Fissa. In Unreal è diversa da quella del nome.') + (neInfo(e.id).Hostility ? ' · ' + neInfo(e.id).Hostility : '')) + '">' + neShow(f, e[f.key]) + '<br><span class="qe-dim">fissa</span></td>'; };
  const cell = (e, f, i) => {
    const cls = first.has(i) ? ' qe-first' : '', info = neInfo(e.id), o = NE.originals[e.id] || {};
    if(f.key === 'Faction' && neNameFaction(e.id, NE.factions)) return fixed(e, f, cls);
    const extra = f.key === 'LootRule' && o.LootRule === e.LootRule ? info.Loot : f.key === 'Faction' ? info.Hostility : '';
    return neCell(f, e[f.key], cls, 'data-k="' + f.key + '"', extra) + (f.key === 'MainWeapon' && e.MainWeapon !== 'None' ? ' <button class="btn ghost small" data-ne="weapon" style="padding:0 5px;font-size:10px" title="Apri i dati di quest\'arma in Weapons">&#8599;</button>' : '') + '</td>';
  };
  const about = e => { const x = neInfo(e.id); return [x.Size && 'Dimensioni ' + x.Size + ' m', x.Muzzles && x.Muzzles + ' punti di sparo'].filter(Boolean).join(' · '); };
  return '<h3 class="qe-h">' + neKindName(kind, true) + ' <span class="qe-dim">' + rows.length + '</span></h3><div class="table-shell"><div class="table-scroll"><table class="qe-table ne-table"><thead><tr class="qe-over"><th></th>' + groups.map(g => '<th colspan="' + g.n + '" class="qe-first">' + (g.n > 1 ? escapeHtml(g.name) : neHeadHtml(g.name)) + '</th>').join('') + (threat ? '<th class="qe-first">Calcolata' + at + '</th>' : '') + '<th class="qe-first">Sostituisce</th><th></th></tr><tr>'
    + th('id', 'ID') + F.map((f, i) => th(f.key, f.label, first.has(i) ? 'qe-first' : '')).join('') + (threat ? th('threatIndex', 'Minaccia', 'qe-first') : '') + '<th class="qe-first">' + neHeadHtml('Dove si trova') + '</th><th></th></tr></thead><tbody>'
    + rows.map(e => '<tr data-ne-row="' + id(e.id) + '"><td class="nowrap" title="' + id(about(e)) + '"><strong>' + id(e.id) + '</strong>' + ' <button class="btn ghost small" data-ne="revert" style="padding:2px 6px;font-size:10px' + (neDirty(e) ? '' : ';visibility:hidden') + '" title="Ripristina i valori originali">↺</button>' + '</td>' + F.map((f, i) => cell(e, f, i)).join('')
      + (threat ? '<td class="num-cell qe-first" title="Vita totale ' + qeNum(e.ehp) + ' · danni al secondo ' + qeNum(e.dps) + '" style="color:var(--accent);font-weight:600">' + qeNum(e.threatIndex) + '</td>' : '') + '<td class="qe-first ne-where">' + neWhere(e) + '</td>'
      + '<td class="nowrap"><button class="btn ghost small" data-ne="copy" title="Crea un nuovo pawn con questi valori">Duplica</button>' + (NE.seeded.includes(e.id) ? '' : ' <button class="btn ghost small" data-ne="delete" title="Elimina">&#128465;</button>') + '</td></tr>').join('') + '</tbody></table></div></div>';
}
// Attacchi speciali delle creature: una riga per attacco.
function neAttacksTable(rows){
  const list = rows.flatMap(e => (e.SpecialAttacks || []).map((a, n) => ({ e, a, n }))); if(!list.length) return '';
  return '<h3 class="qe-h">Attacchi speciali delle creature</h3><div class="table-shell" style="max-width:900px"><div class="table-scroll"><table class="qe-table ne-table"><thead><tr><th>Pawn</th>' + NE.attackFields.map(f => '<th title="' + escapeHtml(f.help || '') + '">' + neHeadHtml(f.label) + '</th>').join('') + '</tr></thead><tbody>'
    + list.map(({ e, a, n }) => '<tr data-ne-row="' + escapeHtml(e.id) + '" data-attack="' + n + '"><td class="nowrap"><strong>' + escapeHtml(e.id) + '</strong></td>' + NE.attackFields.map(f => neCell(f, a[f.key], '', 'data-k="' + f.key + '"') + '</td>').join('') + '</tr>').join('') + '</tbody></table></div></div>';
}
function renderNewEnemies(){
  const root = document.getElementById('panel-newenemies'), rows = neRows(), charted = rows.filter(e => e.threatIndex !== null), kinds = Object.keys(NE.kinds);
  const level = NE_LEVELS[neUi.level][0], at = neUi.level === 1 ? '' : ' a ' + level;
  qeKeepFocus(root, '<div class="stats">' + qeStat([['Pawn', NE.items.length, true], ...kinds.map(k => [neKindName(k, true), NE.items.filter(e => neKind(e.id) === k).length]), ['Minaccia max' + at, qeNum(Math.max(0, ...charted.map(e => e.threatIndex)))], ['Modificati', NE.items.filter(neDirty).length]]) + '</div>'
    + '<div class="toolbar">' + qeSearch('neSearch', 'Cerca nome, fazione, arma o stile&hellip;', neUi.search)
    + '<select class="selbox" data-ne-kind title="Tipo di pawn">' + qeOpts([['', 'Tutti i pawn'], ...kinds.map(k => [k, neKindName(k, true)])], neUi.kind) + '</select>'
    + '<select class="selbox" data-ne-level title="Difficoltà del gioco usata per minaccia e grafici">' + qeOpts(NE_LEVELS.map((l, i) => [i, 'Difficoltà: ' + l[0]]), neUi.level) + '</select><button class="btn primary" data-ne="new">+ Nuovo pawn</button>'
    + '<span class="qe-dim">Il Nome è quello visibile in gioco. Nell\'ID il numero indica la classe: 0xx leggere, 1xx medie, 2xx pesanti. Clicca una cella per modificarla; — = il pawn non usa quel valore.</span>' + NE_LOCAL + '</div>'
    + neFormHtml()
    + '<div class="chart-card"><div class="chart-head"><div class="chart-title">Indice di minaccia<span class="sub">&nbsp;&middot; &radic;(vita totale &times; danni al secondo), difficoltà ' + level + '. I fantasmi mancano: tolgono anima, non vita</span></div></div><div class="chart-legend" id="neClassLegend"></div><div class="chart-scroll"><svg id="neThreatChart"></svg></div></div>'
    + '<div class="chart-card"><div class="chart-head"><div class="chart-title">Sopravvivenza vs potenza di fuoco<span class="sub">&nbsp;&middot; EHP = vita totale (integrit&agrave; + scudo), DPS = danni al secondo, scala logaritmica, difficoltà ' + level + '</span></div></div><div class="chart-scroll"><svg id="neScatterChart"></svg></div></div>'
    + (kinds.map(k => { const r = rows.filter(e => neKind(e.id) === k); return !r.length ? '' : neTable(k, r) + (k === 'CR' ? neAttacksTable(r) : ''); }).join('') || '<div class="qe-note">Nessun pawn trovato.</div>'));
  renderEnemyThreatChart(charted, 'neThreatChart', 'neClassLegend');
  renderEnemyScatterChart(charted, 'neScatterChart');
}
function neRenderPage(page){ if(page === 'projdamage') renderProjectileDamage(); else if(page === 'nestyles') renderCombatStyles(); else if(page === 'neweapons') renderNewWeapons(); else if(page === 'newenemies') renderNewEnemies(); else return false; return true; }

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
    + '<div class="table-shell" style="max-width:520px"><div class="table-scroll"><table class="qe-table"><thead><tr><th>Creatura</th><th class="qe-first">Colonna dei danni</th></tr></thead><tbody>' + rows.map(b => '<tr><td><strong>' + escapeHtml(b.id.replace(/_/g, ' ')) + '</strong></td><td class="qe-first">' + pdBodyName(b.body) + '</td></tr>').join('') + '</tbody></table></div></div>';
}
function pdBodyName(b){ return (PD_TARGETS.find(t => t[0] === b) || ['', b])[1]; }

/* ---- New Enemies › Weapons (sola lettura): una riga per arma del catalogo ---- */
let NS = { weapons: { fields: [], items: [] }, pawns: { fields: [], items: [] } }, nsUi = { search: '' }; // pawns = dettagli nei suggerimenti della tabella Pawns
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
  if(activeSection === 'nestyles') renderCombatStyles(); else renderNewEnemies(); renderDirtyPill(); return ok;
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
  if(f.pair) return neEditPair(td, was0, save, renderNewEnemies);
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
  else if(a === 'cancel'){ neUi.form = null; renderNewEnemies(); }
  else if(a === 'create'){
    const f = neUi.form, name = neFormName(f); if(!name) return showToast('Manca il nome');
    if(await neSend('', 'POST', f.from ? { id: name, from: f.from } : { id: name })){ neUi.form = null; renderNewEnemies(); showToast('Aggiunto ' + name); }
  } else if(a === 'revert') neSend('/' + encodeURIComponent(id) + '/revert', 'POST');
  else if(a === 'delete' && confirm('Eliminare ' + id + ' dai pawn?')) neSend('/' + encodeURIComponent(id), 'DELETE');
}
function neInit(){
  const p = document.getElementById('panel-newenemies');
  document.getElementById('panel-projdamage').addEventListener('input', e => { if(e.target.id === 'pdSearch'){ pdUi.search = e.target.value; renderProjectileDamage(); } });
  document.getElementById('panel-neweapons').addEventListener('input', e => { if(e.target.id === 'nsSearch'){ nsUi.search = e.target.value; renderNewWeapons(); } });
  document.getElementById('panel-nestyles').addEventListener('click', e => {
    const r = e.target.closest('[data-cs-revert]'), td = e.target.closest('td.editable-cell');
    if(r) csSend(r.dataset.csRevert + '/revert', 'POST');
    else if(!td || e.target.closest('input,select')) return;
    else if(td.dataset.cs) csEdit(td); else neEdit(td, td.closest('[data-ne-row]').dataset.neRow, NE.fields.find(f => f.key === 'CombatStyle'));
  });
  p.addEventListener('input', e => {
    const k = e.target.dataset.nf;
    if(k && neUi.form){ neUi.form[k] = e.target.value; if(k === 'kind') neUi.form.who = e.target.value === 'raider' ? 'Iron' : ''; if(k !== 'num') neFormNumber(neUi.form); else if(/^[012]\d\d$/.test(e.target.value)) neUi.form.cls = e.target.value[0]; renderNewEnemies(); return; }
    if(e.target.id === 'neSearch'){ neUi.search = e.target.value; renderNewEnemies(); } });
  p.addEventListener('change', e => { if(e.target.hasAttribute('data-ne-level')){ neUi.level = Number(e.target.value); renderNewEnemies(); } if(e.target.hasAttribute('data-ne-kind')){ neUi.kind = e.target.value; renderNewEnemies(); } });
  p.addEventListener('click', e => {
    const row = e.target.closest('[data-ne-row]'), id = row && row.dataset.neRow, b = e.target.closest('[data-ne]'), s = e.target.closest('[data-ne-sort]'), td = e.target.closest('td.editable-cell');
    if(b) neAction(b.dataset.ne, id);
    else if(s){ const k = s.dataset.neSort; if(neUi.sortKey === k) neUi.sortDir *= -1; else { neUi.sortKey = k; neUi.sortDir = k === 'id' ? 1 : -1; } renderNewEnemies(); }
    else if(td && !e.target.closest('input,select')) { const n = row.dataset.attack; if(n === undefined) neEdit(td, id, neField(id, td.dataset.k)); else neEdit(td, id, NE.attackFields.find(f => f.key === td.dataset.k), Number(n)); }
  });
}
if(typeof module !== 'undefined') module.exports = { neStats, neKind, neWeaponClass, neNextNumber, neFormName, neHead, pdEffect, pdUsers, pdDps, pdMismatch, nsText, csPair, neWeaponsOf, neLabel };
