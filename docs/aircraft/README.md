# Aircraft asset intake and status (13 December 2026)

The live Cesium globe keeps its aircraft billboards. **Accepted close-up assets: 0 / 25.**
The model layer is dormant until an exact ICAO variant passes visual, technical and
rights review. The current OpenSky-based aircraft state does not include an evidenced
ICAO type designator, so a callsign, airline, country or ADS-B category cannot be
used to choose an exact model. The aircraft's ICAO24 is an address, not its type.

## Target catalog

| Family | ICAO Doc 8643 target designators | Intake status |
| --- | --- | --- |
| Airbus | A319, A320, A321, A20N, A21N, A332, A333, A359, A388 | pending |
| Boeing | B738, B38M, B39M, B744, B748, B763, B772, B77W, B788, B789 | pending |
| ATR | AT45, AT76 | pending |
| Embraer | E170, E75L, E190, E195 | pending |

Check each mapping against the current ICAO Doc 8643 database when a candidate is
promoted. In particular, a 737-800 is not a 737 MAX 8; a 777-300 is not necessarily
a 777-300ER; an A320ceo is not an A320neo. No cross-variant fallback is allowed.

## Source audit

| Source | Actual files/rights found | Decision |
| --- | --- | --- |
| Flightradar24/fr24-3d-models | 41 model entries at commit `dd53267690c6a4ecbb290a3acf0284333a5d68a9`, including A320, B738, ATR42 and E190; README says GPLv2 for aircraft except named novelty models. Sampled GLBs are **glTF 1.0** with legacy materials. Credits identify upstream FGMEMBERS models. | Candidate geometry only; conversion, visual QA and GPL corresponding source delivery required. |
| FGMEMBERS organization | Multiple independent FlightGear aircraft repos cited upstream. License and authorship vary by individual aircraft. | Audit the specific original mesh, paintkit and textures before using. |
| amvlab/aircraft-models | Five plain commercial GLBs: A320, A350, A380, B737, B787, CC BY 4.0, commit `91d835e8e851b2317fe79af291c9fed6153fd525`. They are generic families, not documented exact ICAO variants. | Compact mid-distance *candidates*, rejected for close-up quality and exact-type use pending rendered QA. |
| legoboyvdlp/A320-family | FlightGear simulation; LICENSE and README.copyright.md specify GPLv2; large mixed simulator project. | Do not copy directly; extract only mesh/texture with provenance and GPL review if pursued. |
| Bombbird2001/A320Family | FlightGear A318/A319/A320/A321 and neo configurations; GPLv2 LICENSE. | Same conversion, rights and QA gate. |
| IskenderWang/787-family | FlightGear 787-8/-9/-10 configurations; GPLv2 LICENSE, very large project. | Same conversion, rights and QA gate. |
| franck-vmd/Boeing-777-Flightgear and -2048 | FlightGear 777 variants, each GPLv2 LICENSE, very large projects. | Same conversion, rights and QA gate; 2048 textures alone do not certify PBR/LOD. |
| naviat-dev/FG-Liveries | FlightGear airline texture collection; GPLv2 LICENSE. | Do not ship airline marks without separate rights and exact UV/model compatibility review. |
| Pilot2938/Pilot2938-FG-liveries | FlightGear airline texture collection; GPLv2 LICENSE; README names many variants and says A320 textures are being reworked. | Do not ship airline marks without separate rights and exact UV/model compatibility review. |
| flybywiresim/aircraft | Large Flight Simulator project, GPLv3 repository LICENSE; separate content/dependency rights require per-file review. | Visual/technical reference only; no assets copied. |

The presence of GPL does not ban commercial use. Redistribution of converted GPL
meshes/textures requires the applicable license notices, attribution and complete
corresponding editable source/conversion process; whether mixing into WORLDOS has
additional license implications needs legal review. A GitHub README is not proof of
rights to every third-party texture or airline mark. Do not copy simulator scenery,
cockpit or sounds simply because a repository is public.

## Structural sample (actual downloaded bytes)

| GLB | Bytes | glTF | Triangles | Materials | Textures | Normal maps |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| amvlab A320 plain | 250,472 | 2.0 | 5,229 | 1 | 1 | 0 |
| amvlab A350 plain | 221,828 | 2.0 | 3,710 | 1 | 1 | 0 |
| amvlab A380 plain | 239,072 | 2.0 | 3,338 | 1 | 1 | 0 |
| amvlab B737 plain | 174,108 | 2.0 | 2,670 | 1 | 1 | 0 |
| amvlab B787 plain | 200,652 | 2.0 | 3,378 | 1 | 1 | 0 |
| FR24 A320 | 1,199,839 | 1.0 | 23,600 | 33 | 1 | 0 |
| FR24 ATR42 | 3,229,535 | 1.0 | 23,898 | 7 | 3 | 0 |
| FR24 E190 | 2,620,313 | 1.0 | 20,424 | 15 | 4 | 0 |

Reproduce with `python scripts/audit-aircraft-glb.py <file.glb> ...`. File-size
and triangle counts do **not** establish visual quality. An initial Vite preview
and dependency install were blocked by automatic approval review because their
commands triggered an external telemetry request with an unestablished payload.
An isolated Python localhost server and Chromium session that blocked every
non-local browser request subsequently rendered candidate assets in Cesium.

## Rendered candidate inspection

The screenshots below are **real Cesium renders of unapproved candidates**.
They are not production screenshots and do not represent accepted assets.

| Candidate | Actual render | Result |
| --- | --- | --- |
| FR24 A320 source GLB | [A320 preview](a320-source-preview.png) | Recognizable exterior, but flat materials and insufficient close-up realism. Rejected as final close LOD. |
| FR24 B738 source GLB | [B738 preview](b738-source-preview.png) | Recognizable exterior, but flat materials and insufficient close-up realism. Rejected as final close LOD. |
| legoboyvdlp A320-216 AC3D + CFM56 converted for review | [A320 source conversion preview](a320-new-source-preview.png) | About 107,474 triangles, five textures, 8.85 MB GLB, legible windows/doors/engines/gear. Default olive texture, deployed gear, no normal maps, no LOD or compressed textures. Candidate only; not approved as photorealistic airborne model. |
| Same source with 2,048-pixel JPEG color atlases, 16-bit mesh indices and one alternative wingtip omitted | [Optimized candidate](a320-2048-rear-preview.png) | 103,852 triangles, 6.53 MB GLB. Still too large and visually unfinished for budget devices. This is a byte-size experiment, not a measured runtime improvement. |
| Source-compatible American Airlines A320 livery from the same FlightGear repository, reviewed only | [Rear](a320-aal-rear-preview.png), [nose](a320-aal-nose-preview.png), [top](a320-aal-top-preview.png) | Textures and geometry now align after fixing the handedness of the AC3D-to-Cesium coordinate conversion. 103,906 triangles, 7.35 MB GLB, five atlases. Gear is extended because FlightGear's simulator animation has not been baked. The paint is branded and the simulator's XML calls this an **A320-214** while the mesh filename says **A320-216**. Do not serve as a verified aircraft or ship this airline paint without rights review. |

Cesium's installed loader can upgrade glTF 1.0 at runtime; the legacy FR24 assets
still require a controlled conversion for optimized PBR delivery. The review-only
`scripts/ac3d_to_glb.py` converter produces a glTF 2.0 exterior from AC3D with
basic metallic/roughness factors. Its source coordinate conversion must preserve
handedness (`-span`, `-longitudinal`, `up`); an earlier mirror caused reversed
lettering even though the model shape looked plausible. Optional texture-size,
quality, source-compatible atlas override and object exclusion flags support
repeatable visual experiments. These use baseline JPEG/PNG color atlases; they do
**not** implement KTX2 compression, measured GPU LODs or normal maps. The converter
does not implement FlightGear's shaders,
animation states, cabin or airline rights. It is not a finished production asset
pipeline. The A320-216 source and textures came from `legoboyvdlp/A320-family`
commit `098c98403c0ddd126681ecf3cb10c1761494153d`
under GPLv2; the branded review texture is at
`Models/Liveries/CFM/4k/AAL-fuselage.png` and its engine atlas at
`Models/Liveries/CFM/2k/AAL-engine.png` at the same revision. The converted GLB
has **not** been distributed with WORLDOS. The offline Cesium preview blocked all
non-local network requests and reported no page errors for the three branded views.

## Type metadata source investigated

Mictronics `aircraft-database` commit `39ccb700a2b1f3f5e8ad473091fdf17a2750fac2`
ships a 4.44 MB ZIP of ICAO24-keyed registration and ICAO type entries under ODC-By.
The archive includes source-backed A320 and B738 records. It is community-maintained,
not an operator or airworthiness authority; an entry may be missing, stale or wrong.
It has **not** been wired to the production backend or marked as verified in the
API. Any future enrichment must carry the publisher, snapshot revision and
record locator, attribute the database wherever the data is shown, and reject
conflicting or malformed types. OpenSky's legacy metadata database is described
by its publisher as stale and unlicensed, so it was not copied.

## Promotion checklist for every exact variant

1. Record original author, file path, commit SHA, individual geometry/texture rights,
   trademark rights, attribution and source-distribution URL. Reject ambiguous files.
2. Inspect exterior from top, side, nose, rear and close-up in a **real Cesium render**.
   Verify dimensions, engine count/shape, winglets, windows, gear and UV alignment.
   Save actual rendered screenshots per accepted designator under `docs/aircraft/qa/`.
3. Convert source to glTF 2.0 GLB in aircraft-local metres with +Z up and a documented
   forward axis; bake PBR base color, roughness/metalness and normal maps. Validate
   geometry, scale, transforms, normals, material fidelity and clearances in Cesium.
4. Create distinct close/medium LODs and optimized, correctly color-spaced KTX2
   textures. Measure network bytes, decode time, geometry, GPU memory and visual
   transitions on a budget phone, integrated GPU and desktop GPU.
5. Add the approved URL and calibration to `ACCEPTED_AIRCRAFT_ASSETS`, plus its QA
   screenshot, source revision and attribution. Do not map a family name to an exact
   ICAO variant without an independently verified model identity.
6. Connect a lawful, evidence-backed aircraft metadata source keyed by ICAO24 to
   supply `icao_type_designator`, `icao_type_source`, `icao_type_evidence_locator`,
   and `icao_type_verified`. Preserve source freshness and allow the marker fallback.
7. Test both billboards at planetary distance and bounded on-demand close-up loads,
   picking, camera movement, cockpit mode, offline errors and GPU/context loss.

Cabin and seats need a separate interior asset and airline seat map with provenance;
an exterior mesh cannot imply a specific cabin configuration.
