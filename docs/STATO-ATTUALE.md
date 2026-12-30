# Stato attuale: da leggere per primo quando si riprende

Data: **2026-12-30**. Versione **0.2.32**, su GitHub e online. I dati online sono allineati a Unreal.

Questo file dice a che punto siamo. I dettagli tecnici sono in `DOCUMENTAZIONE.md` (§0-duodecies per il collegamento con Unreal). Le parti più vecchie degli altri documenti possono essere superate: se si contraddicono, vale questo file.

## Riprendere da un altro PC

1. **Per lavorare sui dati** basta aprire l'app online nel browser, con la solita password. I dati veri stanno lì: non serve copiare nulla.
2. **Per collegare Unreal** da quel PC:
   - nell'app clic su "Agente: non connesso", poi "Scarica agente (.bat)";
   - fai doppio clic sul file e lascia aperta la finestra. Se manca Node.js, il file prova a installarlo;
   - apri il progetto HellGalaxy nell'Editor, con il server MCP attivo. L'agente prova la porta 8010 e poi la 8000.
   - Tieni acceso un solo agente alla volta. Il `.bat` contiene una chiave: non condividerlo e non metterlo nel repository.
3. **Per lavorare sul codice**: `git clone`, poi `node server.js` (o `Avvia Hell Galaxy Database.bat`) e apri `http://localhost:8936`. Serve Node.js, non c'è niente da installare con npm.
   - Il database nel repository è solo quello di partenza, **non** contiene i dati di oggi. Per averli servono `HG_REMOTE_URL` e `HG_REMOTE_TOKEN` nel file `.env` (modello: `.env.example`). Attenzione: così le modifiche locali arrivano anche al server.
   - Per fare prove senza rischi lascia vuoto `HG_REMOTE_URL`.
   - Test: `node --test tests/tool_tests.js` (74). T39 è lento: con il PC carico può scadere, in quel caso rilancialo da solo.
4. **Per pubblicare**: aumenta `VERSION`, aggiorna i documenti, fai commit e push su `main`. GitHub costruisce l'immagine in circa un minuto. Poi, sul server: copia del database, `docker compose pull` e `docker compose up -d`. L'SSH del server va acceso a mano quando serve.

## Cosa è collegato a Unreal

"Scrivi Unreal" apre il confronto, una sezione alla volta. Per ogni valore si sceglie se prenderlo da Unreal o inviarlo.

| Sezione | Cosa si legge | Si può inviare | Solo lettura |
|---|---|---|---|
| Entities | nome, descrizione, tipo, rarità, prezzo, icona, produttore | tutto | icone che in Unreal sono materiali |
| Modules | statistiche, mesh | tutto | |
| Corpi nave | scudo, energia, calore e stiva montati | niente | tutto: si cambia nell'Editor |
| Cargo/Loot | quantità per pila, attrazione, ispezione | tutto | |
| Items | statistiche | tutto | |
| Quest | testi, livello, condizioni, premi, opzioni | tutto | |
| Passi delle quest | titolo, descrizione, azioni, fallimento, attesa, obiettivi | tutto tranne gli obiettivi | obiettivi (del primo si invia il testo) |
| Identities | nome, tipo, fazione, widget, RPB, cartografia | tutto tranne EventID e GUID | EventID, GUID |
| Identity Widgets, Reach Point, Cartography | tutti i parametri | tutto | |
| Regole delle stazioni | rarità, sblocchi, blocchi, stazioni, quantità | tutto | |
| DA_SUI | carte mostrate all'apertura di una stazione | tutto | |
| Eventi | tre DataTable | tutto | |
| Localization | testi inglesi di quest e identities | tutto | |
| Pawn (New Enemies) | valori, abilità, stili, bottino | tutto tranne il Nome | |
| Difficoltà | Facile e Difficile | tutto | Normale, che è la base |
| Outpost Conquest | catene | sì, con il livello dell'avamposto aperto | non cambia il gioco finché la catena non viene assegnata |

**Non collegati**: nemici vecchi (scelta di Plinio), nemici dei passi (stanno nelle mappe; nell'app si cambiano solo dall'API), chi dà le quest (sta nei Blueprint), attacchi delle navi (stanno nelle mesh), Crediti e Mining (pagina ancora vuota).

### Cosa è stato provato davvero

- **Lettura con l'Editor vero, 2026-12-30**: tutte le sezioni della tabella tranne Outpost Conquest, senza errori.
- **Allineamento app ← Unreal, online, 2026-12-30**: 28.379 valori confrontati, 276 presi da Unreal, 4 lasciati.
- **Non provato con l'Editor vero**: l'invio verso Unreal delle sezioni nuove della 0.2.31 (Entities, Modules, Cargo, Items, quest, passi, identities, stazioni, DA_SUI, eventi, testi). Funziona nei test con un Editor finto. La prima volta conviene inviare un solo valore e controllarlo nell'Editor.

### Valori lasciati diversi

| Dove | App | Unreal | Perché |
|---|---|---|---|
| Quest `SY01Q25`, requisito | `EV_QE_SY01Q05` | `EV_QE_sbav` | in Unreal sembra un errore |
| Passo `SY01Q22_G`, evento di fallimento | `EV_WhaleWin` | vuoto | vuoto in Unreal |
| Testo `sy01q22-Description` | presente | vuoto | vuoto in Unreal |
| Testo `sy03q02_C2_0` | "Enter your data in the Hub…" | "PH-- RIAVVITA STAZIONE" | segnaposto in Unreal |

## Regole

- **Unreal fa fede** quando app e progetto sono diversi, salvo i valori vuoti e quelli cambiati a mano nell'app.
- L'app scrive in Unreal **solo in memoria**. Non salva e non fa checkout: salva Plinio (Ctrl+Maiusc+S) e si annulla con Ctrl+Z.
- **Niente Play** durante un invio: viene rifiutato.
- **Plastic**: i file si bloccano in esclusiva. Prima di toccare asset condivisi con altri rami bisogna chiedere. Mai check-in dall'app o da Claude.
- **TS manager**: non toccarlo finché gli altri lavori non sono finiti, perché potrebbe bloccare Plinio ai rami principali.
- **Non usare gli importatori dal foglio Google** in Unreal: sovrascrivono i valori e ricreano gli asset cancellati.
- Il repository è **pubblico**: niente password, chiavi, indirizzi del server o percorsi personali.

## Entità ritirate

- **74 tolte dall'app** perché mai usate. Si ripristinano dalla Cronologia. In Unreal gli asset ci sono ancora.
- Le 29 dubbie sono state decise nella 0.2.32 (qui sotto).
- L'elenco è in `data/retired_entities.json` (`retired`, `doubt`, `used`); i motivi sono in `USO_ENTITA.md`.

## Dalla 0.2.32 (2026-12-30, scelte di Plinio)

- **Tolte dall'app anche se in Unreal ci sono ancora** (alcune sono usate nel gioco): `TestHeatSink`, `TestPowPlan`, `TestRadar`, `TestSecEng`, `TestShieldGen`, `TestWarpDrive`, `COL-WeaponOverloadA`, `COL-WeaponOverloadB`, `COL-IC_Red_Light`, `COL-IC_White_Light`, `COL-IC_Green_Dark`, `MOD04-Cargo_XS`, `MOD04-Cargo_S`, `MOD05-Cargo_M`, `MOD06-Cargo_L`, `MOD17-SonicMatterExtractor_S`, `MOD18-SonicMatterExtractor_M`, `MOD19-SonicMatterExtractor_L`, `MOD23-MOAB666`, `MOD29-FuelTank`, `MOD38-DefuseToolbox`. Elenco `removed` in `data/retired_entities.json`; si ripristinano dalla Cronologia e gli allineamenti non le riportano.
- **"Non usati o da parte"**, in fondo alle pagine Modules, Item, Consumable e Collectable: `MOD28-HeatShield`, `COL-WeaponCoolerA_S`, `COL-WeaponCoolerA_M`, `COL-WeaponCoolerA_L`, `COL-WeaponCoolerB`, `COL-AimBoost_S`, `COL-RocketsRecharge`, `PY-P1_P1_M`, `PY-P1_P2_M`, `MOD07-Gun_S_06`, `MOD11b-Laser_L_Poor`, `MOD21b-Gatling_02_Poor`, `MOD41a-Gatling_S_Poor`, `MOD00a-InternalEngine_01`, `MOD10a-IntLaser`, `MOD16-MineDropper`, `MOD37-StdToolbox`, `MOD56-Organic_S`, `MOD56c-Organic_Starting` (elenco `aside`). I moduli senza riga in Modules si vedono lì.
- **"Da risolvere" non c'è più**. I controlli restano solo per i test (`/api/quality`); i punti decisi sono in `scripts/quality_checks.js`.
- **Widget e RPB**: due blocchi, usati e non usati (usato = assegnato ad almeno una identity). Le colonne con lo stesso valore in tutte le righe stanno in fondo, chiuse in "Uguali per tutti".
- **Menu DATABASE**: Quest, Identities, Outpost Conquest, New Enemies | Stations, Modules, Item, Consumable, Collectable | Events, Difficoltà, Crediti e Mining | Localization, Enemies vecchi.

## Prossimi lavori

1. Provare il primo invio vero verso Unreal, un valore per sezione.
2. Correggere in Unreal i quattro valori della tabella qui sopra, dove serve.
3. Decidere se cancellare da Unreal gli asset delle 95 tolte dall'app.
4. Aggiungere la pagina Progressione accanto a Crediti e Mining (in preparazione).
5. Riempire la pagina Crediti e Mining: i dati li decide Plinio.
6. Mettere nell'interfaccia la modifica dei nemici di un passo.
7. Provare in gioco Facile e Difficile con le navi nuove.
8. Decidere se togliere da Unreal gli importatori dal foglio Google.
9. Alla fine di tutto: la modifica rimandata al TS manager.
