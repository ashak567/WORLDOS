#!/usr/bin/env python3
"""Convert FlightGear AC3D (.ac) assemblies and XML pose definitions into optimized glTF 2.0 (.glb) assets."""

from __future__ import annotations

import argparse
import collections
import io
import json
import math
import os
import re
import shlex
import struct
import sys
from pathlib import Path
from typing import Any

from PIL import Image


def _pad4(data: bytes, fill: bytes = b"\x00") -> bytes:
    rem = len(data) % 4
    return data if rem == 0 else data + fill * (4 - rem)


def _norm3(v: tuple[float, float, float]) -> tuple[float, float, float]:
    length = math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])
    if length <= 1e-12:
        return (0.0, 1.0, 0.0)
    return (v[0] / length, v[1] / length, v[2] / length)


def _dot(a: tuple[float, float, float], b: tuple[float, float, float]) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _cross(a: tuple[float, float, float], b: tuple[float, float, float]) -> tuple[float, float, float]:
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def _rodrigues_matrix(
    axis: tuple[float, float, float], angle_deg: float
) -> tuple[tuple[float, float, float], ...]:
    ux, uy, uz = _norm3(axis)
    rad = math.radians(angle_deg)
    c = math.cos(rad)
    s = math.sin(rad)
    oc = 1.0 - c
    return (
        (c + ux * ux * oc, ux * uy * oc - uz * s, ux * uz * oc + uy * s),
        (uy * ux * oc + uz * s, c + uy * uy * oc, uy * uz * oc - ux * s),
        (uz * ux * oc - uy * s, uz * uy * oc + ux * s, c + uz * uz * oc),
    )


def _fg_pt_to_ac(p: list[float] | tuple[float, ...]) -> tuple[float, float, float]:
    return (float(p[0]), float(p[2]), -float(p[1]))


def _fg_dir_to_ac(d: list[float] | tuple[float, ...]) -> tuple[float, float, float]:
    return (float(d[0]), float(d[2]), -float(d[1]))


def _parse_material(line: str) -> dict[str, Any]:
    tokens = shlex.split(line)
    if len(tokens) < 2 or tokens[0] != "MATERIAL":
        raise ValueError(f"Malformed MATERIAL line: {line!r}")
    name = tokens[1]

    def _floats_after(key: str, count: int, default: list[float]) -> list[float]:
        try:
            idx = tokens.index(key)
            return [float(tokens[idx + 1 + k]) for k in range(count)]
        except (ValueError, IndexError):
            return list(default)

    return {
        "name": name,
        "rgb": _floats_after("rgb", 3, [0.85, 0.85, 0.85]),
        "emis": _floats_after("emis", 3, [0.0, 0.0, 0.0]),
        "spec": _floats_after("spec", 3, [0.5, 0.5, 0.5]),
        "trans": _floats_after("trans", 1, [0.0])[0],
    }


def _newell_normal(pts: list[tuple[float, float, float]]) -> tuple[float, float, float]:
    nx = ny = nz = 0.0
    n = len(pts)
    for i in range(n):
        x1, y1, z1 = pts[i]
        x2, y2, z2 = pts[(i + 1) % n]
        nx += (y1 - y2) * (z1 + z2)
        ny += (z1 - z2) * (x1 + x2)
        nz += (x1 - x2) * (y1 + y2)
    return _norm3((nx, ny, nz))


def _point_in_tri_2d(
    p: tuple[float, float], a: tuple[float, float], b: tuple[float, float], c: tuple[float, float]
) -> bool:
    def _sign(p1: tuple[float, float], p2: tuple[float, float], p3: tuple[float, float]) -> float:
        return (p1[0] - p3[0]) * (p2[1] - p3[1]) - (p2[0] - p3[0]) * (p1[1] - p3[1])

    d1 = _sign(p, a, b)
    d2 = _sign(p, b, c)
    d3 = _sign(p, c, a)
    has_neg = (d1 < -1e-10) or (d2 < -1e-10) or (d3 < -1e-10)
    has_pos = (d1 > 1e-10) or (d2 > 1e-10) or (d3 > 1e-10)
    return not (has_neg and has_pos)


def _triangulate_polygon(
    corners: list[tuple[tuple[float, float, float], float, float]]
) -> list[tuple[tuple[tuple[float, float, float], float, float], ...]]:
    n = len(corners)
    if n < 3:
        return []
    if n == 3:
        return [(corners[0], corners[1], corners[2])]
    if n == 4:
        pts = [c[0] for c in corners]
        # Check diagonal choice cleanly; ear clipping handles both convex & concave quads identically
    pts3 = [c[0] for c in corners]
    normal = _newell_normal(pts3)
    # Build orthonormal basis (u_axis, v_axis) in polygon plane
    ref = (1.0, 0.0, 0.0) if abs(normal[0]) < 0.8 else (0.0, 1.0, 0.0)
    u_ax = _norm3(_cross(ref, normal))
    v_ax = _cross(normal, u_ax)
    pts2 = [(_dot(p, u_ax), _dot(p, v_ax)) for p in pts3]

    # Signed area in 2D to enforce CCW winding in projection (restores original corner order cleanly)
    area2 = sum(
        pts2[i][0] * pts2[(i + 1) % n][1] - pts2[(i + 1) % n][0] * pts2[i][1]
        for i in range(n)
    )
    order = list(range(n))
    reversed_winding = area2 < 0
    if reversed_winding:
        order.reverse()

    remaining = list(order)
    tris_idx: list[tuple[int, int, int]] = []
    guard = 0
    max_guard = n * n + 10
    while len(remaining) > 3 and guard < max_guard:
        guard += 1
        found_ear = False
        m = len(remaining)
        for idx in range(m):
            i0 = remaining[(idx - 1) % m]
            i1 = remaining[idx]
            i2 = remaining[(idx + 1) % m]
            a, b, c = pts2[i0], pts2[i1], pts2[i2]
            cross2 = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
            if cross2 <= 1e-11:
                continue
            contains = False
            for j in remaining:
                if j in (i0, i1, i2):
                    continue
                if _point_in_tri_2d(pts2[j], a, b, c):
                    contains = True
                    break
            if contains:
                continue
            tris_idx.append((i0, i2, i1) if reversed_winding else (i0, i1, i2))
            remaining.pop(idx)
            found_ear = True
            break
        if not found_ear:
            break

    if len(remaining) == 3:
        i0, i1, i2 = remaining
        tris_idx.append((i0, i2, i1) if reversed_winding else (i0, i1, i2))
    elif len(remaining) > 3:
        # Degenerate self-intersecting fallback: safe fan from remaining[0]
        base = remaining[0]
        for k in range(1, len(remaining) - 1):
            i1, i2 = remaining[k], remaining[k + 1]
            tris_idx.append((base, i2, i1) if reversed_winding else (base, i1, i2))

    return [(corners[a], corners[b], corners[c]) for a, b, c in tris_idx]


def parse_ac3d_objects(ac_path: Path) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    if not ac_path.is_file():
        raise FileNotFoundError(f"AC3D input file not found: {ac_path}")
    lines = ac_path.read_text(encoding="utf-8", errors="replace").splitlines()
    if not lines or not lines[0].startswith("AC3D"):
        raise ValueError(f"Not a valid AC3D file: {ac_path}")

    materials: list[dict[str, Any]] = []
    parsed_objects: list[dict[str, Any]] = []
    stack: list[dict[str, Any]] = []
    current: dict[str, Any] | None = None
    i = 1
    while i < len(lines):
        raw = lines[i]
        s = raw.strip()
        if s.startswith("MATERIAL "):
            materials.append(_parse_material(s))
        elif s.startswith("OBJECT "):
            obj = {
                "kind": s.split(None, 1)[1].strip(),
                "name": "",
                "source_dir": ac_path.parent,
                "texture": None,
                "loc": (0.0, 0.0, 0.0),
                "crease": 42.0,
                "verts": [],
                "polys": [],
                "kids": 0,
            }
            if stack:
                # Inherit parent translation cleanly if any
                obj["loc"] = stack[-1]["loc"]
            stack.append(obj)
            current = obj
        elif current is not None:
            if s.startswith("name "):
                current["name"] = s[5:].strip().strip('"')
            elif s.startswith("texture "):
                tex = s[8:].strip().strip('"')
                current["texture"] = None if tex.lower() == "none" else tex
            elif s.startswith("loc "):
                parts = [float(x) for x in s.split()[1:4]]
                px, py, pz = current["loc"]
                current["loc"] = (px + parts[0], py + parts[1], pz + parts[2])
            elif s.startswith("crease "):
                current["crease"] = float(s.split()[1])
            elif s.startswith("numvert "):
                count = int(s.split()[1])
                lx, ly, lz = current["loc"]
                verts: list[tuple[float, float, float]] = []
                for k in range(count):
                    vx, vy, vz = (float(v) for v in lines[i + 1 + k].split()[:3])
                    verts.append((vx + lx, vy + ly, vz + lz))
                current["verts"] = verts
                i += count + 1
                continue
            elif s.startswith("SURF "):
                surf = int(s.split()[1], 16)
                mat_line = lines[i + 1].strip()
                refs_line = lines[i + 2].strip()
                mat_idx = int(mat_line.split()[1])
                rc = int(refs_line.split()[1])
                surf_type = surf & 0x0F
                if surf_type == 0 and rc >= 3:
                    refs: list[tuple[int, float, float]] = []
                    for k in range(rc):
                        p = lines[i + 3 + k].split()
                        refs.append((int(p[0]), float(p[1]), float(p[2])))
                    current["polys"].append(
                        {
                            "mat": mat_idx,
                            "two_sided": bool(surf & 0x20),
                            "smooth": bool(surf & 0x10),
                            "refs": refs,
                        }
                    )
                i += 3 + rc
                continue
            elif s.startswith("kids "):
                current["kids"] = int(s.split()[1])
                while stack and stack[-1]["kids"] == 0:
                    done_obj = stack.pop()
                    if done_obj["polys"]:
                        parsed_objects.append(done_obj)
                    if stack:
                        stack[-1]["kids"] -= 1
                current = stack[-1] if stack else None
        i += 1

    while stack:
        done_obj = stack.pop()
        if done_obj["polys"]:
            parsed_objects.append(done_obj)

    return materials, parsed_objects


def apply_pose_config(objects: list[dict[str, Any]], pose_path: Path) -> list[dict[str, Any]]:
    pose = json.loads(pose_path.read_text(encoding="utf-8"))
    excl_exact = set(pose.get("exclude_objects", []))
    excl_regex = [re.compile(pat) for pat in pose.get("exclude_patterns", [])]

    by_name: dict[str, list[dict[str, Any]]] = collections.defaultdict(list)
    kept: list[dict[str, Any]] = []
    for obj in objects:
        name = obj["name"]
        if name in excl_exact or any(rx.match(name) for rx in excl_regex):
            continue
        kept.append(obj)
        by_name[name].append(obj)

    for tr in pose.get("transforms", []):
        coord_mode = tr.get("source_coords", "fg_xml")
        target_names = tr.get("objects", [])
        targets: list[dict[str, Any]] = []
        for name in target_names:
            targets.extend(by_name.get(name, []))
        if not targets:
            raise ValueError(
                f"Pose transform {tr.get('name', '?')!r} matched 0 kept objects from {pose_path}"
            )
        t_type = tr["type"]
        if t_type == "rotate":
            if "p1" in tr and "p2" in tr:
                p1 = _fg_pt_to_ac(tr["p1"]) if coord_mode == "fg_xml" else tuple(tr["p1"])
                p2 = _fg_pt_to_ac(tr["p2"]) if coord_mode == "fg_xml" else tuple(tr["p2"])
                center = p1
                axis = (p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2])
            else:
                center = (
                    _fg_pt_to_ac(tr["center"])
                    if coord_mode == "fg_xml"
                    else tuple(float(v) for v in tr["center"])
                )
                axis = (
                    _fg_dir_to_ac(tr["axis"])
                    if coord_mode == "fg_xml"
                    else tuple(float(v) for v in tr["axis"])
                )
            R = _rodrigues_matrix(axis, float(tr["angle_deg"]))
            cx, cy, cz = center
            for obj in targets:
                new_verts = []
                for vx, vy, vz in obj["verts"]:
                    dx, dy, dz = vx - cx, vy - cy, vz - cz
                    new_verts.append(
                        (
                            R[0][0] * dx + R[0][1] * dy + R[0][2] * dz + cx,
                            R[1][0] * dx + R[1][1] * dy + R[1][2] * dz + cy,
                            R[2][0] * dx + R[2][1] * dy + R[2][2] * dz + cz,
                        )
                    )
                obj["verts"] = new_verts
        elif t_type == "translate":
            axis = (
                _fg_dir_to_ac(tr["axis"])
                if coord_mode == "fg_xml"
                else tuple(float(v) for v in tr["axis"])
            )
            ax, ay, az = _norm3(axis)
            dist = float(tr["distance_m"])
            tx, ty, tz = ax * dist, ay * dist, az * dist
            for obj in targets:
                obj["verts"] = [(vx + tx, vy + ty, vz + tz) for vx, vy, vz in obj["verts"]]
        else:
            raise ValueError(f"Unsupported pose transform type: {t_type!r}")

    return kept


def _to_gltf_coords(pt: tuple[float, float, float], legacy_z_up: bool) -> tuple[float, float, float]:
    # Default: canonical glTF 2.0 right-handed (+Y up, +Z forward, +X port/left; det = +1).
    if legacy_z_up:
        return (-pt[2], -pt[0], pt[1])
    return (pt[2], pt[1], -pt[0])


def _resolve_texture_path(
    tex_name: str | None, source_dir: Path, tex_overrides: dict[str, Path]
) -> Path | None:
    if not tex_name:
        return None
    base = Path(tex_name).name
    if tex_name in tex_overrides:
        override = tex_overrides[tex_name]
        if not override.is_file():
            raise FileNotFoundError(f"Texture override file missing: {override}")
        return override.resolve()
    if base in tex_overrides:
        override = tex_overrides[base]
        if not override.is_file():
            raise FileNotFoundError(f"Texture override file missing: {override}")
        return override.resolve()
    candidate = (source_dir / tex_name).resolve()
    if not candidate.is_file():
        raise FileNotFoundError(f"Referenced AC3D texture missing: {candidate}")
    return candidate


def _encode_image_bytes(
    img_path: Path, max_edge: int, jpeg_quality: int, force_rgb: bool = False
) -> tuple[bytes, str, tuple[int, int]]:
    im = Image.open(img_path)
    if max_edge > 0 and max(im.size) > max_edge:
        im.thumbnail((max_edge, max_edge), Image.Resampling.LANCZOS)

    has_real_alpha = False
    if not force_rgb and "A" in im.getbands():
        alpha_min = im.getchannel("A").getextrema()[0]
        has_real_alpha = alpha_min < 255

    buf = io.BytesIO()
    if not has_real_alpha and jpeg_quality > 0:
        im.convert("RGB").save(buf, format="JPEG", quality=jpeg_quality, optimize=True)
        return buf.getvalue(), "image/jpeg", im.size

    if force_rgb:
        im.convert("RGB").save(buf, format="PNG", optimize=True)
    elif has_real_alpha:
        im.convert("RGBA").save(buf, format="PNG", optimize=True)
    else:
        im.convert("RGB").save(buf, format="PNG", optimize=True)
    return buf.getvalue(), "image/png", im.size


def _parse_int_kv_pairs(items: list[str]) -> dict[str, int]:
    out: dict[str, int] = {}
    for item in items:
        if "=" not in item:
            raise ValueError(f"Expected KEY=INT mapping, got: {item!r}")
        key, val = item.split("=", 1)
        out[key.strip()] = int(val.strip())
    return out


def _build_pbr_material(
    mat: dict[str, Any],
    obj_role: str,
    tex_idx: int | None,
    norm_idx: int | None,
    two_sided: bool,
) -> dict[str, Any]:
    name_l = mat["name"].lower()
    rgb = mat["rgb"]
    trans = mat["trans"]

    if obj_role == "windshield" or "window" in name_l:
        # Solid dark reflective cockpit & cabin glazing avoids x-ray holes over empty interiors
        pbr: dict[str, Any] = {
            "baseColorFactor": [0.035, 0.055, 0.085, 1.0],
            "metallicFactor": 0.28,
            "roughnessFactor": 0.07,
        }
        return {
            "name": f"{mat['name']}.glazing",
            "pbrMetallicRoughness": pbr,
            "doubleSided": False,
            "alphaMode": "OPAQUE",
        }

    is_nav_glass = "glass." in name_l or obj_role == "navglass"
    is_tyre = "material.002" in name_l or obj_role == "tyre"
    is_placard = "placard" in name_l
    is_metal = any(k in name_l for k in ("gear", "chrome", "engine", "ac3dmat13", "ac3dmat14"))

    alpha = 1.0
    alpha_mode = "OPAQUE"
    if is_placard and tex_idx is not None:
        alpha_mode = "MASK"
        double_sided = False
    elif is_nav_glass and trans > 0:
        alpha = 0.55
        alpha_mode = "BLEND"
        double_sided = two_sided
    elif trans > 0:
        alpha = max(0.35, min(0.95, 1.0 - trans * 0.65))
        alpha_mode = "BLEND"
        double_sided = two_sided
    else:
        double_sided = two_sided

    base_color = [*rgb, alpha]
    if tex_idx is not None:
        # When diffuse texture provides color, keep factor neutral except slight tint on unpainted decals
        base_color = [1.0, 1.0, 1.0, alpha]
    elif is_tyre:
        base_color = [0.05, 0.05, 0.055, 1.0]

    metallic = 0.02 if is_tyre else 0.52 if is_metal else 0.14 if is_nav_glass else 0.06
    roughness = 0.88 if is_tyre else 0.16 if is_nav_glass else 0.42 if is_metal else 0.50

    pbr = {
        "baseColorFactor": base_color,
        "metallicFactor": metallic,
        "roughnessFactor": roughness,
    }
    if tex_idx is not None:
        pbr["baseColorTexture"] = {"index": tex_idx}

    out: dict[str, Any] = {
        "name": f"{mat['name']}{'_' + obj_role if obj_role else ''}",
        "pbrMetallicRoughness": pbr,
        "doubleSided": double_sided,
        "alphaMode": alpha_mode,
    }
    if alpha_mode == "MASK":
        out["alphaCutoff"] = 0.45
    if norm_idx is not None:
        out["normalTexture"] = {"index": norm_idx, "scale": 1.0}
    if any(e > 0.05 for e in mat["emis"]) and is_nav_glass:
        out["emissiveFactor"] = [min(1.0, e * 0.6) for e in mat["emis"]]
    return out


def _compute_crease_normals(
    tris: list[tuple[tuple[tuple[float, float, float], float, float], ...]],
    smooth_flags: list[bool],
    crease_deg: float,
) -> tuple[list[tuple[tuple[float, float, float], float, float, tuple[float, float, float]]], list[int]]:
    cos_thresh = math.cos(math.radians(max(0.0, min(89.0, crease_deg))))
    face_normals: list[tuple[float, float, float]] = []
    face_areas: list[float] = []
    # Map rounded spatial position -> list of (tri_idx, corner_idx)
    pos_map: dict[tuple[float, float, float], list[tuple[int, int]]] = collections.defaultdict(list)

    for ti, tri in enumerate(tris):
        p0, p1, p2 = tri[0][0], tri[1][0], tri[2][0]
        u = (p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2])
        v = (p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2])
        cr = _cross(u, v)
        area2 = math.sqrt(cr[0] * cr[0] + cr[1] * cr[1] + cr[2] * cr[2])
        fn = (cr[0] / area2, cr[1] / area2, cr[2] / area2) if area2 > 1e-12 else (0.0, 1.0, 0.0)
        face_normals.append(fn)
        face_areas.append(area2)
        for ci, corner in enumerate(tri):
            pos_key = (round(corner[0][0], 5), round(corner[0][1], 5), round(corner[0][2], 5))
            pos_map[pos_key].append((ti, ci))

    corner_normals: dict[tuple[int, int], tuple[float, float, float]] = {}
    for _, entries in pos_map.items():
        if len(entries) == 1:
            ti, _ = entries[0]
            corner_normals[entries[0]] = face_normals[ti]
            continue
        for ti, ci in entries:
            if not smooth_flags[ti]:
                corner_normals[(ti, ci)] = face_normals[ti]
                continue
            ref_n = face_normals[ti]
            sx = sy = sz = 0.0
            for oti, _ in entries:
                if oti != ti and not smooth_flags[oti]:
                    continue
                on = face_normals[oti]
                if _dot(ref_n, on) >= cos_thresh:
                    w = max(face_areas[oti], 1e-8)
                    sx += on[0] * w
                    sy += on[1] * w
                    sz += on[2] * w
            corner_normals[(ti, ci)] = _norm3((sx, sy, sz))

    verts: list[tuple[tuple[float, float, float], float, float, tuple[float, float, float]]] = []
    indices: list[int] = []
    vert_keys: dict[tuple[Any, ...], int] = {}
    for ti, tri in enumerate(tris):
        if face_areas[ti] <= 1e-11:
            continue
        tri_indices = []
        for ci, (p, u, v_tex) in enumerate(tri):
            n = corner_normals[(ti, ci)]
            key = (
                round(p[0], 5),
                round(p[1], 5),
                round(p[2], 5),
                round(u, 5),
                round(v_tex, 5),
                round(n[0], 3),
                round(n[1], 3),
                round(n[2], 3),
            )
            idx = vert_keys.get(key)
            if idx is None:
                idx = len(verts)
                vert_keys[key] = idx
                verts.append((p, u, v_tex, n))
            tri_indices.append(idx)
        if len(set(tri_indices)) == 3:
            indices.extend(tri_indices)
    return verts, indices


def _weld_triangles(
    tris: list[tuple[tuple[tuple[float, float, float], float, float], ...]],
    smooth_flags: list[bool],
    grid_m: float,
) -> tuple[list[tuple[tuple[tuple[float, float, float], float, float], ...]], list[bool]]:
    if grid_m <= 0:
        return tris, smooth_flags
    uv_step = 0.02
    clusters: dict[tuple[int, int, int, int, int], list[tuple[tuple[float, float, float], float, float]]] = (
        collections.defaultdict(list)
    )

    def _key(c: tuple[tuple[float, float, float], float, float]) -> tuple[int, int, int, int, int]:
        p, u, v = c
        return (
            round(p[0] / grid_m),
            round(p[1] / grid_m),
            round(p[2] / grid_m),
            round(u / uv_step),
            round(v / uv_step),
        )

    for tri in tris:
        for c in tri:
            clusters[_key(c)].append(c)

    rep: dict[tuple[int, int, int, int, int], tuple[tuple[float, float, float], float, float]] = {}
    for k, items in clusters.items():
        n = len(items)
        ax = sum(x[0][0] for x in items) / n
        ay = sum(x[0][1] for x in items) / n
        az = sum(x[0][2] for x in items) / n
        au = sum(x[1] for x in items) / n
        av = sum(x[2] for x in items) / n
        rep[k] = ((ax, ay, az), au, av)

    out_tris: list[tuple[tuple[tuple[float, float, float], float, float], ...]] = []
    out_smooth: list[bool] = []
    for tri, sm in zip(tris, smooth_flags):
        k0, k1, k2 = _key(tri[0]), _key(tri[1]), _key(tri[2])
        if k0 == k1 or k1 == k2 or k0 == k2:
            continue
        p0, p1, p2 = rep[k0][0], rep[k1][0], rep[k2][0]
        u_v = (p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2])
        v_v = (p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2])
        cr = _cross(u_v, v_v)
        if cr[0] * cr[0] + cr[1] * cr[1] + cr[2] * cr[2] <= 1e-12:
            continue
        out_tris.append((rep[k0], rep[k1], rep[k2]))
        out_smooth.append(sm)
    return out_tris, out_smooth


def _parse_kv_pairs(items: list[str]) -> dict[str, Path]:
    out: dict[str, Path] = {}
    for item in items:
        if "=" not in item:
            raise ValueError(f"Expected KEY=PATH mapping, got: {item!r}")
        key, val = item.split("=", 1)
        path = Path(val).resolve()
        if not path.is_file():
            raise FileNotFoundError(f"Mapping target does not exist for {key!r}: {path}")
        out[key.strip()] = path
    return out


def build_glb(
    ac_inputs: list[Path],
    out_path: Path,
    *,
    pose_json: Path | None = None,
    extra_excludes: list[str] | None = None,
    tex_overrides: dict[str, Path] | None = None,
    normal_overrides: dict[str, Path] | None = None,
    tex_max_edge_map: dict[str, int] | None = None,
    max_tex_edge: int = 2048,
    normal_max_edge: int = 1024,
    jpeg_quality: int = 88,
    crease_deg: float = 42.0,
    weld_grid_m: float = 0.0,
    legacy_z_up: bool = False,
) -> dict[str, Any]:
    tex_overrides = tex_overrides or {}
    normal_overrides = normal_overrides or {}
    tex_max_edge_map = tex_max_edge_map or {}
    extra_excl_set = set(extra_excludes or [])

    all_objects: list[dict[str, Any]] = []
    # Offset material indices across multiple AC3D submodels cleanly
    global_materials: list[dict[str, Any]] = []
    for ac_file in ac_inputs:
        mats, objs = parse_ac3d_objects(ac_file)
        offset = len(global_materials)
        global_materials.extend(mats)
        for o in objs:
            for poly in o["polys"]:
                poly["mat"] += offset
        all_objects.extend(objs)

    if pose_json is not None:
        all_objects = apply_pose_config(all_objects, pose_json)

    kept_objects = [o for o in all_objects if o["name"] not in extra_excl_set]
    if not kept_objects:
        raise RuntimeError("No geometry remained after applying exclusions/pose filters")

    # Canonicalize & merge identical PBR material properties so multi-file assemblies minimize draw calls
    BucketKey = tuple[str, Path | None, Path | None, bool, str]
    buckets: dict[BucketKey, tuple[dict[str, Any], list[tuple[list[Any], bool, float]]]] = {}

    for obj in kept_objects:
        name_l = obj["name"].lower()
        tex_path = _resolve_texture_path(obj["texture"], obj["source_dir"], tex_overrides)
        norm_path = None
        if obj["texture"]:
            base_tex = Path(obj["texture"]).name
            norm_path = normal_overrides.get(obj["texture"]) or normal_overrides.get(base_tex)

        if "windsh" in name_l:
            role = "windshield"
        elif "navglass" in name_l:
            role = "navglass"
        elif "tyre" in name_l or "tire" in name_l:
            role = "tyre"
        else:
            role = ""

        verts = obj["verts"]
        for poly in obj["polys"]:
            corners_ac = [(verts[v_i], u, v) for v_i, u, v in poly["refs"]]
            tris_ac = _triangulate_polygon(corners_ac)
            if not tris_ac:
                continue
            tris_gltf = [
                tuple((_to_gltf_coords(pt, legacy_z_up), u, 1.0 - v) for pt, u, v in tri)
                for tri in tris_ac
            ]
            mat_src = global_materials[poly["mat"]]
            mat_name_l = mat_src["name"].lower()
            is_two_sided = False if ("placard" in mat_name_l or role == "windshield") else poly["two_sided"]
            is_glazing = role == "windshield" or "window" in mat_name_l
            eff_tex = None if is_glazing else tex_path
            eff_norm = None if is_glazing else norm_path
            # Merge identically styled materials across submodels cleanly (e.g. DefaultWhite.001..019)
            probe_sig = json.dumps(
                _build_pbr_material(mat_src, role, 0 if eff_tex else None, 0 if eff_norm else None, is_two_sided),
                sort_keys=True,
                separators=(",", ":"),
            ) if eff_tex is not None or is_glazing else json.dumps(
                _build_pbr_material({**mat_src, "name": "solid"}, role, None, None, is_two_sided),
                sort_keys=True,
                separators=(",", ":"),
            )
            key: BucketKey = (probe_sig, eff_tex, eff_norm, is_two_sided, role)
            if key not in buckets:
                buckets[key] = (mat_src, [])
            buckets[key][1].append((tris_gltf, poly["smooth"], min(obj["crease"], 55.0)))

    # Encode unique images (diffuse & normal maps)
    images_gltf: list[dict[str, Any]] = []
    textures_gltf: list[dict[str, Any]] = []
    materials_gltf: list[dict[str, Any]] = []
    tex_index_by_key: dict[tuple[Path, str], int] = {}
    bin_chunks: list[bytes] = []
    buffer_views: list[dict[str, Any]] = []
    accessors: list[dict[str, Any]] = []
    primitives: list[dict[str, Any]] = []
    byte_offset = 0

    def _append_bv(raw: bytes, target: int | None = None) -> int:
        nonlocal byte_offset
        idx = len(buffer_views)
        bv: dict[str, Any] = {"buffer": 0, "byteOffset": byte_offset, "byteLength": len(raw)}
        if target is not None:
            bv["target"] = target
        buffer_views.append(bv)
        padded = _pad4(raw)
        bin_chunks.append(padded)
        byte_offset += len(padded)
        return idx

    def _ensure_texture(path: Path | None, is_normal: bool) -> int | None:
        if path is None:
            return None
        kind = "normal" if is_normal else "albedo"
        k = (path, kind)
        if k in tex_index_by_key:
            return tex_index_by_key[k]
        per_tex_edge = tex_max_edge_map.get(path.name, max_tex_edge)
        raw, mime, _size = _encode_image_bytes(
            path,
            max_edge=normal_max_edge if is_normal else per_tex_edge,
            jpeg_quality=0 if is_normal else jpeg_quality,
            force_rgb=is_normal,
        )
        bv_idx = _append_bv(raw)
        img_idx = len(images_gltf)
        images_gltf.append({"bufferView": bv_idx, "mimeType": mime, "name": path.name})
        tex_idx = len(textures_gltf)
        textures_gltf.append({"sampler": 0, "source": img_idx})
        tex_index_by_key[k] = tex_idx
        return tex_idx

    total_tris = 0
    total_verts = 0
    bounds_min = [math.inf, math.inf, math.inf]
    bounds_max = [-math.inf, -math.inf, -math.inf]

    for (_, tex_path, norm_path, two_sided, role), (rep_mat, entries) in sorted(
        buckets.items(), key=lambda kv: (str(kv[0][1]), kv[0][4], kv[0][0])
    ):
        tris_all: list[tuple[tuple[tuple[float, float, float], float, float], ...]] = []
        smooth_all: list[bool] = []
        crease_vals = []
        for t_list, sm, cr in entries:
            tris_all.extend(t_list)
            smooth_all.extend([sm] * len(t_list))
            crease_vals.append(cr)

        eff_crease = crease_deg if not crease_vals else min(crease_deg, min(crease_vals))
        if weld_grid_m > 0 and role != "windshield":
            tris_all, smooth_all = _weld_triangles(tris_all, smooth_all, weld_grid_m)
        if not tris_all:
            continue

        verts, indices = _compute_crease_normals(tris_all, smooth_all, eff_crease)
        if not verts or not indices:
            continue

        tex_idx = _ensure_texture(tex_path, is_normal=False)
        norm_idx = _ensure_texture(norm_path, is_normal=True)
        mat_def = _build_pbr_material(rep_mat, role, tex_idx, norm_idx, two_sided)
        mat_gltf_idx = len(materials_gltf)
        materials_gltf.append(mat_def)

        p_buf = bytearray()
        n_buf = bytearray()
        uv_buf = bytearray()
        p_min = [math.inf, math.inf, math.inf]
        p_max = [-math.inf, -math.inf, -math.inf]
        for (px, py, pz), u, v, (nx, ny, nz) in verts:
            p_buf.extend(struct.pack("<3f", px, py, pz))
            n_buf.extend(struct.pack("<3f", nx, ny, nz))
            uv_buf.extend(struct.pack("<2f", u, v))
            for ax_i, val in enumerate((px, py, pz)):
                if val < p_min[ax_i]:
                    p_min[ax_i] = val
                if val > p_max[ax_i]:
                    p_max[ax_i] = val
                if val < bounds_min[ax_i]:
                    bounds_min[ax_i] = val
                if val > bounds_max[ax_i]:
                    bounds_max[ax_i] = val

        use_u16 = len(verts) <= 65535
        i_fmt = "<H" if use_u16 else "<I"
        i_comp = 5123 if use_u16 else 5125
        i_buf = bytearray()
        for idx in indices:
            i_buf.extend(struct.pack(i_fmt, idx))

        pos_bv = _append_bv(bytes(p_buf), 34962)
        norm_bv = _append_bv(bytes(n_buf), 34962)
        uv_bv = _append_bv(bytes(uv_buf), 34962)
        idx_bv = _append_bv(bytes(i_buf), 34963)

        pos_acc = len(accessors)
        accessors.append(
            {
                "bufferView": pos_bv,
                "componentType": 5126,
                "count": len(verts),
                "type": "VEC3",
                "min": [round(x, 6) for x in p_min],
                "max": [round(x, 6) for x in p_max],
            }
        )
        norm_acc = len(accessors)
        accessors.append(
            {"bufferView": norm_bv, "componentType": 5126, "count": len(verts), "type": "VEC3"}
        )
        uv_acc = len(accessors)
        accessors.append(
            {"bufferView": uv_bv, "componentType": 5126, "count": len(verts), "type": "VEC2"}
        )
        idx_acc = len(accessors)
        accessors.append(
            {"bufferView": idx_bv, "componentType": i_comp, "count": len(indices), "type": "SCALAR"}
        )

        primitives.append(
            {
                "attributes": {"POSITION": pos_acc, "NORMAL": norm_acc, "TEXCOORD_0": uv_acc},
                "indices": idx_acc,
                "material": mat_gltf_idx,
            }
        )
        total_tris += len(indices) // 3
        total_verts += len(verts)

    if not primitives:
        raise RuntimeError("Exported glTF contains zero renderable primitives")

    bin_blob = b"".join(bin_chunks)
    gltf = {
        "asset": {
            "version": "2.0",
            "generator": "WORLDOS ac3d_to_glb.py (GPLv2 Corresponding Source Pipeline)",
        },
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "name": out_path.stem}],
        "meshes": [{"primitives": primitives, "name": out_path.stem}],
        "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}],
        "images": images_gltf,
        "textures": textures_gltf,
        "materials": materials_gltf,
        "accessors": accessors,
        "bufferViews": buffer_views,
        "buffers": [{"byteLength": len(bin_blob)}],
    }

    json_bytes = _pad4(json.dumps(gltf, separators=(",", ":")).encode("utf-8"), b" ")
    total_bytes = 12 + 8 + len(json_bytes) + 8 + len(bin_blob)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("wb") as fh:
        fh.write(struct.pack("<III", 0x46546C67, 2, total_bytes))
        fh.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
        fh.write(json_bytes)
        fh.write(struct.pack("<II", len(bin_blob), 0x004E4942))
        fh.write(bin_blob)

    return {
        "output": str(out_path),
        "bytes": out_path.stat().st_size,
        "triangles": total_tris,
        "vertices": total_verts,
        "materials": len(materials_gltf),
        "images": len(images_gltf),
        "wingspan_m": round(bounds_max[0] - bounds_min[0], 3),
        "height_m": round(bounds_max[1] - bounds_min[1], 3),
        "length_m": round(bounds_max[2] - bounds_min[2], 3),
        "min_y_m": round(bounds_min[1], 3),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", dest="inputs", action="append", required=True, help="AC3D (.ac) input file (repeatable)")
    parser.add_argument("legacy_output", nargs="?", help="Optional positional output GLB path for compatibility")
    parser.add_argument("--output", "-o", dest="output", help="Output .glb path")
    parser.add_argument("--pose-json", type=Path, default=None, help="Declarative airborne/ground pose & exclusion JSON")
    parser.add_argument("--exclude-object", action="append", default=[], help="Additional object names to omit")
    parser.add_argument("--texture-override", action="append", default=[], help="SRC_NAME=PATH override")
    parser.add_argument("--normal-override", action="append", default=[], help="SRC_NAME=NORMAL_PATH override")
    parser.add_argument("--tex-max-edge", action="append", default=[], help="TEX_FILENAME=MAX_EDGE override")
    parser.add_argument("--max-texture-edge", type=int, default=2048)
    parser.add_argument("--normal-max-edge", type=int, default=1024)
    parser.add_argument("--jpeg-quality", type=int, default=88)
    parser.add_argument("--crease-deg", type=float, default=42.0)
    parser.add_argument("--weld-grid-m", type=float, default=0.0, help="Optional spatial grid weld size in meters (e.g. 0.035 for Medium LOD)")
    parser.add_argument("--legacy-z-up", action="store_true", help="Emit legacy non-standard Z-up/Y-forward coordinates")
    args = parser.parse_args()

    out_str = args.output or args.legacy_output
    if not out_str:
        parser.error("Must pass --output OUT.glb (or positional output path)")

    stats = build_glb(
        [Path(p) for p in args.inputs],
        Path(out_str),
        pose_json=args.pose_json,
        extra_excludes=args.exclude_object,
        tex_overrides=_parse_kv_pairs(args.texture_override),
        normal_overrides=_parse_kv_pairs(args.normal_override),
        tex_max_edge_map=_parse_int_kv_pairs(args.tex_max_edge),
        max_tex_edge=args.max_texture_edge,
        normal_max_edge=args.normal_max_edge,
        jpeg_quality=args.jpeg_quality,
        crease_deg=args.crease_deg,
        weld_grid_m=args.weld_grid_m,
        legacy_z_up=args.legacy_z_up,
    )
    print(json.dumps(stats, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
