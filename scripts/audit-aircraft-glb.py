"""Read-only GLB structural audit. Usage: python scripts/audit-aircraft-glb.py file.glb ..."""
import json
import pathlib
import struct
import sys


def audit(path):
    blob = pathlib.Path(path).read_bytes()
    if blob[:4] != b"glTF":
        raise ValueError("not a GLB")
    version = struct.unpack_from("<I", blob, 4)[0]
    if version == 2:
        length, kind = struct.unpack_from("<II", blob, 12)
        if kind != 0x4E4F534A:
            raise ValueError("missing JSON chunk")
        gltf = json.loads(blob[20:20 + length])
    elif version == 1:
        length, fmt = struct.unpack_from("<II", blob, 12)
        if fmt != 0:
            raise ValueError("missing JSON chunk")
        gltf = json.loads(blob[20:20 + length])
    else:
        raise ValueError(f"unsupported GLB version {version}")

    def values(name):
        entry = gltf.get(name, [])
        return list(entry.values()) if isinstance(entry, dict) else entry

    accessors = gltf.get("accessors", [])
    primitives = [p for mesh in values("meshes") for p in mesh.get("primitives", [])]
    triangle_count = 0
    for primitive in primitives:
        key = primitive.get("indices")
        if key is None:
            continue
        accessor = accessors[key] if isinstance(key, int) else accessors[key]
        triangle_count += accessor.get("count", 0) // 3 if primitive.get("mode", 4) == 4 else 0
    materials = values("materials")
    return dict(file=pathlib.Path(path).name, bytes=len(blob), gltf=gltf.get("asset", {}).get("version"),
                meshes=len(values("meshes")), primitives=len(primitives), triangles=triangle_count,
                materials=len(materials), textures=len(values("textures")), images=len(values("images")),
                pbr_materials=sum("pbrMetallicRoughness" in m for m in materials),
                normal_mapped=sum("normalTexture" in m for m in materials),
                animations=len(values("animations")))


for filename in sys.argv[1:]:
    try:
        print(json.dumps(audit(filename)))
    except Exception as error:
        print(json.dumps(dict(file=filename, error=str(error))))
