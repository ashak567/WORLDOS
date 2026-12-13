# WORLDOS Verified 3D Aircraft Asset Registry & Benchmark Record

Only exact-type, QA-verified airborne assets are admitted into `ACCEPTED_AIRCRAFT_ASSETS` (`frontend/src/aircraft/assetRegistry.ts`). All 23 remaining ICAO Doc 8643 designators in `TARGET_AIRCRAFT_TYPES` remain `null` (falling back to lightweight 2D GPU billboards) until independently converted and audited.

## 1. Asset Classification Status

### Accepted (`ACCEPTED_AIRCRAFT_ASSETS`)
1. **`A320`** — Airbus A320-216 CEO (CFM56-5B, Wingtip Fences, airborne gear-retracted)
   - **Upstream Source:** `https://github.com/legoboyvdlp/A320-family`
   - **Pinned Revision:** `098c98403c0ddd126681ecf3cb10c1761494153d`
   - **Upstream License & Copyright:** GNU GPL v2.0 — Copyright (c) 2025 Josh Davidson, Jonathan Redpath, merspieler, Matthew Maring, Thorsten Herrmann, Semir Gebran
   - **WorldOS Modifications:**
     - Converted `Models/Fuselage/res/A320-216.ac` + `CFM56.ac` to canonical glTF 2.0 (`+Y` up, `+Z` forward, `+X` port; `headingOffsetDegrees: -90`) via `scripts/ac3d_to_glb.py`.
     - Baked airborne state (`scripts/poses/a320-216-airborne.json`) from `Models/Fuselage/fuselage.xml` and `a320.cfm.xml`: retracted NLG (`+90°`) and L/R MLG (`-81.11°` / `+81.11°`), stowed RAT (`+90°`), closed doors (`0°`), excluded `Static-Elements`, `ULD45`, `Sharklet` / `navglass.sharklet` (for A320-216 wingtip fence accuracy), `/fdm/jsbsim/zero` objects, and translucent spin-blur discs.
     - Generated trademark-free neutral commercial white livery via `scripts/synthesize_a320_neutral_livery.py` using upstream GPLv2 files (`SWR-fuselage.png`, `DAL-fuselage.png`, `fuselage-dirt.png`, `CFM56-white.png`, `Fuse-Main-Normal.png`) with airline names, logos, flags, and tail registrations stripped.

2. **`B738`** — Boeing 737-800 (Blended Winglets, CFM56-7B, airborne gear-retracted)
   - **Upstream Source:** `https://github.com/FGMEMBERS/737-800`
   - **Pinned Revision:** `9126249dd0236479ad723f3e7c4c7139455c7d81`
   - **Upstream License & Authors:** GNU GPL v2.0 — David Culp, Syd Adams, Innis Cunningham, Michael Soitanen, Jonathan Redpath, Israel Hernandez (`737-ng-set-common.xml` / git log)
   - **WorldOS Modifications:**
     - Assembled `737-800.ac`, `LWing.ac`, `RWing.ac`, `HorzStab.ac`, `VertStab.ac`, `winglet.ac`, `nosegear.ac` with upstream unbranded factory texture `737-800.png`.
     - Baked airborne state (`scripts/poses/b738-airborne.json`) from `NoseGear.xml` (`+120°`), `LWing.xml` (`+81.5°`, `-44°` side strut), `RWing.xml` (`-82.9°`, `+44°` side strut), retaining flush main wheels recessed in circular belly wheel wells authentic to the 737-800; excluded unlit winglet light bulb spheres (`a-light`, `a-light1`) and 1 cm stray speck duplicates (`dorrhfront_0`).

### Rejected / Reference-Only / Deferred
- **`AAL-fuselage.png` / `N680AW` olive livery / `A320-review-AAL.glb`:** Rejected for production shipping (airline trademark/livery clearance not established; un-retracted gear). Kept in `docs/aircraft/a320-aal-*-preview.png` only as historical orientation-fix verification.
- **FR24 glTF 1.0 meshes (`fr24-3d-models`) and `amvlab/aircraft-models`:** Rejected due to coarse legacy glTF 1.0 geometry or ambiguous unverified family variants.
- **Remaining 23 ICAO types (`A319`, `A321`, `A20N`, `A21N`, `A332`, `A333`, `A359`, `A388`, `B38M`, `B39M`, `B744`, `B748`, `B763`, `B772`, `B77W`, `B788`, `B789`, `AT45`, `AT76`, `E170`, `E75L`, `E190`, `E195`):** Deferred; remain `null` and fall back to GPU billboards.

## 2. Multi-LOD Inventory & Corresponding Sources

Shipping directory: `frontend/public/models/aircraft/` (with `COPYING-GPLv2.txt` and `NOTICE.txt`).
Reproducible pipeline: `python scripts/build_aircraft_lods.py`.

| Asset | Tier | File | Size (bytes) | Triangles | Vertices | Draw Calls (Materials) | Textures | Wingspan / Length / Height (m) |
|---|---|---|---:|---:|---:|---:|---:|---|
| A320 | Close | `A320-airborne-close.glb` | 3,928,716 | 61,861 | 88,253 | 15 | 6 (2048px albedo + 1024px normal) | 34.095 / 37.603 / 11.240 |
| A320 | Medium | `A320-airborne-medium.glb` | 1,158,176 | 23,071 | 27,484 | 11 | 2 (1024px / 512px JPEG) | 34.092 / 37.598 / 11.238 |
| A320 | Far | `A320-airborne-far.glb` | 513,964 | 10,976 | 12,409 | 10 | 2 (512px / 256px JPEG) | 34.059 / 37.556 / 11.238 |
| B738 | Close | `B738-airborne-close.glb` | 1,155,896 | 24,120 | 25,814 | 27 | 1 (2048px JPEG) | 35.691 / 39.421 / 12.115 |
| B738 | Medium | `B738-airborne-medium.glb` | 814,856 | 16,684 | 19,971 | 27 | 1 (1024px JPEG) | 35.689 / 39.419 / 12.115 |
| B738 | Far | `B738-airborne-far.glb` | 449,360 | 8,740 | 11,172 | 26 | 1 (512px JPEG) | 35.685 / 39.419 / 12.098 |

Beyond ~18 km (desktop `high`/`ultra`), ~14 km (`medium`), or ~8 km (`low`/mobile), `AircraftModelLayer` transitions seamlessly back to global 2D billboards. Mobile and `low` profiles cap at Medium LOD (`A320-airborne-medium.glb` / `B738-airborne-medium.glb`) and never fetch `A320-airborne-close.glb`.

## 3. Metadata & Type Verification Rules
- `backend/app/ingestion/aircraft_type_registry.py` integrates the attributed `Mictronics Mode-S Community Database (ODC-By)` (`backend/app/data/mictronics_aircraft_db.zip` + `mictronics_LICENSE_ODC_By.txt`), filtering ground stations (`TWR`, `GND`, `VEH`, `ZZZZ`, etc.).
- Mictronics community records are explicitly tagged `icao_type_truth_class = "INFERRED"`, `icao_type_verified = False`, `icao_type_status = "COMMUNITY_UNVERIFIED"` and never unlock 3D models.
- `SIMULATED` feeds skip ICAO24 community lookups entirely (`icao_type_status = "SIMULATED_FEED"`).
- Official CAA/FAA/operator airframe tables can be supplied via `WORLDOS_AUTHORITATIVE_AIRCRAFT_TYPES_PATH` (JSON/CSV with mandatory `source` and `evidence_locator`); disagreements across sources or incompatible ADS-B emitter categories (e.g., rotorcraft code on jetliner) flag `icao_type_conflict = True` and block verification.

## 4. Measured Runtime Verification (Offline `frontend/dist/` in Headless Chrome)
Tested offline against built `frontend/dist/` with injected `VERA320` (`A320`, verified), `VERB738` (`B738`, verified), `UNVA320` (`COMMUNITY_UNVERIFIED`), `SIM320` (`SIMULATED`), and `FAMB38M` (`B38M` unsupported) records:
- **NVIDIA GeForce RTX 3050 Laptop GPU (`desktop_vulkan`):** `60.0 FPS` avg (`55.2–55.6 FPS` 1% low) across Far/Medium/Close (`3.24–3.50 ms` Cesium CPU/frame); zero models downloaded from global view (`18,000 km`); dossier click on `VERA320` verified.
- **AMD Radeon Graphics (`desktop_d3d11`):** `60.0 FPS` avg sustained (`55.6–58.1 FPS` 1% low after cold `1,013.9 ms` shader compile in Far); dossier click on `VERA320` verified.
- **Emulated Mobile (`390x844`, `deviceScaleFactor=2`, AMD D3D11):** `45.0 FPS` avg (`38.5–39.2 FPS` 1% low); strictly requested `A320-airborne-far.glb`, `B738-airborne-far.glb`, and `B738-airborne-medium.glb` (never requested `A320-airborne-close.glb`).
- Unverified, simulated, and non-matching (`B38M`) aircraft triggered **0 GLB downloads** and stayed rendered as billboard markers.

## 5. Multi-Angle Close QA Screenshots
- `a320-airborne-{side,top,nose,rear,belly,close}-preview.png`
- `b738-airborne-{side,top,nose,rear,belly,close}-preview.png`
