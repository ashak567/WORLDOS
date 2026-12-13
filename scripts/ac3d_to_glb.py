"""Convert a FlightGear AC3D exterior into a review-only glTF 2.0 GLB.

Usage: python scripts/ac3d_to_glb.py output.glb mesh.ac [more-meshes.ac ...]
This does not reproduce simulator animations, interior, or material effects.
"""
import collections
import json
import math
import pathlib
import struct
import sys


def mul(a, b):
    return tuple(sum(a[i*3+k]*b[k*3+j] for k in range(3)) for i in range(3) for j in range(3))


def transform(rot, p):
    return tuple(sum(rot[i*3+k]*p[k] for k in range(3)) for i in range(3))


def read_ac(path):
    lines = pathlib.Path(path).read_text(errors='replace').splitlines()
    if not lines[0].startswith('AC3D'):
        raise ValueError('not AC3D')
    i = 1
    materials = []
    while lines[i].startswith('MATERIAL '):
        parts = lines[i].split()
        materials.append((parts[1].strip('"'), tuple(map(float, parts[3:6])), float(parts[-1])))
        i += 1
    faces = []
    identity = (1, 0, 0, 0, 1, 0, 0, 0, 1)

    def object_at(i, parent_rot, parent_loc):
        assert lines[i].startswith('OBJECT '), (path, i, lines[i])
        i += 1
        name = ''
        texture = None
        local_rot, local_loc = identity, (0., 0., 0.)
        vertices = []
        object_faces = []
        while i < len(lines):
            line = lines[i].strip()
            parts = line.split()
            i += 1
            if not parts:
                continue
            key = parts[0]
            if key == 'name': name = line[5:].strip('"')
            elif key == 'texture': texture = line[8:].strip('"')
            elif key == 'rot': local_rot = tuple(map(float, parts[1:10]))
            elif key == 'loc': local_loc = tuple(map(float, parts[1:4]))
            elif key == 'data': i += 1
            elif key == 'numvert':
                count = int(parts[1]); vertices = [tuple(map(float, lines[j].split()[:3])) for j in range(i, i+count)]; i += count
            elif key == 'numsurf':
                for _ in range(int(parts[1])):
                    flags = int(lines[i].split()[1], 16); i += 1
                    material = 0
                    while not lines[i].startswith('refs '):
                        if lines[i].startswith('mat '): material = int(lines[i].split()[1])
                        i += 1
                    count = int(lines[i].split()[1]); i += 1
                    refs = [(int(p[0]), float(p[1]), float(p[2])) for p in (lines[j].split() for j in range(i, i+count))]
                    i += count
                    if flags & 0xf == 0 and len(refs) >= 3: object_faces.append((material, refs))
            elif key == 'kids':
                rot = mul(parent_rot, local_rot)
                shifted = transform(parent_rot, local_loc)
                loc = tuple(parent_loc[k]+shifted[k] for k in range(3))
                mapped = [tuple(loc[k]+v for k,v in enumerate(transform(rot,p))) for p in vertices]
                for material, refs in object_faces:
                    for j in range(1,len(refs)-1):
                        tri = [refs[0],refs[j],refs[j+1]]
                        faces.append((pathlib.Path(path).parent / texture if texture else None,
                                      materials[material] if material<len(materials) else ('default',(1,1,1),0),
                                      name, [(mapped[index],u,v) for index,u,v in tri]))
                for _ in range(int(parts[1])): i=object_at(i,rot,loc)
                return i
        raise ValueError(f'object without kids: {name}')
    object_at(i,identity,(0.,0.,0.))
    return faces


def convert(destination, inputs):
    groups = collections.defaultdict(list)
    for source in inputs:
        for texture, material, name, tri in read_ac(source):
            groups[(str(texture) if texture else '', material)].append(tri)

    blob = bytearray()
    gltf = dict(asset=dict(version='2.0',generator='WORLDOS AC3D intake converter (review only)'),
                buffers=[dict(byteLength=0)],bufferViews=[],accessors=[],images=[],textures=[],samplers=[dict(magFilter=9729,minFilter=9987,wrapS=10497,wrapT=10497)],
                materials=[],meshes=[dict(primitives=[])],nodes=[dict(mesh=0)],scenes=[dict(nodes=[0])],scene=0)

    def chunk(content,target=None,stride=None):
        while len(blob)%4: blob.append(0)
        start=len(blob); blob.extend(content)
        view=dict(buffer=0,byteOffset=start,byteLength=len(content))
        if target: view['target']=target
        if stride: view['byteStride']=stride
        gltf['bufferViews'].append(view)
        return len(gltf['bufferViews'])-1

    textures={}
    for (texture,(name,color,trans)), triangles in groups.items():
        if texture and pathlib.Path(texture).exists() and texture not in textures:
            data=pathlib.Path(texture).read_bytes()
            image_index=len(gltf['images'])
            gltf['images'].append(dict(bufferView=chunk(data),mimeType='image/png'))
            textures[texture]=len(gltf['textures'])
            gltf['textures'].append(dict(sampler=0,source=image_index))
        verts=[]; indices=[]; normal_sums=collections.defaultdict(lambda:[0.,0.,0.]); keys={}
        for tri in triangles:
            pos=[]
            for point,u,v in tri:
                # FlightGear: X longitudinal (nose negative), Y up, Z span.
                pos.append((point[2],-point[0],point[1]))
            uvec=[pos[1][k]-pos[0][k] for k in range(3)]
            vvec=[pos[2][k]-pos[0][k] for k in range(3)]
            normal=(uvec[1]*vvec[2]-uvec[2]*vvec[1],uvec[2]*vvec[0]-uvec[0]*vvec[2],uvec[0]*vvec[1]-uvec[1]*vvec[0])
            for (point,u,v),p in zip(tri,pos):
                key=(tuple(round(x,5) for x in p),round(u,6),round(v,6))
                if key not in keys:
                    keys[key]=len(verts); verts.append((p,u,1-v))
                index=keys[key];indices.append(index)
                for k in range(3): normal_sums[index][k]+=normal[k]
        if not verts: continue
        packed=bytearray(); minimum=[float('inf')]*3;maximum=[-float('inf')]*3
        for index,(p,u,v) in enumerate(verts):
            for k in range(3):minimum[k]=min(minimum[k],p[k]);maximum[k]=max(maximum[k],p[k])
            normal=normal_sums[index];length=math.sqrt(sum(x*x for x in normal)) or 1
            packed.extend(struct.pack('<8f',*p,*(x/length for x in normal),u,v))
        vertex_view=chunk(packed,34962,32)
        base=len(gltf['accessors'])
        gltf['accessors'].extend([
          dict(bufferView=vertex_view,byteOffset=0,componentType=5126,count=len(verts),type='VEC3',min=minimum,max=maximum),
          dict(bufferView=vertex_view,byteOffset=12,componentType=5126,count=len(verts),type='VEC3'),
          dict(bufferView=vertex_view,byteOffset=24,componentType=5126,count=len(verts),type='VEC2')])
        idx_view=chunk(struct.pack('<%dI'%len(indices),*indices),34963)
        idx_accessor=len(gltf['accessors'])
        gltf['accessors'].append(dict(bufferView=idx_view,componentType=5125,count=len(indices),type='SCALAR',min=[0],max=[len(verts)-1]))
        alpha=0.35 if trans>0 else 1.0
        pbr=dict(baseColorFactor=[*color,alpha],metallicFactor=0.03,roughnessFactor=0.58)
        if texture in textures:pbr['baseColorTexture']=dict(index=textures[texture])
        mat_index=len(gltf['materials'])
        gltf['materials'].append(dict(name=name,pbrMetallicRoughness=pbr,doubleSided=True,alphaMode='BLEND' if trans>0 else 'OPAQUE'))
        gltf['meshes'][0]['primitives'].append(dict(attributes=dict(POSITION=base,NORMAL=base+1,TEXCOORD_0=base+2),indices=idx_accessor,material=mat_index))
    while len(blob)%4: blob.append(0)
    gltf['buffers'][0]['byteLength']=len(blob)
    json_chunk=json.dumps(gltf,separators=(',',':')).encode()
    json_chunk+=b' ' *((-len(json_chunk))%4)
    total=12+8+len(json_chunk)+8+len(blob)
    pathlib.Path(destination).write_bytes(struct.pack('<4sII',b'glTF',2,total)+struct.pack('<I4s',len(json_chunk),b'JSON')+json_chunk+struct.pack('<I4s',len(blob),b'BIN\0')+blob)
    print(json.dumps(dict(output=str(destination),bytes=total,primitives=len(gltf['meshes'][0]['primitives']),triangles=sum(p['count']//3 for p in gltf['accessors'] if p['type']=='SCALAR'),textures=len(textures))))


if __name__=='__main__':
    convert(sys.argv[1],sys.argv[2:])
