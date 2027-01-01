# Lunar data sources

These files are stored locally so selenographic overlay works offline.

## Ephemeris

- `de421.bsp` — JPL planetary ephemeris DE421.
  Source: https://ssd.jpl.nasa.gov/ftp/eph/planets/bsp/de421.bsp
- `moon_pa_de421_1900-2050.bpc` — lunar orientation consistent with DE421, including physical libration.
  Source: https://naif.jpl.nasa.gov/pub/naif/generic_kernels/pck/moon_pa_de421_1900-2050.bpc
- `moon_080317.tf` — Moon frame definitions.
  Source: https://naif.jpl.nasa.gov/pub/naif/generic_kernels/fk/satellites/moon_080317.tf
- `pck00011.tpc` — planetary constants used with the Moon frame.
  Source: https://naif.jpl.nasa.gov/pub/naif/generic_kernels/pck/pck00011.tpc

## Nomenclature

- `moon_nomenclature.csv` — IAU/USGS Gazetteer of Planetary Nomenclature, Moon center points.
  Source: https://asc-planetarynames-data.s3.us-west-2.amazonaws.com/MOON_nomenclature_center_pts.zip
  Columns: `name`, `type`, `lat_deg`, `lon_deg`, `diameter_km`, `usgs_id`, `origin`.
  `usgs_id` is the Gazetteer feature id. The object page is
  `https://planetarynames.wr.usgs.gov/Feature/<usgs_id>`.
  Longitude is east-positive, range −180…180.
  Types kept: Crater, Mare (maria, oceanus, lacus, sinus, palus), Mons (mons, dorsum, rupes), Rima, Vallis, LandingSite (statio).

## Elevation

- `moon_dem_2048x1024.png` — equirectangular LOLA DEM from the NASA CGI Moon Kit, resampled to 2048×1024.
  Source product: `ldem_4_uint.tif` from https://svs.gsfc.nasa.gov/4720
  Stored as 16-bit grayscale. Height in metres relative to a sphere of radius 1737.4 km:
  `height_m = value * 0.5 - 10000`.

## Sky catalogs

- `tetra3_default_database.npz` — tetra3 default lost-in-space database built from Hipparcos `hip_main`. Field of view 10–30°, stars to magnitude 7. tetra3 is Apache-2.0, ESA. Hipparcos catalogue: ESA, 1997, CDS I/239.
- `sky_star_names.json` — Russian proper names for bright Hipparcos stars used as labels.
- `sky_deep.json` — Messier objects and a short list of bright NGC galaxies, nebulae, and clusters. J2000 coordinates.
- `sky_comets.json` — osculating elements from the NASA/JPL Small-Body Database for 2P, 12P, 45P, 104P, and 255P. Positions use a two-body Kepler propagator.
