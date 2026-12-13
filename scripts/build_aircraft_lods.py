#!/usr/bin/env python3
"""Reproducibly build multi-LOD airborne GLB aircraft assets and GPLv2 notices for WORLDOS."""

from __future__ import annotations

import argparse
import json
import shutil
import tempfile
from pathlib import Path

from ac3d_to_glb import build_glb
from synthesize_a320_neutral_livery import synthesize

A320_INNER_DOOR_LININGS = [
    "Cargo1.Inner",
    "Cargo2.Inner",
    "Cargo3.Inner",
    "DoorL1.Inner",
    "DoorL4.Inner",
    "DoorR1.Inner",
    "DoorR4.Inner",
    "DoorHingeL1",
    "DoorHingeL2",
    "DoorHingeR1",
    "DoorHingeR2",
]

A320_SEALED_INTERNAL_PARTS = A320_INNER_DOOR_LININGS + [
    "MLGGearDoorL.Inner",
    "MLGGearDoorR.Inner",
    "MLGWingDoorL1.Inner",
    "MLGWingDoorL2.Inner",
    "MLGWingDoorR1.Inner",
    "MLGWingDoorR2.Inner",
    "NLGAftDoorL.Inner",
    "NLGAftDoorR.Inner",
    "NLGForewardDoorL.Inner",
    "NLGForewardDoorR.Inner",
    "RatDoorL.Inner",
    "RatDoorR.Inner",
    "Rat",
    "RatSpinner",
    "NLGFitting",
    "NLGFitting.Placards",
    "NLGFittingLower",
    "NLGFittingLower.Placards",
    "NLGFittingPanel",
    "NLGSlidingTubeAxle",
    "NLGWheels",
    "NLGTorqueLink1",
    "NLGTorqueLink2",
    "NLGDragStrutAssembly1",
    "NLGDragStrutAssembly2",
    "NLGLockStay1",
    "NLGLockStay2",
    "NurbsPath.002",
    "NurbsPath.003",
    "NurbsPath.004",
    "NurbsPath.005",
    "MLGFittingL",
    "MLGFittingL.Placards",
    "MLGWheelsL",
    "MLGCablesL2",
    "MLGSlidingTubeAxleL",
    "SideStayL1",
    "SideStayL2",
    "MLGLockStayL1",
    "MLGLockStayL2",
    "MLGTorqueLinkL1",
    "MLGTorqueLinkL2",
    "MLGSlaveLinkL1",
    "MLGSlaveLinkL2",
    "MLGFittingR",
    "MLGFittingR.Placards",
    "MLGWheelsR",
    "MLGCablesR2",
    "MLGSlidingTubeAxleR",
    "SideStayR1",
    "SideStayR2",
    "MLGLockStayR1",
    "MLGLockStayR2",
    "MLGTorqueLinkR1",
    "MLGTorqueLinkR2",
    "MLGSlaveLinkR1",
    "MLGSlaveLinkR2",
    "CargoDoorActuators",
    "GearLDoorActuatorL",
    "GearLDoorActuatorR",
    "GearLDoorActuatorRodL",
    "GearLDoorActuatorRodR",
]

A320_SMALL_EXTERNAL_DECALS = [
    "SpoilerActuatorL1",
    "SpoilerActuatorL2",
    "SpoilerActuatorL3",
    "SpoilerActuatorL4",
    "SpoilerActuatorL5",
    "SpoilerActuatorR1",
    "SpoilerActuatorR2",
    "SpoilerActuatorR3",
    "SpoilerActuatorR4",
    "SpoilerActuatorR5",
    "SpoilerActuatorRodL1",
    "SpoilerActuatorRodL2",
    "SpoilerActuatorRodL3",
    "SpoilerActuatorRodL4",
    "SpoilerActuatorRodL5",
    "SpoilerActuatorRodR1",
    "SpoilerActuatorRodR2",
    "SpoilerActuatorRodR3",
    "SpoilerActuatorRodR4",
    "SpoilerActuatorRodR5",
    "DoorL1.Placards",
    "DoorL4.Placards",
    "DoorR1.Placards",
    "DoorR4.Placards",
    "Fuselage.Placards",
    "Wings.Placards",
    "EngineCFM56.Placards",
    "ReverserLDoor1.Placards",
    "ReverserLDoor2.Placards",
    "ReverserLDoor3.Placards",
    "ReverserLDoor4.Placards",
    "ReverserRDoor1.Placards",
    "ReverserRDoor2.Placards",
    "ReverserRDoor3.Placards",
    "ReverserRDoor4.Placards",
]

A320_FAR_MICRO_PARTS = [
    "FanLCFM56L",
    "FanLCFM56R",
    "WindshildWiperL",
    "WindshildWiperR",
    "AOASensorL1",
    "AOASensorL2",
    "AOASensorR",
    "Antenna1",
    "Antenna2",
]

B738_SEALED_NOSE_PARTS = [
    "ngww",
    "nouterstrut",
    "rhsteercyl",
    "lhsteercyl",
    "collar",
    "nlinkupper",
    "nlinklower",
    "nlowerstrut",
    "noseaxle",
    "ngtyrerh",
    "ngrimrh",
    "ngtyrelh",
    "ngrimlh",
]

NOTICE_TEXT = """WORLDOS 3D Aircraft Asset Attribution & GPLv2 Corresponding Source Notice
=============================================================================

These runtime glTF 2.0 (.glb) aircraft assets are distributed under the terms of
the GNU General Public License, version 2 (see COPYING-GPLv2.txt in this directory).

1. A320ceo (ICAO Doc 8643: A320)
   - Assets: A320-airborne-close.glb, A320-airborne-medium.glb, A320-airborne-far.glb
   - Upstream Source: https://github.com/legoboyvdlp/A320-family
   - Pinned Source Revision: 098c98403c0ddd126681ecf3cb10c1761494153d
   - Upstream License: GNU General Public License v2.0 (GPL-2.0)
   - Upstream Copyright: Copyright (c) 2025 Josh Davidson, Jonathan Redpath,
     merspieler, Matthew Maring, Thorsten Herrmann, Semir Gebran
   - Modifications in WORLDOS:
     * Converted Models/Fuselage/res/A320-216.ac + CFM56.ac to canonical glTF 2.0
       (Y-up, Z-forward) with crease-angle normals and ear-clipped polygons.
     * Applied airborne retraction & exclusion spec from Models/Fuselage/fuselage.xml
       and Models/Fuselage/a320.cfm.xml (retracted nose & main gear, stowed RAT,
       closed wheel-well doors, excluded ground chocks/covers Static-Elements, ULD45,
       and conflicting Sharklets for A320-216 wingtip-fence variant).
     * Synthesized airline-trademark-free commercial white fuselage/CFM56 livery from
       SWR-fuselage.png, DAL-fuselage.png, fuselage-dirt.png, CFM56-white.png, and
       Fuse-Main-Normal.png (no airline wordmarks, flags, or tail registrations).

2. Boeing 737-800 (ICAO Doc 8643: B738)
   - Assets: B738-airborne-close.glb, B738-airborne-medium.glb, B738-airborne-far.glb
   - Upstream Source: https://github.com/FGMEMBERS/737-800
   - Pinned Source Revision: 9126249dd0236479ad723f3e7c4c7139455c7d81
   - Upstream License: GNU General Public License v2.0 (GPL-2.0)
   - Upstream Authors (737-ng-set-common.xml / upstream log): David Culp, Syd Adams,
     Innis Cunningham, Michael Soitanen, Jonathan Redpath, Israel Hernandez
   - Modifications in WORLDOS:
     * Assembled Models/737-800.ac, LWing.ac, RWing.ac, HorzStab.ac, VertStab.ac,
       winglet.ac, and nosegear.ac using upstream blank factory texture (737-800.png).
     * Applied airborne retraction from Models/NoseGear.xml, LWing.xml, RWing.xml
       (closed nose gear behind lhngdoor/rhngdoor; retracted main gear legs into wheel
       wells with flush wheels authentic to B737-800; omitted unlit winglet light spheres).

Corresponding Editable Sources & Conversion Scripts
---------------------------------------------------
Complete conversion scripts and declarative XML pose definitions are maintained in
https://github.com/ashak567/WORLDOS under:
  - scripts/ac3d_to_glb.py
  - scripts/synthesize_a320_neutral_livery.py
  - scripts/build_aircraft_lods.py
  - scripts/poses/a320-216-airborne.json
  - scripts/poses/b738-airborne.json
"""


def build_all(
    *,
    a320_repo: Path,
    b738_repo: Path,
    out_dir: Path,
    poses_dir: Path,
) -> list[dict]:
    out_dir.mkdir(parents=True, exist_ok=True)
    results = []

    with tempfile.TemporaryDirectory(prefix="worldos_a320_tex_") as tmp_dir:
        tex_dir = Path(tmp_dir)
        a320_textures = synthesize(a320_repo, tex_dir)
        a320_inputs = [
            a320_repo / "Models" / "Fuselage" / "res" / "A320-216.ac",
            a320_repo / "Models" / "Fuselage" / "res" / "CFM56.ac",
        ]
        a320_pose = poses_dir / "a320-216-airborne.json"
        tex_overrides = {
            "Fuse-Main.png": a320_textures["fuselage"],
            "engine-CFM56.png": a320_textures["engine"],
        }

        results.append(
            build_glb(
                a320_inputs,
                out_dir / "A320-airborne-close.glb",
                pose_json=a320_pose,
                extra_excludes=A320_INNER_DOOR_LININGS,
                tex_overrides=tex_overrides,
                normal_overrides={"Fuse-Main.png": a320_textures["normal"]},
                tex_max_edge_map={
                    "A320-neutral-fuselage.png": 2048,
                    "CFM56-white.png": 1024,
                    "placards.png": 1024,
                    "Static-Elements.png": 512,
                    "LandingGears.png": 256,
                },
                normal_max_edge=1024,
                jpeg_quality=86,
                weld_grid_m=0.014,
            )
        )
        results.append(
            build_glb(
                a320_inputs,
                out_dir / "A320-airborne-medium.glb",
                pose_json=a320_pose,
                extra_excludes=A320_SEALED_INTERNAL_PARTS + A320_SMALL_EXTERNAL_DECALS,
                tex_overrides=tex_overrides,
                tex_max_edge_map={"A320-neutral-fuselage.png": 1024, "CFM56-white.png": 512},
                jpeg_quality=82,
                weld_grid_m=0.055,
            )
        )
        results.append(
            build_glb(
                a320_inputs,
                out_dir / "A320-airborne-far.glb",
                pose_json=a320_pose,
                extra_excludes=A320_SEALED_INTERNAL_PARTS + A320_SMALL_EXTERNAL_DECALS + A320_FAR_MICRO_PARTS,
                tex_overrides=tex_overrides,
                tex_max_edge_map={"A320-neutral-fuselage.png": 512, "CFM56-white.png": 256},
                jpeg_quality=76,
                weld_grid_m=0.22,
            )
        )

    b738_inputs = [
        b738_repo / "Models" / fn
        for fn in ["737-800.ac", "LWing.ac", "RWing.ac", "HorzStab.ac", "VertStab.ac", "winglet.ac", "nosegear.ac"]
    ]
    b738_pose = poses_dir / "b738-airborne.json"
    results.append(
        build_glb(
            b738_inputs,
            out_dir / "B738-airborne-close.glb",
            pose_json=b738_pose,
            max_tex_edge=2048,
            jpeg_quality=88,
        )
    )
    results.append(
        build_glb(
            b738_inputs,
            out_dir / "B738-airborne-medium.glb",
            pose_json=b738_pose,
            extra_excludes=B738_SEALED_NOSE_PARTS,
            max_tex_edge=1024,
            jpeg_quality=82,
            weld_grid_m=0.045,
        )
    )
    results.append(
        build_glb(
            b738_inputs,
            out_dir / "B738-airborne-far.glb",
            pose_json=b738_pose,
            extra_excludes=B738_SEALED_NOSE_PARTS + ["fan", "fan2"],
            max_tex_edge=512,
            jpeg_quality=76,
            weld_grid_m=0.22,
        )
    )

    shutil.copyfile(a320_repo / "LICENSE", out_dir / "COPYING-GPLv2.txt")
    (out_dir / "NOTICE.txt").write_text(NOTICE_TEXT, encoding="utf-8")
    return results


def main() -> int:
    repo_root = Path(__file__).resolve().parents[1]
    parent_work = repo_root.parent
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--a320-repo", type=Path, default=parent_work / "A320-family-source")
    parser.add_argument("--b738-repo", type=Path, default=parent_work / "B738-fg-source")
    parser.add_argument("--out-dir", type=Path, default=repo_root / "frontend" / "public" / "models" / "aircraft")
    parser.add_argument("--poses-dir", type=Path, default=repo_root / "scripts" / "poses")
    args = parser.parse_args()

    res = build_all(
        a320_repo=args.a320_repo,
        b738_repo=args.b738_repo,
        out_dir=args.out_dir,
        poses_dir=args.poses_dir,
    )
    print(json.dumps(res, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
