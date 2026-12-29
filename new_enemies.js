/* Scheda DATABASE › New Enemies: nemici semplificati (un Data Asset per nave, senza tier) e grafici della difficoltà.
   Va caricato PRIMA dello script di hellgalaxy.html (solo dichiarazioni, come quest_enemy.js).
   Le colonne arrivano dal server (FIELDS in scripts/new_enemies.js); i grafici sono gli stessi di Enemies. */
// Moltiplicatori di vita e scudo misurati in gioco il 29/12/2026 (DA_DifficultyConfig); i danni non cambiano.
const NE_LEVELS = [['Facile', .5, .25], ['Normale', 1, 1], ['Difficile', 3, 2]];
const NE_DERIVED = [['ehp', 'EHP'], ['dps', 'DPS'], ['threatIndex', 'Minaccia']];
let NE = { items: [], originals: {}, seeded: [], fields: [] };
let neUi = { search: '', level: 1, sortKey: 'threatIndex', sortDir: -1 };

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
function neWeaponClass(w){ return /^Gatling/.test(w) ? 'Gatling' : w; }
function neRows(){
  const q = neUi.search.trim().toLowerCase(), k = neUi.sortKey;
  return NE.items.map(e => ({ ...e, ...neStats(e, neUi.level), weaponClass: neWeaponClass(e.MainWeapon) }))
    .filter(e => !q || [e.id, e.Faction, e.MainWeapon, e.CombatStyle].some(v => v.toLowerCase().includes(q)))
    .sort((a, b) => (typeof a[k] === 'string' ? a[k].localeCompare(b[k]) : a[k] - b[k]) * neUi.sortDir || a.id.localeCompare(b.id));
}
function neShow(f, v){ return f.options ? escapeHtml(f.key === 'Faction' ? v.replace('FACTION_', '') : v) : f.pct ? qeNum(v * 100, 1) + '%' : qeNum(v, 2); }

function renderNewEnemies(){
  const root = document.getElementById('panel-newenemies'), rows = neRows(), F = NE.fields, groups = [];
  F.forEach((f, i) => { const g = groups[groups.length - 1]; if(g && g.name === f.group) g.n++; else groups.push({ name: f.group, n: 1, at: i }); });
  const first = new Set(groups.map(g => g.at)), id = v => escapeHtml(v);
  const th = (k, l, cls) => '<th data-ne-sort="' + k + '" class="' + (cls || '') + (neUi.sortKey === k ? ' sorted' : '') + '" style="cursor:pointer">' + escapeHtml(l) + '<span class="arrow">' + (neUi.sortKey === k ? (neUi.sortDir === 1 ? '↑' : '↓') : '') + '</span></th>';
  const level = NE_LEVELS[neUi.level][0], at = neUi.level === 1 ? '' : ' a ' + level;
  qeKeepFocus(root, '<div class="stats">' + qeStat([['Nuovi nemici', NE.items.length, true], ['Minaccia max' + at, qeNum(Math.max(0, ...NE.items.map(e => neStats(e, neUi.level).threatIndex)))], ['Modificati', neDirtyCount()]]) + '</div>'
    + '<div class="toolbar">' + qeSearch('neSearch', 'Cerca nome, fazione, arma o stile&hellip;', neUi.search)
    + '<select class="selbox" data-ne-level title="Difficoltà del gioco usata per EHP, minaccia e grafici">' + qeOpts(NE_LEVELS.map((l, i) => [i, 'Difficoltà: ' + l[0]]), neUi.level) + '</select><button class="btn primary" data-ne="new">+ Nuovo nemico</button>'
    + '<span class="qe-dim">Un nemico per Data Asset, senza tier. Clicca una cella per modificarla. Le modifiche restano nell\'app: non vengono ancora inviate a Unreal.</span></div>'
    + '<div class="chart-card"><div class="chart-head"><div class="chart-title">Indice di minaccia<span class="sub">&nbsp;&middot; &radic;(EHP &times; DPS) &mdash; stima combinata di sopravvivenza e potenza di fuoco, difficoltà ' + level + '</span></div></div><div class="chart-legend" id="neClassLegend"></div><div class="chart-scroll"><svg id="neThreatChart"></svg></div></div>'
    + '<div class="chart-card"><div class="chart-head"><div class="chart-title">Sopravvivenza vs potenza di fuoco<span class="sub">&nbsp;&middot; EHP (integrit&agrave;+scudo) contro DPS, scala logaritmica, difficoltà ' + level + '</span></div></div><div class="chart-scroll"><svg id="neScatterChart"></svg></div></div>'
    + '<div class="table-shell"><div class="table-scroll"><table class="qe-table"><thead><tr class="qe-over"><th></th>' + groups.map(g => '<th colspan="' + g.n + '" class="qe-first">' + escapeHtml(g.name) + '</th>').join('') + '<th colspan="3" class="qe-first">Calcolati' + at + '</th><th></th></tr><tr>'
    + th('id', 'Nome') + F.map((f, i) => th(f.key, f.label, first.has(i) ? 'qe-first' : '')).join('') + NE_DERIVED.map(([k, l], i) => th(k, l, i ? '' : 'qe-first')).join('') + '<th></th></tr></thead><tbody>'
    + (rows.map(e => '<tr data-ne-row="' + id(e.id) + '"><td class="nowrap"><strong title="Data Asset: DA_EN_' + id(e.id) + '">' + id(e.id) + '</strong>' + (neDirty(e) ? ' <button class="btn ghost small" data-ne="revert" style="padding:2px 6px;font-size:10px" title="Ripristina i valori originali">↺</button>' : '') + '</td>'
      + F.map((f, i) => '<td class="editable-cell' + (f.options ? ' nowrap' : ' num-cell') + (first.has(i) ? ' qe-first' : '') + '" data-k="' + f.key + '" title="' + f.key + '">' + neShow(f, e[f.key]) + '</td>').join('')
      + '<td class="num-cell qe-first">' + qeNum(e.ehp) + '</td><td class="num-cell">' + qeNum(e.dps) + '</td><td class="num-cell" style="color:var(--accent);font-weight:600">' + qeNum(e.threatIndex) + '</td>'
      + '<td class="nowrap"><button class="btn ghost small" data-ne="copy" title="Crea un nuovo nemico con questi valori">Duplica</button>' + (NE.seeded.includes(e.id) ? '' : ' <button class="btn ghost small" data-ne="delete" title="Elimina">&#128465;</button>') + '</td></tr>').join('')
      || '<tr class="empty-row"><td colspan="' + (F.length + 5) + '">Nessun nemico trovato.</td></tr>') + '</tbody></table></div></div>');
  renderEnemyThreatChart(rows, 'neThreatChart', 'neClassLegend');
  renderEnemyScatterChart(rows, 'neScatterChart');
}
function neRenderPage(page){ if(page !== 'newenemies') return false; renderNewEnemies(); return true; }

// Invia una modifica e ridisegna; se il server la rifiuta mostra il motivo.
async function neSend(url, method, body){
  let ok = false;
  try{
    const res = await apiFetch('/api/new-enemies' + url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), d = await res.json();
    if(res.ok){ NE = d; ok = true; } else showToast('Modifica non riuscita: ' + (d.error || 'errore del server'));
  }catch(err){ showToast('Impossibile salvare la modifica'); }
  renderNewEnemies(); renderDirtyPill(); return ok;
}
function neEdit(td, id, f){
  const e = NE.items.find(x => x.id === id), save = v => neSend('/' + encodeURIComponent(id), 'PUT', { fields: { [f.key]: v } });
  if(!f.options) return qeEditCell(td, e[f.key], save);
  if(td.querySelector('select')) return;
  const old = td.innerHTML; td.innerHTML = '<select class="cell-input">' + qeOpts(f.options.map(o => [o, o.replace('FACTION_', '')]), e[f.key]) + '</select>';
  const s = td.firstChild; let done = false; s.focus();
  const end = ok => { if(done) return; done = true; if(ok && s.value !== e[f.key]) save(s.value); else td.innerHTML = old; };
  s.addEventListener('change', () => end(true)); s.addEventListener('blur', () => end(true)); s.addEventListener('keydown', k => { if(k.key === 'Escape') end(false); });
}
async function neAction(a, id){
  if(a === 'new' || a === 'copy'){
    const name = (prompt(a === 'copy' ? 'Nome del nuovo nemico, copiato da ' + id + ' (lettere, numeri e _)' : 'Nome del nuovo nemico (lettere, numeri e _)') || '').trim();
    if(name && await neSend('', 'POST', a === 'copy' ? { id: name, from: id } : { id: name })) showToast('Aggiunto ' + name);
  } else if(a === 'revert') neSend('/' + encodeURIComponent(id) + '/revert', 'POST');
  else if(a === 'delete' && confirm('Eliminare ' + id + ' dai nuovi nemici?')) neSend('/' + encodeURIComponent(id), 'DELETE');
}
function neInit(){
  const p = document.getElementById('panel-newenemies');
  p.addEventListener('input', e => { if(e.target.id === 'neSearch'){ neUi.search = e.target.value; renderNewEnemies(); } });
  p.addEventListener('change', e => { if(e.target.hasAttribute('data-ne-level')){ neUi.level = Number(e.target.value); renderNewEnemies(); } });
  p.addEventListener('click', e => {
    const row = e.target.closest('[data-ne-row]'), id = row && row.dataset.neRow, b = e.target.closest('[data-ne]'), s = e.target.closest('[data-ne-sort]'), td = e.target.closest('td.editable-cell');
    if(b) neAction(b.dataset.ne, id);
    else if(s){ const k = s.dataset.neSort; if(neUi.sortKey === k) neUi.sortDir *= -1; else { neUi.sortKey = k; neUi.sortDir = k === 'id' ? 1 : -1; } renderNewEnemies(); }
    else if(td && !e.target.closest('input,select')) neEdit(td, id, NE.fields.find(f => f.key === td.dataset.k));
  });
}
if(typeof module !== 'undefined') module.exports = { neStats, neWeaponClass };
