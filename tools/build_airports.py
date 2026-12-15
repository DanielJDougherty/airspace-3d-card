import csv, json, math, os, sys, collections
SRC, OUT = sys.argv[1], sys.argv[2]
def rd(n): return list(csv.DictReader(open(os.path.join(SRC, n), encoding='utf-8')))
TYPES = {'large_airport': 'L', 'medium_airport': 'M', 'small_airport': 'S', 'seaplane_base': 'W'}
fq = collections.defaultdict(list)
for r in rd('airport-frequencies.csv'): fq[r['airport_ref']].append(((r['type'] or '').upper(), (r['description'] or '').upper(), r['frequency_mhz']))
rw = collections.defaultdict(list)
for r in rd('runways.csv'):
    if r['closed'] == '1': rw[r['airport_ref']].append(None); continue
    rw[r['airport_ref']].append(r)
def f5(v): return round(float(v), 5)
def hard(s): s = (s or '').upper(); return 1 if any(k in s for k in ('ASP', 'CON', 'PEM', 'BIT', 'TAR', 'PAV', 'ASF')) else 0
tiles = collections.defaultdict(lambda: {'a': [], 'n': []})
na = 0
for r in rd('airports.csv'):
    t = TYPES.get(r['type'])
    if not t: continue
    try: lat, lon = float(r['latitude_deg']), float(r['longitude_deg'])
    except ValueError: continue
    ident = r['icao_code'] or r['gps_code'] or r['local_code'] or r['ident']
    fs = fq.get(r['id'], [])
    twr = [f for f in fs if f[0] in ('TWR', 'ATCT') or f[1].startswith('TWR') or 'TOWER' in f[1]]
    ctaf = [f for f in fs if f[0] in ('CTAF', 'UNIC', 'AFIS', 'A/G', 'MULTICOM')]
    freq = (twr or ctaf or [None])[0]
    rws = []
    for x in rw.get(r['id'], []):
        if not x: continue
        try: ln = float(x['length_ft'] or 0)
        except ValueError: ln = 0
        try:
            rws.append([f5(x['le_latitude_deg']), f5(x['le_longitude_deg']), f5(x['he_latitude_deg']), f5(x['he_longitude_deg']), int(ln), hard(x['surface'])]); continue
        except ValueError: pass
        try: hdg = float(x['le_heading_degT'])
        except ValueError:
            try: hdg = (float((x['le_ident'] or '').rstrip('LRCW')) * 10) % 360
            except ValueError: continue
        if ln <= 0: continue
        d = ln * 0.3048 / 2; dl = d * math.cos(math.radians(hdg)) / 111320; dn = d * math.sin(math.radians(hdg)) / (111320 * math.cos(math.radians(lat)))
        rws.append([round(lat - dl, 5), round(lon - dn, 5), round(lat + dl, 5), round(lon + dn, 5), int(ln), hard(x['surface'])])
    rec = [ident, r['name'], round(lat, 5), round(lon, 5), int(float(r['elevation_ft'] or 0)), t, 1 if twr else 0, (freq[2] if freq else ''), rws]
    tiles[f"{math.floor(lat)}_{math.floor(lon)}"]['a'].append(rec); na += 1
nn = 0
for r in rd('navaids.csv'):
    if r['type'] not in ('VOR', 'VOR-DME', 'VORTAC', 'TACAN', 'NDB', 'NDB-DME', 'DME'): continue
    try: lat, lon = float(r['latitude_deg']), float(r['longitude_deg'])
    except ValueError: continue
    fk = r['frequency_khz']; f = (f"{int(fk)/1000:.2f}" if r['type'].startswith('V') or r['type'] in ('TACAN', 'DME') else fk) if fk else ''
    tiles[f"{math.floor(lat)}_{math.floor(lon)}"]['n'].append([r['ident'], r['type'], round(lat, 5), round(lon, 5), f, r['name']]); nn += 1
os.makedirs(OUT, exist_ok=True)
tot = 0
for k, v in tiles.items():
    s = json.dumps(v, separators=(',', ':'), ensure_ascii=False); tot += len(s.encode())
    open(os.path.join(OUT, k + '.json'), 'w', encoding='utf-8').write(s)
print('airports', na, 'navaids', nn, 'tiles', len(tiles), 'MB', round(tot / 1e6, 2))
