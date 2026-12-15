# Airspace 3D Card: airport data

Data branch for the ATC view of [airspace-3d-card](https://github.com/Eastyuk/airspace-3d-card/tree/main). The card fetches only the tiles around its location, from jsDelivr:

`https://cdn.jsdelivr.net/gh/Eastyuk/airspace-3d-card@data/airports/{lat}_{lon}.json`

`{lat}_{lon}` is the south-west corner of a 1° square (floor of latitude and longitude).

## Format

```
{ "a": [[ident, name, lat, lon, elevation_ft, type, towered, frequency_mhz, [[lat1, lon1, lat2, lon2, length_ft, hard_surface], ...]], ...],
  "n": [[ident, type, lat, lon, frequency, name], ...] }
```

- `type`: L large, M medium, S small airport, W seaplane base. Heliports and closed airports are left out.
- `towered`: 1 if the airport has a tower frequency. `frequency_mhz`: tower, else CTAF or UNICOM.
- Runways without end coordinates are drawn from the airport position, heading and length.
- `n`: VOR, VOR-DME, VORTAC, TACAN, DME and NDB navaids.

## Source and licence

[OurAirports](https://ourairports.com/data/), public domain. Not for navigation.

Rebuild: `python3 tools/build_airports.py <ourairports-data folder> airports`
