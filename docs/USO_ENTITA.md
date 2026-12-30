# Uso delle entità in Unreal (sola lettura)

Verificato sui file del progetto e sull'Editor; niente è stato modificato. Controllo del 2026-12-30.

## Conteggi per insieme

| Insieme | NON USATA | DUBBIA | USATA |
|---|---|---|---|
| zero | 99 | 23 | 8 |
| loc | 8 | 2 | 7 |
| stack | 5 | 0 | 22 |
| supply | 22 | 0 | 4 |
| module-no-row | 20 | 10 | 6 |
| mod01c | 1 | 0 | 0 |

## USATE: 43

| Entità | Motivo | Asset |
|---|---|---|
| BODY16-IronScaleRust | in vendita: IsAlwaysPresentInStations, sblocco ["EV_QE_SY01Q13"] | 7 |
| BODY17-GoldWingsDust | in vendita: IsAlwaysPresentInStations, sblocco ["EV_QE_SY01Q14"] | 7 |
| BoosterGenerator_L | citata da asset di gioco | 7 |
| BoosterGenerator_M | citata da asset di gioco | 7 |
| BoosterGenerator_S | citata da asset di gioco | 7 |
| BoosterGenerator_XS | citata da asset di gioco | 7 |
| COL-StationSupply_A | citata da asset di gioco; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| COL-StationSupply_X | citata da asset di gioco; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| COL-StationSupply_Y | citata da asset di gioco; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| COL-StationSupply_Z | citata da asset di gioco; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| MOD00-BladeShipEngine | citata da asset di gioco | 7 |
| MOD00-EagleShipEngine | citata da asset di gioco | 7 |
| MOD00-FlyShipEngine | citata da asset di gioco | 7 |
| MOD00-GoldWingsShipEngine | citata da asset di gioco | 7 |
| MOD00-HeliconShipEngine | citata da asset di gioco | 7 |
| MOD00-IronScaleShipEngine | citata da asset di gioco | 7 |
| MOD00a-InternalEngine_01 | citata da asset di gioco | 7 |
| MOD03b-Engine_L_Poor | in vendita: IsAlwaysPresentInStations, sblocco ["EV_CC_CUT_ERAST_DIALOGUE"] | 7 |
| MOD04-Cargo_S | citata da asset di gioco | 8 |
| MOD10a-IntLaser | citata da asset di gioco | 7 |
| MOD37-StdToolbox | citata da asset di gioco | 9 |
| MOD56-Organic_S | citata da asset di gioco | 7 |
| MOD56c-Organic_Starting | citata da asset di gioco | 7 |
| MOD64-BladeEngine | in vendita: IsAlwaysPresentInStations, sblocco ["EV_QE_SY01Q26"] | 7 |
| MOD65-BladeLaser | in vendita: IsAlwaysPresentInStations, sblocco ["EV_QE_SY01Q31"] | 7 |
| MOD67-BladeRocketLauncher | in vendita: IsAlwaysPresentInStations, sblocco ["EV_QE_QMIN04"] | 7 |
| MOD70-HeliconEngine_Premium | in vendita: IsAlwaysPresentInStations, sblocco ["EV_QE_SY04Q09"] | 7 |
| MOD71-HeliconGatling_Premium | in vendita: IsAlwaysPresentInStations, sblocco ["EV_QE_SY04Q08"] | 7 |
| MOD74-RadiantLaser_L | in vendita: IsAlwaysPresentInStations, sblocco ["EV_QE_SY01Q14"] | 7 |
| MOD75-DragonThrust_M | in vendita: IsAlwaysPresentInStations, sblocco ["EV_QE_SY01Q13"] | 7 |
| MOD76-BlastLaser_S | in vendita: IsAlwaysPresentInStations, sblocco ["EV_IC_INT-StationRec-Marianan"] | 7 |
| MOD77-LaserSpike_S | in vendita: IsAlwaysPresentInStations, sblocco ["EV_IC_INT-MugaiHub_SY01Q00"] | 7 |
| MOD78-RageGun_S | in vendita: IsAlwaysPresentInStations, sblocco ["EV_IC_INT-StationRec-Prometheus"] | 7 |
| PY-P2_DP1_GoldPylon_M | in vendita: IsAlwaysPresentInStations, sblocco ["EV_QE_SY01Q14"] | 7 |
| PY-P3_P3_S | in vendita: IsAlwaysPresentInStations, sblocco [] | 7 |
| PY_P2-DP1_IronPylon_M | in vendita: IsAlwaysPresentInStations, sblocco ["EV_QE_SY01Q13"] | 7 |
| SonicMatterCollector_S | citata da asset di gioco | 7 |
| TestHeatSink | citata da asset di gioco | 7 |
| TestPowPlan | citata da asset di gioco | 7 |
| TestRadar | citata da asset di gioco | 7 |
| TestSecEng | citata da asset di gioco | 7 |
| TestShieldGen | citata da asset di gioco | 7 |
| TestWarpDrive | citata da asset di gioco | 7 |

## DUBBIE (da decidere): 29

| Entità | Motivo | Asset |
|---|---|---|
| COL-AimBoost_S | abilità consumabile (DA_PA_*) collegata a BP_Player per ID, ma nessuna fonte per ottenere l'oggetto (loot, quest, vendita) | 5 |
| COL-IC_Green_Dark | abilità consumabile (DA_PA_*) collegata a BP_Player per ID, ma nessuna fonte per ottenere l'oggetto (loot, quest, vendita) | 5 |
| COL-IC_Red_Light | abilità consumabile (DA_PA_*) collegata a BP_Player per ID, ma nessuna fonte per ottenere l'oggetto (loot, quest, vendita) | 5 |
| COL-IC_White_Light | abilità consumabile (DA_PA_*) collegata a BP_Player per ID, ma nessuna fonte per ottenere l'oggetto (loot, quest, vendita) | 5 |
| COL-RocketsRecharge | abilità consumabile (DA_PA_*) collegata a BP_Player per ID, ma nessuna fonte per ottenere l'oggetto (loot, quest, vendita) | 5 |
| COL-WeaponCoolerA_L | abilità consumabile (DA_PA_*) collegata a BP_Player per ID, ma nessuna fonte per ottenere l'oggetto (loot, quest, vendita) | 5 |
| COL-WeaponCoolerA_M | abilità consumabile (DA_PA_*) collegata a BP_Player per ID, ma nessuna fonte per ottenere l'oggetto (loot, quest, vendita) | 5 |
| COL-WeaponCoolerA_S | abilità consumabile (DA_PA_*) collegata a BP_Player per ID, ma nessuna fonte per ottenere l'oggetto (loot, quest, vendita) | 5 |
| COL-WeaponCoolerB | abilità consumabile (DA_PA_*) collegata a BP_Player per ID, ma nessuna fonte per ottenere l'oggetto (loot, quest, vendita) | 5 |
| COL-WeaponOverloadA | abilità consumabile (DA_PA_*) collegata a BP_Player per ID, ma nessuna fonte per ottenere l'oggetto (loot, quest, vendita) | 5 |
| COL-WeaponOverloadB | abilità consumabile (DA_PA_*) collegata a BP_Player per ID, ma nessuna fonte per ottenere l'oggetto (loot, quest, vendita) | 5 |
| MOD04-Cargo_XS | montata solo su navi di prova in 1_DEV | 7 |
| MOD05-Cargo_M | solo nella tabella DT_PlayerCargoStart, collegata a SML_SM_Cargo | 8 |
| MOD06-Cargo_L | tabella DT_PlayerCargoStart e navi di prova in 1_DEV | 8 |
| MOD07-Gun_S_06 | solo tabelle anagrafiche, vecchio Trading; citata nei JSON delle navi in Content/6_FILES/Ships (EN-Tale); BP_SerializationManager cita quella cartella, caricamento in gioco non verificato | 8 |
| MOD11b-Laser_L_Poor | nessun uso, ma è nell'elenco dei moduli "Recycled" (Docs/Specs/OnHold/RecycledModules_Plan.md) | 7 |
| MOD16-MineDropper | riferimento da BP_ACS_Loot_COL-MinesAmmo (entità COL-MinesAmmo) | 10 |
| MOD17-SonicMatterExtractor_S | vecchie quest (Q03, TQ03, S0-QP03) non presenti nell'app e senza giver, un tutorial, una nave di prova | 8 |
| MOD18-SonicMatterExtractor_M | solo tabelle anagrafiche, vecchio Trading; citata nei JSON delle navi in Content/6_FILES/Ships (EN-Avick, EN-Lori); BP_SerializationManager cita quella cartella, caricamento in gioco non verificato | 8 |
| MOD19-SonicMatterExtractor_L | solo tabelle anagrafiche, vecchio Trading; citata nei JSON delle navi in Content/6_FILES/Ships (EN-Campbell, EN-Rave, EN-Rodolfo); BP_SerializationManager cita quella cartella, caricamento in gioco non verificato | 8 |
| MOD21b-Gatling_02_Poor | nessun uso, ma è nell'elenco dei moduli "Recycled" (Docs/Specs/OnHold/RecycledModules_Plan.md) | 7 |
| MOD23-MOAB666 | solo un pannello tutorial che scatta quando si monta il modulo | 7 |
| MOD28-HeatShield | solo un pannello tutorial che scatta quando si monta il modulo | 7 |
| MOD29-FuelTank | vecchie quest (Q19, S2-QP00) non presenti nell'app e senza giver, e un tutorial | 7 |
| MOD38-DefuseToolbox | solo un pannello tutorial che scatta quando si monta il modulo | 9 |
| MOD41a-Gatling_S_Poor | nessun uso, ma è nell'elenco dei moduli "Recycled" (Docs/Specs/OnHold/RecycledModules_Plan.md) | 7 |
| PY-P1_P1_M | solo tabelle anagrafiche, vecchio Trading; citata nei JSON delle navi in Content/6_FILES/Ships (STARTING_SHIP); BP_SerializationManager cita quella cartella, caricamento in gioco non verificato | 7 |
| PY-P1_P2_M | solo tabelle anagrafiche, vecchio Trading; citata nei JSON delle navi in Content/6_FILES/Ships (EN-Campbell); BP_SerializationManager cita quella cartella, caricamento in gioco non verificato | 7 |
| SBDY01-SuperEagle | montata solo su navi di prova in 1_DEV | 7 |

## NON USATE: 74

| Entità | Motivo | Asset |
|---|---|---|
| BODY02a-Dragon_Iron | solo tabelle anagrafiche; compare come casella nel catalogo dei corpi del CRAFTING (DT_EntityTranslations): togliendo la riga il totale scende | 7 |
| BODY02b-Dragon_Gold | solo tabelle anagrafiche; compare come casella nel catalogo dei corpi del CRAFTING (DT_EntityTranslations): togliendo la riga il totale scende | 7 |
| BODY10-IronBody | solo tabelle anagrafiche; compare come casella nel catalogo dei corpi del CRAFTING (DT_EntityTranslations): togliendo la riga il totale scende | 7 |
| BODY11-GoldBody | solo tabelle anagrafiche; compare come casella nel catalogo dei corpi del CRAFTING (DT_EntityTranslations): togliendo la riga il totale scende | 7 |
| BODY12-MaalaxmiBody | solo tabelle anagrafiche; compare come casella nel catalogo dei corpi del CRAFTING (DT_EntityTranslations): togliendo la riga il totale scende | 7 |
| BODY13-AlienBody | solo tabelle anagrafiche; compare come casella nel catalogo dei corpi del CRAFTING (DT_EntityTranslations): togliendo la riga il totale scende | 7 |
| BODY14-IronScale | solo tabelle anagrafiche; compare come casella nel catalogo dei corpi del CRAFTING (DT_EntityTranslations): togliendo la riga il totale scende | 7 |
| BODY15-GoldWings | solo tabelle anagrafiche; compare come casella nel catalogo dei corpi del CRAFTING (DT_EntityTranslations): togliendo la riga il totale scende | 7 |
| COL-AimBoost_L | solo tabelle anagrafiche | 5 |
| COL-AimBoost_M | solo tabelle anagrafiche | 5 |
| COL-EngineSphere | solo tabelle anagrafiche | 5 |
| COL-NetShieldEnhancer_L | solo tabelle anagrafiche | 5 |
| COL-NetShieldEnhancer_M | solo tabelle anagrafiche | 5 |
| COL-NetShieldEnhancer_S | solo tabelle anagrafiche | 5 |
| COL-PowerFuel_L | solo tabelle anagrafiche | 5 |
| COL-PowerFuel_M | solo tabelle anagrafiche | 5 |
| MOD00a-InternalEngine_00 | solo tabelle anagrafiche | 7 |
| MOD01-EngineLevel1_S | solo tabelle anagrafiche | 7 |
| MOD01-EngineLevel2_S | solo tabelle anagrafiche | 7 |
| MOD01-EngineLevel3_S | solo tabelle anagrafiche | 7 |
| MOD01-EngineLevel4_S | solo tabelle anagrafiche | 7 |
| MOD01-EngineLevel_S | solo tabelle anagrafiche | 7 |
| MOD01a-Engine_Iron_S | solo tabelle anagrafiche | 7 |
| MOD01c-Engine_S_Outpost | solo tabelle anagrafiche | 7 |
| MOD02d-EngineGold_M | solo tabelle anagrafiche | 7 |
| MOD02e-EngineLevel_M | solo tabelle anagrafiche | 7 |
| MOD03c-Engine_L_Premium | solo tabelle anagrafiche | 7 |
| MOD07-Gun_S_05 | solo tabelle anagrafiche, vecchio Trading | 8 |
| MOD11c-Laser_L_Premium | solo tabelle anagrafiche | 7 |
| MOD15-Gatling_03 | solo tabelle anagrafiche | 7 |
| MOD15a-IntGatling | solo tabelle anagrafiche | 7 |
| MOD15b-IntGatling | solo tabelle anagrafiche | 7 |
| MOD21c-Gatling_02_Premium | solo tabelle anagrafiche | 7 |
| MOD22-Bomb | solo tabelle anagrafiche, vecchio Trading | 8 |
| MOD24-NeptuneMissile | solo tabelle anagrafiche, vecchio Trading | 7 |
| MOD26-Shield_01 | solo tabelle anagrafiche, vecchio Trading | 5 |
| MOD27-Shield_02 | solo tabelle anagrafiche, vecchio Trading | 5 |
| MOD31-WormCargo | solo tabelle anagrafiche, vecchio Trading | 7 |
| MOD32-WormEngine | solo tabelle anagrafiche, vecchio Trading | 7 |
| MOD33-WormTail | solo tabelle anagrafiche, vecchio Trading | 7 |
| MOD34-MaalaxmiEngine_S | solo tabelle anagrafiche, vecchio Trading | 7 |
| MOD35-MaalaxmiEngine_M | solo tabelle anagrafiche, vecchio Trading | 7 |
| MOD36-MaalaxmiEngine_L | solo tabelle anagrafiche, vecchio Trading | 7 |
| MOD40-RaiderGatling01 | solo tabelle anagrafiche, vecchio Trading | 7 |
| MOD42-Gatling_M | solo tabelle anagrafiche, vecchio Trading | 7 |
| MOD51-SonicMatterShooter_M | solo tabelle anagrafiche | 7 |
| MOD52-SonicMatterShooter_L | solo tabelle anagrafiche | 7 |
| MOD53-GatlingIron_M | solo tabelle anagrafiche | 7 |
| MOD54-LaserGold_S | solo tabelle anagrafiche | 7 |
| MOD55-GatlingLevel1_S | solo tabelle anagrafiche | 7 |
| MOD55-GatlingLevel2_S | solo tabelle anagrafiche | 7 |
| MOD55-GatlingLevel3_S | solo tabelle anagrafiche | 7 |
| MOD55-GatlingLevel4_S | solo tabelle anagrafiche | 7 |
| MOD55-GatlingLevel_S | solo tabelle anagrafiche | 7 |
| MOD56-LaserLevel_S | solo tabelle anagrafiche | 7 |
| MOD57-Organic_M | solo tabelle anagrafiche | 7 |
| MOD57-RocketLauncherLevel_S | solo tabelle anagrafiche | 7 |
| MOD58-Organic_L | solo tabelle anagrafiche | 7 |
| MOD59-OrganicLevel_S | solo tabelle anagrafiche | 7 |
| MOD60-AlienGatling_S | solo tabelle anagrafiche | 7 |
| MOD61-AlienGatling_M | solo tabelle anagrafiche | 7 |
| MOD62-AlienEngine_S | solo tabelle anagrafiche | 7 |
| MOD69-HeliconGatling | solo tabelle anagrafiche | 7 |
| MOD72-GatlingGold_S | solo tabelle anagrafiche | 7 |
| MOD73-GatlingIron_S | solo tabelle anagrafiche | 7 |
| PY-P2_DP1_M | solo tabelle anagrafiche, vecchio Trading | 7 |
| PY-P3_DP1_L | solo tabelle anagrafiche, vecchio Trading | 7 |
| PY-P3_DP2_L | solo tabelle anagrafiche, vecchio Trading | 7 |
| PY-P3_DP2_M | solo tabelle anagrafiche, vecchio Trading | 7 |
| PY-P3_P3_L | solo tabelle anagrafiche, vecchio Trading | 7 |
| PY-P3_P3_M | solo tabelle anagrafiche, vecchio Trading | 7 |
| SecEng_Tier1 | solo tabelle anagrafiche | 7 |
| TestAiAugSys | solo tabelle anagrafiche, vecchio Trading | 8 |
| TestTractBeam | solo tabelle anagrafiche, vecchio Trading | 7 |

## NON USATE ma da tenere per decisione: 25

| Entità | Motivo | Asset |
|---|---|---|
| COL-StationSupply_B | solo tabelle anagrafiche, vecchio Trading, quest generate senza giver in mappa; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| COL-StationSupply_C | solo tabelle anagrafiche, vecchio Trading, quest generate senza giver in mappa; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| COL-StationSupply_D | solo tabelle anagrafiche, vecchio Trading, quest generate senza giver in mappa; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| COL-StationSupply_E | solo tabelle anagrafiche, vecchio Trading; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| COL-StationSupply_F | solo tabelle anagrafiche, vecchio Trading; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| COL-StationSupply_G | solo tabelle anagrafiche, vecchio Trading; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| COL-StationSupply_H | solo tabelle anagrafiche, vecchio Trading; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| COL-StationSupply_I | solo tabelle anagrafiche, vecchio Trading; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| COL-StationSupply_J | solo tabelle anagrafiche, vecchio Trading; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| COL-StationSupply_K | solo tabelle anagrafiche, vecchio Trading; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| COL-StationSupply_L | solo tabelle anagrafiche, vecchio Trading; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| COL-StationSupply_M | solo tabelle anagrafiche, vecchio Trading; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| COL-StationSupply_N | solo tabelle anagrafiche, vecchio Trading; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| COL-StationSupply_O | solo tabelle anagrafiche, vecchio Trading; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| COL-StationSupply_P | solo tabelle anagrafiche, vecchio Trading; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| COL-StationSupply_Q | solo tabelle anagrafiche, vecchio Trading; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| COL-StationSupply_R | solo tabelle anagrafiche, vecchio Trading; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| COL-StationSupply_S | solo tabelle anagrafiche, vecchio Trading; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| COL-StationSupply_T | solo tabelle anagrafiche, vecchio Trading; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| COL-StationSupply_U | solo tabelle anagrafiche, vecchio Trading; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| COL-StationSupply_V | solo tabelle anagrafiche, vecchio Trading; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| COL-StationSupply_W | solo tabelle anagrafiche, vecchio Trading; DA TENERE: decisione di Plinio del 2026-12-30 | 5 |
| MOD08-Gun_M | solo tabelle anagrafiche, vecchio Trading; DA TENERE: decisione di Plinio del 2026-12-30 | 8 |
| MOD66-BladeGatling | solo tabelle anagrafiche; DA TENERE: decisione di Plinio del 2026-12-30 | 7 |
| MOD68-HeliconEngine | solo tabelle anagrafiche; DA TENERE: decisione di Plinio del 2026-12-30 | 7 |

## Caricamenti composti da tenere presenti

- `CreateCargoItemFromEntityId` cerca tra tutte le entità per ID quando legge un salvataggio: un ID mancante dà un avviso e un oggetto vuoto.
- `DT_EntityTranslations`: chi elimina un asset deve togliere anche la riga. `GetMainBodyCatalogue` conta tutte le righe BODY, quindi il totale nella scheda CRAFTING cala.
- `CreateACSData.py` rigenera righe e asset dal foglio Google: vanno tolte anche lì.
- Le mesh in `3_ASSETS` non vanno eliminate: alcune sono usate da altri asset.

## Blocchi Plastic

- I blocchi esclusivi sono attivi per i `.uasset` di HellGalaxyRepo: quelli presenti partono da rami diversi e sono presi verso `/main`.
- La regola del server non è leggibile da qui; che valga anche per EDA_, BP_, DT_ e DA_ è una deduzione.
- Source control attivo nell'Editor (Plastic SCM); checkout automatico non determinato.

## B50 e B60

Scala 0.075, scafo 6.38 × 4.87 × 2.9 m (solo scafo), 2 bocche di fuoco a (2792.84, ±673.48, 1593.73).
