import bpy,gzip,struct,json
from pathlib import Path
s=bpy.context.scene;s.frame_set(201)
out=Path(__file__).resolve().parents[1]/'frontend/public/cabin'
dg=bpy.context.evaluated_depsgraph_get()
seats={}
for i in range(180):
 k=str(i//6+1)+'ABCDEF'[i%6]
 seats[k]=[round(x,5) for x in s.objects['SEAT_'+k].matrix_world.translation]
(out/'layout.json').write_text(json.dumps(seats))
for repeat in [True,False]:
 with gzip.open(out/('seat.gz' if repeat else 'shell.gz'),'wb') as f:
  for o in s.objects:
   if o.type!='MESH' or o.hide_render:continue
   isseat=o.name.startswith(('SEAT_','Tablet ','Tray panel'))
   if isseat!=repeat:continue
   if repeat and o.name not in ['SEAT_1A','Tablet 1A','Tray panel 1A']:continue
   if not repeat and (o.users_collection[0].name.startswith(('00','Cinematic')) or 'clear passenger' in o.name.lower()):continue
   ob=o.evaluated_get(dg);m=ob.to_mesh();mat=o.matrix_world.copy()
   if repeat:mat.translation-=s.objects['SEAT_1A'].matrix_world.translation
   m.transform(mat);m.calc_loop_triangles()
   for tri in m.loop_triangles:
    a=m.materials[tri.material_index] if m.materials else None
    col=list(a.diffuse_color[:3]) if a else [.6]*3
    flag=1 if a and a.name.startswith('Inflight') else 2 if a and 'diffuser' in a.name else 0
    for j in tri.loops:
     v=m.vertices[m.loops[j].vertex_index]
     uv=m.uv_layers.active.data[j].uv if flag==1 else [0,0]
     f.write(struct.pack('<3f4b4B2f',*v.co,*[round(127*x) for x in m.corner_normals[j].vector],flag,*[round(255*max(0,min(1,x))**.4545) for x in col],255,*uv))
   ob.to_mesh_clear()
