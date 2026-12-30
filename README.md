# Hell Galaxy Database — prototipo

Tool a schede per esplorare e modificare i moduli (Corpo, Motori, Armi
Primarie/Secondarie, Produttori) del gioco, con export immagini per Unreal e
un accenno di sincronizzazione Google Sheet (ancora mockup). I dati vivono in
un database SQLite reale, letti e scritti da un piccolo server Node.

> **Per riprendere il lavoro, anche da un altro PC: `docs/STATO-ATTUALE.md`.**
> Documentazione tecnica completa (API, schema DB, deploy, piani): `docs/DOCUMENTAZIONE.md`.

## Struttura

- `hellgalaxy.html` — l'interfaccia del tool. Va aperta tramite il server (vedi
  sotto), non più come file locale a doppio click: carica i dati via
  `fetch('/api/data')`.
- `server.js` — server HTTP (solo moduli Node integrati, nessuna dipendenza
  npm): serve `hellgalaxy.html`/`images/` e espone l'API REST che legge/scrive
  `data/hellgalaxy.db`.
- `data/hellgalaxy.db` — il database SQLite (una riga per modulo, tabella
  `modules`; una riga per produttore con immagine, tabella `producers`). Ogni
  riga modulo tiene sia i valori correnti (`current_json`, modificabili dal
  tool) sia quelli originali da CSV (`original_json`, usati per il badge
  "modifiche in sospeso" e per il ripristino).
- `data/` — i CSV sorgente originali (`HS - Entity - *.csv`) più i JSON
  estratti (`data_*.json`), usati solo per popolare/aggiornare il database
  (vedi sotto), non più incollati dentro `hellgalaxy.html`.
- `images/` — le immagini caricate dal tool, una per modulo/produttore
  (`images/<categoria>/<ID>.jpg`, `images/producers/<Nome>.jpg`), scritte
  direttamente dal server.
- `scripts/build_data.ps1` — rigenera i `data_*.json` a partire dai CSV in
  `data/`. Da eseguire con PowerShell:
  `powershell -ExecutionPolicy Bypass -File scripts\build_data.ps1`
- `scripts/migrate_to_db.js` — crea o aggiorna `data/hellgalaxy.db` a partire dai
  `data_*.json` (vedi sotto).
- `scripts/import_hellgalaxy_images.py` — script da eseguire nella Python console
  dell'Editor di Unreal per importare le immagini esportate dal tool (ZIP,
  Impostazioni → Esporta ZIP immagini) e collegarle ai Data Asset. Ha una
  sezione `CONFIG` in cima da adattare al progetto Unreal reale.

## Avviare il tool

Richiede Node.js 22.5+ (senza flag da Node 24 in su, per `node:sqlite`).

```
node server.js
```

poi apri `http://localhost:8936` nel browser. Alla primissima esecuzione, se
`data/hellgalaxy.db` non esiste ancora:

```
node scripts/migrate_to_db.js
```

## Docker (NAS)

Sul NAS serve **solo** `docker-compose.yml`: l'immagine non si costruisce lì
ma viene scaricata da GitHub Container Registry
(`ghcr.io/jstplink/hellgalaxydb:latest`). La costruisce GitHub Actions
(`.github/workflows/docker-image.yml`) a ogni push su `main` che cambia codice
o dati sorgente (o a mano da Actions → Immagine Docker → Run workflow).
Database e immagini caricate stanno in due volumi Docker (`hellgalaxy-data`,
`hellgalaxy-images`), quindi l'immagine contiene solo il codice.

1. Fai il push su GitHub e aspetta che l'Action finisca (tab Actions).
2. In GitHub → Packages controlla la visibilità del pacchetto: l'immagine
   contiene i dati sorgente del gioco, tienila privata. Se è privata, sul NAS
   fai il login una volta (password = token GitHub con permesso `read:packages`):
   `docker login ghcr.io -u jstPlink`
3. Carica sul NAS il solo `docker-compose.yml` e lancia
   `docker compose up -d` (su Synology: Container Manager → Progetto).
   Il tool risponde su `http://IP-NAS:8936`.

Al primo avvio il database viene creato dai `data_*.json` contenuti
nell'immagine (non dal tuo `data/hellgalaxy.db` locale) e vengono copiate le
immagini iniziali. A ogni riavvio i JSON/CSV sorgente vengono riallineati a
quelli dell'immagine e gli "originali" nel database aggiornati con `--update`,
senza toccare i valori modificati dal tool. Per aggiornare il codice sul NAS,
dopo il push e la build: `docker compose pull && docker compose up -d`. Per il
backup copia i volumi (o usa cartelle del NAS al loro posto, vedi commento nel
compose).

Se vuoi costruire l'immagine a mano (serve il progetto intero sul NAS):
`docker build -t ghcr.io/jstplink/hellgalaxydb:latest .`

### Cloudflare Tunnel

Nel `docker-compose.yml` c'è un servizio `cloudflared` commentato: decommentalo
e incolla il token del tunnel al posto di `INCOLLA_QUI_IL_TOKEN`. Nel
dashboard Zero Trust il Public Hostname deve puntare a `http://hellgalaxy:8936`.

**Attenzione:** le API sono protette solo se è impostato `HG_API_TOKEN` (la
password chiesta una volta dal browser). Senza, chi conosce l'URL può leggere e
modificare tutto: non pubblicare l'app senza password.

## Entità dal foglio Google

La sezione **ENTITIES (foglio)** mostra le 270 entità del foglio `ENTITIES`.
Il pulsante "Scarica dal foglio (anteprima)" legge il foglio tramite Apps Script
e mostra cosa cambierebbe prima di applicare (mai cancellazioni, conflitti
segnalati). Per attivarlo:

1. Incolla `scripts/apps-script-sync.gs` nel foglio (Estensioni → Apps Script) e
   pubblica una **nuova versione** della distribuzione.
2. Avvia il server con `HG_SHEET_EXEC_URL` (URL `/exec`) e `HG_SHEET_SECRET`
   (la chiave impostata con `impostaChiaveSegreta`). Opzionale: `HG_API_TOKEN`
   per proteggere le API con `Authorization: Bearer`.

Senza autorizzazioni sul foglio: esporta la scheda ENTITIES (File → Scarica → CSV)
e usa il pulsante **Importa CSV (anteprima)**, oppure imposta `HG_SHEET_CSV_URL`
(URL CSV del foglio, richiede che sia visibile a chiunque abbia il link).

Tab **MODULES (foglio)**: stesso schema; per la lettura automatica serve anche `HG_SHEET_MODULES_GID` (ID del tab Modules) nel `.env`, oppure "Importa CSV" con l'export del tab.

Tab **CARGO/LOOT (foglio)** e **ITEMS (foglio)**: stesso schema; `.env` con `HG_SHEET_CARGO_GID` e `HG_SHEET_ITEMS_GID` (ID dei tab), oppure "Importa CSV".

Sezione **LOCALIZATION MASTER (foglio)**: copia fedele di 4 tab del foglio di localizzazione (`HG_LOC_SHEET_KEY` e `HG_LOC_GID_*` nel `.env`). In Impostazioni → Aspetto si può scegliere il tema "Fogli Google". Dettagli: `docs/LOCALIZZAZIONE.md`.

Test automatici del tool: `node --test tests/tool_tests.js`.

## Continuare su un altro computer

I dati veri stanno nell'app online: da qualunque PC basta aprirla nel browser.
Per il codice si clona il repository; il database che contiene è solo quello di
partenza. Passi completi, agente compreso: `docs/STATO-ATTUALE.md`.

**Importante**: tieni il server acceso su un solo computer alla volta.
`hellgalaxy.db` è un file SQLite: se la sincronizzazione lo riscrive mentre un
altro processo lo ha aperto (o mentre è a metà di una scrittura), rischia la
corruzione. Prima di passare a un altro computer, chiudi il server (Ctrl+C) e
aspetta che la sincronizzazione della cartella, se la usi, sia finita.

## Se aggiorni i CSV in `data/`

```
powershell -ExecutionPolicy Bypass -File scripts\build_data.ps1
node scripts/migrate_to_db.js --update
```

`--update` aggiunge i moduli nuovi e aggiorna il valore "originale" di
riferimento di quelli già presenti, **senza toccare** i valori correnti o le
immagini già modificati dal tool.

## Nota sul link Artifact

Il tool richiedeva in passato un server esterno per essere ripubblicato come
Claude Artifact statico. Da quando i dati vivono nel database, `hellgalaxy.html`
non funziona più da solo (serve `server.js` per rispondere a `/api/*`): il
vecchio link pubblicato non è più aggiornato.

## Aggiornamento 2026-10-08 (v0.2.2)
- Tema scuro predefinito (dalla v0.2.16; "Fogli Google", chiaro, si sceglie in Impostazioni); la versione dell'app è sotto il titolo (file `VERSION`).
- **Leggi collegamenti Unreal** (sezione ENTITIES): etichette in uso / 0 utilizzi / senza BP / non in Unreal (sola lettura).
- **Aggiorna il progetto** (barra in alto): Data Asset → DataTable → Blueprint → server, con lo stato di ogni passo; oggi solo anteprima (la scrittura su Unreal è bloccata).
- Localization Master › Entities: la colonna ENGLISH è modificabile (doppio clic) e cambia anche Label/BriefDescription in ENTITIES.
- **Accesso senza password**: all'apertura si sceglie un utente esistente o se ne crea uno nuovo (nessuna password); il nome compare agli altri ("Mario ha modificato ENTITIES"). Il pulsante "Utente: …" nella barra in alto (o Impostazioni → Cambia utente) cambia utente.
- **Passo 4 "server"** di "Aggiorna il progetto": l'app locale invia i dati dei fogli al server (NAS). Si configura nel `.env` locale con `HG_REMOTE_URL` (es. `http://nas:8936`) e `HG_REMOTE_TOKEN` (= `HG_API_TOKEN` del server). Anteprima = solo controllo del collegamento; applica = invio. Non tocca Unreal.
- **Due pulsanti Unreal** (barra in alto): **Sincronizza Unreal** (sola lettura: mostra le discrepanze tra app e progetto; parte da solo dopo l'accesso) e **Aggiorna Unreal** (invia solo i dati cambiati nell'app; la scrittura resta bloccata finché non viene sbloccata). La colonna "Unreal" (tag) è ora anche su Modules, Cargo/Loot e Items.
- Interfaccia: pulsanti principali ingranditi, schede con contorno, pulsanti provvisori in **giallo**; cliccando "Agente: non connesso" si apre la guida per collegare l'agente.
- Clic su "N modifiche in sospeso": elenco delle modifiche fatte in locale (originale → attuale).
- Nell'elenco delle modifiche locali ogni riga ha "Ripristina" (solo quella riga).

## Utenti, colori e cronologia (2026-10-08)
Alla creazione dell'utente scegli un colore: solo il pallino con l'iniziale (icona profilo, in alto accanto al nome) ha quel colore. Il pulsante **Cronologia** mostra chi ha cambiato cosa e quando, con il valore prima e dopo.

## Agente Unreal scaricabile (2026-10-08)
Sul PC dove lavori con l'Editor Unreal: nell'app clic su **"Agente: non connesso" → "Scarica agente (.bat)"**, metti il file sul desktop e fai doppio clic (serve Node.js). Funziona uguale con l'app in locale e sul server (sul server servono `HG_AGENT_TOKEN` e `HG_API_TOKEN`).

## Righe, controlli (2026-10-08)
- **+ Nuova riga** e cestino accanto all'ID in ENTITIES, MODULES, CARGO/LOOT, ITEMS; le righe eliminate si ripristinano dalla **Cronologia**.
- **Controlli**: segnala valori fuori elenco, chiavi mancanti e righe orfane (sola lettura).
- Gli indirizzi dei fogli Google sono già nell'app (`scripts/sheets_defaults.json`): "Scarica dal foglio" funziona anche sul NAS.

## Novità v0.2.28 (2026-12-30)

- **Pawns e Abilities**: nuovi valori di navi, creature e Alter Mask, come in Unreal al 30/12, non ancora provati in gioco. Il drone del tutorial è di fazione Enemy.
- **Nuovi campi**: frequenza degli attacchi, ripete i passaggi, allontanamento (navi), distanza in formazione e di comparsa, pausa fra gli attacchi (creature), opacità da nascosto (fantasmi). In Combat Styles c'è l'allontanamento comune delle navi.
- **Fazioni**: due gruppi, usate dai pawn e non usate. E-Was ed Empire Tutorial non sono più nell'elenco: sono navi di fazione Enemy.
- **Indice di minaccia** (Pawns): le barre tornano al colore del tipo di arma; sotto ogni barra una tacca ha il colore della fazione. Le creature non hanno fazione e quindi nemmeno la tacca.
- **Bottino**: nuova pagina temporanea in New Enemies: per ogni pawn la regola, la probabilità, gli oggetti e le quantità, e l'elenco di chi non lascia nulla.

## Novità v0.2.27 (2026-12-30)

- **Abilities**: nuova pagina in New Enemies, accanto a Weapons, con gli attacchi speciali delle creature. Una riga per attacco, celle modificabili. In Pawns resta il tipo di attacco, con un pulsante che apre la pagina.
- **Grafici affiancati** quando c'è spazio per intero, altrimenti uno sotto l'altro (Pawns, Enemies, Quest).
- **Aree di difficoltà** colorate nel grafico "Sopravvivenza vs potenza di fuoco" di Pawns: Bassa, Media, Alta, Estrema.
- **Pawns**: tolta la colonna "Sempre ostile al giocatore", l'ostilità si legge dalla fazione. I quattro E-Was sono un gruppo a parte, di fazione Enemy; Shara è Iron. Creature e fantasmi non hanno fazione.
- **Fazioni**: nuova pagina in New Enemies con nome, colore e icona di ogni fazione, modificabili, e quando è ostile. Pawns e i suoi grafici usano quei colori e quelle icone. General Enemy si chiama ora Enemy.
- **Nuovi ID**: lettera e numero indicano la classe, A01-A39 leggere, B40-B69 medie, C70-C99 pesanti (`RD_Iron_110` è ora `RD_Iron_B40`). Le modifiche salvate restano.
- La tabella degli attacchi speciali non ha più la barra di scorrimento quando c'è posto.

## Novità v0.2.26 (2026-12-30)

- **Danno proiettili**: per ogni proiettile si vedono anche velocità, durata, moduli del giocatore e armi dei pawn che lo usano.
- **Danno al secondo dei moduli**: nuova tabella nella stessa pagina, con il danno di ogni modulo su scudo, scafo, creature e fantasmi. Segue le modifiche fatte in Modules. I moduli con danno 0 o 1 sono in un elenco a parte, "senza danno compilato".
- **Fantasmi**: Alter Mask e Alter Crawler hanno ora corpo Fantasma, quindi laser, gatling e razzi non li feriscono. Aggiunto il proiettile Sonic Matter per fantasmi, una copia della SHO-Gun che fa loro il triplo.

## Novità v0.2.25 (2026-12-30)
- **New Enemies › Pawns**: è la tabella modificabile di prima, con il nome giusto. La pagina Pawns in sola lettura non c'è più; misure, punti di sparo e contenuto del bottino si leggono passando il mouse su ID e Regola del bottino.
- 18 pawn nuovi: 11 navi di The Core, 5 creature e 2 fantasmi (`GH_`). Raider, creature e fantasmi hanno ognuno la propria tabella; gli attacchi speciali delle creature sono una riga ciascuno, modificabili.
- **Danno proiettili** è ora sotto New Enemies, accanto a Weapons e Combat Styles.

## Novità v0.2.24 (2026-12-30)
- **New Enemies**: cinque pawn di Limbo (droni ed E-Was) e sette campi nuovi: sempre ostile al giocatore, tipo di razzo, suono del motore, volume, distanza di ascolto, VFX della scia, bottino. L'ID resta visibile scorrendo la tabella.
- **Combat Styles** (sotto New Enemies): i numeri di Aggressivo, Mordi e fuggi e Da lontano, i valori comuni a tutti i pawn e lo stile di ognuno, tutti modificabili e spiegati.
- **Weapons** e **Pawns** (sotto New Enemies, sola lettura): proiettile, mesh, VFX, suoni, velocità e danni di ogni arma; mesh, dimensioni, punti di sparo, scia e bottino di ogni pawn.
- **Danno proiettili**: tipo di corpo delle creature.
- Le modifiche restano nell'app: non arrivano ancora in Unreal.
- Per aggiungere pawn: `node scripts/import_new_enemies.js "<cartella con armi.json, pawn.json, stili.json>"`.

## Novità v0.2.23 (2026-12-29)
- **Modifica delle celle**: il campo si apre sopra la cella, quindi righe e colonne non si spostano più. Dopo il salvataggio la tabella resta dove l'avevi fatta scorrere.

## Novità v0.2.22 (2026-12-29)
- **New Enemies**: colonne più strette, con le intestazioni scritte una parola per riga.

## Novità v0.2.21 (2026-12-29)
- **DATABASE › Danno proiettili**: quanto danno fa ogni proiettile su scudo, scafo, creature e fantasmi, e quali nuovi nemici lo usano. Sola lettura, valori letti dal gioco.

## Novità v0.2.20 (2026-12-29)
- **Enemies** e **New Enemies** hanno il pulsante giallo.
- **New Enemies**: nove navi; il numero dell'ID indica la classe (0xx leggere, 1xx medie, 2xx pesanti) e il modulo "+ Nuovo nemico" la chiede e propone il primo numero libero. Ogun è ora `RD_Iron_110`.

## Novità v0.2.19 (2026-12-29)
- **New Enemies**: si vede solo l'ID, senza i nomi degli asset di Unreal; aggiunti Fleece (`RD_Gold_010`) e Raider Alterizzato (`RD_GeneralEnemy_020`).

## Novità v0.2.18 (2026-12-29)
- **New Enemies**: Nome visibile modificabile; ID `RD_<Fazione>_<numero>`, `CR_<Specie>_<numero>` o `RD_<Nome>`. Se la fazione è nell'ID resta fissa: per cambiarla si duplica il nemico. "Dove si trova" elenca quest e wave del vecchio nemico da sostituire.

## Novità v0.2.17 (2026-12-29)
- **DATABASE › New Enemies**: i nuovi nemici semplificati con i loro 16 parametri modificabili, "+ Nuovo nemico" e "Duplica", grafici della minaccia a Facile, Normale e Difficile. Le modifiche restano nell'app, non vanno ancora a Unreal.

## Novità v0.2.15 (2026-12-29)
- **DATABASE › Quest, Enemies, Events**: quest con elenco, grafo e passi; nemici con archetipi, armi e Calcolatore della difficoltà; dizionario dei tipi di evento.
- **DATABASE › Identities** e **FOGLI GOOGLE › IDENTITIES** (sei fogli in sola lettura).
- **DATABASE › Outpost Conquest**: catene di eventi per conquistare gli avamposti, con esportazione JSON.
- Tema scuro: colori di evidenza leggibili.

## Novità v0.2.14 (2026-10-12)
- Nomi modificabili in Consumable/Item/Collectable; tabelle dei moduli ordinabili con colonne Evento e Stazione separate e filtri con/senza evento e stazione (anche nelle sotto-tab, con ricerca sopra la griglia).
- "Statistiche →" porta alla sotto-tab del DATABASE; immagini su piastrella scura; colonne localizzate in celeste più chiaro; etichette dei grafici a 45°; app a tutta larghezza con 45 px dai bordi.

## Novità v0.2.13 (2026-10-12)
- **DATABASE › Events**: tipi di evento (nome + prefisso; iniziali IC e QE). **Più eventi di sblocco** per modulo e per stazione (clic sulla cella). Nome stazione modificabile anche da Stations.
- **Immagine e mesh dei moduli**: clic per ingrandire o "Rimuovere collegamento".
- Tab Localization gialla accanto a Quest ed Enemies; menu Tipo modulo con lo stile del Produttore.

## Novità v0.2.12 (2026-10-12)
- **DATABASE › Stations**: elenco delle stazioni (ID, nome, condizione di sblocco, moduli che si sbloccano lì). **Localization › Stations**: nomi delle stazioni modificabili (solo nell'app).
- **Condizione di sblocco** dei moduli: clic sulla cella per impostare evento (`EV_` automatico) e stazione; filtro Con/Senza evento in "Tutti i moduli".
- Colonne localizzate in celeste chiaro; tolta la scheda Modules (OLD); più spazio tra i gruppi di schede.

## Novità v0.2.6 (2026-10-08)
- **Schede**: **FOGLI GOOGLE** (ENTITIES · LOCALIZATION MASTER · EVENTS, ognuna con le sue pagine) e **DATABASE** (Moduli con sotto-categorie *Main Body, Engine, Primary, Secondary, Pylons* e grafici di confronto; Consumable, Item, Collectable; Quest, Stations, Enemies e le vecchie pagine moduli). Le collection del DATABASE leggono i fogli: ogni modifica fatta nei fogli compare lì, e "Statistiche →" porta al tab del foglio.
- **Texture e mesh da Unreal**: Impostazioni → "Scarica texture e mesh da Unreal" (serve agente connesso ed Editor aperto; sola lettura sul progetto). Le texture e le anteprime delle mesh si caricano subito; l'**FBX** si scarica solo al clic. I file stanno in `data/media/` (non nel repository).
- **Spazio occupato**: Impostazioni → "Spazio occupato sul server" (database, immagini, texture, anteprime, FBX, disco libero).
- **Sincronizza Unreal** parte da solo solo al login. Prima di "Applica su Unreal" l'app verifica in sottofondo che Unreal non sia stato modificato da altri dopo l'ultima lettura (altrimenti avvisa).
- Il `.bat` dell'agente installa Node.js da solo se manca. Le notifiche "X ha modificato…" mostrano il pallino dell'utente.

## Server con password e invio automatico (v0.2.7)
- Sul NAS crea accanto a `docker-compose.yml` un file `.env` (modello: `.env.example`) con `HG_API_TOKEN=<stringa lunga e casuale>`, poi `docker compose pull && docker compose up -d`. Da quel momento chi apre il sito inserisce la password una volta (il browser la ricorda); se la cambi, tutti la reinseriscono.
- Sul PC dell'app locale, nel `.env`: `HG_REMOTE_URL=https://hgdb.fplinio.it` e `HG_REMOTE_TOKEN=<la stessa password>`. Da allora ogni modifica (e i media) arriva da sola sul server, solo le righe cambiate, anche agli orari 08:00, 13:00, 19:00 (ora italiana). L'invio verso Unreal resta un clic.

## Sincronizzazione a due vie (v0.2.8)
Lavori in locale come se fossi sul server: le tue modifiche arrivano al server e quelle dei colleghi arrivano da te (ogni 20 secondi), sempre solo le righe cambiate. Se la stessa riga è cambiata da entrambe le parti compare un avviso rosso su **Impostazioni → Sincronizzazione con il server**: scegli "Mantieni la mia" o "Prendi quella del server". Il commit/push serve solo per le novità del codice, non per i dati. In Impostazioni ci sono anche i **backup** del database (giornalieri alle 03:00, a mano, e prima di ogni "Applica su Unreal"). Il pulsante rosso **Da risolvere** elenca gli errori dei dati.

## Tutti i dati del gioco collegati a Unreal (v0.2.31)
**Scrivi Unreal** apre il confronto fra app e progetto, una sezione alla volta: entità, moduli, corpi nave, cargo, item, quest, passi, identities, stazioni, DA_SUI, eventi e testi. Per ogni valore scegli se prenderlo da Unreal o inviarlo. Gli invii restano in memoria nell'Editor: li salvi tu. Cosa si può inviare e cosa è solo lettura: `docs/STATO-ATTUALE.md`.

## Pawn e avamposti collegati a Unreal (v0.2.29)
Con l'agente avviato e l'Editor aperto, senza Play: modifica i valori nell'app, premi **Confronta con Unreal**, scegli cosa inviare o prendere e conferma. I valori arrivano nell'Editor ma non sono salvati: per tenerli premi Ctrl+Maiusc+S. In Outpost Conquest serve aperto il livello dell'avamposto; la catena inviata non cambia il gioco finché non viene collegata al livello.
