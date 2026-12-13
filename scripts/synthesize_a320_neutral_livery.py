#!/usr/bin/env python3
"""Synthesize a clean, airline-trademark-free A320ceo texture set from pinned GPLv2 A320-family inputs."""

from __future__ import annotations

import argparse
import io
import subprocess
from pathlib import Path

from PIL import Image, ImageDraw

PINNED_COMMIT = "098c98403c0ddd126681ecf3cb10c1761494153d"


def _read_git_image(repo: Path, rel_path: str) -> Image.Image:
    raw = subprocess.check_output(["git", "-C", str(repo), "show", f"HEAD:{rel_path}"])
    return Image.open(io.BytesIO(raw)).convert("RGBA")


def synthesize(repo: Path, out_dir: Path) -> dict[str, Path]:
    out_dir.mkdir(parents=True, exist_ok=True)

    head = subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"], text=True).strip()
    if head != PINNED_COMMIT:
        raise RuntimeError(f"Expected {repo} HEAD {PINNED_COMMIT}, got {head}")

    swr = _read_git_image(repo, "Models/Liveries/CFM/4k/SWR-fuselage.png")
    dal = _read_git_image(repo, "Models/Liveries/CFM/4k/DAL-fuselage.png")
    fuselage_dirt = _read_git_image(repo, "Models/Liveries/fuselage-dirt.png").resize(
        (4096, 4096), Image.Resampling.BILINEAR
    )
    cfm_white = _read_git_image(repo, "Models/Liveries/CFM/2k/CFM56-white.png").convert("RGB")
    normal_rgba = _read_git_image(repo, "Models/Effects/Lightmaps/Fuse-Main-Normal.png")

    # SWR has neutral white/silver fuselage belly, clean silver belly fairing, clean white wingtip fences,
    # and detailed wings/slats/flaps/H-stabs. We remove all Swiss & Delta brand text/logos/registrations
    # and splice in only the unobstructed cabin window rows from DAL.
    clean = swr.copy()
    # Sample exact background off-white used around SWR fuselage crown
    bg_white = swr.getpixel((1800, 560))[:3] + (255,)
    draw = ImageDraw.Draw(clean)

    # Clear port & starboard fuselage brand bands, Star Alliance & city emblems, "HB-JLS", "LS" belly text
    clear_boxes = [
        (360, 275, 3180, 540),    # Port upper fuselage text + emblem + registration + windows zone
        (360, 1230, 3180, 1505),  # Starboard lower fuselage text + emblem + registration + windows zone
        (480, 540, 740, 1230),    # Nose belly registration ("LS")
        (350, 165, 430, 240),     # Nose-top small badge
        # Tailfin & rudder: clear painted airline fin completely before re-applying panel seams
        (3050, 1670, 4096, 2660),
        (3000, 155, 3075, 240),
        (3980, 165, 4085, 255),
        (3980, 1560, 4085, 1655),
        (3650, 2500, 3810, 2610),
    ]
    for box in clear_boxes:
        draw.rectangle(box, fill=bg_white)

    # Restore port L1 / L4 and starboard R1 / R4 passenger door outlines from DAL (without emblems/flags)
    # L1 door frame: x=505..615, y=280..540 (clean on DAL except tiny flag right of door? Check tight x=508..605)
    for crop_box in [
        (510, 310, 608, 535),   # Port L1 door outline
        (3120, 310, 3235, 535), # Port L4 door outline
        (510, 1235, 608, 1465), # Starboard R1 door outline
        (3120, 1235, 3235, 1465), # Starboard R4 door outline
    ]:
        clean.paste(dal.crop(crop_box), crop_box[:2])

    # Splice clean unobstructed cabin windows ONLY (tightly cropped to avoid DAL "DELTA"/US-flag text!):
    # Port cabin windows: y=375..421, x=612..2975
    clean.paste(dal.crop((612, 375, 2975, 421)), (612, 375))
    # Starboard cabin windows: y=1354..1398, x=612..2975
    clean.paste(dal.crop((612, 1354, 2975, 1398)), (612, 1354))

    # Re-apply authentic panel seams / riveting from fuselage-dirt.png onto the cleared tailfin & crown zones
    dirt_overlay = Image.new("RGBA", clean.size, (0, 0, 0, 0))
    for paste_box in [
        (3050, 1670, 4096, 2660),
        (510, 275, 3180, 365),
        (510, 1405, 3180, 1505),
    ]:
        dirt_overlay.paste(fuselage_dirt.crop(paste_box), paste_box[:2])
    clean = Image.alpha_composite(clean, dirt_overlay)

    fuse_out = out_dir / "A320-neutral-fuselage.png"
    eng_out = out_dir / "CFM56-white.png"
    norm_out = out_dir / "A320-neutral-normal.png"

    clean.convert("RGB").save(fuse_out, format="PNG")
    cfm_white.save(eng_out, format="PNG")
    normal_rgba.convert("RGB").save(norm_out, format="PNG")

    return {"fuselage": fuse_out, "engine": eng_out, "normal": norm_out}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--a320-repo", type=Path, required=True)
    parser.add_argument("--out-dir", type=Path, required=True)
    args = parser.parse_args()
    outputs = synthesize(args.a320_repo, args.out_dir)
    for k, v in outputs.items():
        print(f"{k}: {v} ({v.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
