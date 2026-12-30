// Collegamento dei dati del gioco con Unreal, tramite l'agente: Entities, Modules, corpi nave, Cargo/Loot, Items, quest, passi, identities,
// regole delle stazioni, schede DA_SUI, eventi e testi (Localization). Una sezione alla volta, valore per valore.
//   GET  /api/unreal-data/areas                            sezioni disponibili
//   POST /api/unreal-data/preview  {areas?: [...]}         sola lettura: differenze fra app e Unreal, per sezione
//   POST /api/unreal-data/apply    {send: [{kind, id, key, was}], take: [{kind, id, key, was}]}   was = valore di Unreal visto nel confronto
// Stesse regole di unreal_enemies.js: "send" scrive in Unreal in memoria, senza salvare; "take" porta nell'app il valore di Unreal.
// ATTENZIONE: sono dati del gioco attuale. Si invia solo ciò che l'utente sceglie. Non crea né cancella asset o righe: le elenca.
// Cella vuota = il foglio non decide: si propone il valore di Unreal solo se non è quello neutro (0, falso, vuoto); mai per i campi "quiet",
// dove gli importatori di Unreal lasciano apposta il valore che c'era.
'use strict';
const fs = require('fs');
const path = require('path');
const { equal } = require('./unreal_enemies');
const { NUMERIC_COLUMNS, SECTION_KEY, ID_KEY } = require('./modules_sheet');
const { snake } = require('./tabs_sheet');
const { parseUnrealCsv, TABLES: DT } = require('./unreal_datatables');
const { parseCsv } = require('./sheet_mappings');

const PY = f => fs.readFileSync(path.join(__dirname, 'unreal', f), 'utf8').replace(/\s+$/, '');
const RARITY = ['Salvage', 'Common', 'Uncommon', 'Rare', 'Epic', 'Mythic', 'Legendary'], ENTITY = ['None', 'Unknown', 'Item', 'Module', 'Collectable', 'Consumable'];
const s = v => (v === null || v === undefined ? '' : String(v)), up = v => String(v).toUpperCase(), squash = v => s(v).replace(/\s+/g, ' ').trim();
const words = v => s(v).split(/\s+/).filter(Boolean), commas = v => s(v).split(',').map(x => x.trim()).filter(Boolean);

/* ---- Tipi di campo: toU = valore dell'app -> valore da confrontare (undefined = vuoto, { bad } = scritto male); toA = valore letto in Unreal -> valore per l'app (null = nulla da portare) ---- */
const bad = v => ({ bad: s(v) });
const T = {
  text: { toU: v => (s(v).trim() === '' || /\[C\]|^#N\/A$/.test(s(v)) ? undefined : s(v)), toA: v => s(v), same: (a, b) => squash(a) === squash(b), neutral: v => !s(v).trim() || s(v).includes('[C]') },
  string: { toU: v => (s(v).trim() === '' ? undefined : s(v).trim()), toA: v => s(v).trim(), same: (a, b) => a === s(b).trim(), neutral: v => !s(v).trim() },
  number: { toU: v => { const t = s(v).trim(); if (!t) return undefined; const n = Number(t.replace(',', '.')); return Number.isFinite(n) ? n : bad(v); }, toA: String, neutral: v => !v },
  bool: { toU: v => { const t = s(v).trim(); return !t ? undefined : /^(true|vero|1)$/i.test(t) ? true : /^(false|falso|0)$/i.test(t) ? false : bad(v); }, toA: v => (v ? 'TRUE' : 'FALSE'), neutral: v => !v },
  // options = valori dell'app; name(valore) = nome in Unreal; empty = valore che Unreal usa per la cella vuota
  enum: { toU: (v, x) => { const t = s(v).trim(); return !t ? undefined : x.options && !x.options.includes(t) ? bad(v) : x.name ? x.name(t) : up(t); }, toA: (v, x) => (x.back ? x.back(v) : (x.options || []).find(o => up(o) === up(v)) || v), same: (a, b) => up(a) === up(b), neutral: (v, x) => !v || v === x.empty },
  ref: { toU: v => (s(v).trim() === '' ? undefined : s(v).trim()), toA: (v, x) => (x.prefix ? (v.startsWith(x.prefix) ? v.slice(x.prefix.length) : null) : v), neutral: v => !v },
  list: { toU: (v, x) => { const l = Array.isArray(v) ? clean(v) : x.split(v); return l.length ? l : undefined; }, toA: (v, x) => (x.join ? x.join(clean(v)) : clean(v)), same: (a, b) => JSON.stringify(a) === JSON.stringify(clean(b)), neutral: v => !clean(v).length },
};
const clean = v => (Array.isArray(v) ? v : [v]).map(e => s(e).trim()).filter(Boolean);
const f = (key, asset, prop, type, extra) => ({ key, asset, prop, type, ...extra });
const raw = { json: true };               // l'app tiene il valore com'è (numero, vero/falso) e non come testo
const toUnreal = (x, v) => { const r = T[x.type].toU(v, x); return r === undefined || r.bad !== undefined || !x.prefix ? r : x.prefix + r; };
const toCell = (x, v) => (v === null || v === undefined || (typeof v === 'object' && !Array.isArray(v)) ? null : x.json && typeof v !== 'object' && x.type !== 'enum' ? v : T[x.type].toA(v, x));

/* ---- Campi ---- */
const ENTITY_FIELDS = [f('Label', 'EDA_', 'label', 'text', { label: 'Nome' }), f('BriefDescription', 'EDA_', 'brief_description', 'text', { label: 'Descrizione' }), f('EntityType', 'EDA_', 'entity_type', 'enum', { label: 'Tipo', options: ENTITY }),
  f('BaseRarity', 'EDA_', 'base_rarity', 'enum', { label: 'Rarità', options: RARITY }), f('BasePrice', 'EDA_', 'base_price', 'number', { label: 'Prezzo' }), f('Icon', 'EDA_', 'icon', 'ref', { label: 'Icona' }), f('ProducerIcon', 'EDA_', 'producer_icon', 'ref', { label: 'Produttore', prefix: 'ICN_producer_' })];
const CARGO_FIELDS = [f('StackValue', 'CIDA_', 'stack_value', 'number'), f('Attractable', 'LDA_', 'attractable', 'bool'), f('ForceToInspect', 'LDA_', 'force_to_inspect', 'bool')];
const MODULE_FIELDS = [...Object.entries(NUMERIC_COLUMNS).map(([k, p]) => f(k, 'SMDA_', p, 'number', k === 'Quality' ? { skip: v => v === 10 } : {})), f('Incorporated', 'SMDA_', 'incorporated', 'bool'), f('RotableStructure', 'SMDA_', 'rotable_structure', 'bool'), f('StaticMesh', 'SMDA_', 'static_mesh', 'ref', { label: 'Mesh' })];
const ITEM_FOLDER = { BoostChargeGenerator: 'BoostCharger' }, SKIP_ITEM = new Set([ID_KEY, SECTION_KEY, 'ItemType']), BOOL = new Set(['Incorporated', 'RotableStructure']);
const prefixed = p => ({ name: v => p + up(v), back: v => v.slice(p.length) });
const QUEST_FIELDS = [f('title', '', 'title', 'text', { label: 'Titolo' }), f('motto', '', 'motto', 'text', { label: 'Motto' }), f('description', '', 'description', 'text', { label: 'Descrizione' }), f('level', '', 'suggested_level', 'number', { label: 'Livello', ...raw }),
  f('repeatable', '', 'repeatable', 'bool', { label: 'Ripetibile', ...raw }), f('autoAccept', '', 'auto_accept', 'bool', { label: 'Accettata da sola', ...raw }), f('autoTrack', '', 'auto_track', 'bool', { label: 'Seguita da sola', ...raw }),
  f('preRequisite', '', 'quest_chain_pre_requisite', 'list', { label: 'Requisito', split: words, join: v => v.join(' ') || null, also: (v, cur) => (cur.variants || []).some(w => equal(words(w.preRequisite), clean(v))) }),
  f('lockConditions', '', 'quest_chain_lock_conditions', 'list', { label: 'Condizione di blocco', split: words, join: v => v.join(' ') || null }),
  f('logic', '', 'quest_chain_logic', 'enum', { label: 'Logica', empty: 'QS_CL_FAIL', ...prefixed('QS_CL_') }), f('questGiverFaction', '', 'quest_chain_giver', 'enum', { label: 'Fazione di chi la dà', empty: 'QS_GI_PERSONAL', ...prefixed('QS_GI_') }),
  f('label', '', 'quest_chain_label', 'enum', { label: 'Etichetta', empty: 'QS_QL_PRIMARY', ...prefixed('QS_QL_') }),
  // premi: tre campi dell'app, un solo elenco in Unreal
  f('rewards', '', 'rewards', 'list', { label: 'Premi', get: q => rewardList(q), put: v => rewardFields(v), split: words, same: (a, b) => equal([...a].sort(), clean(b).sort()) })];
const REP = { Iron: 'IAL', Gold: 'GAL', Malaxdon: 'MAL' }, repBack = Object.fromEntries(Object.entries(REP).map(([k, v]) => [v, k]));
function rewardList(q) { return [...(q.credits ? ['CR_' + q.credits] : []), ...(q.blueprintRewards || []).map(b => 'BLPU_' + b), ...(q.reputationRewards || []).map(r => (REP[r.faction] || r.faction) + (r.delta < 0 ? '_DOWN_' : '_UP_') + Math.abs(r.delta))]; }
function rewardFields(list) {
  const o = { credits: 0, blueprintRewards: [], reputationRewards: [] };
  for (const t of list) { let m; if ((m = /^CR_(\d+)$/.exec(t))) o.credits += Number(m[1]); else if ((m = /^(IAL|GAL|MAL)_(UP|DOWN)_(\d+)$/.exec(t))) o.reputationRewards.push({ faction: repBack[m[1]], delta: (m[2] === 'UP' ? 1 : -1) * Number(m[3]) }); else o.blueprintRewards.push(t.replace(/^BLPU_/, '')); }
  return o;
}
// Un evento "EV_X(20, SS-Y)" nell'app è { ev, arg }.
const evText = l => (l || []).map(e => e.ev + (e.arg ? '(' + e.arg + ')' : '')).join(' ');
const evParse = v => words(s(v).replace(/,\s+/g, ',')).map(x => { const m = /^([^(]+)(?:\(([^)]*)\))?$/.exec(x); return { ev: m ? m[1] : x, arg: ((m && m[2]) || '').replace(/,/g, ', ') }; });
const argOf = t => (t.arg ? t.n + ', ' + t.arg : t.n > 1 ? String(t.n) : '');
const STEP_FIELDS = [f('description', '', 'description_override', 'text', { label: 'Descrizione' }), f('onActivate', '', 'on_activate_actions', 'list', { label: 'Azioni all\'avvio' }), f('onComplete', '', 'on_complete_actions', 'list', { label: 'Azioni alla fine' }),
  f('fail', '', 'fail_event', 'string', { label: 'Evento di fallimento', get: q => evText(q.fail), put: v => ({ fail: evParse(v) }), same: (a, b) => a.replace(/\s/g, '') === s(b).replace(/\s/g, '') }), f('wait', '', 'wait_event_before_panel', 'string', { label: 'Attesa prima del pannello', get: q => evText(q.wait), put: v => ({ wait: evParse(v) }) })];
const FACTION = { TITAN_AGGRESSIVE: 'TITANAGGRESSIVE', CREATURE_AGGRESSIVE: 'AGGRESSIVECREATURE', EMPIRE_TRAINING: 'EMPIRETRAINING', IRON_TRAITOR: 'IRONTRAITOR', GOLD_TRAITOR: 'GOLDTRAITOR', GENERAL_ENEMY: 'GENERALENEMY', GENERAL_ALLY: 'GENERALALLY' };
const factionBack = Object.fromEntries(Object.entries(FACTION).map(([k, v]) => [v, k])), quiet = { quiet: true };
const IDENTITY_FIELDS = [f('EventID', '', 'event_id', 'string', { ro: true, ...quiet }), f('GUID', '', 'guid', 'string', { ro: true, ...quiet, same: (a, b) => a.toLowerCase() === s(b).trim().toLowerCase() }), f('Label', '', 'label', 'text', { label: 'Nome' }),
  f('Type', '', 'identity_type', 'enum', { label: 'Tipo', ...quiet, ...prefixed('IT_') }), f('Faction', '', 'faction', 'enum', { label: 'Fazione', ...quiet, name: v => 'FACTION_' + (FACTION[v] || v), back: v => factionBack[v.slice(8)] || v.slice(8) }),
  f('IdentityWidget', '', 'identity_widget', 'ref', quiet), f('ReachPointBehaviour', '', 'reach_point_behaviour', 'ref', quiet), f('CartographyRule', '', 'cartography_rule', 'ref', quiet), f('AddFactionToEventID', '', 'add_faction_to_event_id', 'bool', { ...raw, ...quiet })];
const splitCaps = v => s(v).trim().replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase();
const capsBack = (p, options) => ({ options, name: v => p + splitCaps(v), back: v => options.find(o => p + splitCaps(o) === v) || v });
const colField = extra => k => (extra[k] ? f(k, '', extra[k][0], extra[k][1], { ...quiet, ...extra[k][2] }) : null);
const WIDGET = Object.fromEntries([...['CanAssignIdentityWidget', 'ForceShow', 'ForceShowDetailsToo', 'ForceShowWithDistance', 'HideWithIntegrityPerc', 'ShowDistance', 'LockableByRadar', 'IgnoreRadarRange', 'ShowOffscreenIndicator', 'ShowOnScanOnly', 'ShowDetailsOnly'].map(k => [k, [snake(k), 'bool']]),
  ...['MaxDistToShow', 'MaxDistToShowDetails', 'MaxDistanceToForce', 'IntegrityPercToHide', 'MinScale', 'MaxScale', 'MinScaleDistance', 'MaxScaleDistance'].map(k => [k, [snake(k), 'number']]),
  ['ShowDiscoveredNotification', ['show_discovered_notification', 'enum', capsBack('SDN_', ['Never', 'OneTime', 'Always'])]], ['OcclusionRule', ['occlusion_rule', 'enum', capsBack('IOR_', ['NONE', 'INVISIBLE', 'TRANSPARENT'])]], ['ShowOnScan', ['on_scan_behavior', 'enum', capsBack('SOS_', ['Never', 'OnlyInRange', 'Always'])]]]);
const REACH = { IsTrigger: ['is_trigger', 'bool'], Range: ['range', 'number'], DefaultGameState: ['default_state', 'enum', prefixed('HS_GAMESTATE_')], IgnoreGameState: ['ignore_game_state', 'bool'] };
const CARTO = { Rule: ['cartography_rule', 'enum', capsBack('CR_', ['Irrelevant', 'OnlyIfInRadar', 'OnlyIfLoaded', 'OnlyIfDiscovered', 'AlwaysVisible'])], LowPolyScaleMultiplier: ['low_poly_scale_multiplier', 'number'], NeverHideIn3DMap: ['never_hide_in3d_map', 'bool'], ShowIconIn3DMap: ['show_icon_in3d_map', 'bool'] };
const INTERNAL = [['ShieldModule', 'Shield', /^ShieldGen_/, 'Generatore di scudo'], ['PowerModule', 'Power', /^PowPlan_|^PowerPlan/, 'Generatore di energia'], ['HeatModule', 'Heat', /^HeatSink_/, 'Dissipatore'], ['CargoModule', 'Cargo', /^InternalCargo_/, 'Stiva']];
const RULE_COLS = [['Rarity', 1, 'rarity', 'enum', { options: RARITY, label: 'Rarità' }], ['UnlockRules', 2, 'unlock_rules', 'list', { label: 'Eventi di sblocco' }], ['LockRules', 3, 'lock_rules', 'list', { label: 'Eventi di blocco' }], ['OnlyInStationsIDs', 4, 'only_in_stations_i_ds', 'list', { label: 'Solo in queste stazioni' }],
  ['IsAlwaysPresentInStations', 5, 'is_always_present_in_stations', 'list', { label: 'Sempre presente in' }], ['ExcludeFromRolls', 6, 'exclude_from_rolls', 'bool', { label: 'Esclusa dall\'estrazione' }]].map(([k, col, p, t, e]) => f(k, '', p, t, { col, split: commas, join: v => v.join(','), ...e }));
const RANGE = { toU: v => (/^\d+-\d+$/.test(s(v).trim()) ? s(v).trim().split('-').map(Number) : undefined), toA: v => v.join('-'), same: equal, neutral: v => !v || !(v[0] || v[1]) };
T.range = RANGE;

const AREAS = {
  entities: { title: 'Entities', table: 'entities', fields: () => ENTITY_FIELDS },
  modules: { title: 'Modules', table: 'modules_sheet', fields: row => MODULE_FIELDS.filter(x => x.key in row), folder: row => row[SECTION_KEY] },
  bodies: { title: 'Corpi nave', custom: true, note: 'Item interni di ogni corpo. In Unreal si cambiano solo nell\'Editor: qui si possono soltanto prendere.' },
  cargo: { title: 'Cargo/Loot', tab: 'cargo', fields: () => CARGO_FIELDS },
  // le colonne degli item cambiano con la sezione: il nome in Unreal è la colonna in minuscolo; quelle che lo script non ammette non tornano nella lettura
  items: { title: 'Items', tab: 'items', fields: row => Object.keys(row).filter(k => !SKIP_ITEM.has(k) && /^[A-Z][A-Za-z]+$/.test(k)).map(k => f(k, 'SIDA_', snake(k).replace('max_a_is', 'max_ais').replace('per_a_i', 'per_ai'), BOOL.has(k) ? 'bool' : 'number')), folder: row => ITEM_FOLDER[row[SECTION_KEY]] || row[SECTION_KEY], optional: true },
  quests: { title: 'Quest', table: 'quests', root: 'quest', fields: () => QUEST_FIELDS },
  steps: { title: 'Passi delle quest', table: 'quest_steps', root: 'step', fields: () => STEP_FIELDS },
  identities: { title: 'Identities', table: 'identities', root: 'identity', fields: () => IDENTITY_FIELDS, find: r => ({ names: [r.BluePrint, r.EventID].filter(Boolean).map(x => 'IDA_' + x), guid: s(r.GUID), event: s(r.EventID) }) },
  idwidgets: { title: 'Identity Widgets', grid: 'idwidgets', root: 'widget', field: colField(WIDGET) },
  idreach: { title: 'Reach Point', grid: 'idreach', root: 'reach', field: colField(REACH) },
  idcarto: { title: 'Cartography', grid: 'idcarto', root: 'carto', field: colField(CARTO) },
  stations: { title: 'Regole delle stazioni', custom: true, note: 'Decidono cosa si sblocca e cosa può comparire nei negozi.' },
  sui: { title: 'DA_SUI', custom: true, note: 'Carte mostrate nella scena di apertura di una stazione. Non decidono lo sblocco né la vendita: quelli stanno nelle regole delle stazioni.' },
  events: { title: 'Eventi', custom: true },
  loc: { title: 'Localization', custom: true, note: 'Testi inglesi di quest e identities. In Unreal stanno dentro i singoli asset.' },
};

// save(area, id, fields) = le stesse funzioni usate dalle modifiche a mano (aggiornano anche i testi collegati). setCell(tab, riga, colonna, valore) per i fogli.
function create({ db, sendJson, readJsonBody, bridge, save, setCell }) {
  const setBase = (area, id, key, v) => db.prepare('INSERT INTO enemy_unreal_base (kind, id, key, value) VALUES (?, ?, ?, ?) ON CONFLICT (kind, id, key) DO UPDATE SET value = excluded.value').run(area, id, key, JSON.stringify(v));
  const tableRows = a => (a.tab ? db.prepare('SELECT * FROM sheet_rows WHERE tab = ? ORDER BY ord').all(a.tab) : db.prepare(`SELECT * FROM ${a.table} ORDER BY id`).all()).map(r => ({ id: r.id, cur: JSON.parse(r.current_json), orig: JSON.parse(r.original_json) }));
  function grid(tab) {
    const meta = db.prepare('SELECT headers_json FROM grid_tabs WHERE tab = ?').get(tab); if (!meta) return { headers: [], rows: [] };
    const rows = db.prepare('SELECT row_no, cells_json FROM grid_rows WHERE tab = ? ORDER BY row_no').all(tab).map(r => { const c = JSON.parse(r.cells_json); return { no: r.row_no, cur: c, orig: c.slice() }; }), by = new Map(rows.map(r => [r.no, r]));
    for (const e of db.prepare('SELECT row_no, col, original FROM grid_edits WHERE tab = ?').all(tab)) if (by.has(e.row_no)) by.get(e.row_no).orig[e.col] = e.original;
    return { headers: JSON.parse(meta.headers_json), rows };
  }
  const JSON_TABLE = { quests: 1, steps: 1, identities: 1 };
  function saveJson(area, id, fields) {
    const t = AREAS[area].table, r = db.prepare(`SELECT current_json FROM ${t} WHERE id = ?`).get(id);
    db.prepare(`UPDATE ${t} SET current_json = ?, updated_at = ? WHERE id = ?`).run(JSON.stringify({ ...JSON.parse(r.current_json), ...fields }), new Date().toISOString(), id);
  }

  async function python(file, payload, apply) {
    const code = `${PY(file)}\n\nrun(${JSON.stringify(Buffer.from(JSON.stringify(payload), 'utf8').toString('base64'))}, apply=${apply ? 'True' : 'False'})\n`;
    const r = await bridge.execPython(code, { timeoutMs: 180000 });
    if (!r.success) throw new bridge.UnrealError('Errore Python nell\'Editor: ' + (r.stderr || r.output).slice(0, 400));
    const o = bridge.lastJsonLine(r.output);
    if (o.error === 'play') throw new bridge.UnrealError('In Unreal è in corso un Play: fermalo e riprova. Non ho scritto nulla.', 409, 'play');
    if (o.error) throw new bridge.UnrealError('Unreal non trova le regole delle stazioni.', 404, 'asset');
    return o;
  }
  const assets = (payload, apply) => python('assets_sync.py', payload, apply);

  /* Ogni sezione produce celle: { id, x (campo), cur, orig (valori dell'app), ue (valore di Unreal), asset + root (dove scrivere), put(valore) (come portarlo nell'app) } */
  const report = o => ({ absent: o.absent || [], extra: Object.values(o.extra || {}).flat().sort(), duplicates: o.duplicates || [], missing: o.missing || [], unsaved: o.unsaved || [] });
  async function standard(area) {
    const A = AREAS[area], g = A.grid && grid(A.grid), ask = [], cells = [];
    const rows = g ? g.rows.filter(r => r.cur[0] && r.cur[0] !== g.headers[0]).map(r => ({ id: r.cur[0], no: r.no, cur: Object.fromEntries(g.headers.map((h, i) => [h, r.cur[i]])), orig: Object.fromEntries(g.headers.map((h, i) => [h, r.orig[i]])) })) : tableRows(A);
    const fields = r => (g ? g.headers.map(A.field).filter(Boolean) : A.fields(r.cur)), folder = r => (A.folder ? A.folder(r.cur) : '');
    for (const r of rows) {
      if (A.root) { ask.push({ id: r.id, root: A.root, asset: r.id, ...(A.find ? { find: A.find(r.cur) } : {}), props: [...fields(r).map(x => x.prop), ...(area === 'steps' ? ['tasks'] : [])] }); continue; }
      const by = {}; for (const x of fields(r)) (by[x.asset] = by[x.asset] || []).push(x.prop);
      for (const [p, props] of Object.entries(by)) ask.push({ asset: p + r.id, folder: folder(r), props });
    }
    if (!ask.length) return { rows: 0, cells, ...report({}) };
    const o = await assets({ rows: ask }, false), col = g && Object.fromEntries(g.headers.map((h, i) => [h, i]));
    // più righe dell'app possono finire sulla stessa identity di Unreal (es. tutti gli asteroidi): si confronta solo quella con il suo GUID
    const low = v => s(v).trim().toLowerCase(), owner = new Map(area === 'identities' ? rows.filter(r => low(r.cur.GUID)).map(r => [low(r.cur.GUID), r.id]) : []), shared = [];
    for (const r of rows) {
      const g0 = owner.size && o.rows[r.id] ? low(o.rows[r.id].guid) : ''; if (g0 && g0 !== low(r.cur.GUID) && owner.has(g0)) { shared.push(r.id); continue; }
      for (const x of fields(r)) {
        const asset = x.asset + r.id, ue = o.rows[asset]; if (!ue || ue[x.prop] === undefined) continue;
        cells.push({ id: r.id, x, cur: x.get ? x.get(r.cur) : r.cur[x.key], orig: x.get ? x.get(r.orig) : r.orig[x.key], row: r.cur, ue: ue[x.prop], asset, root: A.root, folder: folder(r), find: A.find && A.find(r.cur),
          put: v => (g ? setCell(A.grid, r.no, col[x.key], v) : JSON_TABLE[area] ? saveJson(area, r.id, x.put ? x.put(clean(v)) : { [x.key]: v }) : save(area, r.id, { [x.key]: v })) });
      }
      if (area === 'steps' && o.rows[r.id] && o.rows[r.id].tasks) cells.push(...taskCells(r, o.rows[r.id].tasks));
    }
    const rep = report(o); if (A.optional) rep.missing = [];
    return { rows: rows.length, cells, ...rep, names: o.names, shared };
  }
  // Obiettivi di un passo: nome (il titolo mostrato nell'app è il testo del primo) ed eventi. Gli eventi si possono solo prendere.
  function taskCells(r, ue) {
    const out = [], first = ue.find(t => t.text !== undefined), norm = l => l.map(t => t.events.map(e => e.ev.replace(/,$/, '') + (e.arg ? '(' + s(e.arg).replace(/\s/g, '') + ')' : '')).join(' + ') + (squash(t.text) ? ': ' + squash(t.text) : ''));
    const mine = q => norm((q.tasks || []).map(t => ({ events: t.events || [], text: T.text.toU(t.text) || '' })));
    const theirs = ue.map(t => ({ events: clean(t.events).map((ev, i, l) => ({ ev, arg: i === l.length - 1 ? argOf(t) : '' })), text: T.text.neutral(t.text) || t.text === '//' ? '' : t.text }));
    if (first) out.push({ id: r.id, x: f('title', '', 'task_text', 'text', { label: 'Titolo (primo obiettivo)' }), cur: r.cur.title, orig: r.orig.title, row: r.cur, ue: first.text, asset: first.id, root: 'task',
      put: v => { const c = JSON.parse(db.prepare('SELECT current_json FROM quest_steps WHERE id = ?').get(r.id).current_json); saveJson('steps', r.id, { title: v, ...(c.tasks && c.tasks[0] ? { tasks: c.tasks.map((t, i) => (i ? t : { ...t, text: v })) } : {}) }); } });
    out.push({ id: r.id, x: f('tasks', '', 'tasks', 'list', { label: 'Obiettivi', ro: true }), cur: mine(r.cur), orig: mine(r.orig), row: r.cur, ue: norm(theirs), asset: r.id, root: 'step', put: () => saveJson('steps', r.id, { tasks: theirs }) });
    return out;
  }
  async function bodies() {
    const rows = db.prepare("SELECT * FROM modules WHERE category = 'body' ORDER BY id").all().map(r => ({ id: r.id, cur: JSON.parse(r.current_json), orig: JSON.parse(r.original_json) })), cells = [];
    const o = await assets({ rows: rows.map(r => ({ asset: 'SMDA_' + r.id, folder: 'MainBody', props: ['internal_items', 'hull_integrity'] })) }, false);
    // valore di ogni item interno: quello degli altri corpi che lo montano
    const amount = (k, num, item, own) => { const v = rows.filter(r => r.cur[k] === item).map(r => Number(r.cur[num])).filter(Boolean); return v.length ? v[0] : item ? own : 0; };
    const empty = [];
    for (const r of rows) {
      const list = (o.rows['SMDA_' + r.id] || {}).internal_items; if (!list) continue;
      if (!list.length) { empty.push(r.id); continue; }
      for (const [k, num, re, label] of INTERNAL) cells.push({ id: r.id, x: f(k, '', 'internal_items', 'string', { label, ro: true }), cur: r.cur[k], orig: r.orig[k], row: r.cur, ue: list.find(n => re.test(n)) || '',
        put: v => { const n = amount(k, num, v, r.cur[num]); save('bodies', r.id, { [k]: v, [num]: n }); if (num === 'Shield') save('modules', r.id, { Shield: String(n) }); } });
    }
    return { rows: rows.length, cells, ...report({ ...o, extra: {} }), empty };
  }
  async function stations() {
    const o = await python('rules_sync.py', { what: 'stations' }, false), cells = [], absent = [], extra = [], g = grid('stationlocks'), q = grid('stationrules'); let n = 0;
    const cut = g.rows.findIndex(r => r.cur[0] === 'ITEMS'), seen = r => r.cur[0] && !['ITEMS', 'EntityID'].includes(r.cur[0]);
    for (const [list, title, rows] of [['collectables_rules', 'COLLECTABLES', g.rows.slice(0, cut < 0 ? undefined : cut)], ['items_rules', 'ITEMS', cut < 0 ? [] : g.rows.slice(cut)]]) {
      const pos = {}, used = new Set(), at = (e, i) => o.lists[list].map((x, k) => [x, k]).filter(([x]) => x.entity === e)[i];
      for (const r of rows.filter(seen)) {
        n++; const i = pos[r.cur[0]] = (pos[r.cur[0]] || 0) + 1, id = title + ' ' + r.cur[0] + (i > 1 ? ' #' + i : ''), hit = at(r.cur[0], i - 1);
        if (!hit) { absent.push(id); continue; }
        used.add(hit[1]); for (const x of RULE_COLS) cells.push({ id, x, cur: r.cur[x.col], orig: r.orig[x.col], row: {}, ue: hit[0][x.prop], rule: { list, at: hit[1], who: r.cur[0], key: x.prop }, put: v => setCell('stationlocks', r.no, x.col, v) });
      }
      o.lists[list].forEach((x, k) => { if (!used.has(k)) extra.push(title + ' ' + x.entity); });
    }
    const left = new Map(o.lists.quantity_rules.map((x, k) => [x.entity, [x, k]]));
    for (const r of q.rows.filter(x => x.cur[0])) {
      n++; const hit = left.get(r.cur[0]); if (!hit) { absent.push(r.cur[0]); continue; } left.delete(r.cur[0]);
      RARITY.forEach((R, i) => cells.push({ id: r.cur[0], x: f(R + 'Items', '', up(R), 'range', { label: 'Quantità ' + R }), cur: r.cur[i + 1], orig: r.orig[i + 1], row: {}, ue: hit[0][up(R)] || null, rule: { list: 'quantity_rules', at: hit[1], who: r.cur[0], key: up(R) }, put: v => setCell('stationrules', r.no, i + 1, v) }));
    }
    return { rows: n, cells, ...report({ unsaved: o.unsaved }), absent, extra: [...extra, ...left.keys()] };
  }
  async function sui() {
    const o = await assets({ all: 'sui', props: ['space_station_id', 'unlocked_entities'] }, false), g = grid('stationlocks'), COL = 10, cells = [], known = new Set(), first = new Map();
    for (const r of g.rows) if (r.cur[0] && !['ITEMS', 'EntityID'].includes(r.cur[0])) { const l = first.get(r.cur[0]) || []; l.push(r); first.set(r.cur[0], l); }
    const at = (k, st) => new Set([...first].filter(([, l]) => l.some(r => commas(r[k][COL]).includes(st))).map(([e]) => e));
    const list = Object.entries(o.rows).map(([asset, u]) => ({ asset, st: s(u.space_station_id).trim(), ue: (u.unlocked_entities || []).filter(Boolean) }));
    for (const { asset, st, ue } of list) {
      known.add(st); const a = at('cur', st), b = at('orig', st), names = ue.map(n => n.replace(/^EDA_/, ''));
      for (const e of [...new Set([...a, ...b, ...names])].sort()) cells.push({ id: st, x: f(e, '', 'unlocked_entities', 'bool', { label: e }), cur: a.has(e), orig: b.has(e), row: {}, ue: names.includes(e), was: ue, asset, root: 'sui', member: 'EDA_' + e,
        put: !first.has(e) ? null : v => { const on = v === 'TRUE' || v === true, rows = first.get(e), r = rows.find(y => commas(y.cur[COL]).includes(st)) || rows[0], now = commas(r.cur[COL]).filter(y => y !== st && y !== 'Blueprint'); if (on) now.push(st); r.cur[COL] = now.join(','); setCell('stationlocks', r.no, COL, r.cur[COL]); } });
    }
    const absent = [...new Set(g.rows.flatMap(r => commas(r.cur[COL])).filter(x => /^SS-/.test(x) && !known.has(x)))];
    return { rows: list.length, cells, ...report({ ...o, extra: {} }), absent };
  }
  async function events() {
    const o = await python('rules_sync.py', { what: 'tables' }, false), cells = [], absent = [], extra = [], missing = [], g = grid('mainevents'), t = grid('eventtexts'); let n = 0;
    const cols = { signature: [['Prefix', 'Prefix', 'string'], ['EventId', 'EventId', 'string'], ['System', 'System', 'string'], ['Multiplicity', 'Multiplicity', 'number']], rules: [['MultiplicityType', 'MultiplicityType', 'string', { label: 'Tipo di ripetizione' }], ['RuleMultiplicity', 'Multiplicity', 'number', { label: 'Multiplicity (regola)' }], ['Priority', 'Priority', 'number']],
      texts: [['id', 'Id', 'string', { label: 'Evento' }], ['Text', 'Text', 'text', { label: 'Testo' }]] };
    for (const [key, src, tab, idCol] of [['signature', g, 'mainevents', 'RowName'], ['rules', g, 'mainevents', 'RowName'], ['texts', t, 'eventtexts', 'FMOD ID']]) {
      if (!o.tables[key]) { missing.push(DT[key].asset); continue; }
      const map = parseUnrealCsv(key, o.tables[key]), rawRows = new Map(parseCsv(o.tables[key]).map(r => [r[0], r])), head = parseCsv(o.tables[key])[0], left = new Set(map.keys()), ic = src.headers.indexOf(idCol);
      for (const r of src.rows.filter(x => x.cur[ic])) {
        const id = r.cur[ic], u = map.get(id); if (key !== 'rules') n++; if (!u) { absent.push(DT[key].asset + ' ' + id); continue; } left.delete(id);
        for (const [k, ucol, type, e] of cols[key]) { const i = head.indexOf(ucol) - 1, c = src.headers.indexOf(ucol === 'Id' ? 'id' : ucol); if (i < 0 || c < 0) continue;
          const v = type === 'number' ? Number(u[i]) : u[i]; cells.push({ id, x: f(k, '', ucol, type, e), cur: r.cur[c], orig: r.orig[c], row: {}, ue: v, table: { table: key, at: id, key: ucol, raw: rawRows.get(id)[i + 1] }, put: w => setCell(tab, r.no, c, w) }); }
      }
      extra.push(...[...left].map(x => DT[key].asset + ' ' + x));
    }
    return { rows: n, cells, ...report({ unsaved: o.unsaved }), absent, extra, missing };
  }
  async function loc() {
    const q = grid('quest'), g = grid('identities'), ask = [], want = [], C = 2, other = [];
    const PART = { Name: 'title', Motto: 'motto', Description: 'description' };
    for (const r of q.rows) {
      const k = r.cur[0]; let m; if (!k || !r.cur[C]) continue;
      if ((m = /^(.+)-(Name|Motto|Description)$/.exec(k))) want.push([r, 'quest', { root: 'quest', asset: m[1] }, PART[m[2]]]);
      else if ((m = /^(.+)_Description$/.exec(k))) want.push([r, 'quest', { root: 'step', asset: m[1] }, 'description_override']);
      else if ((m = /^(.+)_(\d)$/.exec(k))) want.push([r, 'quest', { root: 'task', asset: m[1] + '_0' + m[2] }, 'task_text']);
      else other.push(k);
    }
    for (const r of g.rows) if (r.cur[0] && r.cur[C] && T.text.toU(r.cur[C]) !== undefined) want.push([r, 'identities', { root: 'identity', asset: '', find: { names: [], guid: '', event: r.cur[0] } }, 'label']);
    for (const [r, tab, target, prop] of want) ask.push({ id: tab + '|' + r.cur[0], ...target, props: [prop] });
    if (!ask.length) return { rows: 0, cells: [], ...report({}) };
    const o = await assets({ rows: ask }, false), short = x => x.slice(x.indexOf('|') + 1);
    const cells = want.filter(([r, tab]) => o.rows[tab + '|' + r.cur[0]]).map(([r, tab, target, prop]) => ({ id: tab + '|' + r.cur[0], x: f('ENGLISH', '', prop, 'text', { label: tab === 'quest' ? 'Testo di quest' : 'Nome' }), cur: r.cur[C], orig: r.orig[C], row: {}, ue: o.rows[tab + '|' + r.cur[0]][prop], asset: target.asset, root: target.root, find: target.find, put: v => setCell(tab, r.no, C, v) }));
    return { rows: want.length, cells, ...report({ ...o, extra: {} }), absent: o.absent.map(short), duplicates: o.duplicates.map(short), other };
  }
  const read = area => ({ bodies, stations, sui, events, loc }[area] || (() => standard(area)))();

  // null si confronta a mano: per equal() vuol dire "campo non usato"
  const same = (x, a, b) => (a === null || b === null ? a === b : (x.same || T[x.type].same || equal)(a, b));
  const sees = (x, v) => (x.type === 'enum' && x.options && !x.name && typeof v === 'string' ? x.options.find(o => up(o) === up(v)) || v : Array.isArray(v) && x.type === 'list' ? clean(v) : v);
  function compare(area, r) {
    const out = { area, title: AREAS[area].title, note: AREAS[area].note || '', rows: r.rows, compared: 0, diffs: [], invalid: [], absent: r.absent, extra: r.extra, duplicates: r.duplicates, missing: r.missing, unsaved: r.unsaved, empty: r.empty || [], other: r.other || [], shared: r.shared || [] };
    const stored = new Map(db.prepare('SELECT * FROM enemy_unreal_base WHERE kind = ?').all(area).map(b => [b.id + '|' + b.key, JSON.parse(b.value)]));
    for (const c of r.cells) {
      const { id, x, ue } = c, app = toUnreal(x, c.cur), k = id + '|' + x.key, neutral = T[x.type].neutral; out.compared++;
      // icone che in Unreal sono materiali e Quality 10 (= modulo non usato): regole già decise, non sono differenze
      if ((ue && typeof ue === 'object' && !Array.isArray(ue)) || (x.skip && x.skip(ue)) || (x.also && x.also(ue, c.row))) continue;
      if (app && app.bad !== undefined) { out.invalid.push(`${id}, ${x.label || x.key}: "${app.bad}"`); continue; }
      const none = app === undefined;
      if (none && x.type === 'text' && s(c.cur).includes('[C]')) continue; // segnaposto messo apposta: si tiene
      if (none ? x.quiet || neutral(ue, x) : same(x, app, ue)) { if (!none && stored.has(k) && !same(x, stored.get(k), app)) setBase(area, id, x.key, app); continue; }
      const orig = toUnreal(x, c.orig), base = stored.has(k) ? stored.get(k) : orig === undefined || orig.bad !== undefined ? null : orig, a = none ? null : app, u = neutral(ue, x) && base === null ? null : ue;
      const side = same(x, u, base) ? 'app' : same(x, a, base) ? 'unreal' : 'both', put = toCell(x, ue);
      // un testo segnaposto o un campo che in Unreal è vuoto non cancella ciò che c'è nell'app, se non lo si sceglie
      out.diffs.push({ kind: area, id, key: x.key, label: x.label || x.key, group: '', app: a, unreal: sees(x, ue), was: c.was || ue, side, canSend: !none && !x.ro, canTake: !!c.put && put !== null && !(x.options && !x.options.includes(put)), emptyInUnreal: neutral(ue, x) && !none && x.type !== 'bool' });
    }
    return out;
  }
  async function preview(areas) {
    const list = areas && areas.length ? areas : Object.keys(AREAS);
    if (list.some(a => !Object.hasOwn(AREAS, a))) throw new bridge.UnrealError('sezione sconosciuta', 400, 'bad_request');
    const parts = []; for (const a of list) parts.push(compare(a, await read(a)));
    const all = k => parts.flatMap(p => p[k]);
    return { parts: parts.map(p => ({ ...p, diffs: p.diffs.length })), diffs: all('diffs'), compared: parts.reduce((n, p) => n + p.compared, 0), invalid: all('invalid'), absent: all('absent'), extra: all('extra'), duplicates: all('duplicates'), missing: all('missing'), unsaved: [...new Set(all('unsaved'))] };
  }
  async function apply({ send = [], take = [] }) {
    const all = [...send, ...take], ok = x => x && Object.hasOwn(AREAS, x.kind) && typeof x.id === 'string' && typeof x.key === 'string' && x.was !== undefined;
    if (!Array.isArray(send) || !Array.isArray(take) || !all.every(ok)) throw new bridge.UnrealError('richiesta non valida', 400, 'bad_request');
    // si rilegge Unreal: si scrive e si prende solo se il valore è ancora quello visto nel confronto
    const cells = {}; for (const a of new Set(all.map(x => x.kind))) cells[a] = new Map((await read(a)).cells.map(c => [c.id + '|' + c.x.key, c]));
    const cellOf = x => cells[x.kind].get(x.id + '|' + x.key), rowKnown = x => [...cells[x.kind].keys()].some(k => k.startsWith(x.id + '|'));
    if (!all.every(x => cellOf(x) || rowKnown(x) || cells[x.kind].size)) throw new bridge.UnrealError('richiesta non valida', 400, 'bad_request');
    const out = { written: [], taken: [], skipped: [], unsaved: [], notDirty: [], warning: '' }, skip = (x, reason) => out.skipped.push({ id: x.id, key: x.key, reason }), changed = 'in Unreal il valore è cambiato dopo il confronto';
    const fresh = x => { const c = cellOf(x); if (!c) { skip(x, 'non trovato in Unreal'); return null; } if (JSON.stringify(c.was || c.ue) !== JSON.stringify(x.was)) { skip(x, changed); return null; } return c; };
    const byAsset = new Map(), rules = [], tables = [], origin = new Map();
    for (const x of send) {
      const c = fresh(x); if (!c) continue; const v = toUnreal(c.x, c.cur);
      if (c.x.ro) { skip(x, 'si cambia solo nell\'Editor'); continue; }
      if (v === undefined || v.bad !== undefined) { skip(x, 'nell\'app il valore è vuoto o non valido'); continue; }
      const o = { x, v }, tag = x.kind + '|' + x.id + '|' + x.key;
      if (c.rule) { rules.push({ id: tag, ...c.rule, was: c.ue, value: v }); origin.set(tag, o); continue; }
      if (c.table) { tables.push({ id: tag, table: c.table.table, at: c.table.at, key: c.table.key, was: c.table.raw, value: c.x.type === 'text' ? ftext(c.table.raw, v) : String(v) }); origin.set(tag, o); continue; }
      const aid = c.find ? x.id : (c.root ? c.root + ':' : '') + c.asset, g = byAsset.get(aid) || { id: aid, asset: c.asset, ...(c.root ? { root: c.root } : {}), ...(c.find ? { find: c.find } : {}), folder: c.folder || '', props: [], set: {}, was: {} };
      if (c.member) { const now = g.set[c.x.prop] || c.was; g.set[c.x.prop] = v ? [...now, c.member] : now.filter(n => n !== c.member); } else g.set[c.x.prop] = v;
      g.was[c.x.prop] = c.was || c.ue; byAsset.set(aid, g); const k = aid + '|' + c.x.prop; origin.set(k, [...(origin.get(k) || []), o]);
    }
    const wrote = ({ x, v }) => { setBase(x.kind, x.id, x.key, v); out.written.push({ kind: x.kind, id: x.id, key: x.key, value: v }); };
    const merge = o => { out.unsaved.push(...o.unsaved); out.notDirty.push(...(o.not_dirty || [])); if (o.warning) out.warning = o.warning; };
    if (byAsset.size) {
      const o = await assets({ rows: [...byAsset.values()] }, true), done = new Set();
      for (const w of o.written) { const k = w.asset + '|' + w.prop; done.add(k); origin.get(k).forEach(wrote); }
      for (const w of o.skipped) { const k = w.asset + '|' + w.prop; done.add(k); origin.get(k).forEach(({ x }) => skip(x, w.reason)); }
      for (const g of byAsset.values()) for (const p of Object.keys(g.set)) if (!done.has(g.id + '|' + p)) origin.get(g.id + '|' + p).forEach(({ x }) => skip(x, 'asset non trovato in Unreal'));
      merge(o);
    }
    for (const [what, set] of [['stations', rules], ['tables', tables]]) if (set.length) { const o = await python('rules_sync.py', { what, set }, true); o.written.forEach(k => wrote(origin.get(k))); o.skipped.forEach(w => skip(origin.get(w.id).x, w.reason)); merge(o); }
    for (const x of take) {
      const c = fresh(x); if (!c) continue; const v = toCell(c.x, c.ue);
      if (!c.put || v === null || (c.x.options && !c.x.options.includes(v))) { skip(x, 'valore di Unreal non riportabile nell\'app'); continue; }
      c.put(v); setBase(x.kind, x.id, x.key, c.x.type === 'list' ? clean(c.ue) : c.ue); out.taken.push({ kind: x.kind, id: x.id, key: x.key });
    }
    return out;
  }
  return async function handle(req, res, urlPath) {
    if (urlPath === '/api/unreal-data/areas' && req.method === 'GET') { sendJson(res, 200, { areas: Object.entries(AREAS).map(([id, a]) => ({ id, title: a.title })) }); return true; }
    const m = urlPath.match(/^\/api\/unreal-data\/(preview|apply)$/);
    if (!m || req.method !== 'POST') return false;
    try { const body = await readJsonBody(req); sendJson(res, 200, m[1] === 'preview' ? await preview(body.areas) : await apply(body)); }
    catch (e) { sendJson(res, e.status || 500, { error: e.message, code: e.code || '' }); }
    return true;
  };
}
// Testo nuovo con lo stesso namespace e la stessa chiave: NSLOCTEXT("ns", "chiave", "testo") come lo esporta Unreal.
function ftext(old, v) {
  const m = /^NSLOCTEXT\("((?:[^"\\]|\\.)*)",\s*"((?:[^"\\]|\\.)*)",/s.exec(old), esc = t => t.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\t/g, '\\t');
  return m ? `NSLOCTEXT("${m[1]}", "${m[2]}", "${esc(v)}")` : v;
}

module.exports = { create, AREAS, toUnreal, toCell, rewardList, rewardFields, evText, evParse, ftext };
