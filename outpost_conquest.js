/* Scheda DATABASE › Outpost Conquest: catene di eventi degli avamposti e ruoli delle identities.
   Va caricato PRIMA dello script di hellgalaxy.html (solo dichiarazioni, come quest_enemy.js).
   Salvataggio immediato: ogni modifica invia al server tutti i passi dell'avamposto. */
const OC_TYPES = {
  DestroyTurrets: { label: 'Distruggi le torrette', role: 'Turret' },
  DestroyGenerators: { label: 'Distruggi i generatori', role: 'Generator' },
  ClearEnemiesInRadius: { label: 'Elimina i nemici nel raggio' },
  InteractWithObjects: { label: 'Interagisci con gli oggetti', role: 'Interactable' },
};
const OC_ROLES = [['', 'Nessun ruolo'], ['Turret', 'Torretta'], ['Generator', 'Generatore'], ['EnemyAnchor', 'Punto dei nemici'], ['Interactable', 'Interagibile']];
let OC = { items: [], originals: {}, problems: {} };
let ocUi = { sel: '', picker: null, search: '', roleSearch: '', roleFilter: 'suggeriti', all: false };

async function loadOutposts(){ OC = await apiGet('/api/outpost-conquest'); }
function ocCurrent(){ return OC.items.find(o => o.id === ocUi.sel) || OC.items[0]; }
function ocDirty(o){ const r = OC.originals[o.id]; return !!r && (JSON.stringify(r.steps) !== JSON.stringify(o.steps) || (r.note || '') !== (o.note || '')); }
function ocDirtyCount(){ return OC.items.filter(ocDirty).length; }
function ocLocalChanges(add){
  const n = o => o.steps.length + ' passi' + (o.note ? ', nota: ' + o.note : '');
  OC.items.filter(ocDirty).forEach(o => add('DATABASE › Outpost Conquest', o.id, [{ f: 'catena', from: n(OC.originals[o.id]), to: n(o) }], '/api/outpost-conquest/' + encodeURIComponent(o.id) + '/revert'));
}
async function ocResetAll(){ for(const o of OC.items.filter(ocDirty)) OC = await apiSend('/api/outpost-conquest/' + encodeURIComponent(o.id) + '/revert', 'POST'); }

// Ruolo suggerito dal tipo e dal nome: solo un aiuto per chi compila, non viene mai salvato da solo.
function ocSuggest(r){
  const n = (r.BluePrint + ' ' + r.EventID + ' ' + r.Label).toLowerCase();
  if(r.Type === 'TURRET' || /turret/.test(n)) return 'Turret';
  if(/generator|weakpoint/.test(n) && !/interactable/.test(n)) return 'Generator';
  if(r.Type === 'INTERACTABLE' || /interactable|console|terminal/.test(n)) return 'Interactable';
  return '';
}
function ocRoleLabel(v){ return (OC_ROLES.find(r => r[0] === (v || '')) || OC_ROLES[0])[1]; }
function ocMatch(r, q){ return !q || [r.BluePrint, r.EventID, r.Label].some(v => String(v || '').toLowerCase().includes(q)); }

async function ocSave(steps, focus){
  const o = ocCurrent();
  try{ OC = await apiSend('/api/outpost-conquest/' + encodeURIComponent(o.id), 'PUT', { fields: { steps } }); }
  catch(err){ showToast('Modifica non salvata: controlla i valori'); }
  ocRender(); renderDirtyPill();
  if(focus){ const el = document.querySelector(focus); if(el) el.focus(); }
}

function ocTargetHtml(t, i, j, k){
  const r = IDENTITIES.find(x => x.id === t.identity);
  return '<div class="oc-target"><div><b class="mono">' + escapeHtml(r ? r.EventID : t.identity) + '</b><span>' + escapeHtml(r ? [r.Label, r.BluePrint].filter(Boolean).join(' · ') : 'identity non trovata') + '</span></div>'
    + '<label>Quantità <input class="cell-input" type="number" min="1" max="999" placeholder="tutti" value="' + (t.quantity ?? '') + '" data-oc="qty" data-i="' + i + '" data-j="' + j + '" data-k="' + k + '"></label>'
    + '<button type="button" class="btn ghost small" data-oc="deltarget" data-i="' + i + '" data-j="' + j + '" data-k="' + k + '" title="Togli il bersaglio">&times;</button></div>';
}
function ocPickerHtml(i, j, role, targets){
  const q = ocUi.search.trim().toLowerCase(), taken = new Set(targets.map(t => t.identity));
  const rows = IDENTITIES.filter(r => r.UtilizzoInEditor === 'utilizzato' && !taken.has(r.id) && (ocUi.all || r.RuoloOutpost === role || (!r.RuoloOutpost && ocSuggest(r) === role)) && ocMatch(r, q))
    .sort((a, b) => (b.RuoloOutpost === role) - (a.RuoloOutpost === role) || a.EventID.localeCompare(b.EventID));
  return '<div class="oc-picker"><div class="oc-row"><input type="text" class="cell-input" id="ocPickSearch" placeholder="Cerca per EventID, nome o Blueprint" value="' + escapeHtml(ocUi.search) + '">'
    + '<label class="oc-check"><input type="checkbox" data-oc="pickall"' + (ocUi.all ? ' checked' : '') + '> Mostra tutte le utilizzate</label><button type="button" class="btn ghost small" data-oc="closepick">Chiudi</button></div>'
    + '<div class="oc-list">' + (rows.slice(0, 80).map(r => '<button type="button" data-oc="pick" data-i="' + i + '" data-j="' + j + '" data-id="' + escapeHtml(r.id) + '"><b class="mono">' + escapeHtml(r.EventID) + '</b><span>' + escapeHtml([r.Label, r.BluePrint].filter(Boolean).join(' · ')) + '</span><em>' + (r.RuoloOutpost ? escapeHtml(ocRoleLabel(r.RuoloOutpost)) : 'senza ruolo') + '</em></button>').join('') || '<p>Nessuna identity trovata.</p>') + '</div>'
    + '<p>' + (rows.length > 80 ? 'Mostrate le prime 80 di ' + rows.length + ': restringi la ricerca. ' : '') + 'Se scegli una identity con un altro ruolo o senza ruolo, le viene assegnato "' + ocRoleLabel(role) + '".</p></div>';
}
function ocEventHtml(c, i, j, step){
  const t = OC_TYPES[c.type], open = ocUi.picker && ocUi.picker[0] === i && ocUi.picker[1] === j;
  return '<div class="oc-event"><div class="oc-row"><select class="selbox" data-oc="type" data-i="' + i + '" data-j="' + j + '" title="Tipo di evento">' + Object.entries(OC_TYPES).map(([k, v]) => '<option value="' + k + '"' + (k === c.type ? ' selected' : '') + '>' + v.label + '</option>').join('') + '</select>'
    + (c.type === 'ClearEnemiesInRadius' ? '<label>Raggio in metri <input class="cell-input" type="number" min="0" step="any" value="' + (c.radius ? c.radius / 100 : '') + '" data-oc="radius" data-i="' + i + '" data-j="' + j + '"></label>' : '')
    + '<label>Evento al completamento <input class="cell-input mono" type="text" placeholder="facoltativo" value="' + escapeHtml(c.completionEvent || '') + '" data-oc="done" data-i="' + i + '" data-j="' + j + '"></label>'
    + (step.candidates.length > 1 ? '<button type="button" class="btn ghost small oc-end" data-oc="delevent" data-i="' + i + '" data-j="' + j + '">Togli evento</button>' : '') + '</div>'
    + (c.targets ? c.targets.map((x, k) => ocTargetHtml(x, i, j, k)).join('') + (open ? ocPickerHtml(i, j, t.role, c.targets) : '<button type="button" class="btn ghost small" data-oc="openpick" data-i="' + i + '" data-j="' + j + '">+ Aggiungi bersaglio</button>') : '<p class="oc-dim">Conta i nemici distruttibili presenti nel raggio in quel momento: vanno eliminati tutti.</p>') + '</div>';
}
// Esito dell'ultimo confronto con Unreal per l'avamposto mostrato; si azzera quando la catena cambia.
let ocUe = null; // { id, steps, busy, error, r }
const OC_UE = { assente: 'In Unreal questa catena non c\'è ancora.', uguale: 'La catena in Unreal è uguale a questa.', diversa: 'La catena in Unreal è diversa da questa.' };
function ocUnrealHtml(o){
  const u = ocUe; if(!u || u.id !== o.id || u.steps !== JSON.stringify(o.steps)) return '';
  const box = (t, more = '') => '<div class="oc-problems" style="margin-bottom:12px">' + t + more + '</div>';
  if(u.busy) return box('Leggo il livello da Unreal&hellip;');
  if(u.error) return box('<b>Unreal:</b> ' + escapeHtml(u.error));
  const r = u.r;
  return box((r.written ? '<b>Catena scritta in Unreal, non ancora salvata.</b> Per tenerla premi Ctrl+Maiusc+S nell\'Editor. ' : OC_UE[r.state] + ' ')
    + (r.assigned ? 'È collegata all\'avamposto nel livello: cambiarla cambia il gioco.' : 'Non è collegata all\'avamposto nel livello: il gioco per ora non la usa.')
    + (r.problems.length ? '<ul>' + r.problems.map(p => '<li>' + escapeHtml(p) + '</li>').join('') + '</ul>' : ''),
    r.state !== 'uguale' && !r.problems.length ? '<div style="margin-top:8px"><button type="button" class="btn primary small" data-oc="unrealsend">Invia a Unreal</button></div>' : '');
}
async function ocUnreal(apply){
  const o = ocCurrent(), me = ocUe = { id: o.id, steps: JSON.stringify(o.steps), busy: true }; ocRender();
  try{ me.r = await ueCall('/api/outpost-conquest/' + encodeURIComponent(o.id) + '/unreal', { apply }); }catch(err){ me.error = err.message; }
  me.busy = false; if(ocUe === me) ocRender();
}
function ocRender(){
  const el = document.getElementById('panel-outpost'), o = ocCurrent();
  if(!o){ el.innerHTML = '<p class="oc-dim">Nessun avamposto.</p>'; return; }
  ocUi.sel = o.id;
  const probs = OC.problems[o.id] || [], n = o.steps.length;
  el.innerHTML = '<div class="toolbar"><div class="chips">' + OC.items.map(x => '<button type="button" class="chip ' + (x.id === o.id ? 'active' : '') + '" data-oc="sel" data-id="' + escapeHtml(x.id) + '">' + escapeHtml(x.id.replace(/^Conquest_Actor_/, '').replace(/_/g, ' ')) + ' <span class="cnt">' + x.steps.length + '</span></button>').join('') + '</div>'
    + '<button type="button" class="btn ghost small" data-oc="new">+ Nuovo avamposto</button></div>'
    + '<div class="oc-head"><div><h3 class="mono">' + escapeHtml(o.id) + '</h3><p class="oc-dim">I passi si completano in ordine. Al caricamento del livello, ogni gruppo casuale sceglie uno dei suoi eventi. Finita la catena, l\'avamposto si può conquistare.</p></div><div class="oc-row">'
    + (ocDirty(o) && o.base ? '<button type="button" class="btn ghost small" data-oc="revert">Svuota la catena</button>' : '') + (o.base ? '' : '<button type="button" class="btn danger small" data-oc="delete">Elimina avamposto</button>')
    + '<button type="button" class="btn primary small" data-oc="export"' + (probs.length ? ' disabled title="Completa prima la catena"' : '') + '>Esporta JSON</button> <button type="button" class="btn go small" data-oc="unreal"' + (probs.length ? ' disabled title="Completa prima la catena"' : ' title="Serve il livello dell\'avamposto aperto nell\'Editor"') + '>Confronta con Unreal</button></div></div>'
    + ocUnrealHtml(o)
    + (probs.length ? '<div class="oc-problems"><b>Da completare</b><ul>' + probs.map(p => '<li>' + escapeHtml(p) + '</li>').join('') + '</ul></div>' : '<div class="oc-ok">Catena completa: si può inviare a Unreal.</div>')
    + '<ol class="oc-steps">' + o.steps.map((s, i) => '<li class="oc-step"><div class="oc-row oc-steph"><b>Passo ' + (i + 1) + '</b><select class="selbox" data-oc="mode" data-i="' + i + '" title="Modo del passo"><option value="0"' + (s.randomPool ? '' : ' selected') + '>Evento fisso</option><option value="1"' + (s.randomPool ? ' selected' : '') + '>Uno a caso tra più eventi</option></select>'
      + '<span class="oc-end"><button type="button" class="btn ghost small" data-oc="up" data-i="' + i + '"' + (i ? '' : ' disabled') + ' title="Sposta su">&uarr;</button> <button type="button" class="btn ghost small" data-oc="down" data-i="' + i + '"' + (i < n - 1 ? '' : ' disabled') + ' title="Sposta giù">&darr;</button> <button type="button" class="btn ghost small" data-oc="delstep" data-i="' + i + '">Togli passo</button></span></div>'
      + s.candidates.map((c, j) => (j ? '<div class="oc-or">oppure</div>' : '') + ocEventHtml(c, i, j, s)).join('')
      + (s.randomPool ? '<button type="button" class="btn ghost small" data-oc="addevent" data-i="' + i + '">+ Aggiungi alternativa</button>' : '') + '</li>').join('') + '</ol>'
    + '<div class="oc-row"><button type="button" class="btn primary small" data-oc="addstep">+ Aggiungi passo</button>' + (n ? '' : '<button type="button" class="btn ghost small" data-oc="template">Parti da un modello: un passo casuale e uno finale</button>') + '</div>';
}
function ocRenderRoles(){
  const el = document.getElementById('panel-outpostroles'), q = ocUi.roleSearch.trim().toLowerCase(), f = ocUi.roleFilter;
  const used = IDENTITIES.filter(r => r.UtilizzoInEditor === 'utilizzato' || r.RuoloOutpost), sug = r => !r.RuoloOutpost && ocSuggest(r);
  const F = { suggeriti: ['Suggerite', sug], con: ['Con ruolo', r => !!r.RuoloOutpost], tutte: ['Tutte le utilizzate', () => true] };
  const rows = used.filter(r => F[f][1](r) && ocMatch(r, q));
  const keep = document.activeElement && document.activeElement.id === 'ocRoleSearch' ? document.activeElement.selectionStart : -1;
  el.innerHTML = '<div class="toolbar"><div class="search"><input type="text" class="searchInput" id="ocRoleSearch" placeholder="Cerca per EventID, nome o Blueprint" value="' + escapeHtml(ocUi.roleSearch) + '"></div><div class="chips">'
    + Object.entries(F).map(([k, v]) => '<button type="button" class="chip ' + (k === f ? 'active' : '') + '" data-oc="rolefilter" data-id="' + k + '">' + v[0] + ' <span class="cnt">' + used.filter(v[1]).length + '</span></button>').join('') + '</div></div>'
    + '<p class="oc-dim">Il ruolo dice come una identity può essere usata nelle catene. Il suggerimento viene dal tipo e dal nome e non vale finché non lo confermi.</p>'
    + '<div class="table-shell"><div class="table-scroll"><table><thead><tr><th>EventID</th><th>Nome</th><th>Blueprint</th><th>Tipo</th><th>Ruolo</th><th>Suggerimento</th></tr></thead><tbody>'
    + (rows.slice(0, 700).map(r => '<tr><td class="mono">' + escapeHtml(r.EventID) + '</td><td>' + escapeHtml(r.Label || '—') + '</td><td class="mono">' + escapeHtml(r.BluePrint || '—') + '</td><td>' + escapeHtml(r.Type || '—') + '</td><td><select class="selbox" data-oc="role" data-id="' + escapeHtml(r.id) + '" title="Ruolo">' + OC_ROLES.map(([v, l]) => '<option value="' + v + '"' + (v === (r.RuoloOutpost || '') ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></td><td>'
      + (sug(r) ? '<button type="button" class="btn ghost small" data-oc="confirm" data-id="' + escapeHtml(r.id) + '" data-role="' + ocSuggest(r) + '">Conferma ' + ocRoleLabel(ocSuggest(r)) + '</button>' : '') + '</td></tr>').join('') || '<tr class="empty-row"><td colspan="6">Nessuna identity corrisponde ai filtri.</td></tr>') + '</tbody></table></div></div>';
  if(keep >= 0){ const s = document.getElementById('ocRoleSearch'); s.focus(); s.setSelectionRange(keep, keep); }
}
function ocRenderPage(page){
  if(page === 'outpost') ocRender(); else if(page === 'outpostroles') ocRenderRoles(); else return false;
  return true;
}
async function ocSetRole(id, role){ await saveIdentity(id, 'PUT', '', { fields: { RuoloOutpost: role } }); await loadOutposts(); renderDirtyPill(); }

async function ocAction(t){
  const a = t.dataset.oc, o = ocCurrent(), i = Number(t.dataset.i), j = Number(t.dataset.j), k = Number(t.dataset.k);
  const steps = o ? JSON.parse(JSON.stringify(o.steps)) : [], url = o && '/api/outpost-conquest/' + encodeURIComponent(o.id);
  const ev = type => type === 'ClearEnemiesInRadius' ? { type, radius: 0, completionEvent: '' } : { type, targets: [], completionEvent: '' };
  const move = d => { ocUi.picker = null; const [s] = steps.splice(i, 1); steps.splice(i + d, 0, s); return ocSave(steps); };
  if(a === 'sel'){ ocUi.sel = t.dataset.id; ocUi.picker = null; return ocRender(); }
  if(a === 'unreal') return ocUnreal(false);
  if(a === 'unrealsend'){ if(ocUe.r.assigned && !confirm('Questa catena è collegata al livello: inviarla cambia il gioco. Continuare?')) return; return ocUnreal(true); }
  if(a === 'openpick'){ ocUi.picker = [i, j]; ocUi.search = ''; ocRender(); return document.getElementById('ocPickSearch').focus(); }
  if(a === 'closepick'){ ocUi.picker = null; return ocRender(); }
  if(a === 'pickall'){ ocUi.all = t.checked; return ocRender(); }
  if(a === 'up') return move(-1);
  if(a === 'down') return move(1);
  if(a === 'addstep'){ steps.push({ randomPool: false, candidates: [ev(steps.length ? 'InteractWithObjects' : 'DestroyTurrets')] }); return ocSave(steps); }
  if(a === 'template') return ocSave([{ randomPool: true, candidates: [ev('DestroyTurrets'), ev('DestroyGenerators'), ev('ClearEnemiesInRadius')] }, { randomPool: false, candidates: [ev('InteractWithObjects')] }]);
  if(a === 'delstep'){ if(steps[i].candidates.some(c => (c.targets || []).length || c.radius) && !confirm('Togliere il passo ' + (i + 1) + '?')) return; ocUi.picker = null; steps.splice(i, 1); return ocSave(steps); }
  if(a === 'addevent'){ steps[i].candidates.push(ev('DestroyGenerators')); return ocSave(steps); }
  if(a === 'delevent'){ ocUi.picker = null; steps[i].candidates.splice(j, 1); return ocSave(steps); }
  if(a === 'deltarget'){ steps[i].candidates[j].targets.splice(k, 1); return ocSave(steps); }
  if(a === 'mode'){
    if(t.value === '0' && steps[i].candidates.length > 1){ if(!confirm('Un passo fisso ha un solo evento: tengo il primo e tolgo gli altri?')) return ocRender(); steps[i].candidates.length = 1; }
    ocUi.picker = null; steps[i].randomPool = t.value === '1'; if(steps[i].randomPool && steps[i].candidates.length < 2) steps[i].candidates.push(ev('DestroyGenerators')); return ocSave(steps);
  }
  if(a === 'type'){ const old = steps[i].candidates[j]; ocUi.picker = null; steps[i].candidates[j] = { ...ev(t.value), completionEvent: old.completionEvent }; return ocSave(steps); }
  if(a === 'radius'){ steps[i].candidates[j].radius = Math.round((Number(t.value) || 0) * 100); return ocSave(steps); }
  if(a === 'done'){ steps[i].candidates[j].completionEvent = t.value.trim(); return ocSave(steps); }
  if(a === 'qty'){ steps[i].candidates[j].targets[k].quantity = t.value === '' ? null : Math.max(1, Math.round(Number(t.value) || 1)); return ocSave(steps); }
  if(a === 'pick'){
    const c = steps[i].candidates[j], role = OC_TYPES[c.type].role, r = IDENTITIES.find(x => x.id === t.dataset.id);
    try{ if(r.RuoloOutpost !== role) await ocSetRole(r.id, role); }catch(err){ return showToast('Impossibile assegnare il ruolo'); }
    c.targets.push({ identity: r.id, quantity: null }); return ocSave(steps, '#ocPickSearch');
  }
  if(a === 'rolefilter'){ ocUi.roleFilter = t.dataset.id; return ocRenderRoles(); }
  if(a === 'role' || a === 'confirm'){ try{ await ocSetRole(t.dataset.id, a === 'role' ? t.value : t.dataset.role); }catch(err){ showToast('Impossibile salvare il ruolo'); } return ocRenderRoles(); }
  try{
    if(a === 'new'){
      const id = (prompt('Nome dell\'attore avamposto nel livello (lettere, numeri, _ e -)') || '').trim(); if(!id) return;
      OC = await apiSend('/api/outpost-conquest', 'POST', { id }); ocUi.sel = id;
    } else if(a === 'revert'){ if(!confirm('Svuotare tutta la catena di ' + o.id + '?')) return; ocUi.picker = null; OC = await apiSend(url + '/revert', 'POST'); }
    else if(a === 'delete'){ if(!confirm('Eliminare ' + o.id + ' e la sua catena?')) return; ocUi.picker = null; OC = await apiSend(url, 'DELETE'); ocUi.sel = ''; }
    else if(a === 'export'){
      const d = await apiGet(url + '/export'), l = document.createElement('a');
      l.href = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' })); l.download = o.id + '.json'; l.click(); setTimeout(() => URL.revokeObjectURL(l.href), 1000);
      return showToast('Esportato ' + o.id + '.json');
    }
  }catch(err){ return showToast(a === 'new' ? 'Nome non valido o già presente' : 'Operazione non riuscita'); }
  ocRender(); renderDirtyPill();
}
function ocInit(){
  const st = document.createElement('style'); st.textContent = OC_CSS; document.head.appendChild(st);
  for(const id of ['panel-outpost', 'panel-outpostroles']){
    const p = document.getElementById(id);
    p.addEventListener('click', e => { const t = e.target.closest('button[data-oc]'); if(t && !t.disabled) ocAction(t); });
    p.addEventListener('change', e => { if(e.target.matches('select[data-oc], input[data-oc]')) ocAction(e.target); });
    p.addEventListener('input', e => {
      if(e.target.id === 'ocRoleSearch'){ ocUi.roleSearch = e.target.value; ocRenderRoles(); }
      if(e.target.id === 'ocPickSearch'){ ocUi.search = e.target.value; const pos = e.target.selectionStart; ocRender(); const s = document.getElementById('ocPickSearch'); s.focus(); s.setSelectionRange(pos, pos); }
    });
  }
}
const OC_CSS = `
.oc-row{ display:flex; gap:10px; align-items:center; flex-wrap:wrap; } .oc-row label, .oc-target label{ display:inline-flex; gap:7px; align-items:center; font-size:12.5px; color:var(--text-dim); } .oc-end{ margin-left:auto; }
.oc-dim, .oc-picker p{ color:var(--text-dim); font-size:12.5px; line-height:1.5; margin:4px 0; } .oc-head{ display:flex; gap:20px; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; margin:14px 0; } .oc-head > div:first-child{ flex:1 1 420px; max-width:800px; } .oc-head h3{ margin:0; font-size:16px; overflow-wrap:anywhere; }
.oc-problems, .oc-ok{ border:1px solid var(--temp-border); background:var(--temp-bg); color:var(--temp-text); border-radius:8px; padding:10px 14px; font-size:13px; } .oc-problems ul{ margin:6px 0 0; padding-left:18px; line-height:1.6; } .oc-ok{ border-color:var(--good); background:transparent; color:var(--text); }
.oc-steps{ list-style:none; margin:14px 0; padding:0; display:grid; gap:14px; } .oc-step{ border:1px solid var(--border); border-radius:10px; background:var(--surface); padding:14px; display:grid; gap:10px; justify-items:start; } .oc-step > .oc-row, .oc-event{ width:100%; }
.oc-event{ border:1px solid var(--border-soft); border-radius:8px; background:var(--surface-2); padding:12px; display:grid; gap:9px; justify-items:start; } .oc-event > .oc-row, .oc-target, .oc-picker{ width:100%; } .oc-or{ color:var(--text-dim); font-size:12.5px; padding-left:12px; }
.oc-event .cell-input, .oc-picker .cell-input{ width:auto; min-width:110px; border:1px solid var(--border); border-radius:6px; background:var(--surface); padding:5px 8px; } #ocPickSearch{ flex:1 1 260px; }
.oc-target{ display:flex; gap:12px; align-items:center; border-top:1px solid var(--border-soft); padding-top:8px; } .oc-target > div{ flex:1; min-width:0; } .oc-target span{ display:block; font-size:12px; color:var(--text-dim); overflow-wrap:anywhere; } .oc-target b{ font-size:13px; overflow-wrap:anywhere; }
.oc-picker{ border:1px solid var(--accent-dim); border-radius:8px; background:var(--surface); padding:10px; } .oc-list{ max-height:300px; overflow:auto; margin-top:8px; } .oc-list button{ display:grid; grid-template-columns:minmax(150px, 1fr) minmax(180px, 1.6fr) auto; gap:12px; width:100%; text-align:left; padding:7px 8px; border:0; border-top:1px solid var(--border-soft); background:transparent; color:var(--text); font-size:12.5px; cursor:pointer; } .oc-list button:hover, .oc-list button:focus-visible{ background:var(--surface-3); } .oc-list span, .oc-list em{ color:var(--text-dim); font-style:normal; overflow-wrap:anywhere; } .oc-list b{ font-weight:600; overflow-wrap:anywhere; }
`;
