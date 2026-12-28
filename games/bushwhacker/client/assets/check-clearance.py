import os
os.chdir(os.path.dirname(os.path.abspath(__file__)))
import json,struct,numpy as np
for id in ['veyra','torren','torrenpolar']:
 b=open('models/'+id+'.glb','rb').read();n=struct.unpack_from('<I',b,12)[0];g=json.loads(b[20:20+n])
 def vertices(node):
  for p in g['meshes'][node['mesh']]['primitives']:
   a=g['accessors'][p['attributes']['POSITION']]
   yield np.frombuffer(b,dtype='<f4',offset=28+n+g['bufferViews'][a['bufferView']]['byteOffset'],count=a['count']*3).reshape(-1,3)+node.get('translation',[0,0,0])
 hull=np.concatenate(list(vertices(g['nodes'][0]))).reshape(-1,3,3)
 cab=np.unique(np.concatenate([v for node in g['nodes'] if node['name'].startswith(('Cabin','Switch','Throttle','Stick','InstrumentPanel')) for v in vertices(node)]),axis=0)
 # Test lateral surface intersections on the pressure shell.
 hull=hull[(hull[:,:,2].min(1)<=cab[:,2].max())&(hull[:,:,2].max(1)>=cab[:,2].min())]
 a,d,e=hull.transpose(1,0,2);d=d-a;e=e-a
 det=d[:,1]*e[:,2]-d[:,2]*e[:,1];det[np.abs(det)<1e-10]=np.nan
 margin=[]
 for v in cab:
  h=v-a
  u=(h[:,1]*e[:,2]-h[:,2]*e[:,1])/det;w=(d[:,1]*h[:,2]-d[:,2]*h[:,1])/det
  x=(a[:,0]+u*d[:,0]+w*e[:,0])[(u>=-1e-6)&(w>=-1e-6)&(u+w<=1.000001)]
  margin.append(min(v[0]-min(x),max(x)-v[0]) if len(x) else -100)
 print(id,len(cab),min(margin),cab[np.argmin(margin)])
 assert min(margin)>.005
