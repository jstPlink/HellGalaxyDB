/* Scheda DATABASE › New Enemies: nemici semplificati (un Data Asset per nave, senza tier) e grafici della difficoltà.
   Va caricato PRIMA dello script di hellgalaxy.html (solo dichiarazioni, come quest_enemy.js).
   Le colonne arrivano dal server (FIELDS in scripts/new_enemies.js); i grafici sono gli stessi di Enemies. */
// Moltiplicatori di vita e scudo misurati in gioco il 29/12/2026 (DA_DifficultyConfig); i danni non cambiano.
const NE_LEVELS = [['Facile', .5, .25], ['Normale', 1, 1], ['Difficile', 3, 2]];
let NE = { items: [], originals: {}, seeded: [], fields: [], factions: {} };
let neUi = { search: '', level: 1, sortKey: 'threatIndex', sortDir: -1, form: null };

async function loadNewEnemies(){ NE = await apiGet('/api/new-enemies'); }
function neDirty(e){ const o = NE.originals[e.id]; return !!o && NE.fields.some(f => o[f.key] !== e[f.key]); }
function neDirtyCount(){ return NE.items.filter(neDirty).length; }
function neLocalChanges(add, diff){ NE.items.filter(neDirty).forEach(e => add('DATABASE › New Enemies', e.id, diff(e, NE.originals[e.id], NE.fields.map(f => f.key)), '/api/new-enemies/' + encodeURIComponent(e.id) + '/revert')); }
async function neResetAll(){ NE = await apiSend('/api/new-enemies/reset-all', 'POST'); }

// Valori dei grafici, con le formule di Enemies. I razzi si sommano all'arma principale (danno di una salva diviso l'intervallo).
function neStats(e, level){
  const [, hp, sh] = NE_LEVELS[level === undefined ? 1 : level], ehp = e.Integrity * hp + e.Shield * sh;
  const dps = (e.MinDamage + e.MaxDamage) / 2 * e.ShotsPerSecond * e.Accuracy + e.RocketsPerLaunch * e.RocketDamage / e.RocketInterval;
  return { ehp, dps, threatIndex: Math.round(Math.sqrt(ehp * Math.max(dps, 1))) };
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
function neFormName(f){ const who = f.who.trim(); return !who ? '' : f.kind === 'unique' ? 'RD_' + who : (f.kind === 'creature' ? 'CR_' : 'RD_') + who + '_' + f.num; }
function neFormNumber(f){ f.num = neNextNumber(NE.items.map(e => e.id), (f.kind === 'creature' ? 'CR_' : 'RD_') + f.who.trim(), f.cls); }
function neOpenForm(from){
  const m = (from || '').match(/^(RD|CR)_([A-Za-z]+)(_\d{3})?$/), src = NE.items.find(e => e.id === from);
  const kind = m && m[1] === 'CR' ? 'creature' : m && !m[3] ? 'unique' : 'raider';
  const byFaction = src && Object.keys(NE.factions).find(k => NE.factions[k] === src.Faction);
  neUi.form = { from: from || '', kind, who: kind === 'raider' ? (byFaction || 'Iron') : kind === 'creature' ? m[2] : '', cls: m && m[3] && m[3][1] < '3' ? m[3][1] : '0', num: '010' };
  neFormNumber(neUi.form); renderNewEnemies(); document.getElementById('neForm').scrollIntoView({ block: 'center' });
}
function neFormHtml(){
  const f = neUi.form; if(!f) return ''; const name = neFormName(f);
  return '<div class="chart-card" id="neForm"><div class="chart-head"><div class="chart-title">' + (f.from ? 'Duplica ' + escapeHtml(f.from) : 'Nuovo nemico') + '</div></div><div class="toolbar">'
    + '<select class="selbox" data-nf="kind">' + qeOpts([['raider', 'Raider di una fazione'], ['creature', 'Creatura'], ['unique', 'Raider unico']], f.kind) + '</select>'
    + (f.kind === 'raider' ? '<select class="selbox" data-nf="who" title="Fazione">' + qeOpts(Object.keys(NE.factions).map(k => [k, k]), f.who) + '</select>'
      : '<input type="text" class="cell-input" style="width:auto;border:1px solid var(--border);border-radius:6px;padding:7px 9px" id="neFormWho" data-nf="who" maxlength="40" placeholder="' + (f.kind === 'creature' ? 'Specie, es. Zanion' : 'Nome proprio, es. Jammer') + '" value="' + escapeHtml(f.who) + '">')
    + (f.kind === 'unique' ? '' : '<select class="selbox" data-nf="cls" title="Classe di pericolosità">' + qeOpts(NE_CLASSES, f.cls) + '</select><input type="text" class="cell-input" style="width:auto;border:1px solid var(--border);border-radius:6px;padding:7px 9px" data-nf="num" id="neFormNum" maxlength="3" size="4" title="Tre cifre, a scaglioni di 10: la prima è la classe, le altre due la forza nella classe" value="' + escapeHtml(f.num) + '">')
    + '<span class="mono" id="neFormName">' + escapeHtml(name ? 'ID ' + name : '—') + '</span><button class="btn primary" data-ne="create">Crea</button><button class="btn ghost" data-ne="cancel">Annulla</button></div>'
    + '<div class="qe-dim">' + (f.kind === 'raider' ? 'La fazione del nome resta fissa: per cambiarla si duplica il nemico.' : f.kind === 'creature' ? 'Il numero indica classe e forza nella specie: 010 è il più debole.' : 'Per i nemici unici: la fazione resta modificabile.') + '</div></div>';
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
function neWeaponClass(w){ return /^Gatling/.test(w) ? 'Gatling' : w; }
function neRows(){
  const q = neUi.search.trim().toLowerCase(), k = neUi.sortKey;
  return NE.items.map(e => ({ ...e, ...neStats(e, neUi.level), weaponClass: neWeaponClass(e.MainWeapon) }))
    .filter(e => !q || [e.id, e.Name, neFaction(e.Faction), e.MainWeapon, e.CombatStyle].some(v => v.toLowerCase().includes(q)))
    .sort((a, b) => (typeof a[k] === 'string' ? a[k].localeCompare(b[k]) : a[k] - b[k]) * neUi.sortDir || a.id.localeCompare(b.id));
}
function neFaction(v){ return v === 'FACTION_PIRATES' ? 'BATIKI' : v.replace('FACTION_', ''); } // stessa fazione, nome scelto dal progetto
function neShow(f, v){ return f.text ? escapeHtml(v || '—') : f.options ? escapeHtml(f.key === 'Faction' ? neFaction(v) : v) : f.pct ? qeNum(v * 100, 1) + '%' : qeNum(v, 2); }

// Intestazione stretta: una parola per riga.
function neHead(l){ return l.split(' '); }
function neHeadHtml(l){ return neHead(l).map(escapeHtml).join('<br>'); }

function renderNewEnemies(){
  const root = document.getElementById('panel-newenemies'), rows = neRows(), F = NE.fields, groups = [];
  F.forEach((f, i) => { const g = groups[groups.length - 1]; if(g && g.name === f.group) g.n++; else groups.push({ name: f.group, n: 1, at: i }); });
  const first = new Set(groups.map(g => g.at)), id = v => escapeHtml(v);
  const th = (k, l, cls) => '<th data-ne-sort="' + k + '" class="' + (cls || '') + (neUi.sortKey === k ? ' sorted' : '') + '" style="cursor:pointer">' + neHeadHtml(l) + '<span class="arrow">' + (neUi.sortKey === k ? (neUi.sortDir === 1 ? '↑' : '↓') : '') + '</span></th>';
  const level = NE_LEVELS[neUi.level][0], at = neUi.level === 1 ? '' : ' a ' + level;
  qeKeepFocus(root, '<div class="stats">' + qeStat([['Nuovi nemici', NE.items.length, true], ['Minaccia max' + at, qeNum(Math.max(0, ...NE.items.map(e => neStats(e, neUi.level).threatIndex)))], ['Modificati', neDirtyCount()]]) + '</div>'
    + '<div class="toolbar">' + qeSearch('neSearch', 'Cerca nome, fazione, arma o stile&hellip;', neUi.search)
    + '<select class="selbox" data-ne-level title="Difficoltà del gioco usata per minaccia e grafici">' + qeOpts(NE_LEVELS.map((l, i) => [i, 'Difficoltà: ' + l[0]]), neUi.level) + '</select><button class="btn primary" data-ne="new">+ Nuovo nemico</button>'
    + '<span class="qe-dim">Il Nome è quello visibile in gioco. Nell\'ID il numero indica la classe: 0xx leggere, 1xx medie, 2xx pesanti. Clicca una cella per modificarla. Le modifiche restano nell\'app: non vengono ancora inviate a Unreal.</span></div>'
    + neFormHtml()
    + '<div class="chart-card"><div class="chart-head"><div class="chart-title">Indice di minaccia<span class="sub">&nbsp;&middot; &radic;(vita totale &times; danni al secondo), difficoltà ' + level + '</span></div></div><div class="chart-legend" id="neClassLegend"></div><div class="chart-scroll"><svg id="neThreatChart"></svg></div></div>'
    + '<div class="chart-card"><div class="chart-head"><div class="chart-title">Sopravvivenza vs potenza di fuoco<span class="sub">&nbsp;&middot; EHP = vita totale (integrit&agrave; + scudo), DPS = danni al secondo, scala logaritmica, difficoltà ' + level + '</span></div></div><div class="chart-scroll"><svg id="neScatterChart"></svg></div></div>'
    + '<div class="table-shell"><div class="table-scroll"><table class="qe-table ne-table"><thead><tr class="qe-over"><th></th>' + groups.map(g => '<th colspan="' + g.n + '" class="qe-first">' + (g.n > 1 ? escapeHtml(g.name) : neHeadHtml(g.name)) + '</th>').join('') + '<th class="qe-first">Calcolata' + at + '</th><th class="qe-first">Sostituisce</th><th></th></tr><tr>'
    + th('id', 'ID') + F.map((f, i) => th(f.key, f.label, first.has(i) ? 'qe-first' : '')).join('') + th('threatIndex', 'Minaccia', 'qe-first') + '<th class="qe-first">' + neHeadHtml('Dove si trova') + '</th><th></th></tr></thead><tbody>'
    + (rows.map(e => '<tr data-ne-row="' + id(e.id) + '"><td class="nowrap"><strong>' + id(e.id) + '</strong>' + (neDirty(e) ? ' <button class="btn ghost small" data-ne="revert" style="padding:2px 6px;font-size:10px" title="Ripristina i valori originali">↺</button>' : '') + '</td>'
      + F.map((f, i) => f.key === 'Faction' && neNameFaction(e.id, NE.factions) ? '<td class="nowrap' + (first.has(i) ? ' qe-first' : '') + '" title="Fissa: è nel nome. Per cambiarla duplica il nemico.">' + neShow(f, e[f.key]) + '<br><span class="qe-dim">fissa</span></td>' : '<td class="editable-cell' + (f.text ? '' : f.options ? ' nowrap' : ' num-cell') + (first.has(i) ? ' qe-first' : '') + '" data-k="' + f.key + '" title="' + f.key + '">' + neShow(f, e[f.key]) + '</td>').join('')
      + '<td class="num-cell qe-first" title="Vita totale ' + qeNum(e.ehp) + ' · danni al secondo ' + qeNum(e.dps) + '" style="color:var(--accent);font-weight:600">' + qeNum(e.threatIndex) + '</td><td class="qe-first ne-where">' + neWhere(e) + '</td>'
      + '<td class="nowrap"><button class="btn ghost small" data-ne="copy" title="Crea un nuovo nemico con questi valori">Duplica</button>' + (NE.seeded.includes(e.id) ? '' : ' <button class="btn ghost small" data-ne="delete" title="Elimina">&#128465;</button>') + '</td></tr>').join('')
      || '<tr class="empty-row"><td colspan="' + (F.length + 4) + '">Nessun nemico trovato.</td></tr>') + '</tbody></table></div></div>');
  renderEnemyThreatChart(rows, 'neThreatChart', 'neClassLegend');
  renderEnemyScatterChart(rows, 'neScatterChart');
}
function neRenderPage(page){ if(page === 'projdamage') renderProjectileDamage(); else if(page === 'newenemies') renderNewEnemies(); else return false; return true; }

/* ---- DATABASE › Danno proiettili (sola lettura): quanto vale un colpo su ogni tipo di bersaglio ---- */
const PD_TARGETS = [['SHIELD', 'Scudo'], ['HULL', 'Scafo'], ['ORGANIC', 'Creature'], ['GHOST', 'Fantasmi']];
let PD = { source: '', projectiles: [] }, pdUi = { search: '' };
async function loadProjectileDamage(){ PD = await apiGet('/api/projectile-damage'); }
// Effetto del moltiplicatore: più danno, meno danno, immune o danno pieno.
function pdEffect(v){ return v === undefined || v === 1 ? '' : v === 0 ? 'immune' : v > 1 ? 'più danno' : 'meno danno'; }
function pdCell(v){
  const e = pdEffect(v), c = { 'più danno': 'var(--good)', 'meno danno': 'var(--r-legendary)', immune: 'var(--danger)' }[e];
  return '<td class="num-cell nowrap qe-first" title="' + (v === undefined ? 'Non indicato nei dati: il gioco usa 1' : e || 'danno pieno') + '"' + (c ? ' style="color:' + c + ';font-weight:600"' : '') + '>&times; ' + qeNum(v === undefined ? 1 : v, 2) + (e ? ' <span class="qe-dim">' + e + '</span>' : '') + '</td>';
}
// Nuovi nemici che sparano questo proiettile ("weapons" = chiavi del catalogo armi).
function pdUsers(p, enemies){ const w = p.weapons || []; return enemies.filter(e => w.includes(e.MainWeapon) || (e.RocketsPerLaunch > 0 && w.includes('Rocket'))); }
function renderProjectileDamage(){
  const root = document.getElementById('panel-projdamage'), q = pdUi.search.trim().toLowerCase(), hit = p => !q || JSON.stringify([p.id, p.name, p.group, pdUsers(p, NE.items).map(e => [e.id, e.Name])]).toLowerCase().includes(q);
  const groups = [...new Set(PD.projectiles.map(p => p.group))], rows = PD.projectiles.filter(hit);
  qeKeepFocus(root, '<div class="toolbar">' + qeSearch('pdSearch', 'Cerca proiettile o nemico&hellip;', pdUi.search)
    + '<span class="qe-dim">Danno di un colpo = danno dell\'arma &times; il valore del bersaglio. &times; 1 è il danno pieno, &times; 0 nessun danno. Vale per il giocatore e per i nemici. Quando lo scudo cede, il danno rimasto passa al corpo con il valore del corpo. Valori letti dal gioco, sola lettura.</span></div>'
    + (groups.map(g => { const r = rows.filter(p => p.group === g); return !r.length ? '' : '<h3 class="qe-h">' + escapeHtml(g) + '</h3><div class="table-shell"><div class="table-scroll"><table class="qe-table"><thead><tr><th>Proiettile</th>' + PD_TARGETS.map(t => '<th class="qe-first">' + t[1] + '</th>').join('') + '<th class="qe-first">Nuovi nemici che lo usano</th></tr></thead><tbody>'
      + r.map(p => '<tr><td><strong>' + escapeHtml(p.name || p.id) + '</strong>' + (p.name ? '<div class="qe-dim mono">' + escapeHtml(p.id) + '</div>' : '') + '</td>' + PD_TARGETS.map(t => pdCell(p.damage[t[0]])).join('') + '<td class="qe-first">' + (pdUsers(p, NE.items).map(e => escapeHtml(e.Name || e.id)).join(', ') || '—') + '</td></tr>').join('') + '</tbody></table></div></div>'; }).join('')
      || '<div class="qe-note">' + (PD.projectiles.length ? 'Nessun proiettile trovato.' : 'Dati non ancora letti dal gioco.') + '</div>'));
}

// Invia una modifica e ridisegna; se il server la rifiuta mostra il motivo.
async function neSend(url, method, body){
  let ok = false;
  try{
    const res = await apiFetch('/api/new-enemies' + url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), d = await res.json();
    if(res.ok){ NE = d; ok = true; } else showToast('Modifica non riuscita: ' + (d.error || 'errore del server'));
  }catch(err){ showToast('Impossibile salvare la modifica'); }
  renderNewEnemies(); renderDirtyPill(); return ok;
}
function neEditText(td, value, max, save){
  if(td.querySelector('input')) return;
  const old = td.innerHTML; td.innerHTML = '<input class="cell-input" type="text" maxlength="' + max + '" style="min-width:150px">';
  const i = td.firstChild; let done = false; i.value = value; i.focus(); i.select();
  const end = ok => { if(done) return; done = true; const v = i.value.trim(); if(ok && v !== value) save(v); else td.innerHTML = old; };
  i.addEventListener('blur', () => end(true)); i.addEventListener('keydown', k => { if(k.key === 'Enter') end(true); if(k.key === 'Escape') end(false); });
}
function neEdit(td, id, f){
  const e = NE.items.find(x => x.id === id), save = v => neSend('/' + encodeURIComponent(id), 'PUT', { fields: { [f.key]: v } });
  if(f.text) return neEditText(td, e[f.key], f.max, save);
  if(!f.options) return qeEditCell(td, e[f.key], save);
  if(td.querySelector('select')) return;
  const old = td.innerHTML; td.innerHTML = '<select class="cell-input">' + qeOpts(f.options.map(o => [o, f.key === 'Faction' ? neFaction(o) : o]), e[f.key]) + '</select>';
  const s = td.firstChild; let done = false; s.focus();
  const end = ok => { if(done) return; done = true; if(ok && s.value !== e[f.key]) save(s.value); else td.innerHTML = old; };
  s.addEventListener('change', () => end(true)); s.addEventListener('blur', () => end(true)); s.addEventListener('keydown', k => { if(k.key === 'Escape') end(false); });
}
async function neAction(a, id){
  if(a === 'new' || a === 'copy') neOpenForm(id);
  else if(a === 'cancel'){ neUi.form = null; renderNewEnemies(); }
  else if(a === 'create'){
    const f = neUi.form, name = neFormName(f); if(!name) return showToast('Manca il nome');
    if(await neSend('', 'POST', f.from ? { id: name, from: f.from } : { id: name })){ neUi.form = null; renderNewEnemies(); showToast('Aggiunto ' + name); }
  } else if(a === 'revert') neSend('/' + encodeURIComponent(id) + '/revert', 'POST');
  else if(a === 'delete' && confirm('Eliminare ' + id + ' dai nuovi nemici?')) neSend('/' + encodeURIComponent(id), 'DELETE');
}
function neInit(){
  const p = document.getElementById('panel-newenemies');
  document.getElementById('panel-projdamage').addEventListener('input', e => { if(e.target.id === 'pdSearch'){ pdUi.search = e.target.value; renderProjectileDamage(); } });
  p.addEventListener('input', e => {
    const k = e.target.dataset.nf;
    if(k && neUi.form){ neUi.form[k] = e.target.value; if(k === 'kind') neUi.form.who = e.target.value === 'raider' ? 'Iron' : ''; if(k !== 'num') neFormNumber(neUi.form); else if(/^[012]\d\d$/.test(e.target.value)) neUi.form.cls = e.target.value[0]; renderNewEnemies(); return; }
    if(e.target.id === 'neSearch'){ neUi.search = e.target.value; renderNewEnemies(); } });
  p.addEventListener('change', e => { if(e.target.hasAttribute('data-ne-level')){ neUi.level = Number(e.target.value); renderNewEnemies(); } });
  p.addEventListener('click', e => {
    const row = e.target.closest('[data-ne-row]'), id = row && row.dataset.neRow, b = e.target.closest('[data-ne]'), s = e.target.closest('[data-ne-sort]'), td = e.target.closest('td.editable-cell');
    if(b) neAction(b.dataset.ne, id);
    else if(s){ const k = s.dataset.neSort; if(neUi.sortKey === k) neUi.sortDir *= -1; else { neUi.sortKey = k; neUi.sortDir = k === 'id' ? 1 : -1; } renderNewEnemies(); }
    else if(td && !e.target.closest('input,select')) neEdit(td, id, NE.fields.find(f => f.key === td.dataset.k));
  });
}
if(typeof module !== 'undefined') module.exports = { neStats, neWeaponClass, neNextNumber, neFormName, neHead, pdEffect, pdUsers };
