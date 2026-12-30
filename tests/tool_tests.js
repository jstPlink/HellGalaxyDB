// Test automatici del tool (lato HellGalaxyDB): API entità, pull dal foglio
// (con CSV finto al posto di Apps Script), conflitti, autenticazione.
// Non toccano il database vero: usano una copia temporanea e una porta libera.
//
// Uso: node --test tests/tool_tests.js
'use strict';
// i test non devono mai inoltrare i media a un server remoto (in localhost l'app lo fa se c'è HG_REMOTE_URL): lo si riattiva solo dove serve
process.env.HG_MEDIA_REMOTE = '0';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PORT = 18936;
const BASE = `http://127.0.0.1:${PORT}`;
const TOKEN = 'token-di-test';
let tmp, proc, mockCsv;

// Mini tab "Modules": intestazione per sezione, colonna senza intestazione con un dato ("x"), sezione vuota.
const MODULES_FIXTURE = [
  'MainBody (ID),ItemType,PowerConsumption,Incorporated,Quality,StaticMesh,ModuleType,HullIntegrity,,Price,Rarity',
  'BODY-T1,Radar,0,FALSE,480,,MainBody,14000,,900,Uncommon',
  'BODY-T2,Radar,0,FALSE,770,,MainBody,25000,,2700,Legendary',
  'MainEngine (ID),ItemType,PowerConsumption,Incorporated,Quality,StaticMesh,ModuleType,SpeedIncrement,,Price,Rarity',
  'ENG-T1,Radar,0,FALSE,0,,MainEngine,840,x,0,Salvage',
  'Cargo (ID)',
  '',
].join('\n');

// Tab del Localization Master: colonne finali vuote e riga finale vuota da tagliare, cella con a capo.
const LOC_FIXTURE = ['KEY,ID,ENGLISH,,', 'SUB-A,,Alpha,,', 'SUB-B,,"Beta', 'con a capo",,', ',,,,', ''].join('\n');

// Tab CargoItemsAndLoots (piatto, riga senza ID da ignorare) e Items (a sezioni).
const CARGO_FIXTURE = [
  '(ID),Ovveride,StackValue,Override,Attractable,ForceToInspect,LootStaticMesh0,LootStaticMesh1',
  'COL-A,,20,,TRUE,FALSE,,',
  'COL-B,,10,,FALSE,TRUE,SM_Given,',
  ',,,,FALSE,FALSE,,',
  '',
].join('\n');
const ITEMS_FIXTURE = [
  'SecondaryEngine (ID),ItemType,PowerConsumption,Incorporated,Quality,TranslationalForce',
  'ENG-I,SecondaryEngine,0,FALSE,100,1800000',
  'PowerGenerator (ID),ItemType,PowerConsumption,Incorporated,Quality,PowerGenerated',
  'PG-I,PowerGenerator,1,FALSE,50,416',
  '',
].join('\n');

// Finto server MCP dell'Editor Unreal (stesso protocollo verificato sull'Editor vero).
const MCP_PORT = 18938;
const mcpCalls = [];
let mcpSse = false;
let mcpSync = null; // (payload, apply) -> risposta di enemies_sync.py o outpost_sync.py
let mcpReadItems = [];
let mcpModulesItems = [];
let mcpTabItems = {};
let cargoCsv, itemsCsv, locCsv;
let modulesCsv;
let mcp;
function startMockMcp() {
  mcp = require('node:http').createServer((req, res) => {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      const m = body ? JSON.parse(body) : {};
      const send = obj => {
        const text = JSON.stringify(obj);
        if (mcpSse) { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.end('event: message\ndata: ' + text + '\n\n'); }
        else { res.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'sess-1' }); res.end(text); }
      };
      if (m.method === 'initialize') { res.setHeader('Mcp-Session-Id', 'sess-1'); return send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-11-25', capabilities: {} } }); }
      if (m.method === 'notifications/initialized') { res.writeHead(202); return res.end(); }
      if (m.method === 'tools/call') {
        mcpCalls.push({ session: req.headers['mcp-session-id'], name: m.params.name, args: m.params.arguments });
        if (/Pawn semplificati e Combat Styles|Outpost Conquest \(v0\.2\.29\)|DA_DifficultyConfig, il file|Data Asset del gioco \(v0\.2\.31\)|Regole delle stazioni e DataTable/.test(m.params.arguments.code) && mcpSync) {
          const c = /run\("([^"]+)", apply=(True|False)\)\s*$/.exec(m.params.arguments.code);
          return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify({ success: true, output: JSON.stringify(mcpSync(JSON.parse(Buffer.from(c[1], 'base64').toString('utf8')), c[2] === 'True')), saved_packages: [] }) }] } });
        }
        if (m.params.arguments.code.includes("FOLDERS = {'cargo'")) {
          const kind = /read\("(\w+)"\)\s*$/.exec(m.params.arguments.code)[1];
          return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify({ success: true, output: JSON.stringify({ read: mcpTabItems[kind] || [] }), saved_packages: [] }) }] } });
        }
        if (m.params.arguments.code.includes("DEFAULT_FOLDER = '/Game/2_LOGIC/Entities/DataAssets/Modules'")) {
          return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify({ success: true, output: JSON.stringify({ read: mcpModulesItems }), saved_packages: [] }) }] } });
        }
        if (m.params.arguments.code.includes("print(json.dumps({'read': items}))")) {
          return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify({ success: true, output: JSON.stringify({ read: mcpReadItems }), saved_packages: [] }) }] } });
        }
        const out = '[warning] qualcosa di deprecato\n' + JSON.stringify({ engine: '5.8.0-test', project: 'HellGalaxy', project_dir: 'D:/Plastic/HellGalaxy/', dirty_content: 0, dirty_maps: 0 });
        return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify({ success: true, output: out, saved_packages: [] }) }] } });
      }
      res.writeHead(404); res.end();
    });
  });
  return new Promise(r => mcp.listen(MCP_PORT, '127.0.0.1', r));
}
function stopMockMcp() { return new Promise(r => { if (!mcp) return r(); mcp.close(() => r()); mcp.closeAllConnections && mcp.closeAllConnections(); }); }

function csvLines() { return fs.readFileSync(path.join(ROOT, 'data', 'HS - Entity - ENTITIES.csv'), 'utf8'); }

async function startServer(extraEnv) {
  proc = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    env: { ...process.env, HG_DB_PATH: path.join(tmp, 'test.db'), HG_PORT: String(PORT), HG_SHEET_MOCK_CSV: mockCsv, HG_UE_MODE: 'direct', HG_UE_MCP_URL: `http://127.0.0.1:${MCP_PORT}/mcp`, HG_SHEET_MOCK_MODULES_CSV: modulesCsv, HG_SHEET_MOCK_CARGO_CSV: cargoCsv, HG_LOC_MOCK_IDENTITIES: locCsv, HG_SHEET_MOCK_ITEMS_CSV: itemsCsv, ...extraEnv },
    stdio: 'ignore',
  });
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(BASE + '/api/health'); if (r.ok) return; } catch (e) { /* non ancora su */ }
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('server non partito');
}
async function stopServer() {
  if (!proc) return;
  proc.kill();
  await new Promise(r => setTimeout(r, 300));
  proc = null;
}
async function api(method, url, body, headers) {
  const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json() };
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hgdb-test-'));
  fs.copyFileSync(path.join(ROOT, 'data', 'hellgalaxy.db'), path.join(tmp, 'test.db'));
  locCsv = path.join(tmp, 'loc.csv'); fs.writeFileSync(locCsv, LOC_FIXTURE);
  cargoCsv = path.join(tmp, 'cargo.csv'); fs.writeFileSync(cargoCsv, CARGO_FIXTURE);
  itemsCsv = path.join(tmp, 'items.csv'); fs.writeFileSync(itemsCsv, ITEMS_FIXTURE);
  modulesCsv = path.join(tmp, 'modules.csv');
  fs.writeFileSync(modulesCsv, MODULES_FIXTURE);
  mockCsv = path.join(tmp, 'sheet.csv');
  fs.writeFileSync(mockCsv, csvLines());
  // Il database di test riparte SEMPRE dal CSV: i test non dipendono dallo stato del DB vero.
  {
    const { DatabaseSync } = require('node:sqlite');
    const sheet = require('../scripts/sheet_mappings');
    const tdb = new DatabaseSync(path.join(tmp, 'test.db'));
    tdb.exec('DELETE FROM entities');
    for (const tbl of ['entities_ue', 'modules_sheet', 'modules_sections', 'modules_ue', 'sheet_rows', 'sheet_sections', 'sheet_ue', 'grid_rows', 'grid_tabs', 'grid_edits', 'media_assets', 'media_links']) { try { tdb.exec('DELETE FROM ' + tbl); } catch (e) { /* tabella non ancora creata */ } }
    const { headers, rows } = sheet.csvToTable(csvLines());
    const ins = tdb.prepare('INSERT INTO entities (id, current_json, original_json, updated_at) VALUES (?, ?, ?, ?)');
    for (const raw of rows) { const e = sheet.normalizeEntityRow(raw, headers); if (e) { const j = JSON.stringify(e); ins.run(e['(ID)'], j, j, new Date().toISOString()); } }
    // qui le entità ritirate restano: i test lavorano sull'elenco completo (il ritiro ha il suo test, T73)
    tdb.exec('CREATE TABLE IF NOT EXISTS retired_done (id TEXT PRIMARY KEY, at TEXT NOT NULL)');
    for (const id of JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'retired_entities.json'), 'utf8')).retired.concat(JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'retired_entities.json'), 'utf8')).removed)) tdb.prepare('INSERT OR IGNORE INTO retired_done (id, at) VALUES (?, ?)').run(id, 'test');
    tdb.close();
  }
  await startMockMcp();
  await startServer({});
});
after(async () => { await stopServer(); await stopMockMcp(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('T1 health: il server risponde e conosce le entità', async () => {
  const { status, json } = await api('GET', '/api/health');
  assert.equal(status, 200);
  assert.equal(json.ok, true);
  assert.equal(json.authRequired, false);
  assert.ok(json.entities >= 1, 'tabella entities vuota: esegui node scripts/migrate_entities_to_db.js');
});

test('T2 GET /api/entities: tutte le colonne del foglio, nulla scartato', async () => {
  const { json } = await api('GET', '/api/entities');
  assert.ok(json.items.length >= 270);
  const e = json.items.find(x => x['(ID)'] === 'COL-IC_Raw');
  for (const c of ['(ID)', 'Label', 'BriefDescription', 'EntityType', 'BasePrice', 'BaseRarity', 'Icon', 'LabelKey', 'DescriptionKey', 'ProducerIcon', 'ModuleType', 'Quality', 'extra']) assert.ok(c in e, 'manca ' + c);
  assert.equal(e.Label, 'Ionic Coal');
  assert.equal(e.BasePrice, '8');
  assert.ok('ModuleType BAKCUP 26.03.26' in e.extra, 'la colonna di backup deve stare in extra');
  assert.ok(json.originals['COL-IC_Raw']);
});

test('T3 modifica, dirty e ripristino di un campo', async () => {
  const id = 'COL-Gold';
  const put = await api('PUT', '/api/entities/' + id, { fields: { Label: 'Gold TEST', '(ID)': 'HACK', Inesistente: 'x' } });
  assert.equal(put.json.current.Label, 'Gold TEST');
  assert.equal(put.json.current['(ID)'], id, "l'ID non è modificabile");
  assert.equal(put.json.current.Inesistente, undefined);
  assert.equal(put.json.original.Label, 'Gold');
  const rev = await api('POST', `/api/entities/${id}/revert`);
  assert.equal(rev.json.current.Label, 'Gold');
  assert.equal((await api('PUT', '/api/entities/NON-ESISTE', { fields: {} })).status, 404);
});

test('T4 pull senza modifiche sul foglio: dry run tutto invariato', async () => {
  const { status, json } = await api('POST', '/api/sync/pull/entities');
  assert.equal(status, 200);
  assert.deepEqual([json.added.length, json.changed.length, json.conflicts.length, json.missingInSheet.length], [0, 0, 0, 0]);
  assert.ok(json.unchanged >= 270);
  assert.equal(json.applied, false);
});

test('T5 pull: nuova riga, riga cambiata, riga assente (mai cancellata)', async () => {
  let csv = csvLines();
  csv = csv.replace('COL-Gold,Gold,[C],Collectable,10,', 'COL-Gold,Gold,[C],Collectable,99,');           // cambiata
  csv = csv.replace(/\r?\nCOL-Aluminium,[^\n]*/, '');                                                      // assente
  csv = csv.trimEnd() + '\nTEST-New,Nuova,desc,Item,5,Rare,T_Test,,,,,,,,,,,,,\n';                        // nuova
  fs.writeFileSync(mockCsv, csv);
  const dry = await api('POST', '/api/sync/pull/entities');
  assert.deepEqual(dry.json.added, ['TEST-New']);
  assert.equal(dry.json.changed.length, 1);
  assert.deepEqual(dry.json.changed[0], { id: 'COL-Gold', fields: ['BasePrice'] });
  assert.deepEqual(dry.json.missingInSheet, ['COL-Aluminium']);
  // il dry run non scrive
  assert.equal((await api('GET', '/api/entities')).json.items.find(x => x['(ID)'] === 'TEST-New'), undefined);

  const app = await api('POST', '/api/sync/pull/entities?apply=1');
  assert.equal(app.status, 200);
  assert.equal(app.json.applied, true);
  const all = (await api('GET', '/api/entities')).json;
  assert.equal(all.items.find(x => x['(ID)'] === 'TEST-New').Label, 'Nuova');
  assert.equal(all.items.find(x => x['(ID)'] === 'COL-Gold').BasePrice, '99');
  assert.ok(all.items.find(x => x['(ID)'] === 'COL-Aluminium'), 'una riga assente dal foglio non va mai cancellata');
  // secondo apply: nulla da fare
  const again = await api('POST', '/api/sync/pull/entities');
  assert.equal(again.json.added.length + again.json.changed.length, 0);
});

test('T6 conflitto: campo modificato sia nel tool sia nel foglio', async () => {
  await api('PUT', '/api/entities/COL-Crystal', { fields: { Label: 'Crystal LOCALE' } });
  fs.writeFileSync(mockCsv, fs.readFileSync(mockCsv, 'utf8').replace('COL-Crystal,Crystal,', 'COL-Crystal,Crystal DAL FOGLIO,'));
  const dry = await api('POST', '/api/sync/pull/entities');
  assert.equal(dry.json.conflicts.length, 1);
  assert.equal(dry.json.conflicts[0].field, 'Label');
  const refused = await api('POST', '/api/sync/pull/entities?apply=1');
  assert.equal(refused.status, 409);
  const after = (await api('GET', '/api/entities')).json.items.find(x => x['(ID)'] === 'COL-Crystal');
  assert.equal(after.Label, 'Crystal LOCALE', 'con conflitto non deve cambiare nulla');
  const forced = await api('POST', '/api/sync/pull/entities?apply=1&skipConflicts=1');
  assert.equal(forced.status, 200);
  const kept = (await api('GET', '/api/entities')).json.items.find(x => x['(ID)'] === 'COL-Crystal');
  assert.equal(kept.Label, 'Crystal LOCALE', 'skipConflicts tiene il valore del tool');
});

test('T7 reset-all ripristina tutte le entità agli originali', async () => {
  const r = await api('POST', '/api/entities/reset-all');
  assert.ok(r.json.items.every(e => JSON.stringify(e) === JSON.stringify(r.json.originals[e['(ID)']])));
});

test('T8 autenticazione: con HG_API_TOKEN serve il Bearer', async () => {
  await stopServer();
  await startServer({ HG_API_TOKEN: TOKEN });
  assert.equal((await api('GET', '/api/health')).json.authRequired, true);
  assert.equal((await api('GET', '/api/entities')).status, 401);
  assert.equal((await api('GET', '/api/entities', null, { Authorization: 'Bearer sbagliato' })).status, 401);
  const ok = await api('GET', '/api/entities', null, { Authorization: 'Bearer ' + TOKEN });
  assert.equal(ok.status, 200);
  assert.ok(ok.json.items.length >= 270);
});

test('T9 file statici: UI e JSON sì, database e codice no', async () => {
  const get = async p => (await fetch(BASE + p)).status;
  assert.equal(await get('/'), 200);
  assert.equal(await get('/data/stations.json'), 200);
  assert.equal(await get('/data/hellgalaxy.db'), 404);
  assert.equal(await get('/server.js'), 404);
  assert.equal(await get('/scripts/apps-script-sync.gs'), 404);
});

test('T10 pull da CSV caricato a mano (senza Apps Script)', async () => {
  const csv = fs.readFileSync(path.join(ROOT, 'data', 'HS - Entity - ENTITIES.csv'), 'utf8').replace('COL-Radium,Radium,', 'COL-Radium,Radium CSV,');
  const r = await fetch(BASE + '/api/sync/pull/entities', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + TOKEN }, body: JSON.stringify({ csv }) });
  const json = await r.json();
  assert.equal(r.status, 200);
  assert.ok(json.changed.some(c => c.id === 'COL-Radium' && c.fields.includes('Label')));
});

const AUTH = { Authorization: 'Bearer ' + TOKEN };

test('T11 ping Unreal: sola lettura, sessione MCP e auto_save=false', async () => {
  const r = await api('GET', '/api/unreal/ping', null, AUTH);
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.engine, '5.8.0-test');
  assert.equal(r.json.project, 'HellGalaxy');
  assert.equal(r.json.dirtyContent, 0);
  assert.deepEqual(r.json.savedPackages, []);
  const c = mcpCalls[mcpCalls.length - 1];
  assert.equal(c.name, 'execute_python_code');
  assert.equal(c.args.auto_save, 'false', 'auto_save deve essere sempre "false"');
  assert.ok(c.args.code.startsWith('import unreal'));
  assert.ok(!/save_asset|save_loaded|delete_asset|rename_asset|set_editor_property/.test(c.args.code), 'il ping non deve scrivere');
  assert.equal(c.session, 'sess-1', 'deve rimandare Mcp-Session-Id');
});

test('T12 ping Unreal: risposta MCP in formato SSE', async () => {
  mcpSse = true;
  await stopServer(); await startServer({ HG_API_TOKEN: TOKEN }); // nuova sessione
  const r = await api('GET', '/api/unreal/ping', null, AUTH);
  mcpSse = false;
  assert.equal(r.status, 200);
  assert.equal(r.json.engine, '5.8.0-test');
});

test('T13 ping Unreal: Editor chiuso -> messaggio chiaro (503), senza token -> 401', async () => {
  assert.equal((await api('GET', '/api/unreal/ping')).status, 401);
  await stopMockMcp();
  const r = await api('GET', '/api/unreal/ping', null, AUTH);
  assert.equal(r.status, 503);
  assert.equal(r.json.ok, false);
  assert.match(r.json.error, /Editor non raggiungibile/);
  assert.equal(r.json.code, 'unreachable');
});

test('T14 valori effettivi: foglio master, Unreal solo dove il foglio è vuoto/non utilizzabile', () => {
  const { effectiveEntity } = require('../scripts/entity_effective');
  const row = { Label: 'Gold', BriefDescription: '[C]', Icon: 'T_Old', ProducerIcon: '' };
  const ue = { label: 'Gold UE', brief: 'Descrizione vera', icon: { name: 'T_New', class: 'Texture2D' }, producer_icon: { name: 'ICN_producer_TTF', class: 'Texture2D' } };
  const e = effectiveEntity(row, row, ue);
  assert.deepEqual(e.Label, { v: 'Gold', src: 'sheet' }, 'nome del foglio utilizzabile: vale il foglio');
  assert.deepEqual(e.BriefDescription, { v: 'Descrizione vera', src: 'unreal' }, '[C] non è utilizzabile: si legge Unreal');
  assert.deepEqual(e.Icon, { v: 'T_New', src: 'unreal' }, 'icona: in contraddizione vale Unreal');
  assert.deepEqual(e.ProducerIcon, { v: 'TTF', src: 'unreal' }, 'produttore vuoto nel foglio: da Unreal');
  const mat = effectiveEntity(row, row, { icon: { name: 'MI_X', class: 'MaterialInstanceConstant' } });
  assert.deepEqual(mat.Icon, { v: 'T_Old', src: 'sheet' }, "un materiale non è un'immagine: ignorato");
  const edited = effectiveEntity({ ...row, Icon: 'T_App' }, row, ue);
  assert.deepEqual(edited.Icon, { v: 'T_App', src: 'app' }, "una modifica fatta nell'app vince");
  assert.deepEqual(effectiveEntity(row, row, null).Icon, { v: 'T_Old', src: 'sheet' }, 'senza dati da Unreal resta il foglio');
});

test("T15 lettura da Unreal: anteprima non scrive, apply salva SOLO nel DB dell'app, Unreal mai scritto", async () => {
  await startMockMcp();
  mcpReadItems = [
    { asset: 'EDA_COL-Gold', label: 'Gold', brief: 'Descrizione vera', entity_type: 'Collectable', rarity: 'Common', base_price: 10, icon: { name: 'T_COL_Gold_UE', class: 'Texture2D', path: 'x' }, producer_icon: { name: 'ICN_producer_TTF', class: 'Texture2D', path: 'x' } },
    { asset: 'EDA_COL-Crystal', label: 'Crystal', brief: '[C]', entity_type: 'Consumable', rarity: 'Uncommon', base_price: 99, icon: { name: 'MI_X', class: 'MaterialInstanceConstant', path: 'x' }, producer_icon: null },
    { asset: 'EDA_SOLO-IN-UNREAL', label: 'x', brief: '', entity_type: 'Item', rarity: 'Rare', base_price: 1, icon: null, producer_icon: null },
  ];
  const before = mcpCalls.length;
  const dry = await api('POST', '/api/sync/unreal/entities', null, AUTH);
  assert.equal(dry.status, 200);
  assert.equal(dry.json.applied, false);
  assert.equal(dry.json.fills.Icon, 1);
  assert.equal(dry.json.fills.ProducerIcon, 1);
  assert.equal(dry.json.fills.BriefDescription, 1);
  assert.equal(dry.json.iconNotImage.length, 1);
  assert.deepEqual(dry.json.onlyInUnreal, ['EDA_SOLO-IN-UNREAL']);
  assert.ok(dry.json.sheetVsUnreal.entity_type.some(x => x.startsWith('COL-Crystal')), 'differenza di tipo solo segnalata');
  assert.ok(dry.json.sheetVsUnreal.base_price.some(x => x.startsWith('COL-Crystal')));
  let ents = (await api('GET', '/api/entities', null, AUTH)).json;
  assert.equal(ents.ueCount, 0, "l'anteprima non salva nulla");

  const app = await api('POST', '/api/sync/unreal/entities?apply=1', null, AUTH);
  assert.equal(app.json.applied, true);
  ents = (await api('GET', '/api/entities', null, AUTH)).json;
  assert.equal(ents.ueCount, 3);
  assert.deepEqual(ents.effective['COL-Gold'].ProducerIcon, { v: 'TTF', src: 'unreal' });
  assert.deepEqual(ents.effective['COL-Gold'].Icon, { v: 'T_COL_Gold_UE', src: 'unreal' });
  assert.equal(ents.effective['COL-Crystal'].Icon.src, 'sheet');
  // i dati del foglio (current/original) non sono stati toccati
  assert.equal(ents.items.find(x => x['(ID)'] === 'COL-Gold').Icon, 'T_COL_Gold');
  // nessuna chiamata a Unreal contiene operazioni di scrittura
  for (const c of mcpCalls.slice(before)) {
    assert.equal(c.args.auto_save, 'false');
    assert.ok(!/save_asset|save_loaded|delete_asset|rename_asset|set_editor_property|create_asset|checkout/.test(c.args.code), 'la lettura non deve scrivere su Unreal');
  }
  await stopMockMcp();
});

test('T16 scrittura su Unreal disabilitata (HG_UE_ALLOW_WRITE non impostato)', async () => {
  const { pushEntities } = require('../scripts/unreal_entities');
  await assert.rejects(() => pushEntities([], { apply: true }), /Scrittura su Unreal disabilitata/);
});

test('T17 tab Modules: parsing esatto per sezioni, pull con anteprima/apply, extra senza intestazione conservati', async () => {
  const { parseModulesTab } = require('../scripts/modules_sheet');
  const p = parseModulesTab(require('../scripts/sheet_mappings').parseCsv(MODULES_FIXTURE));
  assert.deepEqual(p.sections.map(s => s.name), ['MainBody', 'MainEngine', 'Cargo']);
  assert.equal(p.rows.length, 3);
  const eng = p.rows.find(r => r['(ID)'] === 'ENG-T1');
  assert.equal(eng.__section, 'MainEngine');
  assert.equal(eng.SpeedIncrement, '840');
  assert.equal(eng['#I'], 'x', 'la cella sotto intestazione vuota non si perde');
  assert.equal(p.rows.find(r => r['(ID)'] === 'BODY-T1').HullIntegrity, '14000');

  const dry = await api('POST', '/api/sync/pull/modules', null, AUTH);
  assert.equal(dry.status, 200);
  assert.equal(dry.json.added.length, 3);
  assert.equal(dry.json.applied, false);
  assert.equal((await api('GET', '/api/modules-sheet', null, AUTH)).json.items.length, 0, "l'anteprima non scrive");
  const app = await api('POST', '/api/sync/pull/modules?apply=1', null, AUTH);
  assert.equal(app.json.applied, true);
  const all = (await api('GET', '/api/modules-sheet', null, AUTH)).json;
  assert.equal(all.items.length, 3);
  assert.deepEqual(all.sections.map(s => s.name), ['MainBody', 'MainEngine', 'Cargo']);
  assert.equal((await api('POST', '/api/sync/pull/modules', null, AUTH)).json.unchanged, 3);

  // modifica nell'app e poi cambio nel foglio sullo stesso campo = conflitto
  const put = await api('PUT', '/api/modules-sheet/BODY-T1', { fields: { Price: '999', '(ID)': 'HACK', Inesistente: 'x' } }, AUTH);
  assert.equal(put.json.current.Price, '999');
  assert.equal(put.json.current['(ID)'], 'BODY-T1');
  assert.equal(put.json.current.Inesistente, undefined);
  fs.writeFileSync(modulesCsv, MODULES_FIXTURE.replace('BODY-T1,Radar,0,FALSE,480,,MainBody,14000,,900,', 'BODY-T1,Radar,0,FALSE,480,,MainBody,14000,,950,'));
  const conf = await api('POST', '/api/sync/pull/modules?apply=1', null, AUTH);
  assert.equal(conf.status, 409);
  assert.equal(conf.json.conflicts[0].field, 'Price');
  const rev = await api('POST', '/api/modules-sheet/BODY-T1/revert', null, AUTH);
  assert.equal(rev.json.current.Price, '900');
  const ok = await api('POST', '/api/sync/pull/modules?apply=1', null, AUTH);
  assert.equal(ok.status, 200);
  assert.equal((await api('GET', '/api/modules-sheet', null, AUTH)).json.items.find(r => r['(ID)'] === 'BODY-T1').Price, '950');
});

test("T18 moduli: valori effettivi (mesh/shield dagli SMDA_, quality vale Unreal tranne 10) e lettura da Unreal senza scrivere", async () => {
  await startMockMcp();
  const mesh = n => ({ name: n, class: 'StaticMesh', path: 'x' });
  mcpModulesItems = [
    { asset: 'SMDA_BODY-T1', folder: 'MainBody', class: 'CPP_DA_MainBody', static_mesh: mesh('SM_Body'), shield_static_mesh: mesh('SM_Shield'), quality: 480, module_type: 'ENT_MT_MAIN_BODY', props: { quality: 480, hull_integrity: 14000 } },
    { asset: 'SMDA_BODY-T2', folder: 'MainBody', class: 'CPP_DA_MainBody', static_mesh: null, shield_static_mesh: null, quality: 10, module_type: 'ENT_MT_MAIN_BODY', props: { quality: 10, hull_integrity: 25000 } },
    { asset: 'SMDA_ENG-T1', folder: 'MainEngine', class: 'CPP_DA_MainEngine', static_mesh: mesh('SM_Eng'), shield_static_mesh: null, quality: 5, module_type: 'ENT_MT_MAIN_ENGINE', props: { quality: 5, speed_increment: 999 } },
    { asset: 'SMDA_ORFANO', folder: 'Pylon', class: 'CPP_DA_Pylon', static_mesh: null, shield_static_mesh: null, quality: 1, module_type: null, props: {} },
    { asset: 'SMDAMOD01-Vecchio', folder: 'Pylon', class: 'CPP_DA_Pylon', static_mesh: null, shield_static_mesh: null, quality: 1, module_type: null, props: {} },
  ];
  const before = mcpCalls.length;
  const dry = await api('POST', '/api/sync/unreal/modules', null, AUTH);
  assert.equal(dry.status, 200);
  assert.equal(dry.json.matched, 3);
  assert.equal(dry.json.fills.StaticMesh, 2);
  assert.equal(dry.json.fills.ShieldStaticMesh, 1);
  assert.equal(dry.json.fills.Quality, 1, 'solo ENG-T1 (5): BODY-T2 ha 10 = non usato');
  assert.deepEqual(dry.json.noMesh, ['BODY-T2']);
  assert.deepEqual(dry.json.onlyInUnreal, ['SMDA_ORFANO']);
  assert.deepEqual(dry.json.legacy, ['SMDAMOD01-Vecchio']);
  assert.ok(dry.json.statDiffSamples.some(x => x.startsWith('ENG-T1.SpeedIncrement')), 'differenza di statistica segnalata, non applicata');
  assert.equal((await api('GET', '/api/modules-sheet', null, AUTH)).json.ueCount, 0);

  await api('POST', '/api/sync/unreal/modules?apply=1', null, AUTH);
  const all = (await api('GET', '/api/modules-sheet', null, AUTH)).json;
  assert.equal(all.ueCount, 4, 'salvati anche gli SMDA_ non nel foglio (orfani), non i legacy senza SMDA_');
  assert.deepEqual(all.effective['BODY-T1'].StaticMesh, { v: 'SM_Body', src: 'unreal' });
  assert.deepEqual(all.effective['BODY-T1'].ShieldStaticMesh, { v: 'SM_Shield', src: 'unreal' });
  assert.deepEqual(all.effective['BODY-T2'].Quality, { v: '770', src: 'sheet' }, 'Unreal=10 -> modulo non usato -> foglio');
  assert.deepEqual(all.effective['ENG-T1'].Quality, { v: '5', src: 'unreal' });
  assert.equal(all.items.find(r => r['(ID)'] === 'ENG-T1').Quality, '0', 'i dati del foglio non sono toccati');
  for (const c of mcpCalls.slice(before)) {
    assert.equal(c.args.auto_save, 'false');
    assert.ok(!/save_asset|save_loaded|delete_asset|rename_asset|set_editor_property|create_asset|checkout/.test(c.args.code), 'la lettura non deve scrivere su Unreal');
  }
  await stopMockMcp();
});

test('T19 tab CargoItemsAndLoots: import esatto (tabella piatta), lettura CIDA_/LDA_ da Unreal senza scrivere', async () => {
  const p = await api('POST', '/api/sync/pull/tab/cargo', null, AUTH);
  assert.equal(p.status, 200);
  assert.deepEqual(p.json.added.sort(), ['COL-A', 'COL-B']);
  assert.equal(p.json.ignoredRows, 1, 'la riga senza ID è ignorata e contata');
  assert.equal(p.json.sections[0].name, 'CargoItemsAndLoots');
  await api('POST', '/api/sync/pull/tab/cargo?apply=1', null, AUTH);
  let all = (await api('GET', '/api/tabs/cargo', null, AUTH)).json;
  assert.equal(all.items.length, 2);
  assert.equal(all.items.find(r => r['(ID)'] === 'COL-B').LootStaticMesh0, 'SM_Given');
  assert.equal((await api('POST', '/api/sync/pull/tab/cargo', null, AUTH)).json.unchanged, 2);

  await startMockMcp();
  mcpTabItems = {
    cargo: [{ asset: 'CIDA_COL-A', folder: '', class: 'CPP_DA_CargoItem', stack_value: 25, can_be_sold: false }, { asset: 'CIDA_COL-B', folder: '', class: 'CPP_DA_CargoItem', stack_value: 10, can_be_sold: true }, { asset: 'CIDA_ZZZ', folder: '', class: 'CPP_DA_CargoItem', stack_value: 1, can_be_sold: true }],
    loots: [{ asset: 'LDA_COL-A', folder: '', class: 'CPP_DA_Loot', attractable: false, force_to_inspect: false, loot_static_mesh: ['SM_X'] }, { asset: 'LDA_COL-B', folder: '', class: 'CPP_DA_Loot', attractable: false, force_to_inspect: true, loot_static_mesh: ['SM_Other'] }],
  };
  const before = mcpCalls.length;
  const dry = await api('POST', '/api/sync/unreal/tab/cargo', null, AUTH);
  assert.equal(dry.status, 200);
  assert.equal(dry.json.matched, 2);
  assert.equal(dry.json.diffs.StackValue, 1);
  assert.equal(dry.json.diffs.Attractable, 1);
  assert.equal(dry.json.diffs.LootStaticMesh, 1, 'COL-B: mesh del foglio diversa da quella di Unreal');
  assert.equal(dry.json.fills.LootStaticMesh, 1, 'COL-A: mesh vuota nel foglio, presa da Unreal');
  assert.deepEqual(dry.json.orphans.CIDA, ['CIDA_ZZZ']);
  assert.deepEqual(dry.json.extra.cantBeSold, ['COL-A']);
  assert.equal((await api('GET', '/api/tabs/cargo', null, AUTH)).json.ueCount, 0, "l'anteprima non salva");
  await api('POST', '/api/sync/unreal/tab/cargo?apply=1', null, AUTH);
  all = (await api('GET', '/api/tabs/cargo', null, AUTH)).json;
  assert.deepEqual(all.effective['COL-A'].LootStaticMesh0, { v: 'SM_X', src: 'unreal' });
  assert.deepEqual(all.effective['COL-B'].LootStaticMesh0, { v: 'SM_Given', src: 'sheet' });
  assert.equal(all.items.find(r => r['(ID)'] === 'COL-A').StackValue, '20', 'i dati del foglio non sono toccati');
  for (const c of mcpCalls.slice(before)) {
    assert.equal(c.args.auto_save, 'false');
    assert.ok(!/save_asset|save_loaded|delete_asset|rename_asset|set_editor_property|create_asset|checkout/.test(c.args.code), 'la lettura non deve scrivere su Unreal');
  }
  await stopMockMcp();
});

test('T20 tab Items (a sezioni): import esatto, SIDA_ da Unreal, quality vale Unreal tranne 10', async () => {
  await api('POST', '/api/sync/pull/tab/items?apply=1', null, AUTH);
  let all = (await api('GET', '/api/tabs/items', null, AUTH)).json;
  assert.deepEqual(all.sections.map(s => s.name), ['SecondaryEngine', 'PowerGenerator']);
  assert.equal(all.items.find(r => r['(ID)'] === 'PG-I').PowerGenerated, '416');
  await startMockMcp();
  mcpTabItems = { items: [
    { asset: 'SIDA_ENG-I', folder: 'SecondaryEngine', class: 'CPP_DA_SecondaryEngine', item_type: 'ENT_IT_SECONDARY_ENGINE', quality: 90, props: { quality: 90, translational_force: 1800000 } },
    { asset: 'SIDA_PG-I', folder: 'PowerGenerator', class: 'CPP_DA_PowerGenerator', item_type: 'ENT_IT_POWER_GENERATOR', quality: 10, props: { quality: 10, power_generated: 500 } },
    { asset: 'SIDA_ORFANO', folder: 'Radar', class: 'CPP_DA_Radar', item_type: null, quality: 1, props: {} },
  ] };
  const dry = await api('POST', '/api/sync/unreal/tab/items', null, AUTH);
  assert.equal(dry.json.matched, 2);
  assert.equal(dry.json.fills.Quality, 1);
  assert.equal(dry.json.diffs.PowerGenerated, 1, 'statistica diversa: solo segnalata');
  assert.equal(dry.json.diffs.Quality, 1);
  assert.deepEqual(dry.json.orphans.SIDA, ['SIDA_ORFANO']);
  await api('POST', '/api/sync/unreal/tab/items?apply=1', null, AUTH);
  all = (await api('GET', '/api/tabs/items', null, AUTH)).json;
  assert.deepEqual(all.effective['ENG-I'].Quality, { v: '90', src: 'unreal' });
  assert.deepEqual(all.effective['PG-I'].Quality, { v: '50', src: 'sheet' }, 'Unreal=10 -> non usato -> foglio');
  await stopMockMcp();
});

test('T21 Localization Master: copia fedele di sola lettura (colonne/righe vuote finali tagliate, a capo conservati)', async () => {
  const { parseGrid } = require('../scripts/grid_tabs');
  const g = parseGrid(LOC_FIXTURE);
  assert.deepEqual(g.headers, ['KEY', 'ID', 'ENGLISH']);
  assert.equal(g.rows.length, 2);
  assert.equal(g.rows[1][2], 'Beta\ncon a capo');

  assert.equal((await api('GET', '/api/grid/identities', null, AUTH)).json.count, 0);
  const dry = await api('POST', '/api/sync/pull/grid/identities', null, AUTH);
  assert.equal(dry.status, 200);
  assert.equal(dry.json.sheetRows, 2);
  assert.equal(dry.json.columns, 3);
  assert.equal(dry.json.applied, false);
  assert.equal((await api('GET', '/api/grid/identities', null, AUTH)).json.count, 0, "l'anteprima non scrive");
  const app = await api('POST', '/api/sync/pull/grid/identities?apply=1', null, AUTH);
  assert.equal(app.json.applied, true);
  const got = (await api('GET', '/api/grid/identities', null, AUTH)).json;
  assert.deepEqual(got.headers, ['KEY', 'ID', 'ENGLISH']);
  assert.equal(got.rows[0][2], 'Alpha');
  assert.equal((await api('POST', '/api/sync/pull/grid/identities', null, AUTH)).json.identical, true);
  const changed = await api('POST', '/api/sync/pull/grid/identities', { csv: LOC_FIXTURE.replace('Alpha', 'Alfa') }, AUTH);
  assert.equal(changed.json.changedRows, 1);
  assert.equal(changed.json.identical, false);
  assert.equal((await api('GET', '/api/grid/nonesiste', null, AUTH)).status, 404);
});

test('T22 collegamento ENTITIES <-> Localization Master › Entities (modifica in un punto = modifica anche nell\'altro)', async () => {
  const csv = ['KEY,ID,ENGLISH', 'MOD02-Engine_M-Name,,Nome foglio', 'MOD02-Engine_M-Description,,Descr foglio', 'ALTRO-Name,,Altro', ''].join('\n');
  assert.equal((await api('POST', '/api/sync/pull/grid/entities?apply=1', { csv }, AUTH)).json.applied, true);
  // ENTITIES -> Localization Master
  assert.equal((await api('PUT', '/api/entities/MOD02-Engine_M', { fields: { Label: 'Nome app' } }, AUTH)).status, 200);
  let g = (await api('GET', '/api/grid/entities', null, AUTH)).json;
  assert.equal(g.rows[0][2], 'Nome app');
  assert.deepEqual(g.edits.map(e => [e.row, e.col, e.original]), [[2, 2, 'Nome foglio']]);
  // Localization Master -> ENTITIES (descrizione)
  const r = await api('PUT', '/api/grid/entities/3', { value: 'Descr nuova' }, AUTH);
  assert.equal(r.status, 200);
  const ents = (await api('GET', '/api/entities', null, AUTH)).json.items;
  assert.equal(ents.find(e => e['(ID)'] === 'MOD02-Engine_M').BriefDescription, 'Descr nuova');
  // un nuovo pull dal foglio conserva le modifiche fatte nell'app
  const p = await api('POST', '/api/sync/pull/grid/entities?apply=1', { csv }, AUTH);
  assert.equal(p.json.keptEdits, 2);
  g = (await api('GET', '/api/grid/entities', null, AUTH)).json;
  assert.equal(g.rows[0][2], 'Nome app');
  // ripristino dell'entità -> torna anche la riga e sparisce la modifica
  await api('POST', '/api/entities/MOD02-Engine_M/revert', null, AUTH);
  g = (await api('GET', '/api/grid/entities', null, AUTH)).json;
  const orig = (await api('GET', '/api/entities', null, AUTH)).json.originals['MOD02-Engine_M'];
  assert.equal(g.rows[0][2], orig.Label, "dopo il ripristino la riga mostra il testo originale dell'entità");
});

test('T23 DataTable eventi: generazione dal database, confronto con l\'export di Unreal, scrittura bloccata', async () => {
  const dt = require('../scripts/unreal_datatables');
  const rows = dt.buildRows(
    { mainevents: [['EV_A', 'EV', 'A', 'SINGLE_TRIGGER', 'X', '0', '1', '', '2'], ['', 'EV', 'B', '', '', '', '', '', '']], eventtexts: [['EV_A', "L'uomo \"x\"", 'EV_A_A']] },
    { mainevents: ['RowName', 'Prefix', 'EventId', 'MultiplicityType', 'EventType', 'System', 'Multiplicity', 'Speaker', 'Priority'], eventtexts: ['id', 'Text', 'FMOD ID'] });
  assert.equal(rows.signature.length, 1, 'le righe senza RowName si saltano');
  assert.deepEqual(rows.signature[0].cols, ['EV', 'A', '0', '1']);
  assert.deepEqual(rows.rules[0].cols, ['A', 'SINGLE_TRIGGER', '1', '2']);
  assert.equal(rows.texts[0].row, 'EV_A_A');
  assert.equal(dt.toCsv('texts', rows.texts), '---,Id,Text,FmodId\nEV_A_A,"EV_A","L\'uomo ""x""","EV_A_A"\n');
  // testo FText esportato da Unreal
  assert.equal(dt.ftextToString('NSLOCTEXT("DT_EventsText [AB]", "K_Text", "might\\\'ve")'), "might've");
  // confronto
  const unrealCsv = '---,Id,Text,FmodId\nEV_A_A,"EV_A","NSLOCTEXT(""ns"", ""EV_A_A_Text"", ""vecchio"")","EV_A_A"\nEV_OLD,"X","t","EV_OLD"\n';
  const d = dt.diffTable('texts', rows.texts, dt.parseUnrealCsv('texts', unrealCsv));
  assert.equal(d.changed.length, 1);
  assert.equal(d.changed[0].diffs[0].col, 'Text');
  assert.deepEqual(d.removed, ['EV_OLD']);
  // la scrittura è bloccata senza HG_UE_ALLOW_WRITE (e il test non deve nemmeno raggiungere l'Editor)
  const saved = process.env.HG_UE_ALLOW_WRITE; delete process.env.HG_UE_ALLOW_WRITE;
  await assert.rejects(() => dt.apply({ rows: () => [], headers: () => [] }, 'texts', { confirm: true }), /disabilitata/);
  if (saved !== undefined) process.env.HG_UE_ALLOW_WRITE = saved;
});

test('T24 agente Unreal: validazione dei lavori (solo script noti + chiamata letterale), scritture segnalate', async () => {
  const agent = require('../scripts/unreal_agent');
  const bridge = require('../scripts/unreal_bridge');
  const scripts = agent.loadScripts();
  const refs = scripts.find(s => s.file === 'refs_check.py').text;
  const ok = agent.validateJob(refs + '\n\ncheck("YWJj")\n', { pingCode: bridge.PING_CODE, scripts });
  assert.equal(ok.ok, true); assert.equal(ok.write, false);
  assert.equal(agent.validateJob(refs.replace(/\n/g, '\r\n') + '\r\n\r\ncheck("YWJj")\r\n', { pingCode: bridge.PING_CODE, scripts }).ok, true, 'tollera i fine riga CRLF');
  assert.equal(agent.validateJob(bridge.PING_CODE, { pingCode: bridge.PING_CODE, scripts }).what, 'ping');
  const del = agent.validateJob(scripts.find(s => s.file === 'delete_assets.py').text + '\n\ndelete("YWJj")\n', { pingCode: bridge.PING_CODE, scripts });
  assert.equal(del.write, true, 'delete scrive');
  const push = scripts.find(s => s.file === 'entities_push.py').text;
  assert.equal(agent.validateJob(push + '\n\nrun("YQ==", apply=False, folder="/Game/X")\n', { scripts }).write, false);
  assert.equal(agent.validateJob(push + '\n\nrun("YQ==", apply=True, folder="/Game/X")\n', { scripts }).write, true, 'apply=True scrive');
  // codice non consentito o iniettato
  for (const bad of ['import unreal\nprint(1)', refs + '\n\ncheck("a"); import os\n', refs + '\n\ncheck(os.getcwd())\n', refs + '\n\nexec("x")\n', refs + '\n\ncheck("a")\ncheck("b")\n'])
    assert.equal(agent.validateJob(bad, { pingCode: bridge.PING_CODE, scripts }).ok, false, bad.slice(-30));
});

test('T25 modalità agente: senza agente errore chiaro; con l\'agente il lavoro arriva all\'Editor (finto) e torna il risultato', async () => {
  const P2 = 18940, B2 = `http://127.0.0.1:${P2}`;
  if (!mcp || !mcp.listening) await startMockMcp();
  const env = { ...process.env, HG_DB_PATH: path.join(tmp, 'agent.db'), HG_PORT: String(P2), HG_AGENT_TOKEN: 'tok-agente', HG_AGENT_CONNECT_WAIT_MS: '800', HG_UE_MODE: 'agent' };
  fs.copyFileSync(path.join(tmp, 'test.db'), path.join(tmp, 'agent.db'));
  const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env, stdio: 'ignore' });
  let ag;
  try {
    for (let i = 0; i < 50; i++) { try { if ((await fetch(B2 + '/api/health')).ok) break; } catch (e) { /* non ancora su */ } await new Promise(r => setTimeout(r, 100)); }
    const off = await fetch(B2 + '/api/unreal/ping'); const offJ = await off.json();
    assert.equal(off.status, 503); assert.equal(offJ.code, 'agent_offline');
    assert.equal((await fetch(B2 + '/api/agent/poll', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401, 'senza token agente: 401');
    const before = mcpCalls.length;
    ag = spawn(process.execPath, [path.join(ROOT, 'scripts', 'unreal_agent.js')], { env: { ...process.env, HG_SERVER_URL: B2, HG_AGENT_TOKEN: 'tok-agente', HG_AGENT_NAME: 'PC-test', HG_UE_MCP_URL: `http://127.0.0.1:${MCP_PORT}/mcp`, HG_UE_ALLOW_WRITE: '' }, stdio: 'ignore', cwd: os.tmpdir() });
    let res, json;
    for (let i = 0; i < 40; i++) { res = await fetch(B2 + '/api/unreal/ping'); json = await res.json(); if (res.status === 200) break; await new Promise(r => setTimeout(r, 300)); }
    assert.equal(res.status, 200, JSON.stringify(json));
    assert.equal(json.ok, true); assert.equal(json.project, 'HellGalaxy');
    assert.ok(mcpCalls.length > before && mcpCalls[mcpCalls.length - 1].args.auto_save === 'false', 'ha raggiunto l\'Editor finto con auto_save false');
    const st = await (await fetch(B2 + '/api/agent/status')).json();
    assert.equal(st.connected, true); assert.equal(st.agents[0].name, 'PC-test');
    // cancellazione richiesta dall'app: l'agente (senza HG_UE_ALLOW_WRITE) la blocca
    const blocked = await fetch(B2 + '/api/unreal/datatables/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ table: 'texts', confirm: true }) });
    assert.equal(blocked.status, 403);
  } finally { if (ag) ag.kill(); srv.kill(); }
});

test('T26 notifiche di modifica: registro con utente, nessun blocco', async () => {
  const before = (await api('GET', '/api/changes?since=0', null, AUTH)).json.rev;
  const r = await fetch(BASE + '/api/entities/MOD02-Engine_M', { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + TOKEN, 'X-HG-User': encodeURIComponent('Mario'), 'X-HG-Client': 'abc' }, body: JSON.stringify({ fields: { BasePrice: '5' } }) });
  assert.equal(r.status, 200);
  const c = (await api('GET', `/api/changes?since=${before}`, null, AUTH)).json;
  assert.equal(c.changes.length, 1);
  assert.equal(c.changes[0].user, 'Mario'); assert.equal(c.changes[0].what, 'ENTITIES'); assert.equal(c.changes[0].id, 'MOD02-Engine_M'); assert.deepEqual(c.changes[0].fields, ['BasePrice']);
  // una seconda modifica da un altro utente non viene respinta (nessun blocco)
  const r2 = await fetch(BASE + '/api/entities/MOD02-Engine_M', { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + TOKEN, 'X-HG-User': 'Anna' }, body: JSON.stringify({ fields: { BasePrice: '6' } }) });
  assert.equal(r2.status, 200);
  await api('POST', '/api/entities/MOD02-Engine_M/revert', null, AUTH);
});

test('T27 utenti: creazione, duplicato rifiutato (senza distinzione maiuscole), selezione di un utente esistente', async () => {
  assert.deepEqual((await api('GET', '/api/users', null, AUTH)).json.users.filter(u => /^Test /.test(u.name)), []);
  const c = await api('POST', '/api/users', { name: '  Test   Anna ', create: true }, AUTH);
  assert.equal(c.status, 200); assert.equal(c.json.name, 'Test Anna'); assert.equal(c.json.created, true);
  const dup = await api('POST', '/api/users', { name: 'test anna', create: true }, AUTH);
  assert.equal(dup.status, 409); assert.equal(dup.json.name, 'Test Anna');
  const sel = await api('POST', '/api/users', { name: 'test anna' }, AUTH);
  assert.equal(sel.status, 200); assert.equal(sel.json.created, false); assert.equal(sel.json.name, 'Test Anna');
  assert.equal((await api('POST', '/api/users', { name: '   ' }, AUTH)).status, 400);
  assert.equal((await api('GET', '/api/users', null, AUTH)).json.users.filter(u => u.name === 'Test Anna').length, 1);
  assert.equal((await fetch(BASE + '/api/users')).status, 401, 'senza token API: 401');
});

test('T28 passo 4: invio dei dati al server remoto con token (anteprima senza scrivere, apply, token errato)', async () => {
  const PT = 18942, PS = 18944;
  const mk = (port, db, extra) => spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, HG_DB_PATH: path.join(tmp, db), HG_PORT: String(port), ...extra }, stdio: 'ignore' });
  fs.copyFileSync(path.join(tmp, 'test.db'), path.join(tmp, 'tgt.db')); fs.copyFileSync(path.join(tmp, 'test.db'), path.join(tmp, 'src.db'));
  const wait = async p => { for (let i = 0; i < 50; i++) { try { if ((await fetch(`http://127.0.0.1:${p}/api/health`)).ok) return; } catch (e) { /* non ancora su */ } await new Promise(r => setTimeout(r, 100)); } };
  const tgt = mk(PT, 'tgt.db', { HG_API_TOKEN: 'tok-remoto' });
  const src = mk(PS, 'src.db', { HG_REMOTE_URL: `http://127.0.0.1:${PT}`, HG_REMOTE_TOKEN: 'tok-remoto' });
  const bad = mk(18946, 'src.db', { HG_REMOTE_URL: `http://127.0.0.1:${PT}`, HG_REMOTE_TOKEN: 'sbagliato' });
  const S = `http://127.0.0.1:${PS}`, T = `http://127.0.0.1:${PT}`, TA = { Authorization: 'Bearer tok-remoto' };
  try {
    await wait(PT); await wait(PS); await wait(18946);
    const put = await fetch(S + '/api/entities/MOD02-Engine_M', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: { BasePrice: 777 } }) });
    assert.equal(put.status, 200);
    const price = async base => (await (await fetch(base + '/api/entities', { headers: TA })).json()).items.find(e => e['(ID)'] === 'MOD02-Engine_M').BasePrice;
    // anteprima: collegamento riuscito, nulla cambia sul server remoto
    const dry = await (await fetch(S + '/api/remote/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
    assert.equal(dry.ok, true); assert.equal(dry.applied, false); assert.ok(dry.local.entities > 100);
    assert.notEqual(String(await price(T)), '777');
    // apply: il server remoto riceve le modifiche
    const ap = await (await fetch(S + '/api/remote/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apply: true }) })).json();
    assert.equal(ap.applied, true); assert.equal(ap.received.entities, dry.local.entities);
    assert.equal(String(await price(T)), '777');
    // token errato: errore chiaro, nessun invio
    const ko = await fetch(`http://127.0.0.1:18946/api/remote/push`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apply: true }) });
    assert.equal(ko.status, 502); assert.match((await ko.json()).error, /token/);
    // il server remoto senza token non accetta l'import
    assert.equal((await fetch(T + '/api/import/bundle', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
  } finally { tgt.kill(); src.kill(); bad.kill(); }
});

test('T29 Sincronizza Unreal: Blueprint attesi (CI_/BP_ACS_Loot_/SML_*) e job in sola lettura; senza agente errore chiaro', async () => {
  const { DatabaseSync } = require('node:sqlite');
  const sync = require('../scripts/unreal_sync');
  const mem = new DatabaseSync(':memory:');
  mem.exec('CREATE TABLE sheet_rows (tab TEXT, id TEXT); CREATE TABLE modules_sheet (id TEXT)');
  mem.exec("INSERT INTO sheet_rows VALUES ('cargo','A'),('cargo','B'),('items','B'); INSERT INTO modules_sheet VALUES ('A')");
  const exp = sync.expectedBlueprints(mem, ['A', 'B', 'C']);
  assert.deepEqual(exp.A, ['CI_A', 'BP_ACS_Loot_A', 'SML_SM_A']);
  assert.deepEqual(exp.B, ['CI_B', 'BP_ACS_Loot_B', 'SML_SI_B']);
  assert.equal(exp.C, undefined);
  const plan = sync.blueprintPlan(mem, ['A', 'B', 'C'], { A: { assets: ['CI_A', 'BP_ACS_Loot_A', 'SML_SM_A'] }, B: { assets: ['CI_B'] } });
  assert.equal(plan.expected, 6);
  assert.deepEqual(plan.missing.map(m => m.asset), ['BP_ACS_Loot_B', 'SML_SI_B']);
  // job reale in modalità agente senza agente: parte, fallisce al primo passo con messaggio chiaro, nessuna scrittura
  const P = 18948, B = `http://127.0.0.1:${P}`;
  fs.copyFileSync(path.join(tmp, 'test.db'), path.join(tmp, 'sync.db'));
  const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, HG_DB_PATH: path.join(tmp, 'sync.db'), HG_PORT: String(P), HG_AGENT_TOKEN: 'x', HG_AGENT_CONNECT_WAIT_MS: '300', HG_UE_MODE: 'agent' }, stdio: 'ignore' });
  try {
    for (let i = 0; i < 50; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch (e) { /* non ancora su */ } await new Promise(r => setTimeout(r, 100)); }
    const r = await fetch(B + '/api/unreal-sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(r.status, 202);
    let job;
    for (let i = 0; i < 40; i++) { job = (await (await fetch(B + '/api/unreal-sync')).json()).job; if (!job.running) break; await new Promise(r => setTimeout(r, 150)); }
    assert.equal(job.running, false);
    assert.equal(job.steps[0].status, 'error'); assert.equal(job.steps[1].status, 'skipped');
    assert.match(job.discrepancies.error, /agente/i);
  } finally { srv.kill(); }
});


test('T30 agente scaricabile: .bat già configurato + pacchetto unico che si avvia da solo e collega l\'Editor (finto)', async () => {
  const P3 = 18941, B3 = `http://127.0.0.1:${P3}`;
  if (!mcp || !mcp.listening) await startMockMcp();
  fs.copyFileSync(path.join(tmp, 'test.db'), path.join(tmp, 'bundle.db'));
  const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, HG_DB_PATH: path.join(tmp, 'bundle.db'), HG_PORT: String(P3), HG_AGENT_TOKEN: 'tok-bundle', HG_UE_MODE: 'agent' }, stdio: 'ignore' });
  let ag;
  try {
    for (let i = 0; i < 50; i++) { try { if ((await fetch(B3 + '/api/health')).ok) break; } catch (e) { /* non ancora su */ } await new Promise(r => setTimeout(r, 100)); }
    assert.equal((await fetch(B3 + '/api/agent/script')).status, 401, 'il pacchetto richiede il token agente');
    const bat = await (await fetch(B3 + '/api/agent/bat')).text();
    assert.ok(bat.includes(`set "HG_SERVER_URL=${B3}"`) && bat.includes('set "HG_AGENT_TOKEN=tok-bundle"'), 'il .bat contiene indirizzo e token');
    assert.ok(bat.includes('\r\n') && bat.includes('/api/agent/script') && bat.includes('where node'));
    const js = await (await fetch(B3 + '/api/agent/script', { headers: { Authorization: 'Bearer tok-bundle' } })).text();
    assert.ok(js.includes('scripts/unreal_agent.js') && js.includes('scripts/unreal/links_read.py'));
    const dir = path.join(tmp, 'agentdir'); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'agent.js'), js);
    ag = spawn(process.execPath, [path.join(dir, 'agent.js')], { env: { ...process.env, HG_SERVER_URL: B3, HG_AGENT_TOKEN: 'tok-bundle', HG_AGENT_NAME: 'PC-bundle', HG_UE_MCP_URL: `http://127.0.0.1:${MCP_PORT}/mcp`, HG_UE_ALLOW_WRITE: '' }, stdio: 'ignore', cwd: dir });
    let res, json;
    for (let i = 0; i < 40; i++) { res = await fetch(B3 + '/api/unreal/ping'); json = await res.json(); if (res.status === 200) break; await new Promise(r => setTimeout(r, 300)); }
    assert.equal(res.status, 200, JSON.stringify(json)); assert.equal(json.project, 'HellGalaxy');
    assert.ok(fs.existsSync(path.join(dir, 'app', 'scripts', 'unreal_agent.js')), 'ha estratto i file accanto a sé');
  } finally { if (ag) ag.kill(); srv.kill(); }
});

test('T31 token dell\'agente generato dal server al primo avvio (nessuna configurazione) e conservato', async () => {
  const P4 = 18942, B4 = `http://127.0.0.1:${P4}`;
  const dbf = path.join(tmp, 'auto.db'); fs.copyFileSync(path.join(tmp, 'test.db'), dbf);
  const run = () => spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, HG_DB_PATH: dbf, HG_PORT: String(P4), HG_AGENT_TOKEN: '', HG_UE_MODE: 'agent' }, stdio: 'ignore' });
  const up = async () => { for (let i = 0; i < 50; i++) { try { if ((await fetch(B4 + '/api/health')).ok) return; } catch (e) { /* non ancora su */ } await new Promise(r => setTimeout(r, 100)); } };
  const tokenOf = async () => /set "HG_AGENT_TOKEN=([0-9a-f]{48})"/.exec(await (await fetch(B4 + '/api/agent/bat')).text())[1];
  let srv = run(); let t1;
  try { await up(); t1 = await tokenOf(); assert.equal(fs.readFileSync(path.join(tmp, 'agent_token.txt'), 'utf8').trim(), t1); } finally { srv.kill(); }
  await new Promise(r => setTimeout(r, 300));
  srv = run();
  try { await up(); assert.equal(await tokenOf(), t1, 'dopo il riavvio il token è lo stesso (il .bat già scaricato resta valido)'); } finally { srv.kill(); }
});

test('T32 utenti: colore scelto alla creazione, predefinito se manca o non valido, modificabile', async () => {
  const mk = (body) => api('POST', '/api/users', body, AUTH);
  const a = await mk({ name: 'ColoreA', create: true, color: '#ff0000' });
  assert.equal(a.json.color, '#ff0000');
  const b = await mk({ name: 'ColoreB', create: true, color: 'rosso' });
  assert.match(b.json.color, /^#[0-9a-f]{6}$/, 'colore non valido -> uno predefinito');
  const c = await mk({ name: 'ColoreC', create: true });
  assert.match(c.json.color, /^#[0-9a-f]{6}$/);
  const upd = await mk({ name: 'ColoreA', color: '#00ff00' });
  assert.equal(upd.json.color, '#00ff00');
  const list = (await api('GET', '/api/users', null, AUTH)).json.users;
  assert.equal(list.find(u => u.name === 'ColoreA').color, '#00ff00');
  assert.ok(list.every(u => /^#[0-9a-f]{6}$/.test(u.color)), 'ogni utente ha un colore');
});

test('T33 cronologia: ogni modifica registra utente, area, campo, valore prima e dopo; anche ripristino e filtri', async () => {
  const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + TOKEN, 'X-HG-User': encodeURIComponent('Mario') };
  const get = async q => (await api('GET', '/api/history' + q, null, AUTH)).json;
  const before = (await get('?limit=500')).items.length;
  const orig = (await api('GET', '/api/entities', null, AUTH)).json.originals['MOD02-Engine_M'].BasePrice;
  const r = await fetch(BASE + '/api/entities/MOD02-Engine_M', { method: 'PUT', headers: H, body: JSON.stringify({ fields: { BasePrice: '777' } }) });
  assert.equal(r.status, 200);
  let h = await get('?user=Mario&q=MOD02-Engine_M');
  const e = h.items.find(i => i.field === 'BasePrice' && i.new === '777');
  assert.ok(e, 'registrata la modifica'); assert.equal(e.old, orig); assert.equal(e.area, 'ENTITIES'); assert.equal(e.user, 'Mario'); assert.equal(e.source, 'modifica');
  assert.ok(h.users.includes('Mario') && h.areas.includes('ENTITIES'));
  await fetch(BASE + '/api/entities/MOD02-Engine_M/revert', { method: 'POST', headers: H });
  h = await get('?user=Mario&q=MOD02-Engine_M');
  const rv = h.items.find(i => i.field === 'BasePrice' && i.old === '777');
  assert.ok(rv && rv.new === orig && rv.source === 'ripristino', 'registrato anche il ripristino');
  // nessuna modifica = nessuna riga; le richieste in sola lettura non registrano nulla
  const n1 = (await get('?limit=500')).items.length;
  await api('GET', '/api/entities', null, AUTH);
  assert.equal((await get('?limit=500')).items.length, n1);
  assert.ok(n1 >= before + 2);
  assert.equal((await get('?area=NONESISTE')).items.length, 0, 'filtro per area');
});

test('T34 righe nuove ed eliminate dall\'app: creazione, duplicato, eliminazione che resiste al pull, ripristino', async () => {
  const mk = (area, body) => api('POST', '/api/rows/' + area, body, AUTH);
  // entità nuova
  assert.equal((await mk('entities', { id: 'COL-NuovaProva' })).status, 200);
  assert.equal((await mk('entities', { id: 'col-nuovaprova' })).status, 409, 'duplicato (senza distinzione maiuscole)');
  assert.equal((await mk('entities', { id: 'ID con spazi' })).status, 400);
  let ents = (await api('GET', '/api/entities', null, AUTH)).json.items;
  const n = ents.find(e => e['(ID)'] === 'COL-NuovaProva');
  assert.ok(n && n.Label === '' && n.EntityType === '', 'riga vuota con tutte le colonne');
  assert.equal((await api('PUT', '/api/entities/COL-NuovaProva', { fields: { Label: 'Prova' } }, AUTH)).status, 200);
  // un pull dal foglio non la tocca (resta "solo nell'app")
  const p = await api('POST', '/api/sync/pull/entities?apply=1&skipConflicts=1', null, AUTH);
  assert.equal(p.status, 200);
  assert.ok((await api('GET', '/api/entities', null, AUTH)).json.items.some(e => e['(ID)'] === 'COL-NuovaProva'));
  // eliminazione di una riga del foglio: dopo il pull NON ritorna
  const target = ents.find(e => e['(ID)'] === 'MOD02-Engine_M');
  assert.ok(target);
  assert.equal((await api('DELETE', '/api/rows/entities/MOD02-Engine_M', null, AUTH)).status, 200);
  assert.ok(!(await api('GET', '/api/entities', null, AUTH)).json.items.some(e => e['(ID)'] === 'MOD02-Engine_M'));
  await api('POST', '/api/sync/pull/entities?apply=1&skipConflicts=1', null, AUTH);
  assert.ok(!(await api('GET', '/api/entities', null, AUTH)).json.items.some(e => e['(ID)'] === 'MOD02-Engine_M'), 'il pull non la fa tornare');
  assert.ok((await api('GET', '/api/rows/deleted', null, AUTH)).json.items.some(i => i.id === 'MOD02-Engine_M'));
  // ripristino
  assert.equal((await api('POST', '/api/rows/entities/MOD02-Engine_M/restore', null, AUTH)).status, 200);
  const back = (await api('GET', '/api/entities', null, AUTH)).json.items.find(e => e['(ID)'] === 'MOD02-Engine_M');
  assert.equal(back.Label, target.Label, 'stessi dati di prima');
  // cronologia: aggiunta e rimozione registrate
  const h = (await api('GET', '/api/history?q=COL-NuovaProva', null, AUTH)).json.items;
  assert.ok(h.some(i => i.field === '(riga)' && i.new === 'aggiunta'));
  // riga nuova nei tab a sezioni: serve la sezione
  assert.equal((await mk('modules', { id: 'MOD-NuovoProva' })).status, 400, 'senza sezione valida');
  // pulizia
  await api('DELETE', '/api/rows/entities/COL-NuovaProva', null, AUTH);
});

test('T35 controlli di qualità: segnalano valori fuori elenco e righe orfane (sola lettura)', async () => {
  const q = require('../scripts/quality_checks');
  const ent = (id, o) => ({ '(ID)': id, Label: 'x', BriefDescription: '', EntityType: 'Item', BasePrice: '1', BaseRarity: 'Common', Icon: 'T_X', LabelKey: id + '-Name', DescriptionKey: '', ...o });
  const res = q.runChecks({
    entities: [ent('A'), ent('B', { EntityType: 'Boh', BaseRarity: 'Rarissimo', BasePrice: 'tanti', Icon: '' }), ent('C', { LabelKey: 'MANCA-Name' })],
    modules: [{ '(ID)': 'ORFANO' }], modEff: {}, cargo: [{ '(ID)': 'A', StackValue: 'dieci', Attractable: 'forse' }], items: [],
    locKeys: new Set(['A-Name', 'B-Name']), locEnglish: new Map([['A-Name', 'diverso']]), links: {},
  });
  const by = c => res.find(r => r.code === c);
  assert.deepEqual(by('ent-type').items, ['B = "Boh"']);
  assert.ok(by('ent-rarity') && by('ent-price') && by('ent-icon'));
  assert.deepEqual(by('mod-no-entity').items, ['ORFANO']);
  assert.ok(by('cargo-stack') && by('cargo-bool'));
  assert.deepEqual(by('loc-label-key').items, ['C → MANCA-Name']);
  assert.deepEqual(by('loc-label-diff').items, ['A']);
  assert.equal(res[0].severity, 'error', 'gli errori vengono per primi');
  // la rotta funziona sul database di test e non scrive nulla
  const before = (await api('GET', '/api/history?limit=500', null, AUTH)).json.items.length;
  const r = await api('GET', '/api/quality', null, AUTH);
  assert.equal(r.status, 200); assert.ok(Array.isArray(r.json.checks));
  assert.equal((await api('GET', '/api/history?limit=500', null, AUTH)).json.items.length, before);
});

test('T36 media: caricamento dall\'agente (token), anteprima della mesh da OBJ, FBX a richiesta, contatore dello spazio', async () => {
  const P4 = 18942, B4 = `http://127.0.0.1:${P4}`;
  fs.mkdirSync(path.join(tmp, 't36')); fs.copyFileSync(path.join(tmp, 'test.db'), path.join(tmp, 't36', 'media.db')); // cartella propria: alla fine cancella i suoi media, non quelli del server principale
  const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, HG_DB_PATH: path.join(tmp, 't36', 'media.db'), HG_PORT: String(P4), HG_AGENT_TOKEN: 'tok-media' }, stdio: 'ignore' });
  const up = (kind, name, body, tok = 'tok-media') => fetch(`${B4}/api/media/upload?kind=${kind}&name=${name}`, { method: 'POST', headers: { Authorization: 'Bearer ' + tok }, body });
  try {
    for (let i = 0; i < 50; i++) { try { if ((await fetch(B4 + '/api/health')).ok) break; } catch (e) { /* non ancora su */ } await new Promise(r => setTimeout(r, 100)); }
    assert.equal((await up('texture', 'T_x.png', Buffer.from('png'), 'sbagliato')).status, 401, 'serve il token agente');
    assert.equal((await up('texture', '..%2Fevil.png', Buffer.from('x'))).status, 400, 'nome non valido');
    assert.equal((await up('texture', 'T_x.png', Buffer.from([137, 80, 78, 71]))).status, 200);
    assert.equal((await up('mesh', 'SM_x.fbx', Buffer.alloc(5000, 1))).status, 200);
    const obj = 'v 0 0 0\nv 100 0 0\nv 0 100 0\nv 0 0 100\nf 1 2 3\nf 1 2 4\nf 1 3 4\nf 2 3 4\n';
    assert.equal((await up('obj', 'SM_x.obj', Buffer.from(obj))).status, 200);
    const idx = await (await fetch(B4 + '/api/media')).json();
    assert.equal(idx.assets.mesh.SM_x.preview, true); assert.equal(idx.assets.mesh.SM_x.size, 5000); assert.ok(idx.assets.texture.T_x);
    const png = Buffer.from(await (await fetch(B4 + '/media/previews/SM_x.png')).arrayBuffer());
    assert.equal(png.subarray(1, 4).toString(), 'PNG', 'anteprima PNG valida');
    assert.equal((await fetch(B4 + '/media/textures/T_x.png')).status, 200);
    const fbx = await fetch(B4 + '/api/media/mesh/SM_x.fbx');
    assert.equal(fbx.status, 200); assert.equal((await fbx.arrayBuffer()).byteLength, 5000);
    assert.equal((await fetch(B4 + '/data/media/meshes/SM_x.fbx')).status, 404, 'i file non sono serviti come statici');
    const st = await (await fetch(B4 + '/api/storage')).json();
    assert.ok(st.total > 0 && st.items.find(i => i.id === 'meshes').bytes === 5000 && st.counts.meshes === 1);
    assert.equal((await fetch(B4 + '/api/media/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 503, 'senza agente errore chiaro');
  } finally { srv.kill(); fs.rmSync(path.join(path.dirname(path.join(tmp, 't36', 'media.db')), 'media'), { recursive: true, force: true }); }
});

test('T37 replica automatica verso il server: solo le righe cambiate (dati e media), invii successivi a 0, orari in ora italiana', async () => {
  const PL = 18943, PR = 18944, BL = `http://127.0.0.1:${PL}`, BR = `http://127.0.0.1:${PR}`;
  fs.copyFileSync(path.join(tmp, 'test.db'), path.join(tmp, 'rep-local.db')); fs.mkdirSync(path.join(tmp, 'remote'), { recursive: true }); fs.copyFileSync(path.join(tmp, 'test.db'), path.join(tmp, 'remote', 'rep-remote.db')); // cartella a parte: i media del server non sono quelli locali
  const mk = (db, port, extra) => spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, HG_DB_PATH: path.join(tmp, db), HG_PORT: String(port), HG_AGENT_TOKEN: 'tok-rep', HG_REMOTE_DEBOUNCE_MS: '300', HG_REMOTE_URL: '', HG_REMOTE_TOKEN: '', ...extra }, stdio: 'ignore' });
  const remote = mk('remote/rep-remote.db', PR, {}), local = mk('rep-local.db', PL, { HG_REMOTE_URL: BR });
  const up = (b, kind, name, body) => fetch(`${b}/api/media/upload?kind=${kind}&name=${name}`, { method: 'POST', headers: { Authorization: 'Bearer tok-rep' }, body });
  const waitFor = async (fn, ms = 15000) => { const t0 = Date.now(); for (;;) { try { const v = await fn(); if (v) return v; } catch (e) { /* riprova */ } if (Date.now() - t0 > ms) throw new Error('timeout in attesa della replica'); await new Promise(r => setTimeout(r, 200)); } };
  try {
    for (const b of [BL, BR]) await waitFor(async () => (await fetch(b + '/api/health')).ok);
    const id = (await (await fetch(BL + '/api/entities')).json()).items[0]['(ID)'];
    assert.equal((await (await fetch(BL + '/api/remote/sync', { method: 'POST' })).json()).ok, true); // prima sincronizzazione: stato di partenza condiviso
    // 1) una modifica locale arriva sul server da sola
    assert.equal((await fetch(`${BL}/api/entities/${encodeURIComponent(id)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: { Label: 'Replica prova' } }) })).status, 200);
    await waitFor(async () => (await (await fetch(BR + '/api/entities')).json()).items.find(e => e['(ID)'] === id).Label === 'Replica prova');
    // 2) i media caricati in locale arrivano sul server (file + anteprima)
    assert.equal((await up(BL, 'texture', 'T_rep.png', Buffer.from([137, 80, 78, 71]))).status, 200);
    assert.equal((await up(BL, 'mesh', 'SM_rep.fbx', Buffer.alloc(3000, 2))).status, 200);
    assert.equal((await up(BL, 'obj', 'SM_rep.obj', Buffer.from('v 0 0 0\nv 9 0 0\nv 0 9 0\nf 1 2 3\n'))).status, 200);
    const idx = await waitFor(async () => { const j = await (await fetch(BR + '/api/media')).json(); return j.assets.mesh.SM_rep && j.assets.mesh.SM_rep.preview && j.assets.texture.T_rep ? j : null; });
    assert.equal(idx.assets.mesh.SM_rep.size, 3000);
    assert.equal((await fetch(BR + '/media/previews/SM_rep.png')).status, 200);
    assert.equal((await fetch(BR + '/api/media/mesh/SM_rep.fbx')).status, 200);
    // 3) un secondo invio non ha nulla da mandare (solo righe cambiate); stato in ora italiana
    const st = await waitFor(async () => { const s = await (await fetch(BL + '/api/remote/status')).json(); return s.pending === 0 && !s.running && s.lastAt ? s : null; });
    assert.equal(st.timezone, 'Europe/Rome'); assert.ok(st.times.length >= 1);
    const again = await (await fetch(BL + '/api/remote/sync', { method: 'POST' })).json();
    assert.equal(again.ok, true); assert.equal(again.upserted + again.deleted + again.files, 0);
    // 4) una riga eliminata in locale (tabella con chiave) viene eliminata anche sul server
    assert.equal((await fetch(`${BL}/api/rows/entities`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'ZZ-Prova' }) })).status, 200);
    await waitFor(async () => (await (await fetch(BR + '/api/entities')).json()).items.some(e => e['(ID)'] === 'ZZ-Prova'));
  } finally { local.kill(); remote.kill(); }
});

test('T38 backup del database: creazione manuale, elenco, scarico, nome non valido, copia leggibile', async () => {
  const P6 = 18945, B6 = `http://127.0.0.1:${P6}`;
  fs.mkdirSync(path.join(tmp, 'bk'), { recursive: true }); fs.copyFileSync(path.join(tmp, 'test.db'), path.join(tmp, 'bk', 'bk.db'));
  const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, HG_DB_PATH: path.join(tmp, 'bk', 'bk.db'), HG_PORT: String(P6), HG_REMOTE_URL: '' }, stdio: 'ignore' });
  try {
    for (let i = 0; i < 50; i++) { try { if ((await fetch(B6 + '/api/health')).ok) break; } catch (e) { /* non ancora su */ } await new Promise(r => setTimeout(r, 100)); }
    const r = await (await fetch(B6 + '/api/backups', { method: 'POST' })).json();
    assert.equal(r.ok, true); assert.match(r.file, /^hellgalaxy-\d{8}-\d{6}-manuale\.db$/); assert.ok(r.bytes > 1000);
    const l = await (await fetch(B6 + '/api/backups')).json();
    assert.ok(l.backups.some(b => b.file === r.file && b.kind === 'manuale')); assert.equal(l.timezone, 'Europe/Rome');
    const d = await fetch(B6 + '/api/backups/' + r.file);
    assert.equal(d.status, 200);
    const out = path.join(tmp, 'bk', 'copia.db'); fs.writeFileSync(out, Buffer.from(await d.arrayBuffer()));
    const { DatabaseSync } = require('node:sqlite'); const c = new DatabaseSync(out, { readOnly: true });
    assert.ok(c.prepare('SELECT COUNT(*) n FROM entities').get().n > 0, 'la copia è un database leggibile'); c.close();
    assert.equal((await fetch(B6 + '/api/backups/..%2F..%2Fserver.js')).status, 404);
    assert.equal((await fetch(B6 + '/api/backups/hellgalaxy-1.db')).status, 404);
    const st = await (await fetch(B6 + '/api/storage')).json();
    assert.ok(st.items.find(i => i.id === 'backups').bytes > 0, 'i backup sono nel contatore dello spazio');
  } finally { srv.kill(); }
});

test('T39 replica server → locale: righe cambiate dai colleghi, eliminazioni, media e conflitti con scelta', async () => {
  const PL = 18946, PR = 18947, BL = `http://127.0.0.1:${PL}`, BR = `http://127.0.0.1:${PR}`;
  fs.mkdirSync(path.join(tmp, 'pl'), { recursive: true }); fs.mkdirSync(path.join(tmp, 'pr'), { recursive: true });
  fs.copyFileSync(path.join(tmp, 'test.db'), path.join(tmp, 'pl', 'l.db')); fs.copyFileSync(path.join(tmp, 'test.db'), path.join(tmp, 'pr', 'r.db'));
  const mk = (db, port, extra) => spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, HG_DB_PATH: path.join(tmp, db), HG_PORT: String(port), HG_AGENT_TOKEN: 'tok-pull', HG_REMOTE_DEBOUNCE_MS: '300', HG_REMOTE_PULL_SECONDS: '1', HG_REMOTE_URL: '', HG_REMOTE_TOKEN: '', ...extra }, stdio: 'ignore' });
  const remote = mk('pr/r.db', PR, {}), local = mk('pl/l.db', PL, { HG_REMOTE_URL: BR });
  const J = { 'Content-Type': 'application/json' };
  const waitFor = async (fn, ms = 20000) => { const t0 = Date.now(); for (;;) { try { const v = await fn(); if (v) return v; } catch (e) { /* riprova */ } if (Date.now() - t0 > ms) throw new Error('timeout in attesa della replica'); await new Promise(r => setTimeout(r, 200)); } };
  const label = async (b, id) => (await (await fetch(b + '/api/entities')).json()).items.find(e => e['(ID)'] === id).Label;
  try {
    for (const b of [BL, BR]) await waitFor(async () => (await fetch(b + '/api/health')).ok);
    const ids = (await (await fetch(BL + '/api/entities')).json()).items.map(e => e['(ID)']);
    const [A, B, C] = ids;
    // stato di partenza condiviso: prima sincronizzazione (le due copie partono uguali)
    assert.equal((await (await fetch(BL + '/api/remote/sync', { method: 'POST' })).json()).ok, true);
    // 1) un collega modifica sul server → arriva in locale (solo quella riga)
    assert.equal((await fetch(`${BR}/api/entities/${encodeURIComponent(A)}`, { method: 'PUT', headers: J, body: JSON.stringify({ fields: { Label: 'Dal server' } }) })).status, 200);
    await waitFor(async () => (await label(BL, A)) === 'Dal server');
    // 2) una riga nuova creata sul server arriva in locale; poi viene eliminata sul server e sparisce in locale
    assert.equal((await fetch(`${BR}/api/rows/entities`, { method: 'POST', headers: J, body: JSON.stringify({ id: 'ZZ-Server' }) })).status, 200);
    await waitFor(async () => (await (await fetch(BL + '/api/entities')).json()).items.some(e => e['(ID)'] === 'ZZ-Server'));
    assert.equal((await fetch(`${BR}/api/rows/entities/ZZ-Server`, { method: 'DELETE' })).status, 200);
    await waitFor(async () => !(await (await fetch(BL + '/api/entities')).json()).items.some(e => e['(ID)'] === 'ZZ-Server'));
    // 3) media caricati sul server arrivano in locale (file compresi)
    assert.equal((await fetch(`${BR}/api/media/upload?kind=texture&name=T_dal_server.png`, { method: 'POST', headers: { Authorization: 'Bearer tok-pull' }, body: Buffer.from([137, 80, 78, 71, 1, 2]) })).status, 200);
    await waitFor(async () => (await (await fetch(BL + '/api/media')).json()).assets.texture.T_dal_server);
    assert.equal((await fetch(BL + '/media/textures/T_dal_server.png')).status, 200);
    // 4) conflitto: la stessa riga cambia su entrambi i lati → non si sovrascrive, compare l'avviso
    await fetch(`${BL}/api/entities/${encodeURIComponent(B)}`, { method: 'PUT', headers: J, body: JSON.stringify({ fields: { Label: 'Locale B' } }) });
    await fetch(`${BR}/api/entities/${encodeURIComponent(B)}`, { method: 'PUT', headers: J, body: JSON.stringify({ fields: { Label: 'Server B' } }) });
    const cf = await waitFor(async () => { const c = (await (await fetch(BL + '/api/replica/conflicts')).json()).conflicts; return c.find(x => x.table === 'entities' && x.key === JSON.stringify([B])) ? c : null; });
    assert.equal(await label(BL, B), 'Locale B'); assert.equal(await label(BR, B), 'Server B');
    // 5) scelta "Mantieni la mia" → il server prende quella locale
    assert.equal((await (await fetch(BL + '/api/replica/resolve', { method: 'POST', headers: J, body: JSON.stringify({ table: 'entities', key: JSON.stringify([B]), choice: 'local' }) })).json()).ok, true);
    await waitFor(async () => (await label(BR, B)) === 'Locale B');
    // 6) altro conflitto risolto con "Prendi quella del server"
    await fetch(`${BL}/api/entities/${encodeURIComponent(C)}`, { method: 'PUT', headers: J, body: JSON.stringify({ fields: { Label: 'Locale C' } }) });
    await fetch(`${BR}/api/entities/${encodeURIComponent(C)}`, { method: 'PUT', headers: J, body: JSON.stringify({ fields: { Label: 'Server C' } }) });
    await waitFor(async () => (await (await fetch(BL + '/api/replica/conflicts')).json()).conflicts.some(x => x.key === JSON.stringify([C])));
    assert.equal((await (await fetch(BL + '/api/replica/resolve', { method: 'POST', headers: J, body: JSON.stringify({ table: 'entities', key: JSON.stringify([C]), choice: 'server' }) })).json()).ok, true);
    assert.equal(await label(BL, C), 'Server C');
    const st = await (await fetch(BL + '/api/remote/status')).json(); assert.equal(st.conflicts, 0);
  } finally { local.kill(); remote.kill(); }
});

test('T40 immagini/mesh trascinate, rinomina dell\'ID e cambio del tipo di modulo', async () => {
  const H = { Authorization: 'Bearer ' + TOKEN, 'X-HG-User': encodeURIComponent('Mario') };
  // riga di prova: entità + modulo (sezione esistente)
  const secs = (await api('GET', '/api/modules-sheet', null, AUTH)).json.sections.map(s => s.name);
  assert.ok(secs.length >= 2, 'servono almeno due sezioni di moduli nel database di test');
  assert.equal((await api('POST', '/api/rows/entities', { id: 'ZZ-Mod1' }, AUTH)).status, 200);
  assert.equal((await api('POST', '/api/rows/modules', { id: 'ZZ-Mod1', section: secs[0] }, AUTH)).status, 200);
  // immagine: serve un PNG vero
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');
  const bad = await fetch(BASE + '/api/custom-media/ZZ-Mod1/image', { method: 'POST', headers: { ...H, 'Content-Type': 'image/png' }, body: Buffer.from('non sono un png') });
  assert.equal(bad.status, 400);
  const ok = await fetch(BASE + '/api/custom-media/ZZ-Mod1/image', { method: 'POST', headers: { ...H, 'Content-Type': 'image/png' }, body: png });
  assert.equal(ok.status, 200);
  const media = (await api('GET', '/api/media', null, AUTH)).json;
  assert.equal(media.links['ZZ-Mod1'].icon, 'custom_ZZ-Mod1', "l'immagine caricata è collegata alla riga");
  assert.equal((await fetch(BASE + '/media/textures/custom_ZZ-Mod1.png')).status, 200);
  // mesh: solo FBX veri
  const badMesh = await fetch(BASE + '/api/custom-media/ZZ-Mod1/mesh?filename=x.fbx', { method: 'POST', headers: { ...H, 'Content-Type': 'application/octet-stream' }, body: Buffer.from('niente fbx') });
  assert.equal(badMesh.status, 400);
  const fbx = Buffer.concat([Buffer.from('Kaydara FBX Binary  \x00\x1a\x00'), Buffer.alloc(40)]);
  assert.equal((await fetch(BASE + '/api/custom-media/ZZ-Mod1/mesh?filename=prova.fbx', { method: 'POST', headers: { ...H, 'Content-Type': 'application/octet-stream' }, body: fbx })).status, 200);
  assert.equal((await api('GET', '/api/media', null, AUTH)).json.links['ZZ-Mod1'].static_mesh, 'custom_ZZ-Mod1');
  assert.equal((await fetch(BASE + '/api/custom-media/NESSUNO/image', { method: 'POST', headers: { ...H }, body: png })).status, 404);
  // togliere il collegamento di immagine e mesh (si può riassegnare dopo)
  assert.equal((await fetch(BASE + '/api/custom-media/ZZ-Mod1/image', { method: 'DELETE', headers: { ...H } })).status, 200);
  assert.equal(((await api('GET', '/api/media', null, AUTH)).json.links['ZZ-Mod1'] || {}).icon, undefined, 'immagine tolta');
  assert.equal((await fetch(BASE + '/api/custom-media/ZZ-Mod1/mesh', { method: 'DELETE', headers: { ...H } })).status, 200);
  assert.equal(((await api('GET', '/api/media', null, AUTH)).json.links['ZZ-Mod1'] || {}).static_mesh, undefined, 'mesh tolta');
  assert.equal((await fetch(BASE + '/api/custom-media/ZZ-Mod1/image', { method: 'POST', headers: { ...H, 'Content-Type': 'image/png' }, body: png })).status, 200);
  assert.equal((await api('GET', '/api/media', null, AUTH)).json.links['ZZ-Mod1'].icon, 'custom_ZZ-Mod1', 'riassegnabile dopo la rimozione');
  // cambio del tipo di modulo: anche ModuleType dell'entità
  const sec2 = secs.find(x => x !== secs[0]);
  assert.equal((await api('POST', '/api/rows/modules/ZZ-Mod1/section', { section: sec2 }, AUTH)).status, 200);
  let mods = (await api('GET', '/api/modules-sheet', null, AUTH)).json.items.find(m => m['(ID)'] === 'ZZ-Mod1');
  assert.equal(mods.__section, sec2);
  assert.equal((await api('GET', '/api/entities', null, AUTH)).json.items.find(e => e['(ID)'] === 'ZZ-Mod1').ModuleType, sec2);
  assert.equal((await api('POST', '/api/rows/modules/ZZ-Mod1/section', { section: 'SezioneNonEsiste' }, AUTH)).status, 400);
  // rinomina: ovunque, con i collegamenti
  assert.equal((await api('POST', '/api/rows/rename', { from: 'ZZ-Mod1', to: 'ZZ-Mod2' }, AUTH)).status, 200);
  assert.equal((await api('POST', '/api/rows/rename', { from: 'ZZ-Mod2', to: 'MOD02-Engine_M' }, AUTH)).status, 409, 'ID già esistente');
  assert.equal((await api('POST', '/api/rows/rename', { from: 'NONESISTE', to: 'ZZ-X' }, AUTH)).status, 404);
  const ents = (await api('GET', '/api/entities', null, AUTH)).json.items;
  assert.ok(ents.some(e => e['(ID)'] === 'ZZ-Mod2') && !ents.some(e => e['(ID)'] === 'ZZ-Mod1'));
  mods = (await api('GET', '/api/modules-sheet', null, AUTH)).json.items.find(m => m['(ID)'] === 'ZZ-Mod2');
  assert.ok(mods, 'anche il modulo è stato rinominato');
  assert.equal((await api('GET', '/api/media', null, AUTH)).json.links['ZZ-Mod2'].icon, 'custom_ZZ-Mod1', 'immagine collegata al nuovo ID');
  // pulizia
  await api('DELETE', '/api/rows/modules/ZZ-Mod2', null, AUTH); await api('DELETE', '/api/rows/entities/ZZ-Mod2', null, AUTH);
});

test('T41 nuovo modulo: entità + MODULES + Cargo/Loot + testi del Localization Master in un colpo, e il pull non cancella i testi', async () => {
  const csv = ['KEY,ID,ENGLISH', 'ALTRO-Name,,Altro', ''].join('\n');
  assert.equal((await api('POST', '/api/sync/pull/grid/entities?apply=1', { csv }, AUTH)).json.applied, true);
  const secs = (await api('GET', '/api/modules-sheet', null, AUTH)).json.sections.map(s => s.name);
  const body = { id: 'ZZ-NuovoMod', name: 'Nuovo Motore', description: 'Un motore di prova', section: secs[0], producer: 'TTF', rarity: 'Rare', price: '120' };
  assert.equal((await api('POST', '/api/rows/new-module', { ...body, id: 'id sbagliato' }, AUTH)).status, 400);
  assert.equal((await api('POST', '/api/rows/new-module', { ...body, rarity: 'Boh' }, AUTH)).status, 400);
  assert.equal((await api('POST', '/api/rows/new-module', { ...body, price: 'tanto' }, AUTH)).status, 400);
  assert.equal((await api('POST', '/api/rows/new-module', { ...body, section: 'Inesistente' }, AUTH)).status, 400);
  const r = await api('POST', '/api/rows/new-module', body, AUTH);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await api('POST', '/api/rows/new-module', body, AUTH)).status, 409, 'duplicato');
  const e = (await api('GET', '/api/entities', null, AUTH)).json.items.find(x => x['(ID)'] === 'ZZ-NuovoMod');
  assert.deepEqual([e.Label, e.EntityType, e.BaseRarity, e.BasePrice, e.ModuleType, e.ProducerIcon, e.LabelKey], ['Nuovo Motore', 'Module', 'Rare', '120', secs[0], 'TTF', 'ZZ-NuovoMod-Name']);
  const m = (await api('GET', '/api/modules-sheet', null, AUTH)).json.items.find(x => x['(ID)'] === 'ZZ-NuovoMod');
  assert.equal(m.__section, secs[0]);
  const c = (await api('GET', '/api/tabs/cargo', null, AUTH)).json.items.find(x => x['(ID)'] === 'ZZ-NuovoMod');
  assert.deepEqual([c.StackValue, c.Attractable, c.ForceToInspect], ['16', 'FALSE', 'TRUE']);
  let g = (await api('GET', '/api/grid/entities', null, AUTH)).json;
  assert.ok(g.rows.some(x => x[0] === 'ZZ-NuovoMod-Name' && x[2] === 'Nuovo Motore') && g.rows.some(x => x[0] === 'ZZ-NuovoMod-Description' && x[2] === 'Un motore di prova'));
  // un nuovo pull dal foglio non cancella i testi creati nell'app
  await api('POST', '/api/sync/pull/grid/entities?apply=1', { csv }, AUTH);
  g = (await api('GET', '/api/grid/entities', null, AUTH)).json;
  assert.ok(g.rows.some(x => x[0] === 'ZZ-NuovoMod-Name'), 'testi ancora presenti dopo il pull');
  // pulizia
  for (const a of ['modules', 'cargo', 'entities']) await api('DELETE', '/api/rows/' + a + '/ZZ-NuovoMod', null, AUTH);
});

test('T42 in localhost i media si leggono e si caricano sul server remoto (non nella cartella locale)', async () => {
  const PB = 18943, PA = 18944, BB = `http://127.0.0.1:${PB}`, BA = `http://127.0.0.1:${PA}`;
  fs.mkdirSync(path.join(tmp, 'remB'), { recursive: true }); fs.mkdirSync(path.join(tmp, 'locA'), { recursive: true });
  fs.copyFileSync(path.join(tmp, 'test.db'), path.join(tmp, 'remB', 'remB.db')); fs.copyFileSync(path.join(tmp, 'test.db'), path.join(tmp, 'locA', 'locA.db'));
  const up = async (b) => { for (let i = 0; i < 50; i++) { try { if ((await fetch(b + '/api/health')).ok) return; } catch (e) { /* non ancora su */ } await new Promise(r => setTimeout(r, 100)); } };
  const srvB = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, HG_DB_PATH: path.join(tmp, 'remB', 'remB.db'), HG_PORT: String(PB), HG_API_TOKEN: 'tok-remoto', HG_UE_MODE: 'direct' }, stdio: 'ignore' });
  const srvA = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, HG_DB_PATH: path.join(tmp, 'locA', 'locA.db'), HG_PORT: String(PA), HG_REMOTE_URL: BB, HG_REMOTE_TOKEN: 'tok-remoto', HG_MEDIA_REMOTE: '1', HG_UE_MODE: 'direct' }, stdio: 'ignore' });
  try {
    await up(BB); await up(BA);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');
    const id = (await (await fetch(BB + '/api/entities', { headers: { Authorization: 'Bearer tok-remoto' } })).json()).items[0]['(ID)'];
    // carico l'immagine passando dall'app LOCALE: deve finire sul server remoto
    const up1 = await fetch(`${BA}/api/custom-media/${encodeURIComponent(id)}/image`, { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: png });
    assert.equal(up1.status, 200, await up1.text());
    // sul remoto c'è, nella cartella locale no
    const remote = await (await fetch(BB + '/api/media', { headers: { Authorization: 'Bearer tok-remoto' } })).json();
    assert.equal(remote.links[id].icon, 'custom_' + id);
    assert.equal(fs.existsSync(path.join(tmp, 'remB', 'media', 'textures', 'custom_' + id + '.png')), true, 'il file sta sul server remoto');
    assert.equal(fs.existsSync(path.join(tmp, 'locA', 'media', 'textures', 'custom_' + id + '.png')), false, 'niente file nella cartella locale');
    // l'app locale mostra l'indice e il file del remoto
    const local = await (await fetch(BA + '/api/media')).json();
    assert.equal(local.links[id].icon, 'custom_' + id);
    const img = await fetch(`${BA}/media/textures/custom_${encodeURIComponent(id)}.png`);
    assert.equal(img.status, 200); assert.equal((await img.arrayBuffer()).byteLength, png.length);
    // remoto non raggiungibile: errore chiaro, non l'indice locale
    srvB.kill(); await new Promise(r => setTimeout(r, 400));
    const down = await fetch(BA + '/api/media'); assert.equal(down.status, 502);
  } finally { srvA.kill(); srvB.kill(); }
});

test('T43 traduzioni (italiano): salvataggio, lettura, cancellazione con testo vuoto, cronologia', async () => {
  const put = (body) => api('PUT', '/api/translations', body, AUTH);
  assert.equal((await put({ key: 'ZZ-Prova-Name', lang: 'it', text: 'Motore di prova' })).status, 200);
  assert.equal((await api('GET', '/api/translations?lang=it', null, AUTH)).json.items['ZZ-Prova-Name'], 'Motore di prova');
  assert.equal((await put({ key: 'ZZ-Prova-Name', lang: 'it', text: 'Motore di prova' })).json.unchanged, true);
  assert.equal((await put({ key: '', lang: 'it', text: 'x' })).status, 400);
  assert.equal((await put({ key: 'K', lang: 'xx', text: 'x' })).status, 400);
  const h = (await api('GET', '/api/history?q=ZZ-Prova-Name', null, AUTH)).json.items;
  assert.ok(h.some(i => i.area === 'Localization' && i.new === 'Motore di prova'));
  assert.equal((await put({ key: 'ZZ-Prova-Name', lang: 'it', text: '  ' })).status, 200);
  assert.equal((await api('GET', '/api/translations?lang=it', null, AUTH)).json.items['ZZ-Prova-Name'], undefined, 'testo vuoto = traduzione tolta');
});

test('T44 foglio STATIONS: due tab copia fedele (GenericLockRules, SpaceStationRules) importati da CSV', async () => {
  const locks = ['COLLECTABLES,,,', 'EntityID,Rarity,UnlockRules,Sblocchi visualizzato in', 'COL-Crystal,Uncommon,EV_TST_Unlock1,SS-BirthyRock', ''].join('\n');
  const rules = ['SpaceStationID,SalvageItems', 'SS-BirthyRock,2-2', ''].join('\n');
  for (const [tab, csv, n] of [['stationlocks', locks, 2], ['stationrules', rules, 1]]) {
    const r = await api('POST', '/api/sync/pull/grid/' + tab + '?apply=1', { csv }, AUTH);
    assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.applied, true);
    const g = (await api('GET', '/api/grid/' + tab, null, AUTH)).json;
    assert.equal(g.rows.length, n);
  }
  // senza foglio configurato/condiviso: errore chiaro, non un crash
  const nocfg = await api('POST', '/api/sync/pull/grid/stationlocks', {}, AUTH);
  assert.ok([200, 502, 503].includes(nocfg.status));
});

test('T45 condizioni di sblocco impostate nell\'app: evento senza EV_, stazione dall\'elenco, rimozione, cronologia', async () => {
  const put = (body) => api('PUT', '/api/unlock-conditions', body, AUTH);
  assert.equal((await put({ id: 'ZZ-Sblocco', event: 'EV_TST_Prova', station: 'SS-BirthyRock' })).status, 200);
  const it = (await api('GET', '/api/unlock-conditions', null, AUTH)).json.items['ZZ-Sblocco'];
  assert.equal(it.event, 'TST_Prova', 'il prefisso EV_ non si salva'); assert.equal(it.station, 'SS-BirthyRock');
  assert.equal((await put({ id: 'ZZ-Sblocco', event: 'TST_Prova', station: 'SS-BirthyRock' })).json.unchanged, true);
  assert.equal((await put({ id: 'ZZ-Sblocco', event: 'a b', station: '' })).status, 400);
  assert.equal((await put({ id: 'ZZ-Sblocco', event: 'X', station: 'SS-Inesistente' })).status, 400);
  const h = (await api('GET', '/api/history?q=ZZ-Sblocco', null, AUTH)).json.items;
  assert.ok(h.some(i => i.field === 'condizione di sblocco' && i.new === 'EV_TST_Prova @ SS-BirthyRock'));
  assert.equal((await put({ id: 'ZZ-Sblocco', event: '', station: '' })).status, 200);
  assert.equal((await api('GET', '/api/unlock-conditions', null, AUTH)).json.items['ZZ-Sblocco'], undefined);
});

test('T46 nome di una stazione (Identities › ENGLISH) modificabile nell\'app, in cronologia, sopravvive al pull', async () => {
  const csv = ['KEY,ID,ENGLISH', 'SS-Prova,,PROVA STATION', ''].join('\n');
  assert.equal((await api('POST', '/api/sync/pull/grid/identities?apply=1', { csv }, AUTH)).json.applied, true);
  const g0 = (await api('GET', '/api/grid/identities', null, AUTH)).json, rowNo = g0.rows.findIndex(r => r[0] === 'SS-Prova') + 2;
  assert.ok(rowNo >= 2);
  const r = await api('PUT', '/api/grid/identities/' + rowNo, { value: 'Stazione di prova' }, AUTH);
  assert.equal(r.status, 200); assert.equal(r.json.rows[rowNo - 2][2], 'Stazione di prova');
  assert.equal((await api('PUT', '/api/grid/identities/9999', { value: 'x' }, AUTH)).status, 404);
  const h = (await api('GET', '/api/history?q=SS-Prova', null, AUTH)).json.items;
  assert.ok(h.some(i => i.field === 'nome (Identities)' && i.new === 'Stazione di prova'));
  await api('POST', '/api/sync/pull/grid/identities?apply=1', { csv }, AUTH);
  assert.equal((await api('GET', '/api/grid/identities', null, AUTH)).json.rows[rowNo - 2][2], 'Stazione di prova', 'la modifica locale resta dopo un nuovo pull');
});

test('T47 più eventi di sblocco per modulo e per stazione (elenco, doppioni, rimozione, cronologia)', async () => {
  const putM = b => api('PUT', '/api/unlock-conditions', b, AUTH), putS = b => api('PUT', '/api/station-unlocks', b, AUTH);
  assert.equal((await putM({ id: 'ZZ-Multi', events: ['EV_A_1', 'B_2', 'A_1', ''], station: 'SS-BirthyRock' })).status, 200);
  const m = (await api('GET', '/api/unlock-conditions', null, AUTH)).json.items['ZZ-Multi'];
  assert.deepEqual(m.events, ['A_1', 'B_2']); assert.equal(m.event, 'A_1');
  assert.equal((await putM({ id: 'ZZ-Multi', events: ['bad id'], station: '' })).status, 400);
  assert.equal((await putS({ id: 'SS-BirthyRock', events: ['EV_X_1', 'Y_2'] })).status, 200);
  assert.deepEqual((await api('GET', '/api/station-unlocks', null, AUTH)).json.items['SS-BirthyRock'].events, ['X_1', 'Y_2']);
  assert.equal((await putS({ id: 'SS-Inesistente', events: ['Z'] })).status, 400);
  const h = (await api('GET', '/api/history?q=SS-BirthyRock', null, AUTH)).json.items;
  assert.ok(h.some(i => i.field === 'eventi di sblocco' && i.new === 'EV_X_1, EV_Y_2'));
  assert.equal((await putS({ id: 'SS-BirthyRock', events: [] })).status, 200);
  assert.equal((await api('GET', '/api/station-unlocks', null, AUTH)).json.items['SS-BirthyRock'], undefined);
  assert.equal((await putM({ id: 'ZZ-Multi', events: [], station: '' })).status, 200);
});

test('T48 tipi di evento (nome + prefisso): IC e QE iniziali, aggiunta, modifica, prefisso non valido, eliminazione', async () => {
  const list = async () => (await api('GET', '/api/event-types', null, AUTH)).json.items;
  const l0 = await list();
  assert.ok(l0.some(r => r.name === 'Interaction complete' && r.prefix === 'IC'));
  assert.ok(l0.some(r => r.name === 'Quest end' && r.prefix === 'QE'));
  const id = (await api('POST', '/api/event-types', { name: 'Prova', prefix: '"ZZ"' }, AUTH)).json.id;
  assert.equal((await list()).find(r => r.id === id).prefix, 'ZZ', 'le virgolette si tolgono');
  assert.equal((await api('PUT', '/api/event-types/' + id, { name: 'Prova 2', prefix: 'Z Z' }, AUTH)).status, 400);
  assert.equal((await api('PUT', '/api/event-types/' + id, { name: 'Prova 2', prefix: 'ZY' }, AUTH)).status, 200);
  assert.equal((await list()).find(r => r.id === id).name, 'Prova 2');
  assert.equal((await api('DELETE', '/api/event-types/' + id, null, AUTH)).status, 200);
  assert.equal((await api('DELETE', '/api/event-types/' + id, null, AUTH)).status, 404);
  assert.equal((await list()).length, l0.length);
});

test('T49 identities: importazione automatica, separazione per utilizzo, modifica, ripristino, nuova migrazione', async () => {
  const src = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'identities.json'), 'utf8')).identities;
  const list = async () => (await api('GET', '/api/identities', null, AUTH)).json;
  const l = await list();
  assert.equal(l.items.length, src.length);
  assert.equal(new Set(src.map(r => r.id)).size, src.length, 'id univoci');
  assert.deepEqual(src.map(r => l.originals[r.id]), src, 'valori originali = file importato');
  // il database copiato può contenere modifiche fatte nell'app (es. RuoloOutpost): dopo il ripristino i valori correnti tornano quelli del file
  assert.deepEqual((await api('POST', '/api/identities/reset-all', null, AUTH)).json.items, src);
  for (const u of ['utilizzato', 'inutilizzato', 'da_verificare']) assert.ok(l.items.some(r => r.UtilizzoInEditor === u));
  const id = src[0].id, url = '/api/identities/' + encodeURIComponent(id);
  const r = await api('PUT', url, { fields: { Label: 'Prova', GUID: 'x', UtilizzoInEditor: 'da_verificare' } }, AUTH);
  assert.equal(r.json.current.Label, 'Prova');
  assert.equal(r.json.current.GUID, src[0].GUID, 'i campi che identificano la riga non si modificano');
  assert.equal(r.json.original.Label, src[0].Label);
  assert.equal((await api('PUT', url, { fields: { UtilizzoInEditor: 'boh' } }, AUTH)).status, 400);
  assert.equal((await api('PUT', '/api/identities/zz', { fields: {} }, AUTH)).status, 404);
  assert.ok((await api('GET', '/api/history?q=' + encodeURIComponent(id), null, AUTH)).json.items.some(i => i.field === 'Label' && i.new === 'Prova'));
  assert.deepEqual((await api('POST', url + '/revert', null, AUTH)).json.current, src[0]);
  await api('PUT', url, { fields: { Label: 'Prova' } }, AUTH);
  assert.deepEqual((await api('POST', '/api/identities/reset-all', null, AUTH)).json.items, src);

  const { DatabaseSync } = require('node:sqlite');
  const { migrateIdentities } = require('../scripts/migrate_identities_to_db');
  const db = new DatabaseSync(':memory:'), f = path.join(tmp, 'identities.json');
  const write = label => fs.writeFileSync(f, JSON.stringify({ identities: [{ id: 'a', Label: label }, { id: 'b', Label: label }] }));
  write('uno');
  assert.equal(migrateIdentities(db, f).inserted, 2);
  db.prepare("UPDATE identities SET current_json = ? WHERE id = 'a'").run(JSON.stringify({ id: 'a', Label: 'mia' }));
  write('due');
  assert.equal(migrateIdentities(db, f).refreshed, 2);
  const lab = k => { const x = db.prepare('SELECT * FROM identities WHERE id = ?').get(k); return [JSON.parse(x.current_json).Label, JSON.parse(x.original_json).Label]; };
  assert.deepEqual(lab('a'), ['mia', 'due'], 'la modifica fatta nell\'app resta');
  assert.deepEqual(lab('b'), ['due', 'due']);
  assert.equal(migrateIdentities(db, f).unchanged, 2);
});

test('T50 fogli HS - Identities: copia fedele, righe finali senza Blueprint né EventID ignorate', async () => {
  const csv = 'BluePrint,GUID,EventID,Label\nBP_A,g1,EV-A,A\n,g2,,#N/A\nBP_B,g3,EV-B,B\n,g4,,#N/A\n,g5,,#N/A\n';
  for (const t of ['idbase', 'idzone', 'idnpc']) {
    const r = await api('POST', '/api/sync/pull/grid/' + t + '?apply=1', { csv }, AUTH);
    assert.equal(r.json.sheetRows, 3);
    const g = (await api('GET', '/api/grid/' + t, null, AUTH)).json;
    assert.deepEqual(g.rows, [['BP_A', 'g1', 'EV-A', 'A'], ['', 'g2', '', ''], ['BP_B', 'g3', 'EV-B', 'B']]);
  }
  for (const t of ['idwidgets', 'idreach', 'idcarto']) assert.equal((await api('GET', '/api/grid/' + t, null, AUTH)).status, 200);
});

test('T51 quest: eventi a tasselli, collegamenti dalle condizioni, anelli, disposizione del grafo, difficoltà', () => {
  const qe = require('../quest_enemy.js'), d = require('../data/quest_enemy.json');
  const ev = r => { const e = qe.qeParseEvent(r); return [e.prefix, e.id, e.neg, e.disabled]; };
  assert.deepEqual(ev('EV_QE_SY00Q03-NO'), ['QE', 'SY00Q03', true, false]);
  assert.deepEqual(ev('EV_none-CC_CUT_X'), ['CC', 'CUT_X', false, true]);
  assert.deepEqual(ev('EV_TC_SY01Q05_C'), ['TC', 'SY01Q05_C', false, false]);
  assert.equal(ev('CARGO_COL-X')[0], '', 'manca EV_');
  const quests = [{ id: 'A' }, { id: 'B', preRequisite: 'EV_QE_A EV_CC_CUT_X' }, { id: 'C', preRequisite: 'EV_TC_B_1', lockConditions: 'EV_none-QE_A' }], links = qe.qeLinks(quests, [{ id: 'B_1', questId: 'B' }]);
  assert.deepEqual(links.map(l => [l.from, l.to, l.step]), [['A', 'B', ''], ['B', 'C', 'B_1']]);
  assert.equal(qe.qeWouldLoop(links, 'C', 'A'), true);
  assert.equal(qe.qeWouldLoop(links, 'A', 'C'), false);
  // sui dati veri (che contengono un anello): tutte le schede hanno un posto e nessuna si sovrappone
  const all = qe.qeLinks(d.quests, d.steps), pos = [...qe.qeLayout(d.quests.map(q => q.id), all, 268, 156).values()];
  assert.equal(pos.length, d.quests.length);
  for (let i = 0; i < pos.length; i++) for (let j = i + 1; j < pos.length; j++) assert.ok(Math.abs(pos[i].x - pos[j].x) >= 268 || Math.abs(pos[i].y - pos[j].y) >= 156);
  for (const [k, l] of [['quest', d.quests], ['passi', d.steps], ['archetipi', d.archetypes]]) assert.equal(new Set(l.map(x => x.id)).size, l.length, 'ID doppi: ' + k);
  const sc = { hp: .2, damage: .4, damageSecondary: .1 }, en = new Map([['E', { id: 'E', ruleId: 'R', tier: 1, integrity: 1200, shield: 0, dps: 140 }]]), ar = new Map([['R', { id: 'R', AttackRateSecondary: 0 }]]);
  const t = qe.qeGroupTotals([{ id: 'E', qty: 2, tier: 0 }], en, ar, sc);
  assert.ok(Math.abs(t.hp - 2000) < 1e-6 && Math.abs(t.dps - 200) < 1e-6, 'il tier proprio del nemico viene tolto prima di applicare quello del passo');
  const s = (id, qty, unknown = []) => ({ id, enemies: qty ? [{ id: 'E', qty, tier: 0 }] : [], unknown }), df = qe.qeDifficulty([s('1', 1), s('2', 2), s('3', 3, [{}]), s('4', 0)], en, ar, sc);
  assert.deepEqual([...df].map(([k, v]) => [k, v.score, v.partial]), [['1', 1, false], ['2', 51, false], ['3', 100, true]]);
});

test('T51b calcolatore: giudizi delle battaglie di prova del 29/12/2026, lista vuota, sconfitta', () => {
  const qe = require('../quest_enemy.js'), pl = { integrity: 15000, shield: 6000, dps: 3547 }, sc = { hp: .2, damage: .4, damageSecondary: .4 };
  const en = new Map([['M', 5500, 1200], ['G', 7000, 1556], ['D', 550, 1265], ['J', 28000, 6217]].map(([id, integrity, dps]) => [id, { id, integrity, shield: 0, dps, tier: 0 }]));
  const f = o => qe.qeFight(pl, Object.entries(o).map(([id, qty]) => ({ id, qty, tier: 0 })), en, new Map(), sc, 1);
  for(const o of [{ M: 2 }, { M: 3, D: 2 }, { M: 5 }, { M: 2, G: 1 }, { M: 4 }, { D: 3, J: 1 }, { G: 2 }, { J: 1 }, { M: 2, D: 2 }, { M: 3 }, { G: 3 }]) assert.strictEqual(f(o).verdict, 'Facile', JSON.stringify(o));
  assert.strictEqual(f({ D: 6 }).verdict, 'Equilibrato');
  assert.strictEqual(f({}).loss, 0);
  assert.strictEqual(f({ M: 60 }).verdict, 'Probabile sconfitta');
});
test('T52 quest, passi e archetipi: importazione, modifica, campi non validi, ripristino, cronologia, nuova migrazione', async () => {
  const src = require('../data/quest_enemy.json');
  const get = async () => (await api('GET', '/api/quest-enemy', null, AUTH)).json;
  const g = await get();
  assert.equal(g.quests.items.length, src.quests.length); assert.equal(g.steps.items.length, src.steps.length); assert.equal(g.archetypes.items.length, src.archetypes.length);
  const q = src.quests.find(x => x.id === 'SY01Q12'), url = '/api/quests/SY01Q12';
  assert.equal(q.variants.length, 2, 'le due righe del foglio restano da decidere');
  const r = await api('PUT', url, { fields: { title: 'Prova quest', preRequisite: 'EV_QE_SY00Q03' } }, AUTH);
  assert.equal(r.json.current.title, 'Prova quest'); assert.equal(r.json.original.title, q.title);
  for (const f of [{ id: 'X' }, { level: -1 }, { label: 'ALTRO' }, { inventato: 1 }, {}]) assert.equal((await api('PUT', url, { fields: f }, AUTH)).status, 400);
  assert.equal((await api('PUT', '/api/quests/NON-ESISTE', { fields: { title: 'x' } }, AUTH)).status, 404);
  assert.ok((await api('GET', '/api/history?q=SY01Q12', null, AUTH)).json.items.some(i => i.field === 'title' && i.new === 'Prova quest'));
  assert.deepEqual((await api('POST', url + '/revert', null, AUTH)).json.current, q);
  assert.equal((await api('PUT', '/api/quest-steps/' + src.steps[0].id, { fields: { title: 'Prova passo' } }, AUTH)).status, 200);
  const foe = (await api('GET', '/api/enemies', null, AUTH)).json.items[0].id, foes = [{ id: foe, qty: 6, tier: 1 }], stepUrl = '/api/quest-steps/' + src.steps[0].id;
  assert.deepEqual((await api('PUT', stepUrl, { fields: { enemies: foes } }, AUTH)).json.current.enemies, foes);
  for (const e of [[{ id: 'EN-Nessuno', qty: 1, tier: 0 }], [{ id: foe, qty: 0, tier: 0 }], [{ id: foe, qty: 1 }], 'x']) assert.equal((await api('PUT', stepUrl, { fields: { enemies: e } }, AUTH)).status, 400);
  assert.equal((await api('PUT', stepUrl, { fields: { enemies: src.steps[0].enemies } }, AUTH)).status, 200);
  assert.equal((await api('PUT', '/api/archetypes/' + src.archetypes[0].id, { fields: { MaxSpeed: 1 } }, AUTH)).json.current.MaxSpeed, 1);
  assert.equal((await api('PUT', '/api/archetypes/' + src.archetypes[0].id, { fields: { MaxSpeed: 'x' } }, AUTH)).status, 400);
  assert.deepEqual((await api('POST', '/api/quest-enemy/reset-all', null, AUTH)).json.archetypes.items, src.archetypes);

  const { DatabaseSync } = require('node:sqlite');
  const { migrate } = require('../scripts/quest_enemy');
  const db = new DatabaseSync(':memory:'), f = path.join(tmp, 'quest_enemy.json');
  const write = title => fs.writeFileSync(f, JSON.stringify({ quests: [{ id: 'a', title, level: 1 }], steps: [], archetypes: [], reference: {} }));
  write('uno'); assert.equal(migrate(db, f).inserted, 1);
  db.prepare("UPDATE quests SET current_json = ?").run(JSON.stringify({ id: 'a', title: 'uno', level: 9 }));
  write('due'); assert.equal(migrate(db, f).refreshed, 1);
  assert.deepEqual(JSON.parse(db.prepare('SELECT current_json j FROM quests').get().j), { id: 'a', title: 'due', level: 9 }, 'la modifica fatta nell\'app resta, il resto si aggiorna');
  assert.equal(migrate(db, f).refreshed, 0);
});

test('T53 dizionario degli eventi: tutti i prefissi usati dalle quest, una riga eliminata non ritorna', async () => {
  const qe = require('../quest_enemy.js'), d = require('../data/quest_enemy.json');
  const items = (await api('GET', '/api/event-types', null, AUTH)).json.items, known = new Set(items.map(i => i.prefix));
  assert.deepEqual(qe.qeEventCatalog(d.quests, d.steps).filter(e => e.prefix && !known.has(e.prefix)).map(e => e.raw), []);
  const qs = items.find(i => i.prefix === 'QS');
  assert.equal(qs.verified, 1); assert.ok(qs.description);
  assert.equal((await api('PUT', '/api/event-types/' + qs.id, { name: qs.name, prefix: 'QS', verified: false }, AUTH)).status, 200);
  const after = (await api('GET', '/api/event-types', null, AUTH)).json.items.find(i => i.prefix === 'QS');
  assert.equal(after.verified, 0); assert.equal(after.description, qs.description, 'i campi non inviati restano');
  const { DatabaseSync } = require('node:sqlite'), mk = require('../scripts/event_types'), db = new DatabaseSync(':memory:'), opt = { db, sendJson() {}, readJsonBody() {} };
  mk(opt); const n = db.prepare('SELECT count(*) n FROM event_types').get().n;
  db.exec("DELETE FROM event_types WHERE prefix = 'WO'"); mk(opt);
  assert.equal(db.prepare('SELECT count(*) n FROM event_types').get().n, n - 1);
});

test('T55 giver delle quest letti da Unreal: globali ovunque tranne tre in The Hole, due quest con due giver', () => {
  const d = require('../data/quest_enemy.json'), g = d.reference.givers;
  assert.equal(Object.keys(g).length, 22);
  assert.deepEqual(Object.keys(g).filter(k => !g[k].global).sort(), ['QGS2IronMoon', 'QGS2Mutoid', 'QGS2Sesamus']);
  const real = id => Object.keys(g).filter(k => g[k].quests.includes(id)).sort().join();
  assert.deepEqual(d.quests.filter(q => real(q.id) !== q.giver).map(q => q.id).sort(), ['SY01Q12', 'SY01Q32']);
  assert.equal(d.quests.filter(q => !g[q.giver].global).length, 10);
});

test('T54 Outpost Conquest: catene, ruoli, controlli, esportazione, ripristino', async () => {
  const B = '/api/outpost-conquest', U = B + '/Conquest_Actor_Iron_Outpost_A';
  const put = steps => api('PUT', U, { fields: { steps } }, AUTH);
  const l = (await api('GET', B, null, AUTH)).json;
  assert.deepEqual(l.items.map(o => o.id), ['A', 'B', 'C'].map(x => 'Conquest_Actor_Iron_Outpost_' + x));
  const ids = (await api('GET', '/api/identities', null, AUTH)).json.items.filter(r => r.UtilizzoInEditor === 'utilizzato');
  const tur = ids.find(r => r.Type === 'TURRET').id, obj = ids.find(r => r.Type === 'INTERACTABLE').id;
  const steps = [
    { randomPool: true, candidates: [{ type: 'DestroyTurrets', targets: [{ identity: tur, quantity: 3 }], completionEvent: 'EV_X' }, { type: 'ClearEnemiesInRadius', radius: 600000 }] },
    { randomPool: false, candidates: [{ type: 'InteractWithObjects', targets: [{ identity: obj }] }] },
  ];
  let r = await put(steps);
  assert.equal(r.status, 200);
  assert.equal(r.json.problems['Conquest_Actor_Iron_Outpost_A'].filter(p => /non ha il ruolo/.test(p)).length, 2);
  assert.equal((await api('GET', U + '/export', null, AUTH)).status, 409, 'incompleta: non si esporta');
  const role = (id, v) => api('PUT', '/api/identities/' + encodeURIComponent(id), { fields: { RuoloOutpost: v } }, AUTH);
  assert.equal((await role(tur, 'Boh')).status, 400);
  assert.equal((await role(tur, 'Turret')).json.current.RuoloOutpost, 'Turret');
  await role(obj, 'Interactable');
  const x = (await api('GET', U + '/export', null, AUTH)).json;
  assert.equal(x.outpostActor, 'Conquest_Actor_Iron_Outpost_A');
  assert.deepEqual(x.steps[0].candidates[0], { type: 'DestroyTurrets', targets: [{ identity: tur, quantity: 3 }], completionEvent: 'EV_X' });
  assert.deepEqual(x.steps[1], { randomPool: false, candidates: [{ type: 'InteractWithObjects', targets: [{ identity: obj, quantity: null }] }] });
  assert.deepEqual(Object.keys(x.identities).sort(), [tur, obj].sort());
  for (const bad of [[{ randomPool: true }], [{ randomPool: false, candidates: [{ type: 'Boh' }] }], [{ randomPool: false, candidates: [{ type: 'DestroyTurrets', targets: [{ identity: 'zz' }] }] }],
    [{ randomPool: false, candidates: [{ type: 'ClearEnemiesInRadius', radius: -1 }] }], [{ randomPool: false, candidates: [{ type: 'DestroyTurrets', targets: [{ identity: tur, quantity: 0 }] }] }]]) assert.equal((await put(bad)).status, 400);
  r = await put([steps[1], steps[0]]);
  assert.ok(r.json.problems['Conquest_Actor_Iron_Outpost_A'].some(p => /ultimo passo/.test(p)));
  assert.equal((await api('DELETE', U, null, AUTH)).status, 400);
  assert.equal((await api('POST', B, { id: 'Prova_1' }, AUTH)).json.items.length, 4);
  assert.equal((await api('POST', B, { id: 'Prova_1' }, AUTH)).status, 409);
  assert.equal((await api('POST', B, { id: 'a b' }, AUTH)).status, 400);
  assert.equal((await api('DELETE', B + '/Prova_1', null, AUTH)).json.items.length, 3);
  assert.deepEqual((await api('POST', U + '/revert', null, AUTH)).json.items[0].steps, []);
  assert.ok((await api('GET', '/api/history?q=Conquest_Actor_Iron_Outpost_A', null, AUTH)).json.items.length);
  await api('POST', '/api/identities/reset-all', null, AUTH);
});

test('T56 nuovi nemici: seme, formule dei grafici, limiti, copia, eliminazione, ripristino, nuova migrazione', async () => {
  const B = '/api/new-enemies', U = B + '/RD_Iron_B40', { neStats, neNextNumber, neHead } = require('../new_enemies.js'), { migrate, check, nameFaction, nameProblem, fieldsOf } = require('../scripts/new_enemies.js');
  let r = await api('GET', B, null, AUTH);
  const e = r.json.items.find(x => x.id === 'RD_Iron_B40');
  assert.equal(neNextNumber(['RD_Iron_A10', 'RD_Iron_A15', 'RD_Gold_A30'], 'RD_Iron'), 'A20');
  assert.equal(neNextNumber([], 'CR_Zanion'), 'A10');
  assert.deepEqual(neHead('Razzi lanciati insieme'), ['Razzi', 'lanciati', 'insieme']);
  assert.deepEqual(['A', 'B', 'C'].map(c => neNextNumber(['RD_Iron_A10', 'RD_Iron_B40', 'RD_Iron_B50'], 'RD_Iron', c)), ['A20', 'B60', 'C70']);
  assert.equal(neNextNumber(['RD_Iron_A30'], 'RD_Iron', 'A'), 'A01', 'fascia piena: primo numero libero');
  assert.deepEqual(['RD_Iron_A10', 'RD_Batiki_A10', 'RD_Jammer', 'CR_Ghost_A10', 'RD_constructor_A10', 'RD_EmpireTutorial_A10', 'RD_Enemy_B40', 'RD_EWas_A10'].map(nameFaction), ['FACTION_IRON', 'FACTION_PIRATES', '', '', '', 'FACTION_GENERALENEMY', 'FACTION_GENERALENEMY', 'FACTION_GENERALENEMY']);
  for (const n of ['RD_Iron_A01', 'RD_Iron_A39', 'RD_Iron_B40', 'RD_Iron_B69', 'RD_Iron_C70', 'RD_Iron_C99', 'CR_Zanion_A10', 'RD_Jammer', 'RD_MaaLaxmi_A20', 'GH_Mask_A10']) assert.equal(nameProblem(n), '', n);
  for (const n of ['RD_Pirates_A10', 'RD_Pirates', 'RD_Iron', 'RD_iron_A10', 'RD_Boh_A10', 'RD_GeneralEnemy_A10', 'RD_Iron_015', 'RD_Iron_10', 'RD_Iron_A00', 'RD_Iron_A40', 'RD_Iron_B39', 'RD_Iron_B70', 'RD_Iron_C69', 'RD_Iron_D10', 'BP_RD_Iron_A10', 'GH_Mask', 'Prova']) assert.ok(nameProblem(n), n);
  assert.deepEqual(neStats(e), { ehp: 10500, dps: 1050, threatIndex: 3320 });
  assert.deepEqual([neStats(e, 0).ehp, neStats(e, 2).ehp, neStats(e, 2).dps], [4000, 26500, 1050], 'la difficoltà cambia solo vita e scudo');
  assert.equal(neStats({ ...e, RocketsPerLaunch: 3, RocketDamage: 1000 }).dps, 1350);
  // creature: attacco migliore fra quelli possibili alla stessa distanza; il raggio colpisce 5 volte al secondo; i fantasmi non hanno minaccia
  const byId = id => r.json.items.find(x => x.id === id), dps = (id, n) => Math.round(neStats(byId(id), 1, n).dps);
  assert.deepEqual([dps('CR_Murena_A10'), dps('CR_Zanion_A10', 2), dps('CR_Druimo_B40', 4), neStats(byId('GH_Mask_A10')).threatIndex], [800, 571, 372, null]);
  assert.deepEqual(['RD_A', 'CR_A', 'GH_A'].map(k => fieldsOf(k).length), [29, 32, 37]);
  for (const k of ['RD_A', 'CR_A', 'GH_A']) assert.equal(new Set(fieldsOf(k).map(f => f.key)).size, fieldsOf(k).length, 'un campo una volta sola per tipo');
  assert.deepEqual(r.json.items.map(x => x.id + ' ' + x.Name).sort(), ['CR_Druimo_B40 Gunlaxy', 'CR_Locust_A10 Locust', 'CR_Murena_A10 Moray', 'CR_SuperZanion_A10 Mutated Zanion', 'CR_Zanion_A10 Zanion', 'GH_Mask_A10 Alter Mask', 'GH_Spider_A10 Alter Crawler', 'RD_Batiki_B40 Gamma Batiki', 'RD_Batiki_B50 Beta Batiki', 'RD_Batiki_B60 Alpha Batiki', 'RD_EmpireTutorial_A10 Drone', 'RD_EWas_A10 Light E-Was', 'RD_EWas_B40 Heavy E-Was', 'RD_EWas_A20 Iron E-Was', 'RD_EWas_B50 Gold E-Was', 'RD_Faceless Faceless', 'RD_Enemy_A10 Drone', 'RD_Enemy_A20 Raider Alterizzato', 'RD_Enemy_A30 Drone', 'RD_Enemy_B40 Alterized Wraith', 'RD_Enemy_B50 Bounty Hunter', 'RD_Enemy_B60 Heavy Bounty Hunter', 'RD_Gold_A10 Fleece', 'RD_Gold_A20 Midas', 'RD_Gold_B40 Kimya', 'RD_Iron_A10 Xipe', 'RD_Iron_B40 Ogun', 'RD_Iron_B50 Shara', 'RD_Jammer J??', 'RD_Oran Oran', 'RD_Reyton Reyton', 'RD_Semper Semper', 'RD_Tonath Tonath', 'RD_Ubique Ubique'].sort());
  assert.ok(!/['">](BP|DA)_/.test(fs.readFileSync(path.join(ROOT, 'new_enemies.js'), 'utf8')), 'in pagina solo l\'ID');
  assert.ok(r.json.items.every(x => check(x, nameFaction(x.id) && x.Faction) === ''));
  assert.deepEqual(r.json.items.filter(x => check(x)).map(x => x.id), [], 'fazione uguale a quella del nome');
  // campi e limiti di creature e fantasmi
  const M = B + '/CR_Murena_A10', at = byId('CR_Murena_A10').SpecialAttacks, putM = fields => api('PUT', M, { fields }, AUTH);
  for (const bad of [{ ShotsPerSecond: 1 }, { BodyType: 'SHIELD' }, { DashDamageFraction: 1.1 }, { Integrity: null }, { SpecialAttacks: 'x' }, { SpecialAttacks: [null] }, { SpecialAttacks: [{ ...at[0], Boh: 1 }] }, { SpecialAttacks: [{ ...at[0], Range: [9, 1] }] }, { SpecialAttacks: [{ ...at[0], Damage: null }] }, { SpecialAttacks: [{ ...at[0], Type: 'BOH' }] }]) assert.equal((await putM(bad)).status, 400, JSON.stringify(bad));
  assert.equal((await putM({ MinDamage: 5, SpecialAttacks: [{ ...at[0], Damage: 7000 }, at[1]] })).json.items.find(x => x.id === 'CR_Murena_A10').SpecialAttacks[0].Damage, 7000);
  assert.ok((await api('GET', '/api/history?q=CR_Murena_A10', null, AUTH)).json.items.some(h => h.field === 'SpecialAttacks'));
  assert.equal((await putM({ MinDamage: null })).status, 200);
  assert.deepEqual((await api('POST', M + '/revert', null, AUTH)).json.items.find(x => x.id === 'CR_Murena_A10'), byId('CR_Murena_A10'));
  assert.equal((await api('PUT', B + '/GH_Mask_A10', { fields: { SoulDamage: 150 } }, AUTH)).status, 200); await api('POST', B + '/GH_Mask_A10/revert', null, AUTH);
  assert.equal((await api('PUT', B + '/RD_Iron_B50', { fields: { Shield: 1 } }, AUTH)).status, 200); await api('POST', B + '/RD_Iron_B50/revert', null, AUTH);
  assert.equal((await api('PUT', B + '/RD_Iron_B50', { fields: { Faction: 'FACTION_PIRATES' } }, AUTH)).status, 400);
  const gh = (await api('POST', B, { id: 'GH_Prova_A10', from: 'CR_Murena_A10' }, AUTH)).json.items.find(x => x.id === 'GH_Prova_A10');
  assert.deepEqual([gh.Integrity, gh.SoulDamage, gh.AttackRange, 'SpecialAttacks' in gh], [2680, 0, 5000, false], 'fra tipi diversi si copiano solo i campi in comune');
  await api('DELETE', B + '/GH_Prova_A10', null, AUTH);
  const olds = new Set(require('../data/enemies.json').enemies.map(x => x.id));
  assert.ok(require('../data/new_enemies.json').enemies.every(x => !x.replaces || olds.has(x.replaces)), 'il vecchio nemico esiste');
  const put = fields => api('PUT', U, { fields }, AUTH);
  for (const bad of [{ Integrity: 0 }, { Accuracy: 1.1 }, { RocketsPerLaunch: 1.5 }, { MinDamage: 700 }, { Shield: '5' }, { Faction: 'FACTION_GOLD' }, { Name: 5 }, { CombatStyle: 'Boh' }, { EngineSound: 'Boh' }, { TrailEffect: '' }, { EngineVolume: 5.1 }, { EngineSoundDistance: 9 }, { bAlwaysHostileToPlayer: 'sì' }, { LootRule: 'Boh' }, { RocketWeapon: 'Laser' }, { AttackFrequency: 5 }, { AttackFrequency: 0 }, { SpawnDistance: 5 }, { SpawnDistance: [7, 5] }, { SpawnDistance: [-1, 5] }, { RetreatScale: 0.1 }, { AttackPause: 1 }, { id: 'x' }, {}]) assert.equal((await put(bad)).status, 400, JSON.stringify(bad));
  r = await put({ Shield: 6000, CombatStyle: 'Ranged' });
  assert.equal(r.json.items.find(x => x.id === e.id).Shield, 6000);
  assert.equal(r.json.originals[e.id].Shield, 5000);
  assert.equal((await api('POST', B, { id: 'RD_Gold_A35', from: e.id }, AUTH)).json.items.find(x => x.id === 'RD_Gold_A35').Faction, 'FACTION_GOLD', 'la fazione segue il nome');
  assert.equal((await api('PUT', B + '/RD_Gold_A35', { fields: { Faction: 'FACTION_IRON' } }, AUTH)).status, 400, 'fazione bloccata');
  assert.equal((await api('POST', B, { id: 'RD_Gold_A35' }, AUTH)).status, 409);
  assert.equal((await api('POST', B, { id: 'a b' }, AUTH)).status, 400);
  assert.equal((await api('POST', B, { id: 'RD_Prova' }, AUTH)).status, 200);
  assert.equal((await api('PUT', B + '/RD_Prova', { fields: { Faction: 'FACTION_EMPIRE' } }, AUTH)).status, 200, 'unico: fazione modificabile');
  assert.equal((await api('DELETE', U, null, AUTH)).status, 400, 'quelli letti da Unreal non si eliminano');
  for (const id of ['RD_Gold_A35', 'RD_Prova']) assert.equal((await api('DELETE', B + '/' + id, null, AUTH)).status, 200);
  assert.ok((await api('GET', '/api/history?q=RD_Iron_B40', null, AUTH)).json.items.some(h => h.field === 'Shield'));
  assert.deepEqual((await api('POST', U + '/revert', null, AUTH)).json.items.find(x => x.id === e.id), r.json.originals[e.id]);
  // fonte aggiornata: valori nuovi, ma resta il campo cambiato nell'app
  const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(':memory:'), f = path.join(tmp, 'ne.json');
  const write = x => fs.writeFileSync(f, JSON.stringify({ enemies: [x] })), cur = () => JSON.parse(db.prepare('SELECT current_json AS j FROM new_enemies').get().j);
  const row = id => { const x = db.prepare('SELECT current_json AS j FROM new_enemies WHERE id = ?').get(id), o = x && JSON.parse(x.j); return o ? [o.Name, o.Shield] : null; };
  const src = r.json.originals[e.id]; write(src); migrate(db, f);
  db.prepare('UPDATE new_enemies SET current_json = ?').run(JSON.stringify({ ...src, Shield: 7000 }));
  write({ ...src, Shield: 4000, Integrity: 9000 }); migrate(db, f);
  assert.deepEqual([cur().Shield, cur().Integrity], [7000, 9000]);
  // rinomina alla fonte: stessa riga, modifiche conservate, fazione del nome
  write({ ...src, id: 'RD_Iron_C70', previous: ['Altro', e.id] }); migrate(db, f);
  assert.deepEqual([db.prepare('SELECT count(*) n FROM new_enemies').get().n, cur().id, cur().Shield, 'previous' in cur()], [1, 'RD_Iron_C70', 7000, false]);
  // riga della v0.2.17 senza Nome: il vecchio id diventa il nome visibile, le modifiche restano
  const { Name, ...v17 } = { ...src, id: 'BrotherPickaxe' };
  // nemico creato nell'app prima di un campo nuovo: prende il valore predefinito, il resto non cambia
  { const { TurnRate, ...old } = { ...src, id: 'RD_Jammer', Shield: 7000 }, j = JSON.stringify(old);
    db.prepare('INSERT INTO new_enemies VALUES (?, ?, ?, ?)').run('RD_Jammer', j, j, ''); migrate(db, f);
    const x = JSON.parse(db.prepare("SELECT current_json AS j FROM new_enemies WHERE id = 'RD_Jammer'").get().j);
    assert.deepEqual([x.TurnRate, x.Shield, check(x)], [60, 7000, '']); db.prepare("DELETE FROM new_enemies WHERE id = 'RD_Jammer'").run(); }
  // riga della v0.2.19 (RD_Iron_020)
  db.prepare('UPDATE new_enemies SET id = ?, current_json = ?, original_json = ?').run('RD_Iron_020', JSON.stringify({ ...src, id: 'RD_Iron_020', Shield: 7000 }), JSON.stringify({ ...src, id: 'RD_Iron_020' })); migrate(db);
  assert.deepEqual(row('RD_Iron_B40'), ['Ogun', 7000]); assert.equal(row('RD_Iron_020'), null);
  db.prepare('DELETE FROM new_enemies').run(); db.prepare('INSERT INTO new_enemies VALUES (?, ?, ?, ?)').run('x', '{}', '{}', '');
  db.prepare('UPDATE new_enemies SET id = ?, current_json = ?, original_json = ?').run('BrotherPickaxe', JSON.stringify({ ...v17, Shield: 7000 }), JSON.stringify(v17)); migrate(db);
  assert.deepEqual(row('RD_Iron_B40'), ['Ogun', 7000]); assert.equal(row('BrotherPickaxe'), null);
  // pawn creati nell'app con i vecchi numeri: classe dalla prima cifra, primo numero libero, valori conservati
  const add = (id, x) => { const o = JSON.stringify({ ...src, id, Shield: 5000 }); db.prepare('INSERT INTO new_enemies VALUES (?, ?, ?, ?)').run(id, JSON.stringify({ ...JSON.parse(o), ...x }), o, ''); };
  add('RD_Iron_015', { Shield: 1 }); add('RD_Iron_130', { Shield: 2 }); add('RD_GeneralEnemy_210', { Faction: 'FACTION_GENERALENEMY', Shield: 3 }); migrate(db); migrate(db);
  assert.deepEqual(['RD_Iron_A20', 'RD_Iron_B60', 'RD_Enemy_C70'].map(i => row(i)[1]), [1, 2, 3]); assert.equal(row('RD_Iron_015'), null);
  db.close();
});

test('T57 danno dei proiettili: lettura, controlli, effetti e nemici che li usano', async () => {
  const { readDamage } = require('../scripts/new_enemies.js'), { pdEffect, pdUsers } = require('../new_enemies.js');
  const f = path.join(tmp, 'pd.json'), write = damage => fs.writeFileSync(f, JSON.stringify({ source: 'prova', projectiles: [{ id: 'P', group: 'G', weapons: ['Laser'], damage }] }));
  assert.deepEqual(readDamage(path.join(tmp, 'manca.json')).projectiles, []);
  write({ SHIELD: 4, HULL: 0 }); assert.equal(readDamage(f).projectiles[0].damage.SHIELD, 4);
  for (const bad of [{ BOH: 1 }, { HULL: -1 }, { HULL: 'x' }]) { write(bad); assert.throws(() => readDamage(f), /non valido/); }
  assert.deepEqual([undefined, 1, 0, 4, 0.3].map(pdEffect), ['', '', 'immune', 'più danno', 'meno danno']);
  const en = [{ id: 'a', MainWeapon: 'Laser', RocketsPerLaunch: 0 }, { id: 'b', MainWeapon: 'GatlingIron', RocketsPerLaunch: 1, RocketWeapon: 'None' }, { id: 'c', MainWeapon: 'GatlingIron', RocketsPerLaunch: 1, RocketWeapon: 'RocketSlow' }];
  assert.deepEqual([pdUsers({ weapons: ['Laser'] }, en), pdUsers({ weapons: ['Rocket'] }, en), pdUsers({}, en)].map(x => x.map(e => e.id)), [['a'], ['b'], []]);
  const r = await api('GET', '/api/projectile-damage', null, AUTH);
  assert.equal(r.status, 200); assert.equal(r.json.projectiles.length, 27);
  assert.deepEqual(r.json.projectiles.find(p => p.id === 'Laser').damage, { SHIELD: 4, HULL: 0.3, ORGANIC: 1.5, GHOST: 0 });
  const { FIELDS } = require('../scripts/new_enemies.js');
  for (const w of FIELDS.find(f => f.key === 'MainWeapon' && f.kinds[0] === 'RD').options) assert.equal(r.json.projectiles.filter(p => p.weapons.includes(w)).length, 1, w);
  assert.equal((await api('PUT', '/api/projectile-damage', {}, AUTH)).status, 404, 'sola lettura');
  assert.deepEqual([r.json.bodies.length, r.json.bodies.find(b => b.id === 'Zanion').body], [15, 'ORGANIC']);
  fs.writeFileSync(f, JSON.stringify({ projectiles: [], bodies: [{ id: 'Zanion', body: 'SHIELD' }] })); assert.throws(() => readDamage(f), /tipo di corpo non valido per Zanion/);
});

test('T61 danno proiettili: velocità, durata, moduli e danno al secondo', async () => {
  const { readDamage } = require('../scripts/new_enemies.js'), { pdDps, pdMismatch } = require('../new_enemies.js');
  const f = path.join(tmp, 'pd2.json'), put = (...projectiles) => fs.writeFileSync(f, JSON.stringify({ projectiles: projectiles.map(p => ({ group: 'G', damage: {}, ...p })) }));
  put({ id: 'A' }); assert.deepEqual(readDamage(f).projectiles[0].modules, []);
  put({ id: 'A', lifetime: 0 }); assert.throws(() => readDamage(f), /lifetime non valido/);
  put({ id: 'A', modules: ['M'] }, { id: 'B', modules: ['M'] }); assert.throws(() => readDamage(f), /M è sia in A sia in B/);
  const d = (await api('GET', '/api/projectile-damage', null, AUTH)).json.projectiles, of = id => d.find(p => p.modules.includes(id));
  assert.ok(d.every(p => p.startSpeed > 0 && p.maxSpeed >= p.startSpeed && p.lifetime > 0));
  assert.deepEqual(['MOD10-Laser_S', 'MOD41-Gatling_S', 'MOD30b-StartingRocketLauncher', 'MOD50b-SonicMatterShooter_XS'].map(id => of(id).id), ['Laser', 'Gatling', 'Rocket', 'SonicMatter']);
  const sg = d.find(p => p.id === 'SonicMatterGhost');
  assert.deepEqual([sg.damage, sg.copyOf, sg.modules, of('MOD50-SonicMatterShooter_S').damage], [{ SHIELD: 0.5, HULL: 0.2, ORGANIC: 0.1, GHOST: 3 }, 'MOD50-SonicMatterShooter_S', [], { SHIELD: 1, HULL: 1, ORGANIC: 0.1, GHOST: 1 }], 'la copia non cambia la SHO-Gun');
  // stessi valori della pagina Weapons, letti in un altro momento
  for (const w of JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'new_weapons.json'), 'utf8')).items) { const p = d.find(x => x.weapons.includes(w.id)); assert.deepEqual([p.maxSpeed, p.lifetime], [w.MaxSpeed, w.Lifetime], w.id); }
  // ogni modulo della tabella ha un proiettile e, dove la colonna DPS è compilata, il calcolo dà lo stesso numero
  const mods = ['primary', 'secondary'].flatMap(k => JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'data_' + k + '.json'), 'utf8').replace(/^\uFEFF/, '')));
  for (const m of mods) { assert.ok(of(m.ID), m.ID); if (m.DPS > 1) assert.ok(Math.abs(pdDps(m) - m.DPS) < 0.01, m.ID); }
  const by = id => mods.find(m => m.ID === id);
  assert.equal(pdDps(by('MOD50b-SonicMatterShooter_XS')), 10500);
  assert.deepEqual([pdDps(by('MOD07-Gun_S_01')), pdDps(by('MOD12-RocketLauncher_M'))], [null, null], 'mai compilati');
  assert.deepEqual([pdMismatch(by('MOD11-Laser_L'), of('MOD11-Laser_L')), pdMismatch(by('MOD10-Laser_S'), of('MOD10-Laser_S'))], [true, false]);
});

test('T58 pagina Weapons e dettagli dei pawn: lettura, controlli e testi', async () => {
  const { readSheet } = require('../scripts/new_enemies.js'), { nsText } = require('../new_enemies.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hg-sheet-')), put = d => fs.writeFileSync(path.join(dir, 'x.json'), JSON.stringify(d));
  assert.deepEqual(readSheet('x', dir), { source: '', fields: [], items: [] }); // file non ancora esportato
  const fields = [{ key: 'Mesh', label: 'Mesh', group: 'Proiettile' }];
  put({ fields, items: [{ id: 'Laser', Mesh: '/Game/A/SM_B.SM_B' }] }); assert.equal(readSheet('x', dir).items.length, 1);
  put({ fields, items: [{ id: 'Laser' }, { id: 'Laser' }] }); assert.throws(() => readSheet('x', dir), /doppio/);
  put({ fields, items: [{ id: 'Laser', Altro: 1 }] }); assert.throws(() => readSheet('x', dir), /senza colonna Altro/);
  fs.rmSync(dir, { recursive: true, force: true });
  assert.deepEqual(['/Game/A/SM_B.SM_B', '/Game/A/BP_X', null, [], ['/Game/A/X', 2], true, 0].map(nsText), ['SM_B', 'X', '—', '—', 'X\n2', 'sì', '0']);
  // dati veri: una riga per arma che si può scegliere e una per pawn letto
  const r = (await api('GET', '/api/new-enemy-sheets', null, AUTH)).json, ne = (await api('GET', '/api/new-enemies', null, AUTH)).json;
  assert.deepEqual(r.weapons.items.map(x => x.id).sort(), [...ne.fields.find(f => f.key === 'MainWeapon').options].sort());
  assert.deepEqual(r.pawns.items.map(x => x.id).sort(), [...ne.seeded].sort());
  const { neLabel } = require('../new_enemies.js'), two = [{ id: 'A', Name: 'Drone' }, { id: 'B', Name: 'Drone' }, { id: 'C', Name: 'Ogun' }];
  assert.deepEqual(two.map(e => neLabel(e, two)), ['Drone (A)', 'Drone (B)', 'Ogun']);
});

test('T59 stili di combattimento: valori, controlli, cronologia, ripristino, nuova migrazione', async () => {
  const { migrateStyles } = require('../scripts/new_enemies.js'), { csPair } = require('../new_enemies.js'), B = '/api/combat-styles';
  let r = await api('GET', B, null, AUTH);
  assert.deepEqual([r.status, Object.keys(r.json.items), r.json.styleParams.length, r.json.commonParams.length], [200, ['Aggressive', 'HitAndRun', 'Ranged', 'Common'], 8, 24]);
  assert.ok([...r.json.styleParams, ...r.json.commonParams].every(p => p.label && p.help), 'ogni parametro ha una spiegazione');
  assert.deepEqual(Object.keys(r.json.items).filter(k => k !== 'Common').sort(), [...(await api('GET', '/api/new-enemies', null, AUTH)).json.fields.find(f => f.key === 'CombatStyle').options].sort());
  const put = (id, fields) => api('PUT', B + '/' + id, { fields }, AUTH);
  for (const bad of [{ PassDistance: 8000 }, { AttackTime: 5 }, { AttackTime: [5] }, { AttackTime: [9, 3] }, { AttackTime: [-1, 3] }, { SquadSize: 1.5 }, { HitsToEvade: 0 }, { FireRange: 1 }, {}]) assert.equal((await put('Aggressive', bad)).status, 400, JSON.stringify(bad));
  assert.equal((await put('Common', { MinSpeedFraction: 1.1 })).status, 400);
  assert.equal((await put('Boh', { AttackDistance: 1 })).status, 404);
  r = await put('HitAndRun', { AttackTime: [6, 9.5], SquadSize: 3 });
  assert.deepEqual([r.json.items.HitAndRun.AttackTime, r.json.originals.HitAndRun.AttackTime], [[6, 9.5], [7, 12]]);
  assert.ok((await api('GET', '/api/history?q=HitAndRun', null, AUTH)).json.items.some(h => h.field === 'AttackTime' && h.new === '[6,9.5]'));
  assert.equal((await put('Common', { FireRange: 15000 })).json.items.Common.FireRange, 15000);
  assert.deepEqual((await api('POST', B + '/HitAndRun/revert', null, AUTH)).json.items.HitAndRun, r.json.originals.HitAndRun);
  r = await api('POST', B + '/reset-all', null, AUTH); assert.deepEqual(r.json.items, r.json.originals);
  assert.deepEqual(['10 - 15', '0,8 1.2', '3–4', '7', 'a - 2', '1 - 2 - 3'].map(csPair), [[10, 15], [0.8, 1.2], [3, 4], null, null, null]);
  // fonte aggiornata: valori nuovi, ma restano quelli cambiati nell'app
  const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(':memory:'), f = path.join(tmp, 'cs.json'), src = require('../data/combat_styles.json');
  migrateStyles(db); const row = src.rows[0], cur = () => JSON.parse(db.prepare("SELECT current_json AS j FROM combat_styles WHERE id = 'Aggressive'").get().j);
  db.prepare("UPDATE combat_styles SET current_json = ? WHERE id = 'Aggressive'").run(JSON.stringify({ ...row, AttackTime: [1, 2] }));
  fs.writeFileSync(f, JSON.stringify({ ...src, rows: [{ ...row, SquadSize: 6 }, ...src.rows.slice(1)] })); migrateStyles(db, f);
  assert.deepEqual([cur().AttackTime, cur().SquadSize], [[1, 2], 6]);
  db.close();
});

test('T60 importazione dei dati di Unreal: pawn nuovi, nomi conservati, messi da parte', () => {
  const { enemyRows, pawnsSheet } = require('../scripts/import_new_enemies.js'), { check } = require('../scripts/new_enemies.js');
  const stats = { integrity: 100, shield: 0, shield_recharge_delay: 1, shield_recharge_rate: 0.1, main_weapon: 'Laser', min_damage: 1, max_damage: 2, shots_per_second: 1, accuracy: 0.5, rockets_per_launch: 1, rocket_damage: 5, rocket_interval: 3, max_speed: 100, turn_rate: 10 };
  const pawn = (id, x) => ({ id, setAside: false, markerName: 'Gioco', faction: 'FACTION_IRON', deathEvent: 'DE_EN-Vecchio', stats, rocketWeapon: 'Rocket', trail: { key: 'Ribbon' }, sound: { key: 'Rumble', volume: 1, distanceMetres: 200 }, loot: { rule: '/Game/X/DA_CR_EN-Tier0_Loot' }, ...x });
  const src = { pawns: [pawn('RD_Iron_A10'), pawn('RD_Iron_A20', { alwaysHostileToPlayer: true }), pawn('RD_Iron_A30', { setAside: true })] }, styles = { RD_Iron_A10: 'Aggressive', RD_Iron_A20: 'Ranged' }, warn = [];
  const rows = enemyRows(src, styles, [{ id: 'RD_Iron_A10', Name: 'Mio', previous: ['x'] }, { id: 'RD_Altro' }], new Set(['EN-Vecchio']), m => warn.push(m));
  assert.deepEqual(rows.map(x => x.id), ['RD_Altro', 'RD_Iron_A10', 'RD_Iron_A20']);
  assert.deepEqual([rows[1].Name, rows[1].previous, rows[1].replaces, rows[1].RocketWeapon, rows[1].LootRule, warn.length], ['Mio', ['x'], 'EN-Vecchio', 'None', 'DA_CR_EN-Tier0_Loot', 3]);
  assert.deepEqual([rows[2].Name, rows[2].bAlwaysHostileToPlayer, rows[2].CombatStyle, check(rows[2])], ['Gioco', true, 'Ranged', '']);
  assert.deepEqual([rows[1].AttackFrequency, rows[1].SpawnDistance, rows[1].bRepeatPasses], [1, [0, 0], false], 'campi nuovi assenti: predefiniti');
  const later = enemyRows({ pawns: [pawn('RD_Iron_A10', { stats: { ...stats, attack_frequency: 1.6, repeat_passes: true } })] }, styles, [{ id: 'RD_Iron_A10', RetreatScale: 0.7 }], new Set())[0];
  assert.deepEqual([later.AttackFrequency, later.bRepeatPasses, later.RetreatScale], [1.6, true, 0.7]);
  assert.throws(() => enemyRows(src, {}, [], new Set()), /manca lo stile/);
  assert.deepEqual(pawnsSheet(src).items.map(x => x.id), ['RD_Iron_A10', 'RD_Iron_A20']);
});

test('T62 Abilities: campi raggruppati, danni al secondo di un attacco, aree di difficoltà, ripristino dei soli attacchi', async () => {
  const { neAttackDps, neArea } = require('../new_enemies.js'), U = '/api/new-enemies/CR_Murena_A10';
  const r = (await api('GET', '/api/new-enemies', null, AUTH)).json, groups = r.attackFields.map(f => f.group);
  assert.ok(groups.every(Boolean) && groups.every((g, i) => groups.indexOf(g) === i || groups[i - 1] === g), 'campi dello stesso gruppo vicini');
  assert.deepEqual([{ Type: 'CHARGE', Damage: 6500, Interval: 6.5 }, { Type: 'BEAM', Damage: 200, Interval: 12.5, Duration: 5 }].map(neAttackDps), [1000, 400]);
  assert.deepEqual([0, 999, 1000, 2499, 2500, 6000].map(neArea), ['Bassa', 'Bassa', 'Media', 'Media', 'Alta', 'Estrema']);
  // il tasto di Abilities rimanda gli attacchi originali e lascia gli altri campi modificati
  const get = x => x.json.items.find(e => e.id === 'CR_Murena_A10'), o = r.originals.CR_Murena_A10.SpecialAttacks;
  await api('PUT', U, { fields: { Integrity: 3000, SpecialAttacks: [{ ...o[0], Damage: 1 }, ...o.slice(1)] } }, AUTH);
  const e = get(await api('PUT', U, { fields: { SpecialAttacks: o } }, AUTH));
  assert.deepEqual([e.Integrity, e.SpecialAttacks], [3000, o]);
  await api('POST', U + '/revert', null, AUTH);
});

test('T63 Fazioni: valori, controlli, ripristino, cronologia, gruppi e ID in accordo', async () => {
  const B = '/api/factions', { migrateFactions } = require('../scripts/new_enemies.js'), { neNumberOk } = require('../new_enemies.js');
  let r = await api('GET', B, null, AUTH); const by = id => r.json.items.find(x => x.id === id);
  assert.deepEqual(['Batiki', 'Enemy', 'Gold', 'Iron', 'Empire'].map(id => by(id).hostile), ['always', 'always', 'rival', 'rival', 'never']);
  assert.deepEqual([by('EWas'), by('EmpireTutorial'), by('Batiki').unreal], [undefined, undefined, 'FACTION_PIRATES']);
  assert.deepEqual(Object.keys((await api('GET', '/api/new-enemies', null, AUTH)).json.factions).sort(), [...r.json.items.map(x => x.id), 'EWas', 'EmpireTutorial'].sort(), 'ogni nome usabile negli ID è una fazione o un gruppo di Enemy');
  assert.equal(new Set(r.json.items.map(x => x.unreal)).size, r.json.items.length, 'un valore di Unreal per fazione');
  const put = fields => api('PUT', B + '/Iron', { fields }, AUTH);
  for (const bad of [{ Name: '' }, { Color: 'red' }, { Color: '#12345' }, { Icon: 'x' }, { Icon: 'data:image/svg+xml;base64,AA' }, { Icon: 'data:image/png;base64,AA)' }, { IconTint: 1 }, { hostile: 'never' }, {}]) assert.equal((await put(bad)).status, 400, JSON.stringify(bad));
  assert.equal((await api('PUT', B + '/Boh', { fields: { Color: '#000000' } }, AUTH)).status, 404);
  r = await put({ Color: '#112233', Icon: '' }); assert.deepEqual([by('Iron').Color, by('Iron').Icon], ['#112233', '']);
  const h = (await api('GET', '/api/history?q=Iron', null, AUTH)).json.items.filter(x => x.area === 'DATABASE › fazioni');
  assert.ok(h.some(x => x.field === 'Color' && x.new === '#112233') && h.some(x => x.field === 'Icon' && x.old === '(immagine)'));
  r = await api('POST', B + '/Iron/revert', null, AUTH); assert.deepEqual(by('Iron'), r.json.originals.Iron);
  assert.deepEqual(['A01', 'A39', 'A40', 'B40', 'B70', 'C99', 'D10', 'A1'].map(neNumberOk), [true, true, false, true, false, true, false, false]);
  // fonte aggiornata: resta il colore scelto nell'app
  const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(':memory:'), f = path.join(tmp, 'fa.json'), src = require('../data/factions.json'), one = src.rows.find(x => x.id === 'Gold');
  migrateFactions(db); db.prepare("UPDATE factions SET current_json = ? WHERE id = 'Gold'").run(JSON.stringify({ ...one, Color: '#010203' }));
  fs.writeFileSync(f, JSON.stringify({ rows: [{ ...one, Name: 'Oro' }] })); migrateFactions(db, f);
  const g = JSON.parse(db.prepare("SELECT current_json AS j FROM factions WHERE id = 'Gold'").get().j); assert.deepEqual([g.Name, g.Color], ['Oro', '#010203']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM factions').get().n, 1, 'le fazioni tolte dalla fonte spariscono'); db.close();
});

test('T64 Bottino: regole lette, una per ogni regola usata, nomi degli oggetti, importazione', async () => {
  const { nlRule, nlSum } = require('../new_enemies.js'), { lootFile } = require('../scripts/import_new_enemies.js');
  const { rules } = (await api('GET', '/api/new-enemy-sheets', null, AUTH)).json.loot, items = (await api('GET', '/api/new-enemies', null, AUTH)).json.items, by = id => nlRule(items.find(e => e.id === id), rules);
  assert.deepEqual(items.map(e => nlRule(e, rules)).filter(r => r && !r.drops.length), [], 'ogni regola usata ha il contenuto');
  assert.equal(by('RD_Gold_A10'), null);
  assert.deepEqual([by('RD_Gold_A20').chance, by('RD_Gold_A20').drops[0]], [0.5, { item: 'COL-Copper', name: 'Copper', chance: 0.5, min: 3, max: 3 }]);
  assert.deepEqual([by('RD_Batiki_B40'), by('RD_EWas_A10')].map(r => Math.round(nlSum(r) * 100)), [80, 100]);
  const d = lootFile({ pawns: [{ loot: { rule: '/Game/DA_CR_X', dropChance: 1, drops: [{ loot: '/Game/BP_ACS_Loot_COL-Gold', chance: 1, amount: [4, 2] }] } }, { loot: { rule: '/Game/DA_CR_X', drops: [] } }, { loot: { rule: null } }, {}] }, { 'COL-Gold': 'Oro' });
  assert.deepEqual(d.rules, [{ id: 'DA_CR_X', chance: 1, drops: [{ item: 'COL-Gold', name: 'Oro', chance: 1, min: 2, max: 4 }] }]);
});

test('T68 Difficoltà: parametri validi, stessi moltiplicatori di Pawns, valori mostrati', async () => {
  const { NE_LEVELS, dfShow, dfApplyLevels } = require('../new_enemies.js'), r = await api('GET', '/api/game-difficulty', null, AUTH), P = r.json.parameters, by = (g, k) => P.find(p => p.group === g && p.key === k);
  assert.equal(r.status, 200); assert.equal(P.length, 19);
  const before = JSON.stringify(NE_LEVELS); assert.equal(before, JSON.stringify([['Facile', 0.5, 0.25], ['Normale', 1, 1], ['Difficile', 3, 2]]));
  dfApplyLevels(r.json); assert.equal(JSON.stringify(NE_LEVELS), before, 'i valori di riserva sono quelli del gioco');
  assert.deepEqual([by('Player', 'IncomingDamageShieldMultiplier').easy, by('Player', 'IncomingDamageShieldMultiplier').hard], [0.3, 4]);
  assert.deepEqual(['easy', 'normal', 'hard'].map(k => dfShow(by('Enemies', 'WeaponDeviationAmplitudeOverride'), k)), ['65%', 'valore proprio', '85%']);
  assert.equal(dfShow(by('Player', 'StressDriveSpeedMultiplier'), 'easy'), '×2,5');
  assert.deepEqual(P.filter(p => p.status === 'no').map(p => p.group), ['Enemies', 'Enemies', 'Turrets', 'Turrets', 'Turrets']);
  // modifica, limiti, cronologia, ripristino
  const id = 'Player.IncomingDamageShieldMultiplier', put = (fields, x = id) => api('PUT', '/api/game-difficulty/' + x, { fields }, AUTH), one = q => q.json.parameters.find(p => p.id === id);
  assert.deepEqual([one(r).unreal, one(r).type, one(r).min, one(r).max], [{ easy: id + '.Easy', hard: id + '.Hard' }, 'float', 0, 10]);
  for (const bad of [{ hard: 11 }, { hard: -1 }, { hard: '4' }, { hard: null }, { normal: 2 }, {}]) assert.equal((await put(bad)).status, 400, JSON.stringify(bad));
  assert.equal((await put({ hard: 1.1 }, 'Turrets.WeaponDeviationAmplitudeOverride')).status, 400);
  assert.equal((await put({ hard: 1 }, 'Player.Boh')).status, 404);
  let e = await put({ hard: 3.5 }); assert.deepEqual([one(e).easy, one(e).normal, one(e).hard, one(e).original.hard], [0.3, 1, 3.5, 4]);
  assert.ok((await api('GET', '/api/history?q=IncomingDamageShield', null, AUTH)).json.items.some(x => x.area === 'DATABASE › difficoltà' && x.field === 'hard'));
  e = await api('POST', '/api/game-difficulty/' + id + '/revert', null, AUTH); assert.equal(one(e).hard, 4);
  await put({ easy: 0.2 }); e = await api('POST', '/api/game-difficulty/reset-all', null, AUTH); assert.equal(one(e).easy, 0.3);
  // fonte aggiornata: resta la modifica fatta nell'app
  const { DatabaseSync } = require('node:sqlite'), { migrateDifficulty } = require('../scripts/new_enemies.js'), db = new DatabaseSync(':memory:'), f = path.join(tmp, 'df.json'), src = JSON.parse(JSON.stringify(require('../data/difficulty.json')));
  migrateDifficulty(db); db.prepare('UPDATE game_difficulty SET current_json = ? WHERE id = ?').run(JSON.stringify({ id, easy: 0.3, hard: 5 }), id);
  Object.assign(src.parameters.find(p => p.group + '.' + p.key === id), { easy: 0.4, hard: 4.5 }); fs.writeFileSync(f, JSON.stringify(src)); migrateDifficulty(db, f);
  const g = JSON.parse(db.prepare('SELECT current_json AS j FROM game_difficulty WHERE id = ?').get(id).j); assert.deepEqual([g.easy, g.hard], [0.4, 5]); db.close();
});

test('T65 pawn e Unreal: confronto a tre, invio, lettura, permesso limitato a questi script', async () => {
  const NEW = require('../scripts/new_enemies.js'), { equal, fromUnreal } = require('../scripts/unreal_enemies.js'), agent = require('../scripts/unreal_agent');
  if (!mcp || !mcp.listening) await startMockMcp();
  assert.ok(equal(0.1, 0.10000000149) && equal([1, null], [1, 5]) && !equal(5500, 5501) && !equal([1], [1, 2]));
  assert.equal(fromUnreal({ options: ['Aggressive', 'HitAndRun'] }, 'HIT_AND_RUN'), 'HitAndRun');
  assert.equal(fromUnreal({ options: ['HULL', 'GHOST'] }, 'ENT_DBT_HULL'), 'HULL');
  // l'agente accetta senza HG_UE_ALLOW_WRITE solo le scritture di questi due script
  const scripts = agent.loadScripts(), job = (f, call) => agent.validateJob(scripts.find(s => s.file === f).text + '\n\n' + call + '\n', { scripts });
  for (const f of ['enemies_sync.py', 'outpost_sync.py', 'difficulty_sync.py']) assert.deepEqual([job(f, 'run("YQ==", apply=True)').write, job(f, 'run("YQ==", apply=True)').scoped], [true, true]);
  for (const [f, c] of [['entities_push.py', 'run("YQ==", apply=True)'], ['delete_assets.py', 'delete("YQ==")'], ['producer_apply.py', 'run("YQ==", apply=True)']]) assert.deepEqual([job(f, c).write, job(f, c).scoped], [true, false], f);
  // finto Editor: parte dai valori dell'app
  const B = '/api/new-enemies', all = (await api('GET', B, null, AUTH)).json, st = (await api('GET', '/api/combat-styles', null, AUTH)).json;
  assert.deepEqual(['VanishEnabled', 'VanishInterval', 'VanishDuration', 'VanishOpacity'].map(k => all.items.find(e => e.id === 'GH_Mask_A10')[k]), [true, 8, 1.5, 0]);
  assert.equal((await api('PUT', B + '/GH_Mask_A10', { fields: { VanishInterval: 0 } }, AUTH)).status, 400, 'minimo 0,1');
  const ue = { pawns: Object.fromEntries(all.items.map(e => [e.id, JSON.parse(JSON.stringify(e))])), styles: JSON.parse(JSON.stringify(st.items)) }; let play = false;
  mcpSync = (p, apply) => {
    if (apply && play) return { error: 'play' };
    const o = { error: '', pawns: {}, styles: {}, extra: ['RD_Solo_A10'], missing: [], written: [], skipped: [], unsaved: [], not_dirty: [] };
    for (const k of ['pawns', 'styles']) for (const it of p[k]) {
      const cur = ue[k][it.id]; o[k][it.id] = cur ? Object.fromEntries((it.fields || []).map(f => [f, cur[f]])) : null;
      for (const f in it.set || {}) { if (!equal(cur[f], it.was[f])) o.skipped.push({ id: it.id, key: f, reason: 'cambiato' }); else { cur[f] = it.set[f]; o.written.push({ id: it.id, key: f, value: cur[f] }); } }
    }
    return o;
  };
  try {
    const prev = async () => (await api('POST', B + '/unreal/preview', {}, AUTH)).json, apply = b => api('POST', B + '/unreal/apply', b, AUTH);
    let d = await prev();
    assert.deepEqual([d.diffs, d.absent, d.extra], [[], [], ['RD_Solo_A10']]); assert.ok(d.compared > 500);
    const A = 'RD_Iron_B40', C = all.items.find(e => (e.SpecialAttacks || []).length).id;
    // modifica nell'app -> da inviare; in Unreal -> da prendere; in entrambi -> scelta
    await api('PUT', B + '/' + A, { fields: { Integrity: 6000, MaxSpeed: 1900 } }, AUTH);
    await api('PUT', '/api/combat-styles/Common', { fields: { FireRange: 15000 } }, AUTH);
    ue.pawns[A].Shield = 4321; ue.pawns[A].MaxSpeed = 1700; ue.pawns[C].SpecialAttacks[0].Damage = 77;
    d = await prev(); const side = Object.fromEntries(d.diffs.map(x => [x.id + '.' + x.key, x.side]));
    assert.deepEqual(side, { [A + '.Integrity']: 'app', [A + '.Shield']: 'unreal', [A + '.MaxSpeed']: 'both', [C + '.SpecialAttacks']: 'unreal', 'Common.FireRange': 'app' });
    const pick = k => d.diffs.filter(x => k.includes(x.key)).map(({ kind, id, key, was }) => ({ kind, id, key, was }));
    play = true; let r = await apply({ send: pick(['Integrity']) }); assert.deepEqual([r.status, r.json.code], [409, 'play']); play = false;
    r = await apply({ send: pick(['Integrity', 'MaxSpeed', 'FireRange']), take: pick(['Shield', 'SpecialAttacks']) });
    assert.deepEqual([r.status, r.json.written.length, r.json.taken.length, r.json.skipped], [200, 3, 2, []]);
    assert.deepEqual([ue.pawns[A].Integrity, ue.pawns[A].MaxSpeed, ue.styles.Common.FireRange], [6000, 1900, 15000]);
    const now = (await api('GET', B, null, AUTH)).json.items; assert.equal(now.find(e => e.id === A).Shield, 4321); assert.equal(now.find(e => e.id === C).SpecialAttacks[0].Damage, 77);
    assert.deepEqual((await prev()).diffs, []);
    // dopo un invio la base è il valore inviato: una modifica successiva in Unreal si riconosce
    ue.pawns[A].Integrity = 7000; d = await prev(); assert.deepEqual(d.diffs.map(x => [x.key, x.side]), [['Integrity', 'unreal']]);
    // valore cambiato in Unreal dopo il confronto: non si sovrascrive
    ue.pawns[A].Integrity = 7500; r = await apply({ send: pick(['Integrity']) }); assert.deepEqual([r.json.written.length, r.json.skipped.length, ue.pawns[A].Integrity], [0, 1, 7500]);
    // valori non ammessi e richieste sbagliate
    ue.pawns[A].Integrity = -5; d = await prev(); r = await apply({ take: pick(['Integrity']) }); assert.equal(r.json.skipped.length, 1);
    for (const bad of [{ send: [{ kind: 'x', id: A, key: 'Integrity', was: 1 }] }, { send: [{ kind: 'pawn', id: 'Boh', key: 'Integrity', was: 1 }] }, { take: [{ kind: 'pawn', id: A, key: 'Name', was: 'x' }] }]) assert.equal((await apply(bad)).status, 400);
    delete ue.pawns[A]; assert.deepEqual((await prev()).absent, [A]);
    assert.ok((await api('GET', '/api/history?q=' + A, null, AUTH)).json.items.some(h => h.field === 'Shield' && h.new === '4321'), 'il valore preso da Unreal è in Cronologia');
  } finally { mcpSync = null; await api('POST', B + '/reset-all', null, AUTH); await api('POST', '/api/combat-styles/reset-all', null, AUTH); }
});

test('T66 Outpost Conquest e Unreal: catena incompleta, livello non aperto, confronto e invio', async () => {
  const U = '/api/outpost-conquest/Conquest_Actor_Iron_Outpost_B', go = apply => api('POST', U + '/unreal', { apply }, AUTH);
  if (!mcp || !mcp.listening) await startMockMcp();
  assert.equal((await go(false)).status, 409, 'catena vuota: non si invia');
  const obj = (await api('GET', '/api/identities', null, AUTH)).json.items.find(r => r.UtilizzoInEditor === 'utilizzato' && r.Type === 'INTERACTABLE').id;
  await api('PUT', '/api/identities/' + encodeURIComponent(obj), { fields: { RuoloOutpost: 'Interactable' } }, AUTH);
  await api('PUT', U, { fields: { steps: [{ randomPool: false, candidates: [{ type: 'InteractWithObjects', targets: [{ identity: obj }] }] }] } }, AUTH);
  let saved = null, error = 'level'; const seen = [];
  mcpSync = (p, apply) => { seen.push([p.outpostActor, apply]); const app = [{ random: false, events: p.steps[0].candidates }]; if (apply && !error) saved = app; return { error, level: 'L_Prova', problems: [], app, unreal: saved, assigned: false, written: apply && !error, unsaved: apply }; };
  try {
    let r = await go(false); assert.deepEqual([r.status, r.json.code], [409, 'level']); assert.match(r.json.error, /L_Prova/);
    error = ''; r = await go(false); assert.deepEqual([r.json.state, r.json.written], ['assente', false]);
    r = await go(true); assert.deepEqual([r.json.state, r.json.written, r.json.assigned], ['uguale', true, false]);
    assert.deepEqual(seen.at(-1), ['Conquest_Actor_Iron_Outpost_B', true]);
  } finally { mcpSync = null; await api('POST', U + '/revert', null, AUTH); await api('POST', '/api/identities/reset-all', null, AUTH); }
});

test('T67 porta dell\'Editor: se la prima non risponde si passa alla seconda, anche a sessione aperta', async () => {
  const http = require('node:http'), code = `process.env.HG_UE_MCP_PORTS = '18947,18948'; delete process.env.HG_UE_MCP_URL;
    const b = require(${JSON.stringify(path.join(ROOT, 'scripts', 'unreal_bridge.js'))});
    (async () => { const out = []; for (let i = 0; i < 2; i++) { out.push(b.MCP_URL()); out.push((await b.ping({ direct: true })).url); process.send(out); await new Promise(r => process.once('message', r)); } process.exit(0); })().catch(e => { process.send({ error: e.message }); process.exit(1); });`;
  const open = port => new Promise(ok => { const s = http.createServer((q, r) => { let t = ''; q.on('data', c => t += c); q.on('end', () => { const m = JSON.parse(t); r.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 's' + port });
    r.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: m.method === 'tools/call' ? { content: [{ type: 'text', text: JSON.stringify({ success: true, output: '{"engine":"x"}' }) }] } : {} })); }); }); s.listen(port, '127.0.0.1', () => ok(s)); });
  let srv = await open(18948);
  const p = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] }), msg = () => new Promise(r => p.once('message', r));
  try {
    assert.deepEqual(await msg(), ['http://127.0.0.1:18947/mcp', 'http://127.0.0.1:18948/mcp']);
    srv.closeAllConnections(); await new Promise(r => srv.close(r)); srv = await open(18947);
    const next = msg(); p.send('avanti'); assert.equal((await next)[3], 'http://127.0.0.1:18947/mcp', 'Editor riaperto sull\'altra porta');
  } finally { p.kill(); srv.closeAllConnections(); srv.close(); }
});

test('T69 Difficoltà e Unreal: confronto, invio, lettura, limiti, Play in corso', async () => {
  if (!mcp || !mcp.listening) await startMockMcp();
  const G = '/api/game-difficulty', P = (await api('GET', G, null, AUTH)).json.parameters, ue = Object.fromEntries(P.flatMap(p => [[p.unreal.easy, p.easy], [p.unreal.hard, p.hard]])); let play = false, state = '';
  mcpSync = (p, apply) => {
    if (state || apply && play) return { error: state || 'play' };
    const o = { error: '', values: {}, missing: [], written: [], skipped: [], unsaved: [], not_dirty: [] };
    for (const v of p.values) { assert.equal(v.path, v.id); if (!(v.path in ue)) o.missing.push(v.id); else if (!apply) o.values[v.id] = ue[v.path]; else if (ue[v.path] !== v.was) o.skipped.push({ id: v.id, reason: 'cambiato' }); else { ue[v.path] = v.set; o.written.push({ id: v.id, value: v.set }); } }
    return o;
  };
  try {
    const prev = async () => (await api('POST', G + '/unreal/preview', {}, AUTH)).json, apply = b => api('POST', G + '/unreal/apply', b, AUTH), one = async id => (await api('GET', G, null, AUTH)).json.parameters.find(p => p.id === id);
    let d = await prev(); assert.deepEqual([d.diffs, d.compared, d.missing], [[], 38, []]);
    const A = 'Enemies.ShieldMultiplier', B = 'Player.HeatGeneratedMultiplier', C = 'Turrets.DamageMultiplier';
    await api('PUT', G + '/' + A, { fields: { easy: 0.4, hard: 2.5 } }, AUTH); ue[A + '.Hard'] = 3; ue[B + '.Easy'] = 0.6; await api('PUT', G + '/' + C, { fields: { hard: 1.5 } }, AUTH);
    d = await prev(); assert.deepEqual(Object.fromEntries(d.diffs.map(x => [x.id + '.' + x.key, x.side])), { [A + '.easy']: 'app', [A + '.hard']: 'both', [B + '.easy']: 'unreal', [C + '.hard']: 'app' });
    assert.equal(d.diffs.find(x => x.id === C).status, 'no');
    const pick = (id, key) => d.diffs.filter(x => x.id === id && x.key === key).map(({ kind, id, key, was }) => ({ kind, id, key, was }));
    play = true; let r = await apply({ send: pick(A, 'easy') }); assert.deepEqual([r.status, r.json.code, ue[A + '.Easy']], [409, 'play', 0.25]); play = false;
    r = await apply({ send: [...pick(A, 'easy'), ...pick(A, 'hard')], take: pick(B, 'easy') }); assert.deepEqual([r.json.written.length, r.json.taken.length, r.json.skipped], [2, 1, []]);
    assert.deepEqual([ue[A + '.Easy'], ue[A + '.Hard'], (await one(B)).easy, ue[C + '.Hard']], [0.4, 2.5, 0.6, 1], 'inviato solo quanto scelto');
    d = await prev(); assert.deepEqual(d.diffs.map(x => x.id), [C]);
    ue[C + '.Hard'] = 1.2; r = await apply({ send: pick(C, 'hard') }); assert.deepEqual([r.json.written.length, r.json.skipped[0].id, ue[C + '.Hard']], [0, C, 1.2]);
    ue[C + '.Hard'] = 50; d = await prev(); r = await apply({ take: pick(C, 'hard') }); assert.deepEqual([r.json.taken.length, r.json.skipped.length, (await one(C)).hard], [0, 1, 1.5], 'fuori dai limiti');
    for (const bad of [{ send: [{ id: 'Boh.X', key: 'easy', was: 1 }] }, { send: [{ id: A, key: 'normal', was: 1 }] }, { take: [{ id: A, key: 'easy', was: 'x' }] }]) assert.equal((await apply(bad)).status, 400);
    delete ue[C + '.Easy']; assert.deepEqual((await prev()).missing, [C + '.Easy']);
    state = 'asset'; assert.equal((await api('POST', G + '/unreal/preview', {}, AUTH)).status, 404);
  } finally { mcpSync = null; await api('POST', G + '/reset-all', null, AUTH); }
});

test('T70 Entities, Modules, Cargo/Loot e Items con Unreal: confronto per sezione, invio, lettura, limiti', async () => {
  if (!mcp || !mcp.listening) await startMockMcp();
  // copia completa dei dati: il database degli altri test parte con Modules, Cargo e Items vuoti
  const full = path.join(tmp, 'full.db'); fs.copyFileSync(path.join(ROOT, 'data', 'hellgalaxy.db'), full); await stopServer(); await startServer({ HG_DB_PATH: full });
  const { AREAS, toUnreal } = require('../scripts/unreal_data'), ue = {}; let play = false;
  // Unreal finto con gli stessi valori dell'app (celle vuote = valore neutro)
  const load = async () => ({ entities: (await api('GET', '/api/entities', null, AUTH)).json.items, modules: (await api('GET', '/api/modules-sheet', null, AUTH)).json.items, cargo: (await api('GET', '/api/tabs/cargo', null, AUTH)).json.items, items: (await api('GET', '/api/tabs/items', null, AUTH)).json.items });
  const app = await load();
  for (const [area, rows] of Object.entries(app)) { assert.ok(rows.length, area); for (const r of rows) for (const x of AREAS[area].fields(r)) { const v = toUnreal(x, r[x.key]);  (ue[x.asset + r['(ID)']] = ue[x.asset + r['(ID)']] || {})[x.prop] = v === undefined ? (x.type === 'number' ? 0 : x.type === 'bool' ? false : x.type === 'text' ? '' : null) : x.type === 'enum' ? v.toUpperCase() : v; } }
  mcpSync = (p, apply) => {
    if (apply && play) return { error: 'play' };
    const o = { error: '', rows: {}, absent: [], duplicates: [], extra: { EDA_: ['EDA_SoloUnreal'] }, missing: [], written: [], skipped: [], unsaved: [], not_dirty: [] };
    for (const r of p.rows) {
      if (!ue[r.asset]) { o.absent.push(r.asset); continue; }
      o.rows[r.asset] = Object.fromEntries(r.props.map(k => [k, ue[r.asset][k]]));
      for (const [k, v] of Object.entries(r.set || {})) if (JSON.stringify(ue[r.asset][k]) !== JSON.stringify(r.was[k])) o.skipped.push({ asset: r.asset, prop: k, reason: 'cambiato' }); else { ue[r.asset][k] = v; o.written.push({ asset: r.asset, prop: k, value: v }); }
    }
    return o;
  };
  const prev = async areas => (await api('POST', '/api/unreal-data/preview', { areas }, AUTH)).json, apply = b => api('POST', '/api/unreal-data/apply', b, AUTH);
  const E = app.entities.find(e => e.Label && !e.Label.includes('[C]') && e.BasePrice)['(ID)'], C = app.cargo.find(c => c.StackValue)['(ID)'], M = app.modules.find(m => Number(m.HullIntegrity) > 0)['(ID)'];
  const ent = async () => (await load()).entities.find(e => e['(ID)'] === E);
  try {
    const FOUR = ['entities', 'modules', 'cargo', 'items'], prev4 = () => prev(FOUR); let d = await prev4();
    assert.deepEqual(d.diffs.filter(x => x.side === 'app' || x.side === 'both').filter(x => x.kind !== 'entities'), []);
    assert.deepEqual([d.parts.map(p => p.area), d.absent, d.invalid], [['entities', 'modules', 'cargo', 'items'], [], []]); assert.ok(d.compared > 2500, String(d.compared));
    const start = d.diffs.length; assert.equal(start, 0, JSON.stringify(d.diffs.slice(0, 3)));
    await api('PUT', '/api/entities/' + encodeURIComponent(E), { fields: { BasePrice: '4321' } }, AUTH);
    ue['EDA_' + E].label = 'Nome da Unreal'; ue['SMDA_' + M].hull_integrity = 77; ue['LDA_' + C].attractable = !ue['LDA_' + C].attractable; ue['EDA_' + E].icon = { other: 'MaterialInstance X' };
    d = await prev4(); const side = Object.fromEntries(d.diffs.map(x => [x.id + '.' + x.key, x.side]));
    assert.deepEqual(side, { [E + '.BasePrice']: 'app', [E + '.Label']: 'unreal', [M + '.HullIntegrity']: 'unreal', [C + '.Attractable']: 'unreal' }, 'il materiale al posto dell\'icona non è una differenza');
    assert.equal((await prev(['cargo'])).parts.length, 1);
    const pick = key => d.diffs.filter(x => x.key === key).map(({ kind, id, key, was }) => ({ kind, id, key, was }));
    play = true; let r = await apply({ send: pick('BasePrice') }); assert.deepEqual([r.status, r.json.code], [409, 'play']); play = false;
    r = await apply({ send: pick('BasePrice'), take: [...pick('Label'), ...pick('HullIntegrity'), ...pick('Attractable')] });
    assert.deepEqual([r.json.written.length, r.json.taken.length, r.json.skipped, ue['EDA_' + E].base_price], [1, 3, [], 4321]);
    const now = await load(); assert.deepEqual([(await ent()).Label, now.modules.find(m => m['(ID)'] === M).HullIntegrity], ['Nome da Unreal', '77']);
    assert.equal(now.cargo.find(c => c['(ID)'] === C).Attractable, ue['LDA_' + C].attractable ? 'TRUE' : 'FALSE');
    d = await prev4(); assert.deepEqual(d.diffs, []);
    // cambiato in Unreal dopo il confronto: non si scrive
    await api('PUT', '/api/entities/' + encodeURIComponent(E), { fields: { BasePrice: '10' } }, AUTH); d = await prev4(); ue['EDA_' + E].base_price = 5; r = await apply({ send: pick('BasePrice') });
    assert.deepEqual([r.json.written.length, r.json.skipped.length, ue['EDA_' + E].base_price], [0, 1, 5]);
    d = await prev4(); assert.equal(d.diffs[0].side, 'both');
    // cella vuota: non decide, si può solo prendere
    await api('PUT', '/api/entities/' + encodeURIComponent(E), { fields: { BasePrice: '' } }, AUTH); d = await prev4(); assert.deepEqual([d.diffs[0].canSend, d.diffs[0].canTake], [false, true]);
    await api('PUT', '/api/entities/' + encodeURIComponent(E), { fields: { BasePrice: 'dieci' } }, AUTH); d = await prev4(); assert.equal(d.invalid.length, 1);
    delete ue['CIDA_' + C]; assert.deepEqual((await prev(['cargo'])).absent, ['CIDA_' + C]);
    for (const bad of [{ send: [{ kind: 'boh', id: E, key: 'Label', was: 1 }] }, { send: [{ kind: 'entities', id: E, key: 'Label' }] }, { take: 'x' }]) assert.equal((await apply(bad)).status, 400);
    r = await apply({ send: [{ kind: 'entities', id: E, key: '(ID)', was: 1 }], take: [{ kind: 'entities', id: 'Boh', key: 'Label', was: 'x' }] }); assert.deepEqual([r.json.written, r.json.taken, r.json.skipped.length], [[], [], 2]);
    assert.equal((await api('POST', '/api/unreal-data/preview', { areas: ['constructor'] }, AUTH)).status, 400);
  } finally {
    mcpSync = null; await stopServer(); await startServer();
  }
});

test('T72 Identities: widget e RPB modificabili, con limiti e ripristino', async () => {
  const load = (tab, csv) => api('POST', '/api/sync/pull/grid/' + tab + '?apply=1', { csv }, AUTH);
  await load('idwidgets', 'WidgetID,MaxDistToShow,ForceShow,OcclusionRule\nIW_A,5000,FALSE,NONE\nIW_B,0,TRUE,INVISIBLE\n'); await load('idreach', 'ReachPointID,IsTrigger,Range,DefaultGameState,IgnoreGameState\nRPB_A,TRUE,7000.00,SAFE,FALSE\nRPB_B,FALSE,0.00,FIGHT,TRUE\n');
  const get = async t => (await api('GET', '/api/grid/' + t, null, AUTH)).json, w = await get('idwidgets'), col = w.headers.indexOf('MaxDistToShow'), was = w.rows[0][col];
  let r = await api('PUT', '/api/grid/idwidgets/2', { col: 'MaxDistToShow', value: '1234' }, AUTH); assert.equal(r.status, 200); assert.equal(r.json.rows[0][col], '1234'); assert.equal(r.json.edits.length, 1);
  for (const b of [{ col: 'MaxDistToShow', value: '-1' }, { col: 'ForceShow', value: 'forse' }, { col: 'OcclusionRule', value: 'X' }, { col: 'WidgetID', value: 'IW_X' }, { col: 'Nulla', value: '1' }]) assert.equal((await api('PUT', '/api/grid/idwidgets/2', b, AUTH)).status, 400, JSON.stringify(b));
  assert.equal((await api('PUT', '/api/grid/idreach/2', { col: 'DefaultGameState', value: 'FIGHT' }, AUTH)).status, 200);
  assert.equal((await api('PUT', '/api/grid/idreach/9999', { col: 'Range', value: '1' }, AUTH)).status, 404);
  r = await api('POST', '/api/grid/idwidgets/2/revert', null, AUTH); assert.equal(r.json.rows[0][col], was); assert.equal(r.json.edits.length, 0);
  assert.equal((await api('PUT', '/api/grid/idreach/2', { revert: true }, AUTH)).json.edits.length, 0);
});

test('T73 entità mai usate: tolte una volta sola, ripristinabili, le decisioni di Plinio restano', async () => {
  const U = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'retired_entities.json'), 'utf8')), all = [...U.retired, ...U.doubt, ...U.used];
  assert.deepEqual([U.retired.length, new Set(all).size], [74, all.length]);
  assert.deepEqual([U.removed.length, U.aside.length, new Set([...U.retired, ...U.removed, ...U.aside]).size], [21, 19, 114]); // tolte e messe da parte da Plinio, mai in due elenchi
  assert.ok(!U.retired.some(id => /StationSupply/.test(id) || ['MOD08-Gun_M', 'MOD20-Blades', 'MOD66-BladeGatling', 'MOD68-HeliconEngine'].includes(id)));
  const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(':memory:'), J = '{"(ID)":"A"}';
  db.exec("CREATE TABLE entities (id TEXT PRIMARY KEY, current_json TEXT, original_json TEXT, updated_at TEXT); CREATE TABLE modules_sheet (id TEXT PRIMARY KEY, section TEXT, ord INTEGER, current_json TEXT, original_json TEXT, updated_at TEXT); CREATE TABLE sheet_rows (tab TEXT, id TEXT, section TEXT, ord INTEGER, current_json TEXT, original_json TEXT, updated_at TEXT)");
  for (const id of ['A', 'B']) db.prepare('INSERT INTO entities VALUES (?, ?, ?, ?)').run(id, J, J, '');
  db.prepare('INSERT INTO modules_sheet VALUES (?, ?, ?, ?, ?, ?)').run('A', 'Engine', 3, J, J, '');
  const out = [], rows = require('../scripts/rows_admin')({ db, sendJson: (r, s, j) => out.push([s, j]), readJsonBody: null, sheet: {}, msheet: {} }), n = () => db.prepare('SELECT COUNT(*) AS n FROM entities').get().n;
  assert.equal(rows.retire(['A', 'X']), 2); assert.equal(n(), 1);
  await rows({ method: 'POST', headers: {} }, null, '/api/rows/entities/A/restore'); assert.equal(out[0][0], 200); assert.equal(n(), 2);
  assert.equal(rows.retire(['A', 'X']), 0); assert.equal(n(), 2); db.close();
});

test('T71 Quest, passi, identities, corpi, stazioni, DA_SUI, eventi e testi con Unreal', async () => {
  if (!mcp || !mcp.listening) await startMockMcp();
  const full = path.join(tmp, 'full2.db'); fs.copyFileSync(path.join(ROOT, 'data', 'hellgalaxy.db'), full); await stopServer(); await startServer({ HG_DB_PATH: full });
  const { AREAS, toUnreal, rewardFields, rewardList, evParse, evText, ftext } = require('../scripts/unreal_data'), { DatabaseSync } = require('node:sqlite');
  // pezzi puri
  const rw = ['CR_700', 'BLPU_SBDY06-Blade', 'IAL_UP_200', 'GAL_DOWN_50']; assert.deepEqual(rewardList(rewardFields(rw)), rw);
  assert.equal(evText(evParse('EV_SE_COL-Gold(30, SS-MugaiBabe) EV_X')), 'EV_SE_COL-Gold(30, SS-MugaiBabe) EV_X');
  assert.equal(ftext('NSLOCTEXT("a", "b", "old")', 'di "x"\n'), 'NSLOCTEXT("a", "b", "di \\"x\\"\\n")');
  const ro = new DatabaseSync(full); ro.exec('PRAGMA busy_timeout = 5000'); const J = t => ro.prepare('SELECT id, current_json FROM ' + t).all().map(r => [r.id, JSON.parse(r.current_json)]), grid = t => ro.prepare('SELECT cells_json FROM grid_rows WHERE tab = ? ORDER BY row_no').all(t).map(r => JSON.parse(r.cells_json));
  const heads = t => JSON.parse(ro.prepare('SELECT headers_json FROM grid_tabs WHERE tab = ?').get(t).headers_json), ue = {}, zero = { text: '', string: '', number: 0, bool: false, list: [], ref: null };
  const fill = (id, x, v) => { const u = toUnreal(x, v); (ue[id] = ue[id] || {})[x.prop] = u !== undefined && u.bad === undefined ? u : x.type === 'enum' ? x.empty || 'X' : zero[x.type]; };
  for (const a of ['quests', 'steps', 'identities']) for (const [id, r] of J(AREAS[a].table)) for (const x of AREAS[a].fields(r)) fill(AREAS[a].root + ':' + id, x, x.get ? x.get(r) : r[x.key]);
  for (const a of ['idwidgets', 'idreach', 'idcarto']) for (const c of grid(AREAS[a].grid)) heads(AREAS[a].grid).forEach((h, i) => { const x = AREAS[a].field(h); if (x) fill(AREAS[a].root + ':' + c[0], x, c[i]); });
  const taskId = (s, i) => s + '_0' + i; for (const [id, r] of J('quest_steps')) ue['step:' + id].tasks = r.tasks.map((t, i) => { const a = /^(\d+)(?:,\s*(.+))?$/.exec(t.events[0].arg) || []; return { id: taskId(id, i), text: i ? t.text : r.title, events: t.events.map(e => e.ev), n: a[1] ? Number(a[1]) : 1, arg: a[2] || '' }; });
  for (const [id, r] of J('modules')) ue['SMDA_' + id] = { internal_items: ['Radar_A', r.ShieldModule, r.PowerModule, r.HeatModule, r.CargoModule].filter(Boolean) };
  const lockRow = c => ({ entity: c[0], rarity: c[1].toUpperCase(), unlock_rules: c[2] ? c[2].split(',') : [], lock_rules: c[3] ? c[3].split(',') : [], only_in_stations_i_ds: c[4] ? c[4].split(',') : [], is_always_present_in_stations: c[5] ? c[5].split(',') : [], exclude_from_rolls: c[6] === 'TRUE' });
  const locks = grid('stationlocks'), cut = locks.findIndex(c => c[0] === 'ITEMS'), real = l => l.filter(c => c[0] && !['ITEMS', 'EntityID'].includes(c[0])).map(lockRow), R = ['SALVAGE', 'COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'MYTHIC', 'LEGENDARY'];
  const lists = { collectables_rules: real(locks.slice(0, cut)), items_rules: real(locks.slice(cut)), quantity_rules: grid('stationrules').map(c => ({ entity: c[0], ...Object.fromEntries(R.map((r, i) => [r, c[i + 1].split('-').map(Number)])) })) };
  const me = grid('mainevents'), mh = heads('mainevents'), et = grid('eventtexts'), eh = heads('eventtexts'), qq = v => '"' + String(v).replace(/"/g, '""') + '"', esc = v => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
  const table = (h, rows) => [h.join(','), ...rows.map(r => [r[0], ...r.slice(1).map(qq)].join(','))].join('\n') + '\n', pickCols = n => me.map(c => [c[0], ...n.map(k => c[mh.indexOf(k)])]);
  const T = { signature: { h: ['---', 'Prefix', 'EventId', 'System', 'Multiplicity'], r: pickCols(['Prefix', 'EventId', 'System', 'Multiplicity']) }, rules: { h: ['---', 'EventId', 'MultiplicityType', 'Multiplicity', 'Priority'], r: pickCols(['EventId', 'MultiplicityType', 'Multiplicity', 'Priority']) },
    texts: { h: ['---', 'Id', 'Text', 'FmodId'], r: et.filter(c => c[eh.indexOf('FMOD ID')]).map(c => { const k = c[eh.indexOf('FMOD ID')]; return [k, c[eh.indexOf('id')], 'NSLOCTEXT("n", "' + k + '", "' + esc(c[eh.indexOf('Text')]) + '")', k]; }) } };
  const suiOf = {}; for (const c of locks) for (const st of (c[10] || '').split(',')) if (/^SS-/.test(st)) (suiOf[st] = suiOf[st] || new Set()).add('EDA_' + c[0]);
  for (const [st, set] of Object.entries(suiOf)) ue['sui:DA_SUI_' + st] = { space_station_id: st, unlocked_entities: [...set] };
  const evId = Object.fromEntries(J('identities').map(([id, r]) => [r.EventID, id]));
  mcpSync = (p, apply) => {
    const base = { error: '', written: [], skipped: [], unsaved: [], not_dirty: [] };
    if (p.what === 'stations') { for (const s of p.set || []) { const l = lists[s.list][s.at]; assert.equal(l.entity, s.who); assert.deepEqual(l[s.key], s.was); l[s.key] = s.value; base.written.push(s.id); } return { ...base, lists }; }
    if (p.what === 'tables') { for (const s of p.set || []) { const t = T[s.table], r = t.r.find(x => x[0] === s.at), i = t.h.indexOf(s.key); assert.equal(r[i], s.was); r[i] = s.value; base.written.push(s.id); } return { ...base, tables: Object.fromEntries(Object.entries(T).map(([k, t]) => [k, table(t.h, t.r)])) }; }
    const o = { ...base, rows: {}, names: {}, absent: [], duplicates: [], extra: {}, missing: [] };
    if (p.all) p.rows = Object.keys(ue).filter(k => k.startsWith(p.all + ':')).map(k => ({ id: k.split(':')[1], root: p.all, asset: k.split(':')[1], props: p.props }));
    for (const r of p.rows) {
      const rid = r.id || r.asset; let key = r.root ? r.root + ':' + (r.root === 'identity' ? (ue['identity:' + rid] ? rid : evId[r.find.event]) : r.asset) : r.asset, u = ue[key];
      if (r.root === 'task') { const st = ue['step:' + r.asset.slice(0, -3)], t = st && st.tasks.find(x => x.id === r.asset); u = t && { get task_text() { return t.text; }, set task_text(v) { t.text = v; } }; }
      if (!u) { o.absent.push(rid); continue; }
      o.rows[rid] = Object.fromEntries(r.props.filter(k => u[k] !== undefined).map(k => [k, u[k]]));
      if (apply) for (const [k, v] of Object.entries(r.set || {})) { assert.deepEqual(r.was[k], u[k]); u[k] = v; o.written.push({ asset: rid, prop: k, value: v }); }
    }
    return JSON.parse(JSON.stringify(o));
  };
  const prev = async a => { const r = await api('POST', '/api/unreal-data/preview', { areas: [a] }, AUTH); assert.equal(r.status, 200, a + JSON.stringify(r.json).slice(0, 300)); return r.json; }, apply = async b => (await api('POST', '/api/unreal-data/apply', b, AUTH)).json;
  const min = d => d.map(({ kind, id, key, was }) => ({ kind, id, key, was }));
  try {
    for (const a of ['quests', 'steps', 'bodies', 'identities', 'idwidgets', 'idreach', 'idcarto', 'stations', 'sui', 'events']) { const d = await prev(a); assert.deepEqual([a, d.diffs.slice(0, 3), d.invalid.slice(0, 3), d.absent.slice(0, 3)], [a, [], [], []]); assert.ok(d.compared, a); }
    // falsi trovati con l'Editor vero (30/12): virgola in fondo all'evento, righe che usano la stessa identity
    const comma = J('quest_steps').find(([, r]) => (r.tasks[0] || { events: [] }).events.some(e => /,$/.test(e.ev)))[0]; for (const x of ue['step:' + comma].tasks) x.events = x.events.map(e => e.replace(/,$/, '')); assert.deepEqual((await prev('steps')).diffs, []);
    const [own, twin] = J('identities').filter(([, r]) => r.EventID === 'LOOT-Asteroid' && r.GUID).map(([id]) => id), guid0 = ue['identity:' + twin].guid; ue['identity:' + twin].guid = ue['identity:' + own].guid; ue['identity:' + twin].faction = 'FACTION_IRON';
    const sh = await prev('identities'); assert.deepEqual([sh.diffs, sh.parts[0].shared], [[], [twin]]); ue['identity:' + twin].guid = guid0; ue['identity:' + twin].faction = ue['identity:' + own].faction;
    // presi da Unreal
    const I = J('identities').find(([, r]) => r.Faction === 'GOLD')[0];
    ue['quest:SY01Q10'].rewards = ['CR_7000', 'BLPU_SBDY06-Blade']; ue['quest:SY01Q10'].title = 'Nuovo'; ue['step:SY00Q01_A'].on_complete_actions = ['MSOE_X\r', ' ']; ue['step:SY00Q01_A'].tasks[0].events = ['EV_NEW']; ue['identity:' + I].faction = 'FACTION_AGGRESSIVECREATURE';
    ue.SMDA_BODY02_ = 0; ue['SMDA_BODY02-Dragon'].internal_items = ['ShieldGen_Tier0', 'PowPlan_Tier2', 'HeatSink_Tier1', 'InternalCargo_M']; lists.items_rules.find(x => x.entity === 'BODY01-Spartan').unlock_rules = ['EV_MINING']; ue['sui:DA_SUI_SS-Crystal'].unlocked_entities.push('EDA_BODY01-Spartan'); T.signature.r[0][4] = T.rules.r[0][3] = '3'; T.texts.r[0][2] = 'NSLOCTEXT("n", "k", "Ciao \\"tu\\"")';
    const seen = {}; for (const a of ['quests', 'steps', 'identities', 'bodies', 'stations', 'sui', 'events']) { const d = await prev(a); seen[a] = d.diffs.map(x => x.key).sort(); assert.ok(d.diffs.every(x => x.side === 'unreal' && x.canTake), a + JSON.stringify(d.diffs)); const r = await apply({ take: min(d.diffs) }); assert.deepEqual([a, r.taken.length, r.skipped], [a, d.diffs.length, []]); assert.deepEqual((await prev(a)).diffs, [], a); }
    assert.deepEqual(seen, { quests: ['rewards', 'title'], steps: ['onComplete', 'tasks'], identities: ['Faction'], bodies: ['ShieldModule'], stations: ['UnlockRules'], sui: ['BODY01-Spartan'], events: ['Multiplicity', 'RuleMultiplicity', 'Text'] });
    const j = (t, id) => JSON.parse(ro.prepare('SELECT current_json j FROM ' + t + ' WHERE id = ?').get(id).j);
    assert.deepEqual([j('quests', 'SY01Q10').blueprintRewards, j('quests', 'SY01Q10').credits, j('quest_steps', 'SY00Q01_A').onComplete, j('quest_steps', 'SY00Q01_A').tasks[0].events, j('identities', I).Faction, j('modules', 'BODY02-Dragon').Shield, j('modules_sheet', 'BODY02-Dragon').Shield], [['SBDY06-Blade'], 7000, ['MSOE_X'], [{ ev: 'EV_NEW', arg: '' }], 'CREATURE_AGGRESSIVE', 6000, '6000']);
    assert.equal(grid('stationlocks').find(c => c[0] === 'BODY01-Spartan')[10], 'SS-Crystal');
    // inviati a Unreal
    await api('PUT', '/api/quests/SY01Q10', { fields: { credits: 10, level: 3 } }, AUTH); await api('PUT', '/api/quest-steps/SY00Q01_A', { fields: { title: 'Avanti' } }, AUTH);
    ro.prepare("UPDATE grid_rows SET cells_json = ? WHERE tab = 'mainevents' AND row_no = (SELECT MIN(row_no) FROM grid_rows WHERE tab = 'mainevents')").run(JSON.stringify(me[0].map((v, i) => (mh[i] === 'Multiplicity' ? '9' : v))));
    for (const a of ['quests', 'steps', 'events']) { const d = (await prev(a)).diffs; assert.ok(d.length && d.some(x => x.canSend), a); const r = await apply({ send: min(d.filter(x => x.canSend)) }); assert.deepEqual(r.skipped, []); }
    assert.deepEqual([ue['quest:SY01Q10'].rewards, ue['quest:SY01Q10'].suggested_level, ue['step:SY00Q01_A'].tasks[0].text, T.signature.r[0][4], T.rules.r[0][3]], [['CR_10', 'BLPU_SBDY06-Blade'], 3, 'Avanti', '9', '9']);
    // obiettivi e item interni: dall'app non si inviano
    ue['step:SY00Q01_A'].tasks[0].events = ['EV_ALTRO']; const t = (await prev('steps')).diffs; assert.deepEqual([t.length, t[0].canSend], [1, false]); assert.equal((await apply({ send: min(t) })).skipped.length, 1);
    const L = await prev('loc'); assert.ok(L.compared > 1000, L.compared + ' ' + L.absent.length + JSON.stringify(L.absent.slice(0, 3))); assert.ok(L.diffs.some(x => x.id === 'quest|SY00Q01_A_0' && x.unreal === 'Avanti'), JSON.stringify(L.diffs.slice(0, 3)));
    await apply({ take: min(L.diffs.filter(x => x.id === 'quest|SY00Q01_A_0')) }); assert.equal(grid('quest').find(c => c[0] === 'SY00Q01_A_0')[2], 'Avanti');
    // il segnaposto [C] si tiene
    const ph = ro.prepare("SELECT row_no, cells_json FROM grid_rows WHERE tab = 'quest'").all().find(r => JSON.parse(r.cells_json)[0] === 'SY00Q01_A_0'), pc = JSON.parse(ph.cells_json); pc[2] = '[C]';
    ro.prepare("UPDATE grid_rows SET cells_json = ? WHERE tab = 'quest' AND row_no = ?").run(JSON.stringify(pc), ph.row_no); assert.ok(!(await prev('loc')).diffs.some(x => x.id === 'quest|SY00Q01_A_0'));
  } finally { mcpSync = null; ro.close(); await stopServer(); await startServer(); }
});

test('progressione: ordine della storia, sblocchi, nave migliore e battaglie', () => {
  const { pgStory, pgLoadout, pgEffective, pgCompute, PG_STATIONS, PG_CENSUS } = require('../progression.js'), { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(path.join(ROOT, 'data', 'hellgalaxy.db'), { readOnly: true });
  const J = t => db.prepare('SELECT current_json j FROM ' + t).all().map(r => JSON.parse(r.j)), grid = t => db.prepare('SELECT cells_json j FROM grid_rows WHERE tab = ?').all(t).map(r => JSON.parse(r.j)), locks = new Map(grid('stationlocks').map(r => [r[0], r]));
  const d = { quests: J('quests'), steps: J('quest_steps'), enemies: J('enemies'), archetypes: J('archetypes'), tierScaling: require('../data/quest_enemy.json').reference.tierScaling, projectiles: require('../data/projectile_damage.json').projectiles, stations: grid('stationrules').map(r => ({ id: r[0], event: r[9] })),
    modules: db.prepare('SELECT category, current_json j FROM modules').all().map(r => { const item = JSON.parse(r.j), l = locks.get(item.ID); return { category: r.category, item, sold: !!l && l[8] === 'TRUE', rules: l && l[2] ? [l[2]] : [] }; }) };
  db.close();
  // un passo che aspetta altre quest le fa giocare prima di sé; una quest senza requisito non entra nella catena
  const q = (id, preRequisite) => ({ id, preRequisite, label: 'MANDATORY' }), s = (id, questId, ord, ...ev) => ({ id, questId, ord, tasks: [{ events: ev.map(e => ({ ev: e })) }] });
  const st = pgStory([q('Q0', 'EV_START'), q('Q1', 'EV_QE_Q0'), q('Q2', 'EV_TC_Q1_A'), q('Q9', null)], [s('Q0_A', 'Q0', 0), s('Q1_A', 'Q1', 0), s('Q1_B', 'Q1', 1, 'EV_QE_Q2'), s('Q2_A', 'Q2', 0)]);
  assert.deepEqual([st.order.map(x => x.id), st.left], [['Q0_A', 'Q1_A', 'Q2_A', 'Q1_B'], ['Q9']]);
  // la scelta delle armi è la migliore: confronto con tutte le combinazioni
  const guns = [{ size: 1, power: 3, hull: 600, shield: 600 }, { size: 1, power: 2, hull: 150, shield: 2000 }, { size: 2, power: 1, hull: 1000, shield: 1000 }, { size: 3, power: 3, hull: 600, shield: 8000 }], base = { hull: 1700, shield: 1700 }, body = { SocketValue: 12, MaxP2: 5, MaxP3: 2, Power: 18 };
  let top = 0; for (let a = 0; a <= 10; a++) for (let b = 0; a + b <= 10; b++) for (let m = 0; m <= 5; m++) for (let l = 0; l <= 2; l++) if (a + b + 2 * m + 4 * l <= 10 && m + 2 * l <= 5 && 3 * a + 2 * b + m + 3 * l <= 15) top = Math.max(top, pgEffective(1700 + 600 * a + 150 * b + 1000 * m + 600 * l, 1700 + 600 * a + 2000 * b + 1000 * m + 8000 * l));
  assert.ok(Math.abs(pgLoadout(body, guns, base, { slots: 2, power: 3 }).eff - top) < 1e-6);
  const r = pgCompute(d), at = id => r.battles.find(b => b.step.id === id); assert.ok(r.battles.length > 25); assert.deepEqual(r.unknown, []);
  assert.ok(r.battles.every((b, i) => b.force > 0 && (!i || b.player.force >= r.battles[i - 1].player.force)), 'la nave non peggiora mai');
  assert.deepEqual([at('SY00Q02_B').player.body, at('SY01Q05_B').player.body, at('SY01Q16_G').player.body], ['Evo', 'Lizard Moon', 'Zephyros']);
  assert.ok(!at('SY01Q05_G').foes.some(e => /FI_SH/.test(e.id)), 'gli alleati non contano');
  const ids = new Set(d.steps.map(x => x.id)); [...Object.values(PG_STATIONS), ...Object.keys(PG_CENSUS)].forEach(x => assert.ok(ids.has(x), x));
  // cambia con i dati: un nemico più forte o un modulo migliore spostano le curve
  const e = d.enemies.find(x => x.id === 'EN-DronePirate'), was = at('SY00Q02_B').force; e.dps *= 4; assert.ok(pgCompute(d).battles[0].force > was * 1.5);
  const g = d.modules.find(x => x.item.ID === 'MOD41-Gatling_S').item; g.DPS = 5000; assert.ok(pgCompute(d).battles.find(b => b.step.id === 'SY00Q13_C').player.damage > at('SY00Q13_C').player.damage);
});
