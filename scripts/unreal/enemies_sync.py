import unreal, json, base64, re

# ---------------------------------------------------------------------------
# Pawn semplificati e Combat Styles (v0.2.29): legge e aggiorna SOLO i Data Asset DA_<ID pawn>, DA_HsStyle_<stile> e
# DA_HsEnemyDefaults in /Game/1_DEV/SimplifiedEnemies. Nessuna creazione, nessuna cancellazione.
# Regola dell'utente (2026-10-12): modifiche in blocco IN MEMORIA, mai salvate: gli asset restano "sporchi", li salva l'utente.
#   run(payload_b64, apply=False)
# payload: {"pawns": [{"id", "fields": [nomi C++], "set": {campo: valore}, "was": {campo: valore letto prima}}], "styles": [uguale]}
#   lettura: {"pawns": {id: {campo: valore} | null}, "styles": {...}, "extra": [ID di Data Asset non chiesti]}
#   apply=True: scrive i campi di "set" se il valore in Unreal e' ancora quello di "was"; risponde con "written" e "skipped".
# ---------------------------------------------------------------------------

FOLDER = '/Game/1_DEV/SimplifiedEnemies'
LOOT_CLASS = 'CPP_DA_CollectablesRules'
EAL = unreal.EditorAssetLibrary
NESTED = {'VanishEnabled': 'enabled', 'VanishInterval': 'interval', 'VanishDuration': 'duration', 'VanishOpacity': 'opacity'}  # campi della struct Vanish dei fantasmi


def snake(k):
    k = re.sub(r'^b(?=[A-Z])', '', k)
    return re.sub(r'([a-z])([A-Z])', r'\1_\2', k).lower()


def norm(s):
    return re.sub(r'[^a-z0-9]', '', str(s).lower())


def plain(v):
    if v is None:
        return 'None'
    if isinstance(v, bool) or isinstance(v, int):
        return v
    if isinstance(v, float):
        return float('%.6g' % v)
    if isinstance(v, unreal.EnumBase):
        return v.name
    if isinstance(v, unreal.Vector2D):
        return [float('%.6g' % v.x), float('%.6g' % v.y)]
    if isinstance(v, unreal.Object):
        return v.get_name()
    return str(v)


def enum_value(cur, text):
    t = type(cur)
    names = [n for n in dir(t) if n.isupper() and isinstance(getattr(t, n), t)]
    hit = [n for n in names if norm(n) == norm(text)] or [n for n in names if n.endswith('_' + text)]
    if len(hit) != 1:
        raise ValueError('valore sconosciuto: ' + str(text))
    return getattr(t, hit[0])


def loot(name):
    if name == 'None':
        return None
    ar = unreal.AssetRegistryHelpers.get_asset_registry()
    flt = unreal.ARFilter(class_paths=[unreal.TopLevelAssetPath('/Script/HauntedSpace', LOOT_CLASS)], package_paths=['/Game'], recursive_paths=True, recursive_classes=True)
    hit = [a for a in ar.get_assets(flt) if str(a.asset_name) == name]
    if len(hit) != 1:
        raise ValueError('regola del bottino trovata %d volte: %s' % (len(hit), name))
    return hit[0].get_asset()


def typed(cur, v):
    if isinstance(cur, unreal.EnumBase):
        return enum_value(cur, v)
    if isinstance(cur, bool):
        return bool(v)
    if isinstance(cur, int):
        return int(v)
    if isinstance(cur, float):
        return float(v)
    if isinstance(cur, unreal.Vector2D):
        return unreal.Vector2D(float(v[0]), float(v[1]))
    return str(v)


ATTACK = ['Type', 'Damage', 'Stun', 'Push', 'Range', 'Interval', 'WindUp', 'Duration', 'Speed', 'BeamLength']


def read_attacks(owner):
    return [dict((k, plain(a.get_editor_property(snake(k)))) for k in ATTACK) for a in owner.get_editor_property('special_attacks')]


def make_attacks(owner, rows):
    old, out = list(owner.get_editor_property('special_attacks')), []
    for i, row in enumerate(rows):
        s = old[i].copy() if i < len(old) else unreal.HsSpecialAttack()
        for k in ATTACK:
            if row.get(k) is not None:  # null = campo che quell'attacco non usa
                s.set_editor_property(snake(k), typed(s.get_editor_property(snake(k)), row[k]))
        out.append(s)
    return out


def get(owner, k):
    if k in NESTED:
        return plain(owner.get_editor_property('vanish').get_editor_property(NESTED[k]))
    return read_attacks(owner) if k == 'SpecialAttacks' else plain(owner.get_editor_property(snake(k)))


def put(owner, k, v):
    if k in NESTED:
        s = owner.get_editor_property('vanish').copy()
        s.set_editor_property(NESTED[k], typed(s.get_editor_property(NESTED[k]), v))
        owner.set_editor_property('vanish', s)
        return
    if k == 'SpecialAttacks':
        val = make_attacks(owner, v)
    elif k == 'LootRule':
        val = loot(v)
    else:
        val = typed(owner.get_editor_property(snake(k)), v)
    owner.set_editor_property(snake(k), val)


def handle(asset, path, it, out, apply):
    # gli stili tengono i numeri in una struct: si modifica una copia e la si riassegna
    pid = it['id']
    box = asset.get_editor_property('settings') if isinstance(asset, unreal.HsCombatStyle) else None
    vals = {}
    for k in it.get('fields', []):
        try:
            vals[k] = get(box if box is not None else asset, k)
        except Exception:
            out['missing'].append(pid + '.' + k)
    if not apply:
        return vals
    changed = False
    for k, v in it.get('set', {}).items():
        try:
            o = box if box is not None else asset
            if get(o, k) != it.get('was', {}).get(k):
                out['skipped'].append({'id': pid, 'key': k, 'reason': 'in Unreal il valore \u00e8 cambiato dopo il confronto'})
                continue
            put(o, k, v)
            out['written'].append({'id': pid, 'key': k, 'value': get(o, k)})
            out['touched'].add(path)
            changed = True
        except Exception as ex:
            out['skipped'].append({'id': pid, 'key': k, 'reason': str(ex)[:160]})
    if changed and box is not None:
        asset.set_editor_property('settings', box)
    return vals


def run(payload_b64, apply=False):
    p = json.loads(base64.b64decode(payload_b64).decode('utf-8'))
    out = {'pawns': {}, 'styles': {}, 'extra': [], 'missing': [], 'written': [], 'skipped': [], 'touched': set(), 'unsaved': [], 'error': ''}
    if apply and unreal.get_editor_subsystem(unreal.LevelEditorSubsystem).is_in_play_in_editor():
        out['error'] = 'play'
    else:
        with unreal.ScopedEditorTransaction('HellGalaxyDB: valori dei pawn'):
            for kind in ('pawns', 'styles'):
                for it in p.get(kind, []):
                    pid = str(it['id'])
                    if not re.match(r'^[A-Za-z0-9_]{1,80}$', pid):
                        continue
                    name = 'DA_' + pid if kind == 'pawns' else ('DA_HsEnemyDefaults' if pid == 'Common' else 'DA_HsStyle_' + pid)
                    path = FOLDER + '/' + name
                    asset = EAL.load_asset(path) if EAL.does_asset_exist(path) else None
                    out[kind][pid] = handle(asset, path, it, out, apply) if asset else None
        if not apply:
            known = set('DA_' + str(i['id']) for i in p.get('pawns', []))
            for a in EAL.list_assets(FOLDER, recursive=False):
                n = a.split('.')[-1]
                if re.match(r'^DA_(RD|CR|GH)_', n) and n not in known:
                    out['extra'].append(n[3:])
        dirty = set(str(x.get_name()) for x in unreal.EditorLoadingAndSavingUtils.get_dirty_content_packages())
        out['unsaved'] = sorted(d.split('/')[-1] for d in dirty if d.startswith(FOLDER + '/'))
        out['not_dirty'] = sorted(t.split('/')[-1] for t in out['touched'] if t not in dirty)
    del out['touched']
    print(json.dumps(out))
