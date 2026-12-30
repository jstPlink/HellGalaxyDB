import unreal, json, base64, re

# ---------------------------------------------------------------------------
# Entities, Modules, Cargo/Loot e Items (v0.2.31): legge e aggiorna SOLO i Data Asset EDA_, SMDA_, CIDA_, LDA_ e SIDA_ gia' esistenti,
# e solo le proprieta' elencate in PROPS. Nessuna creazione, nessuna cancellazione, nessuna rinomina.
# Regola dell'utente (2026-10-12): modifiche IN MEMORIA, mai salvate: gli asset restano "sporchi", li salva l'utente.
#   run(payload_b64, apply=False)
# payload: {"rows": [{"asset", "folder" (sottocartella preferita se il nome e' doppio), "props": [nomi], "set": {prop: valore}, "was": {prop: valore letto prima}}]}
#   lettura: {"rows": {asset: {prop: valore}}, "absent": [...], "duplicates": [...], "extra": {prefisso: [asset non chiesti]}}
#   apply=True: scrive "set" se il valore in Unreal e' ancora "was"; risponde con "written" e "skipped".
# ---------------------------------------------------------------------------

BASE = '/Game/2_LOGIC/Entities/DataAssets'
ROOTS = {'EDA_': BASE + '/Entities', 'SMDA_': BASE + '/Modules', 'CIDA_': BASE + '/CargoItems', 'LDA_': BASE + '/Loots', 'SIDA_': BASE + '/Items'}
NUMBERS = set('''power_consumption quality booster_speed_multiplier stress_drive_speed_multiplier max_speed hull_integrity stress_drive_stamina fuel_capacity
fuel_consumption stress_drive_fuel_consumption speed_increment stress_drive_stamina_consumption boost_charge_consumption slot_number liquid_fuel_capacity range
rotation_speed speed hull_damage shield_damage organic_damage ghost_damage ammo_magazine_size rate charge_time base_damage_min base_damage_max
projectile_speed projectile_accuracy projectile_range heat_generation attraction_range incorporated rotable_structure
translational_force torque booster_multiplier stress_drive_multiplier power_generated max_power max_connections heat_dissipation max_heat scanner_range
scanner_recharge_time scanner_duration shield_integrity time_before_start_recharging unit_recharge_time attraction_force max_ais_slots power_consumption_per_ai
max_warp_speed mineral_fuel_consumption warp_radar_range max_sonic_matter max_boost_charge boost_recharge_rate recovery_threshold_percent'''.split())
TEXTS, ENUMS, OBJECTS = ('label', 'brief_description'), ('entity_type', 'base_rarity'), {'icon': 'Texture2D', 'producer_icon': 'Texture2D', 'static_mesh': 'StaticMesh'}
PROPS = {
    'EDA_': set(TEXTS) | set(ENUMS) | {'base_price', 'icon', 'producer_icon'},
    'SMDA_': NUMBERS | {'static_mesh'},
    'CIDA_': {'stack_value'},
    'LDA_': {'attractable', 'force_to_inspect'},
    'SIDA_': NUMBERS,
}
AR = unreal.AssetRegistryHelpers.get_asset_registry()
index = {}


def plain(v):
    if v is None or isinstance(v, (bool, int)):
        return v
    if isinstance(v, float):
        return float('%.6g' % v)
    if isinstance(v, unreal.EnumBase):
        return re.sub(r'^ENT_[A-Z]+_', '', v.name)
    if isinstance(v, unreal.Object):
        # un'icona che non e' un'immagine (materiale) si mostra ma non si sostituisce
        return v.get_name() if v.get_class().get_name() in OBJECTS.values() else {'other': v.get_class().get_name() + ' ' + v.get_name()}
    return unreal.TextLibrary.conv_text_to_string(v)


def by_name(cls, name):
    if cls not in index:
        index[cls] = {}
        flt = unreal.ARFilter(class_paths=[unreal.TopLevelAssetPath('/Script/Engine', cls)], package_paths=['/Game'], recursive_paths=True)
        for a in AR.get_assets(flt):
            index[cls].setdefault(str(a.asset_name), []).append(a)
    hit = index[cls].get(name, [])
    if len(hit) != 1:
        raise ValueError('%s trovata %d volte: %s' % (cls, len(hit), name))
    return hit[0].get_asset()


def typed(prop, cur, v, asset_name):
    if prop in TEXTS:
        ns = 'Entity_ID__' + prop
        return unreal.NSLOCTEXT(ns, ns + '_' + asset_name, str(v))
    if prop in ENUMS:
        t = type(cur)
        hit = [n for n in dir(t) if n.isupper() and isinstance(getattr(t, n), t) and re.sub(r'^ENT_[A-Z]+_', '', n) == str(v).upper()]
        if len(hit) != 1:
            raise ValueError('valore sconosciuto: ' + str(v))
        return getattr(t, hit[0])
    if prop in OBJECTS:
        if cur is not None and cur.get_class().get_name() != OBJECTS[prop]:
            raise ValueError('in Unreal c\'e\' ' + cur.get_class().get_name() + ', non lo sostituisco')
        return by_name(OBJECTS[prop], str(v))
    if isinstance(cur, bool):
        return bool(v)
    if isinstance(cur, int):
        if float(v) != int(float(v)):
            raise ValueError('in Unreal serve un numero intero')
        return int(float(v))
    return float(v)


def run(payload_b64, apply=False):
    p = json.loads(base64.b64decode(payload_b64).decode('utf-8'))
    out = {'rows': {}, 'absent': [], 'duplicates': [], 'extra': {}, 'missing': [], 'written': [], 'skipped': [], 'unsaved': [], 'not_dirty': [], 'error': ''}
    if apply and unreal.get_editor_subsystem(unreal.LevelEditorSubsystem).is_in_play_in_editor():
        out['error'] = 'play'
        print(json.dumps(out))
        return
    asked, found, touched = set(str(r['asset']) for r in p['rows']), {}, set()
    for prefix in sorted(set(m.group(1) for m in (re.match(r'^([A-Z]+_)', a) for a in asked) if m and m.group(1) in ROOTS)):
        for a in AR.get_assets(unreal.ARFilter(package_paths=[ROOTS[prefix]], recursive_paths=True)):
            n = str(a.asset_name)
            if not n.startswith(prefix) or str(a.asset_class_path.asset_name) == 'ObjectRedirector':
                continue
            if n in asked:
                found.setdefault(n, []).append(a)
            else:
                out['extra'].setdefault(prefix, []).append(n)
    with unreal.ScopedEditorTransaction('HellGalaxyDB: dati del gioco'):
        for r in p['rows']:
            name = str(r['asset'])
            prefix = (re.match(r'^([A-Z]+_)', name) or [''])[0]
            hits = found.get(name, [])
            if len(hits) > 1:
                best = [a for a in hits if str(a.package_path).split('/')[-1] == str(r.get('folder', ''))]
                out['duplicates'].append(name)
                hits = best if len(best) == 1 else []
                if not hits:
                    continue
            asset = hits[0].get_asset() if hits else None
            if asset is None:
                out['absent'].append(name)
                continue
            vals = {}
            for k in r.get('props', []):
                if k not in PROPS[prefix]:
                    continue
                try:
                    vals[k] = plain(asset.get_editor_property(k))
                except Exception:
                    out['missing'].append(name + '.' + k)
            out['rows'][name] = vals
            if not apply:
                continue
            for k, v in r.get('set', {}).items():
                try:
                    if k not in PROPS[prefix]:
                        raise ValueError('proprieta\' non modificabile dall\'app')
                    cur = asset.get_editor_property(k)
                    if plain(cur) != r.get('was', {}).get(k):
                        raise ValueError('in Unreal il valore \u00e8 cambiato dopo il confronto')
                    asset.set_editor_property(k, typed(k, cur, v, name))
                    touched.add(str(hits[0].package_name))
                    out['written'].append({'asset': name, 'prop': k, 'value': plain(asset.get_editor_property(k))})
                except Exception as ex:
                    out['skipped'].append({'asset': name, 'prop': k, 'reason': str(ex)[:160]})
    dirty = set(str(x.get_name()) for x in unreal.EditorLoadingAndSavingUtils.get_dirty_content_packages())
    out['unsaved'] = sorted(d.split('/')[-1] for d in dirty if d.startswith(BASE + '/'))
    out['not_dirty'] = sorted(t.split('/')[-1] for t in touched if t not in dirty)
    print(json.dumps(out))
