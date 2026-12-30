import unreal, json, base64, re

# ---------------------------------------------------------------------------
# Data Asset del gioco (v0.2.31): Entities, Modules, Cargo/Loot e Items, quest e passi, identities, schede DA_SUI delle stazioni.
# Legge e aggiorna SOLO asset gia' esistenti e solo le proprieta' in ROOTS. Nessuna creazione, cancellazione o rinomina.
# Regola dell'utente (2026-10-12): modifiche IN MEMORIA, mai salvate: gli asset restano "sporchi", li salva l'utente.
#   run(payload_b64, apply=False)
# payload: {"rows": [{"id" (chiave della risposta, di norma il nome), "root", "asset", "folder" (preferita se il nome e' doppio),
#            "find" (solo identity: {"names", "guid", "event"}), "props": [nomi], "set": {prop: valore}, "was": {prop: valore letto prima}}], "all": root da leggere per intero}
#   lettura: {"rows": {id: {prop: valore}}, "names": {id: asset}, "absent", "duplicates", "extra": {root: [asset non chiesti]}, "missing"}
#   apply=True: scrive "set" se il valore in Unreal e' ancora "was"; risponde con "written" e "skipped".
# I testi conservano namespace e chiave: altrimenti si staccano le traduzioni.
# ---------------------------------------------------------------------------

BASE = '/Game/2_LOGIC/Entities/DataAssets'
IDA = '/Game/2_LOGIC/IdentityDataAssets'
QUEST = '/Game/4_LVLPRESETS/Quests/Manual'
NUMBERS = '''power_consumption quality booster_speed_multiplier stress_drive_speed_multiplier max_speed hull_integrity stress_drive_stamina fuel_capacity
fuel_consumption stress_drive_fuel_consumption speed_increment stress_drive_stamina_consumption boost_charge_consumption slot_number liquid_fuel_capacity range
rotation_speed speed hull_damage shield_damage organic_damage ghost_damage ammo_magazine_size rate charge_time base_damage_min base_damage_max
projectile_speed projectile_accuracy projectile_range heat_generation attraction_range incorporated rotable_structure
translational_force torque booster_multiplier stress_drive_multiplier power_generated max_power max_connections heat_dissipation max_heat scanner_range
scanner_recharge_time scanner_duration shield_integrity time_before_start_recharging unit_recharge_time attraction_force max_ais_slots power_consumption_per_ai
max_warp_speed mineral_fuel_consumption warp_radar_range max_sonic_matter max_boost_charge boost_recharge_rate recovery_threshold_percent'''
# root -> (cartella, prefisso del nome, classe ('' = tutte), proprieta' ammesse)
ROOTS = {
    'EDA_': (BASE + '/Entities', 'EDA_', '', 'label brief_description entity_type base_rarity base_price icon producer_icon'),
    'SMDA_': (BASE + '/Modules', 'SMDA_', '', NUMBERS + ' static_mesh'),
    'CIDA_': (BASE + '/CargoItems', 'CIDA_', '', 'stack_value'),
    'LDA_': (BASE + '/Loots', 'LDA_', '', 'attractable force_to_inspect'),
    'SIDA_': (BASE + '/Items', 'SIDA_', '', NUMBERS),
    'quest': (QUEST, '', 'CPP_QS_QuestChain', 'suggested_level repeatable quest_chain_lock_conditions quest_chain_pre_requisite rewards title motto description quest_chain_logic quest_chain_giver quest_chain_label auto_accept auto_track'),
    'step': (QUEST, '', 'CPP_QS_Quest', 'on_activate_actions on_complete_actions fail_event wait_event_before_panel description_override'),
    'task': (QUEST, '', 'CPP_QS_Task', 'task_text'),
    'identity': (IDA, '', 'CPP_IdentityAsset', 'guid event_id label identity_type faction identity_widget cartography_rule reach_point_behaviour add_faction_to_event_id'),
    'widget': (IDA, '', 'CPP_IdentityWidget', '''can_assign_identity_widget force_show force_show_details_too force_show_with_distance hide_with_integrity_perc show_distance ignore_radar_range
        lockable_by_radar show_offscreen_indicator show_on_scan_only show_details_only max_dist_to_show max_dist_to_show_details max_distance_to_force integrity_perc_to_hide min_scale max_scale
        min_scale_distance max_scale_distance show_discovered_notification occlusion_rule on_scan_behavior'''),
    'reach': (IDA, '', 'CPP_IdentityReachPointBehaviour', 'is_trigger range default_state ignore_game_state'),
    'carto': (IDA, '', 'CPP_IdentityCartographyRule', 'cartography_rule low_poly_scale_multiplier never_hide_in3d_map show_icon_in3d_map'),
    'sui': ('/Game/4_LVLPRESETS/StationUnlockInfo', '', 'CPP_DA_SpaceStationUnlockInfo', 'unlocked_entities'),
}
PROPS = dict((k, set(v[3].split())) for k, v in ROOTS.items())
READ_ONLY = {'tasks', 'internal_items', 'guid', 'event_id', 'space_station_id'}   # si leggono, non si scrivono
OBJECTS = {'icon': 'Texture2D', 'producer_icon': 'Texture2D', 'static_mesh': 'StaticMesh'}
LINKS = {'identity_widget': 'widget', 'cartography_rule': 'carto', 'reach_point_behaviour': 'reach'}
TEXT_KEYS = {   # namespace e chiave di un testo che oggi non ne ha: le stesse regole degli importatori dal foglio
    'label': lambda a, n: ('Entity_ID__label', 'Entity_ID__label_' + n) if n.startswith('EDA_') else ('LabelIdentity', str(a.get_editor_property('event_id'))),
    'brief_description': lambda a, n: ('Entity_ID__brief_description', 'Entity_ID__brief_description_' + n),
    'title': lambda a, n: ('QuestChainTitle', n + '_Title'), 'motto': lambda a, n: ('QuestChainMotto', n + '_Motto'),
    'description': lambda a, n: ('QuestChainDescription', n + '_Description'), 'description_override': lambda a, n: ('QuestDescriptionOverride', n + '_DescriptionOverride'),
    'task_text': lambda a, n: ('QuestTask', n),
}
AR = unreal.AssetRegistryHelpers.get_asset_registry()
index, listed = {}, {}


def enum_name(v):
    return re.sub(r'^ENT_[A-Z]+_', '', v.name)


def plain(v):
    if v is None or isinstance(v, (bool, int, str)):
        return v
    if isinstance(v, float):
        return float('%.6g' % v)
    if isinstance(v, unreal.EnumBase):
        return enum_name(v)
    if isinstance(v, unreal.Object):
        c = v.get_class().get_name()
        # un'icona che non e' un'immagine (materiale) si mostra ma non si sostituisce
        return v.get_name() if c in OBJECTS.values() or c.startswith('CPP_') else {'other': c + ' ' + v.get_name()}
    if isinstance(v, unreal.Text):
        return unreal.TextLibrary.conv_text_to_string(v)
    return [plain(x) for x in v]


def read(asset, k):
    if k == 'tasks':
        return [{'id': t.get_name(), 'text': plain(t.get_editor_property('task_text')), 'events': plain(t.get_editor_property('event_id')),
                 'n': t.get_editor_property('repetitions'), 'arg': str(t.get_editor_property('string_value_specifier'))} for t in asset.get_editor_property('tasks') if t]
    if k == 'internal_items':
        out = []
        for e in asset.get_editor_property('extensions'):
            if e and e.get_class().get_name() == 'BPO_SmlE_AddItem_C':
                for r in e.get_editor_property('AddSmlRequests'):
                    c = r.get_editor_property('SMLClass')
                    if c:
                        out.append(re.sub(r'^SML_SI_|_C$', '', c.get_name()))
        return out
    return plain(asset.get_editor_property(k))


def assets_of(root):
    if root not in listed:
        path, prefix, cls, _ = ROOTS[root]
        listed[root] = [a for a in AR.get_assets(unreal.ARFilter(package_paths=[path], recursive_paths=True))
                        if str(a.asset_name).startswith(prefix) and str(a.asset_class_path.asset_name) != 'ObjectRedirector' and (not cls or str(a.asset_class_path.asset_name) == cls)]
    return listed[root]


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


def by_root(root, name):
    hit = [a for a in assets_of(root) if str(a.asset_name) == name]
    if len(hit) != 1:
        raise ValueError('asset trovato %d volte: %s' % (len(hit), name))
    return hit[0].get_asset()


def typed(asset, prop, cur, v, name):
    if prop in TEXT_KEYS:
        if unreal.TextLibrary.text_is_from_string_table(cur):
            raise ValueError('il testo viene da una tabella di testi di Unreal')
        key = unreal.TextLibrary.get_text_id(cur) or TEXT_KEYS[prop](asset, name)
        if '[' in str(key[0]):
            raise ValueError('testo con una chiave speciale di Unreal: cambialo nell\'Editor')
        return unreal.NSLOCTEXT(str(key[0]), str(key[1]), str(v))
    if isinstance(cur, unreal.EnumBase):
        t, want = type(cur), str(v).upper()
        names = [n for n in dir(t) if n.isupper() and isinstance(getattr(t, n), t)]
        hit = [n for n in names if n == want] or [n for n in names if re.sub(r'^ENT_[A-Z]+_', '', n) == want]
        if len(hit) != 1:
            raise ValueError('valore sconosciuto: ' + str(v))
        return getattr(t, hit[0])
    if prop in OBJECTS:
        if cur is not None and cur.get_class().get_name() != OBJECTS[prop]:
            raise ValueError('in Unreal c\'e\' ' + cur.get_class().get_name() + ', non lo sostituisco')
        return by_name(OBJECTS[prop], str(v))
    if prop in LINKS:
        return by_root(LINKS[prop], str(v))
    if prop == 'unlocked_entities':
        return [by_root('EDA_', str(n)) for n in v]
    if isinstance(v, list):
        return [str(x) for x in v]
    if isinstance(cur, bool):
        return bool(v)
    if isinstance(cur, str):
        return str(v)
    if isinstance(cur, int):
        if float(v) != int(float(v)):
            raise ValueError('in Unreal serve un numero intero')
        return int(float(v))
    return float(v)


def identities(rows, out):
    # nome dell'asset se l'EventID coincide, poi GUID, poi EventID (solo se unici), infine il nome da solo
    names, guids, events = {}, {}, {}
    for a in assets_of('identity'):
        o = a.get_asset()
        names[str(a.asset_name)] = a
        guids.setdefault(str(o.get_editor_property('guid')).lower(), []).append(a)
        events.setdefault(str(o.get_editor_property('event_id')), []).append(a)
    found = {}
    for r in rows:
        f = r['find']
        n = [names[x] for x in f['names'] if x in names]
        same = [a for a in n if str(a.get_asset().get_editor_property('event_id')) == f['event']]
        g, e = guids.get(f['guid'].lower(), []) if f['guid'] else [], events.get(f['event'], []) if f['event'] else []
        hit = same or (g if len(g) == 1 else []) or (e if len(e) == 1 else []) or n
        if hit:
            found[r['id']] = hit[:1]
        elif len(g) > 1 or len(e) > 1:
            out['duplicates'].append(r['id'])
    return found


def run(payload_b64, apply=False):
    p = json.loads(base64.b64decode(payload_b64).decode('utf-8'))
    out = {'rows': {}, 'names': {}, 'absent': [], 'duplicates': [], 'extra': {}, 'missing': [], 'written': [], 'skipped': [], 'unsaved': [], 'not_dirty': [], 'error': ''}
    if apply and unreal.get_editor_subsystem(unreal.LevelEditorSubsystem).is_in_play_in_editor():
        out['error'] = 'play'
        print(json.dumps(out))
        return
    if p.get('all'):
        p['rows'] = [{'asset': str(a.asset_name), 'root': p['all'], 'props': p['props']} for a in assets_of(p['all'])]
    for r in p['rows']:
        r.setdefault('root', (re.match(r'^([A-Z]+_)', str(r.get('asset'))) or ['', ''])[1])
        r.setdefault('id', r.get('asset'))
    found = {}
    for root in sorted(set(r['root'] for r in p['rows'])):
        mine = [r for r in p['rows'] if r['root'] == root]
        look = [r for r in mine if 'find' in r]
        if look:
            found.update(identities(look, out))
        here = {}
        for a in assets_of(root):
            here.setdefault(str(a.asset_name), []).append(a)
        lower = {}   # i nomi in Unreal non distinguono le maiuscole: il foglio dei testi scrive "sy01q10", l'asset e' "SY01Q10"
        for n in here:
            lower.setdefault(n.lower(), []).extend(here[n])
        for r in mine:
            if 'find' not in r:
                found[r['id']] = here.get(str(r['asset'])) or lower.get(str(r['asset']).lower(), [])
        used = set(str(a.asset_name) for r in mine for a in found.get(r['id'], []))
        rest = sorted(n for n in here if n not in used)
        if rest:
            out['extra'][root] = rest
    touched = set()
    with unreal.ScopedEditorTransaction('HellGalaxyDB: dati del gioco'):
        for r in p['rows']:
            rid, root = r['id'], r['root']
            hits = found.get(rid, [])
            if len(hits) > 1:
                best = [a for a in hits if str(a.package_path).split('/')[-1] == str(r.get('folder', ''))]
                out['duplicates'].append(rid)
                hits = best if len(best) == 1 else []
                if not hits:
                    continue
            asset = hits[0].get_asset() if hits else None
            if asset is None:
                if rid not in out['duplicates']:
                    out['absent'].append(rid)
                continue
            name = out['names'][rid] = str(hits[0].asset_name)
            vals = {}
            for k in r.get('props', []):
                if k not in PROPS[root] and k not in READ_ONLY:
                    continue
                try:
                    vals[k] = read(asset, k)
                except Exception:
                    out['missing'].append(name + '.' + k)
            out['rows'][rid] = vals
            if not apply:
                continue
            for k, v in r.get('set', {}).items():
                try:
                    if k not in PROPS[root] or k in READ_ONLY:
                        raise ValueError('proprieta\' non modificabile dall\'app')
                    cur = asset.get_editor_property(k)
                    if plain(cur) != r.get('was', {}).get(k):
                        raise ValueError('in Unreal il valore \u00e8 cambiato dopo il confronto')
                    asset.set_editor_property(k, typed(asset, k, cur, v, name))
                    touched.add(str(hits[0].package_name))
                    out['written'].append({'asset': rid, 'prop': k, 'value': plain(asset.get_editor_property(k))})
                except Exception as ex:
                    out['skipped'].append({'asset': rid, 'prop': k, 'reason': str(ex)[:160]})
    dirty = set(str(x.get_name()) for x in unreal.EditorLoadingAndSavingUtils.get_dirty_content_packages())
    paths = tuple(set(ROOTS[r['root']][0] + '/' for r in p['rows'] if r['root'] in ROOTS))
    out['unsaved'] = sorted(d.split('/')[-1] for d in dirty if paths and d.startswith(paths))
    out['not_dirty'] = sorted(t.split('/')[-1] for t in touched if t not in dirty)
    print(json.dumps(out))
