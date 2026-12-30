import unreal, json, base64

# ---------------------------------------------------------------------------
# Regole delle stazioni e DataTable degli eventi (v0.2.31): legge e aggiorna SOLO voci gia' esistenti, IN MEMORIA, senza salvare.
#   run(payload_b64, apply=False), con "what" nel payload:
#     stations   DA_SpaceStationsItemGenerationRules (regole e quantita') + DA_SpaceStationResetData, che ne dipende
#     tables     DT_EventsSignature, DT_DialoguesMultiplicityRules, DT_EventsText
# payload di scrittura: {"set": [{"id", "list"|"table", "at" (posizione o nome riga), "who" (controllo), "key", "was", "value"}]}
# ---------------------------------------------------------------------------

RULES = '/Game/2_LOGIC/SpaceStationTrading/DA_SpaceStationsItemGenerationRules'
RESET = 'DA_SpaceStationResetData'
FIELDS = ('rarity', 'unlock_rules', 'lock_rules', 'only_in_stations_i_ds', 'is_always_present_in_stations', 'exclude_from_rolls')
TABLES = {
    'signature': '/Game/2_LOGIC/EventSystem/DT_EventsSignature',
    'rules': '/Game/2_LOGIC/DialoguePlayer/DT_DialoguesMultiplicityRules',
    'texts': '/Game/2_LOGIC/DialoguePlayer/DT_EventsText',
}


def begin(payload_b64, apply):
    out = {'written': [], 'skipped': [], 'unsaved': [], 'not_dirty': [], 'error': ''}
    if apply and unreal.get_editor_subsystem(unreal.LevelEditorSubsystem).is_in_play_in_editor():
        out['error'] = 'play'
    return json.loads(base64.b64decode(payload_b64).decode('utf-8')), out


def end(out, paths, touched):
    dirty = set(str(x.get_name()) for x in unreal.EditorLoadingAndSavingUtils.get_dirty_content_packages())
    out['unsaved'] = sorted(d.split('/')[-1] for d in dirty if d in paths)
    out['not_dirty'] = sorted(t.split('/')[-1] for t in touched if t not in dirty)
    print(json.dumps(out))


def rar(v):
    return v.name.replace('ENT_RT_', '')


def rar_of(s):
    return getattr(unreal.NTRarityType, 'ENT_RT_' + str(s).upper())


def value(rule, k):
    v = rule.get_editor_property(k)
    return rar(v) if k == 'rarity' else bool(v) if k == 'exclude_from_rolls' else [str(x) for x in v]


def reset_events(da):
    out = []
    for name in ('collectables_rules', 'items_rules'):
        for r in da.get_editor_property(name):
            for e in value(r, 'unlock_rules') + value(r, 'lock_rules'):
                e = e.strip()
                if e.startswith('EV_') and e[3:] not in out:
                    out.append(e[3:])
    return out


def stations(p, out, apply):
    da = unreal.EditorAssetLibrary.load_asset(RULES)
    if da is None:
        out['error'] = 'asset'
        print(json.dumps(out))
        return
    reset, touched = None, set()
    for a in unreal.AssetRegistryHelpers.get_asset_registry().get_assets(unreal.ARFilter(package_paths=['/Game'], recursive_paths=True)) if apply else []:
        if str(a.asset_name) == RESET:
            reset = a.get_asset()
            break
    if apply:
        before = reset_events(da)
        with unreal.ScopedEditorTransaction('HellGalaxyDB: regole delle stazioni'):
            for s in p['set']:
                try:
                    rules = list(da.get_editor_property(s['list']))
                    r = rules[s['at']]
                    who = str(r.get_editor_property('station_id' if s['list'] == 'quantity_rules' else 'entity'))
                    if who != s['who']:
                        raise ValueError('in Unreal l\'ordine delle regole \u00e8 cambiato dopo il confronto')
                    if s['list'] == 'quantity_rules':
                        m = r.get_editor_property('quantity_range')
                        cur = m[rar_of(s['key'])]
                        if [cur.x, cur.y] != s['was']:
                            raise ValueError('in Unreal il valore \u00e8 cambiato dopo il confronto')
                        m[rar_of(s['key'])] = unreal.IntPoint(int(s['value'][0]), int(s['value'][1]))
                        r.set_editor_property('quantity_range', m)
                    else:
                        if s['key'] not in FIELDS or value(r, s['key']) != s['was']:
                            raise ValueError('in Unreal il valore \u00e8 cambiato dopo il confronto')
                        v = s['value']
                        r.set_editor_property(s['key'], rar_of(v) if s['key'] == 'rarity' else bool(v) if s['key'] == 'exclude_from_rolls' else [str(x) for x in v])
                    rules[s['at']] = r
                    da.set_editor_property(s['list'], rules)
                    touched.add(RULES)
                    out['written'].append(s['id'])
                except Exception as ex:
                    out['skipped'].append({'id': s['id'], 'reason': str(ex)[:160]})
            after = reset_events(da)
            if after != before:
                # elenco derivato: si aggiorna solo se prima era coerente con le regole
                if reset is not None and [str(x) for x in reset.get_editor_property('reset_events_id')] == before:
                    reset.set_editor_property('reset_events_id', after)
                    touched.add(str(reset.get_outermost().get_name()))
                else:
                    out['warning'] = 'DA_SpaceStationResetData non era allineato alle regole: controllalo a mano'
    out['lists'] = dict((n, [dict([('entity', str(r.get_editor_property('entity')))] + [(k, value(r, k)) for k in FIELDS]) for r in da.get_editor_property(n)]) for n in ('collectables_rules', 'items_rules'))
    out['lists']['quantity_rules'] = [dict([('entity', str(r.get_editor_property('station_id')))] + [(rar(k), [v.x, v.y]) for k, v in r.get_editor_property('quantity_range').items()]) for r in da.get_editor_property('quantity_rules')]
    end(out, (RULES,), touched)


def tables(p, out, apply):
    import csv, io
    F = unreal.DataTableFunctionLibrary
    parse = lambda text: list(csv.reader(io.StringIO(text, newline='')))
    out['tables'], touched = {}, set()
    for key, path in TABLES.items():
        t = unreal.EditorAssetLibrary.load_asset(path)
        if t is None:
            out['tables'][key] = None
            continue
        text = F.export_data_table_to_csv_string(t)
        todo = [s for s in p.get('set', []) if s['table'] == key]
        if apply and todo:
            rows = parse(text)
            head, at, done = rows[0], dict((r[0], r) for r in rows[1:] if r), []
            for s in todo:
                r = at.get(s['at'])
                if r is None or s['key'] not in head[1:] or r[head.index(s['key'])] != s['was']:
                    out['skipped'].append({'id': s['id'], 'reason': 'in Unreal il valore \u00e8 cambiato dopo il confronto'})
                    continue
                r[head.index(s['key'])] = s['value']
                done.append(s['id'])
            buf = io.StringIO(newline='')
            csv.writer(buf, lineterminator='\n').writerows(rows)
            if done:
                ok = F.fill_data_table_from_csv_string(t, buf.getvalue())
                again = F.export_data_table_to_csv_string(t)
                # la tabella si riscrive intera: se cambia qualcos'altro si rimette com'era
                if ok and parse(again) == rows:
                    t.modify()
                    touched.add(path)
                    text = again
                    out['written'] += done
                else:
                    F.fill_data_table_from_csv_string(t, text)
                    out['skipped'] += [{'id': i, 'reason': 'Unreal non ha accettato la modifica: tabella rimessa com\'era'} for i in done]
        out['tables'][key] = text
    end(out, tuple(TABLES.values()), touched)


def run(payload_b64, apply=False):
    p, out = begin(payload_b64, apply)
    if out['error']:
        print(json.dumps(out))
    else:
        {'stations': stations, 'tables': tables}[p['what']](p, out, apply)
