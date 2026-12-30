import unreal, json, base64, re

# ---------------------------------------------------------------------------
# Difficolta' (v0.2.30): legge e aggiorna SOLO /Game/2_LOGIC/Difficulty/DA_DifficultyConfig, il file usato dal gioco attuale.
# Regola dell'utente (2026-10-12): modifiche IN MEMORIA, mai salvate: le salva l'utente nell'Editor.
#   run(payload_b64, apply=False)
# payload: {"values": [{"id", "path": "Enemies.IntegrityMultiplier.Easy" (nomi C++), "set": numero, "was": numero letto prima}]}
#   lettura: {"values": {id: numero}, "missing": [id]}
#   apply=True: scrive "set" se il valore in Unreal e' ancora "was"; risponde con "written" e "skipped".
# ---------------------------------------------------------------------------

ASSET = '/Game/2_LOGIC/Difficulty/DA_DifficultyConfig'
EAL = unreal.EditorAssetLibrary


def snake(k):
    return re.sub(r'([a-z])([A-Z])', r'\1_\2', re.sub(r'^b(?=[A-Z])', '', k)).lower()


def num(v):
    return v if isinstance(v, (bool, int)) else float('%.6g' % float(v))


def get(owner, names):
    for n in names:
        owner = owner.get_editor_property(snake(n))
    return num(owner)


def put(owner, names, v):
    # le struct arrivano come copie: si modifica l'ultima e si riassegna risalendo fino all'asset
    n = snake(names[0])
    cur = owner.get_editor_property(n)
    if len(names) == 1:
        owner.set_editor_property(n, type(cur)(v))
        return
    box = cur.copy()
    put(box, names[1:], v)
    owner.set_editor_property(n, box)


def run(payload_b64, apply=False):
    p = json.loads(base64.b64decode(payload_b64).decode('utf-8'))
    out = {'values': {}, 'missing': [], 'written': [], 'skipped': [], 'unsaved': [], 'not_dirty': [], 'error': ''}
    asset = EAL.load_asset(ASSET) if EAL.does_asset_exist(ASSET) else None
    if asset is None:
        out['error'] = 'asset'
    elif apply and unreal.get_editor_subsystem(unreal.LevelEditorSubsystem).is_in_play_in_editor():
        out['error'] = 'play'
    else:
        with unreal.ScopedEditorTransaction('HellGalaxyDB: difficolta\''):
            for it in p.get('values', []):
                pid, names = str(it['id']), str(it['path']).split('.')
                try:
                    cur = get(asset, names)
                except Exception:
                    out['missing'].append(pid)
                    continue
                if not apply:
                    out['values'][pid] = cur
                elif cur != it.get('was'):
                    out['skipped'].append({'id': pid, 'reason': 'in Unreal il valore \u00e8 cambiato dopo il confronto'})
                else:
                    try:
                        put(asset, names, it['set'])
                        out['written'].append({'id': pid, 'value': get(asset, names)})
                    except Exception as ex:
                        out['skipped'].append({'id': pid, 'reason': str(ex)[:160]})
        dirty = set(str(x.get_name()) for x in unreal.EditorLoadingAndSavingUtils.get_dirty_content_packages())
        name = ASSET.split('/')[-1]
        if ASSET in dirty:
            out['unsaved'] = [name]
        elif out['written']:
            out['not_dirty'] = [name]
    print(json.dumps(out))
