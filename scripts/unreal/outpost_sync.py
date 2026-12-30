import unreal, json, base64

# ---------------------------------------------------------------------------
# Outpost Conquest (v0.2.29): confronta la catena di un avamposto con il Data Asset DA_OutpostConquest_<avamposto> e, con
# apply=True, lo crea o lo aggiorna IN MEMORIA (non salvato). NON lo assegna all'avamposto nel livello: finche' nessuno lo assegna
# il gioco non cambia. Identity -> generatori e interagibili: le funzioni di Content/Python/OutpostConquestImport.py del progetto.
#   run(payload_b64, apply=False)   payload = esportazione dell'app (formato 1)
# Serve il livello dell'avamposto aperto nell'Editor.
# ---------------------------------------------------------------------------

EAL = unreal.EditorAssetLibrary


def class_path(row):
    if row.get('package'):
        return row['package']
    name = str(row.get('bluePrint') or '')
    ar = unreal.AssetRegistryHelpers.get_asset_registry()
    flt = unreal.ARFilter(class_paths=[unreal.TopLevelAssetPath('/Script/Engine', 'Blueprint')], package_paths=['/Game'], recursive_paths=True, recursive_classes=True)
    hit = [str(a.package_name) for a in ar.get_assets(flt) if str(a.asset_name) == name]
    return hit[0] if len(hit) == 1 else name


def describe(steps):
    out = []
    for s in steps:
        ev = []
        for c in s.get_editor_property('candidates'):
            done = str(c.get_editor_property('completion_event'))
            ev.append({'type': c.get_editor_property('event_type').name, 'generators': [int(i) for i in c.get_editor_property('generator_indices')],
                       'radius': float('%.6g' % c.get_editor_property('radius')), 'events': sorted(str(n) for n in c.get_editor_property('required_events')), 'done': '' if done == 'None' else done})
        out.append({'random': bool(s.get_editor_property('random_pool')), 'events': ev})
    return out


def run(payload_b64, apply=False):
    export = json.loads(base64.b64decode(payload_b64).decode('utf-8'))
    name = export['outpostActor']
    out = {'error': '', 'problems': [], 'app': [], 'unreal': None, 'assigned': False, 'written': False, 'asset': '', 'unsaved': False}
    try:
        import OutpostConquestImport as OCI
        world = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem).get_editor_world()
        out['level'] = world.get_name() if world else ''
        actor = OCI._find_outpost_actor(name)
        path = OCI.DATA_ASSET_FOLDER + 'DA_OutpostConquest_' + name
        out['asset'] = path
        asset = EAL.load_asset(path) if EAL.does_asset_exist(path) else None
        if asset:
            out['unreal'] = describe(asset.get_editor_property('steps'))
        if apply and unreal.get_editor_subsystem(unreal.LevelEditorSubsystem).is_in_play_in_editor():
            out['error'] = 'play'
        elif not actor:
            out['error'] = 'level'
        else:
            out['assigned'] = actor.conquest_chain.get_editor_property('chain_asset') is not None
            ids = dict((k, dict(v, bluePrint=class_path(v))) for k, v in export.get('identities', {}).items())
            classes, claimed, steps = OCI._generator_classes(actor), set(), []
            for s in export.get('steps', []):
                step, problems = OCI._resolve_step(actor, ids, s, claimed, classes)
                steps.append(step)
                out['problems'].extend(problems)
            out['app'] = describe(steps)
            if apply and not out['problems']:
                if not asset:
                    asset = unreal.AssetToolsHelpers.get_asset_tools().create_asset('DA_OutpostConquest_' + name, OCI.DATA_ASSET_FOLDER.rstrip('/'), unreal.CPP_DA_OutpostConquestChain, unreal.DataAssetFactory())
                asset.set_editor_property('steps', steps)
                out['unreal'], out['written'] = describe(asset.get_editor_property('steps')), True
        dirty = set(str(x.get_name()) for x in unreal.EditorLoadingAndSavingUtils.get_dirty_content_packages())
        out['unsaved'] = path in dirty
    except Exception as ex:
        out['error'] = str(ex)[:300]
    print(json.dumps(out))
