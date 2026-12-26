import numpy as np, json,struct,base64
from math import *
from scipy.interpolate import PchipInterpolator
A=np.array
def unit(v):return v/np.linalg.norm(v)
colors=dict(Alloy='adb9c1',Bottom='213849',Boot='e39443',Steel='788e9b',Glass='173349',Deck='edf0ed',Oak='c49162',Black='1c2630',Canvas='284a68',Line='485867',Sail='f8f4e7',Seam='b4b7b4',Screen='438798')
data={}
g='Hull'
def face(c,*p):
 for i in range(1,len(p)-1):data.setdefault((g,c),[]).append([p[0],p[i],p[i+1]])
def bridge(c,a,b,wrap=True):
 for j in range(0 if wrap else 1,len(a)):face(c,a[j-1],a[j],b[j],b[j-1])
def solid(c,a,b):
 bridge(c,a,b);face(c,*a[::-1]);face(c,*b)
def box(c,x,y,z,l,w,h):
 solid(c,*[[(x+i*l/2,y+j*w/2,z+k*h/2) for i,j in [(-1,-1),(1,-1),(1,1),(-1,1)]] for k in [-1,1]])
def rod(c,a,b,r,n=8,R=None):
 a,b=A(a),A(b);d=unit(b-a);u=unit(np.cross(d,[1,0,0] if abs(d[0])<.8 else [0,1,0]));v=np.cross(d,u)
 t=[u*cos(i*tau/n)+v*sin(i*tau/n) for i in range(n)]
 solid(c,[a+r*j for j in t],[b+(R or r)*j for j in t])
def path(c,p,r,n=6):
 for a,b in zip(p,p[1:]):rod(c,a,b,r,n)
def ring(c,x,y,z,r,t):
 path(c,[(x,y+r*cos(i*tau/40),z+r*sin(i*tau/40)) for i in range(41)],t)
W=PchipInterpolator([0,1,3,5,6,7,9,11,13,14.36],[1.77,1.91,2.1,2.185,2.195,2.18,2.02,1.61,.87,.045])
def H(x):return 1.14+.0029*(x-4)**2
B=PchipInterpolator([0,1.35,3,6,8,11,13,14.08,14.36],[.34,0,-.44,-.92,-1.02,-.75,-.37,0,1.4])
def section(x,s):
 w=W(x)*s;h=H(x);b=B(x)
 return [(x,w*k,z) for k,z in [(1,h),(.998,h-.095),(.997,h-.115),(.972,.25+.4*max(b,0)),(.952,max(.115,b+.04)),(.945,max(.06,b+.02)),(.92,max(0,b)),(.835,b*.43),(.64,b*.75),(.37,b*.93),(0,b)]]
X=sorted(set(list(np.linspace(0,14.36,85))+[3.55,6,8,14.08]))
for s in [-1,1]:
 for x,y in zip(X,X[1:]):
  a,b=section(x,s),section(y,s)
  for i,c in enumerate(['Alloy','Line','Alloy','Alloy','Boot','Deck','Bottom','Bottom','Bottom','Bottom']):
   face(c if x>=1.35 and y<=14.08 else 'Alloy',a[i],a[i+1],b[i+1],b[i])
  g='DeckShell'
  d=1.55 if y<=3.55 else 0
  face('Deck',a[0],b[0],(y,s*d,H(y)),(x,s*d,H(x)))
  if d:face('Deck',(x,s*d,H(x)),(y,s*d,H(y)),(y,s*d,.89),(x,s*d,.89))
  g='Hull'
 for x in [0,14.36]:
  a=section(x,s)
  for p,q in zip(a,a[1:]):face('Alloy',p,q,(x,0,q[2]),(x,0,p[2]))
 for x in [2.55,11.52]:
  for i in np.linspace(x-.36,x+.36,13):
   def port(t,z):return (t,s*(W(t)*(.972+.025*(z-.25)/(H(t)-.365))+.008),z)
   face('Black',port(i,.61),port(i+.06,.61),port(i+.06,.81),port(i,.81))
g='Foils'
def foil(c,points,w):solid(c,*[[(x,s*w,z) for x,z in points] for s in [-1,1]])
g='Rudder'
rod('Steel',(2,0,-.44),(2,0,.16),.07)
foil('Bottom',[(1.28,-.01),(2.28,-.22),(2.08,-1.02),(1.39,-1.02)],.078)
g='Foils'
foil('Steel',[(6.69,-.81),(8.48,-.91),(7.48,-2.48),(6.39,-2.48)],.066)
# Shaft alignment in builder coordinates (forward, port, up)
hub=A([2.57,0.,-.665]);axis=unit(A([1.,0.,.11]))
rod('Steel',hub,hub+axis*1.48,.031,16)
g='Propeller'
colors.update(Bronze='c78a42',Tip='ffdf8c')
rod('Bronze',hub-.083*axis,hub+.095*axis,.064,28,.055)
rod('Bronze',hub-.124*axis,hub-.083*axis,.022,28,.064)
for i in range(3):
 angle=i*tau/3
 radial=A([0,cos(angle),0])+sin(angle)*A([-axis[2],0,axis[0]])
 tangent=np.cross(axis,radial)
 last=None
 for r,width,sweep in [(.039,.025,0),(.09,.045,.001),(.16,.071,.015),(.214,.062,.041),(.239,.044,.055),(.25,.012,.064)]:
  pitch=atan(.36/(tau*r))
  chord=tangent*cos(pitch)+axis*sin(pitch)
  normal=np.cross(radial,chord)
  center=hub+r*radial+sweep*tangent
  section=[center+chord*width*cos(j*tau/12)+normal*.007*sin(j*tau/12) for j in range(12)]
  mat='Tip' if i==0 and r>=.239 else 'Bronze'
  if last is not None:bridge(mat,last,section)
  else:face(mat,*section[::-1])
  last=section
 face(mat,*last)
g='Deck saloon'
def house(rows):
 last=None
 for x,w,z,h,k in rows:
  a=[(x,-w,z),(x,w,z),(x,k,h),(x,-k,h)]
  if last:bridge('Deck',last,a)
  else:face('Deck',*a)
  last=a
 face('Deck',*a)
house([(3.2,1.52,1.11,1.55,1.42),(4.2,1.61,1.1,1.78,1.47),(6.9,1.48,1.1,1.76,1.33),(8.25,1.14,1.15,1.53,.99),(8.62,.92,1.18,1.23,.89)])
for s in [-1,1]:
 for a,b in [(3.61,4.2),(4.2,5.46),(5.51,6.88),(6.9,7.95)]:
  def window(x,u):
   t=np.interp(x,[3.2,4.2,6.9,8.25],[1.55,1.78,1.76,1.53])
   w=np.interp(x,[3.2,4.2,6.9,8.25],[1.52,1.61,1.48,1.14])
   return (x,s*(w+.018-.146*u),1.13+u*(t-1.13))
  face('Glass',window(a,.27),window(b,.27),window(b,.84),window(a,.84))
 for i in range(3):
  x=4.4+i*1.1;rod('Steel',(x,s*1.32,1.76),(x,s*1.32,1.87),.018)
 rod('Steel',(4.4,s*1.32,1.87),(6.6,s*1.32,1.87),.019)
g='Doghouse'
def arch(x,z,w,h,k):
 return [(x,-w,z),(x,w,z),(x,k,h-.17),(x,k*.66,h-.055),(x,0,h),(x,-k*.66,h-.055),(x,-k,h-.17)]
a=arch(3.18,1.5,1.41,2.87,1.08);b=arch(4.65,1.72,1.36,2.85,1.08);c=arch(5.93,1.735,1.23,1.79,1.04)
bridge('Deck',a,b);bridge('Deck',b,c);face('Deck',*a);face('Deck',*c)
for s in [-1,1]:
 face('Glass',*[(x,s*(y+.065),z) for x,y,z in [(3.32,1.365,1.89),(4.5,1.35,1.89),(5.58,1.25,1.89),(4.59,1.123,2.59),(3.4,1.13,2.59)]])
 for i in ([2,3] if s==1 else [4,5]):
  def F(j,t):return A(b[j])*(1-t)+A(c[j])*t+A([.018,0,.023])
  face('Glass',F(i,.11),F(i+1,.11),F(i+1,.86),F(i,.86))
  rod('Deck',F(i,.08),F(i,.89),.028)
 face('Glass',(3.169,s*.45,1.83),(3.169,s*1.23,1.83),(3.169,s*1.025,2.58),(3.169,s*.45,2.72))
box('Oak',3.165,0,1.91,.06,.84,1.67);box('Glass',3.12,0,1.91,.05,.73,1.56)
for x in [6.52,9.24,10.62,12.16]:
 z=1.79 if x<7 else H(x)+.04
 box('Steel',x,0,z,.69,.79,.08);box('Glass',x,0,z+.045,.61,.71,.026)
g='Cockpit'
box('Deck',1.79,0,.84,3.56,3.11,.12)
def teak(x,y,z,l,w,n):
 for i in range(n):box('Oak',x,y-w/2+(i+.5)*w/n,z,l,w/n-.009,.027)
teak(1.58,0,.91,3.16,3.08,36)
for s in [-1,1]:
 y=s*1.14
 box('Deck',2.26,y,1.112,1.78,.72,.41);teak(2.26,y,1.336,1.76,.7,9)
 box('Deck',2.29,1.51*s,1.34,1.9,.14,.48)
 box('Deck',.29,y,1.06,.56,.84,.3);teak(.28,y,1.23,.55,.84,10)
 box('Deck',1.04,y,1.35,.26,.23,.87);box('Deck',1.04,y,1.8,.28,.57,.31)
 box('Black',.89,y,1.81,.04,.5,.24);box('Screen',.865,y,1.81,.014,.4,.18)
 g='WheelPort' if s==1 else 'WheelStarboard'
 box('Boot',.764,y,1.998,.052,.121,.05)
 ring('Black',.765,y,1.51,.49,.018)
 rod('Steel',(.71,y,1.51),(1,y,1.51),.067)
 for i in range(6):rod('Steel',(.76,y,1.51),(.765,y+.49*cos(i*pi/3),1.51+.49*sin(i*pi/3)),.01)
 g='Cockpit'
 for x in [.36,1.7,9.4,13.1]:
  Y=s*(W(x)-.21);z=H(x)
  rod('Steel',(x,Y,z),(x,Y,z+.1),.038);box('Steel',x,Y,z+.1,.25,.054,.038)
box('Deck',2.21,0,1.23,.17,.21,.65);teak(2.23,0,1.58,1.18,.65,8)
for x,y,z in [(1.29,0,.92),(.57,1.65,1.15),(.57,-1.65,1.15)]:
 if not y:rod('Deck',(x,y,z),(x,y,1.47),.17);z=1.47
 for r,h in [(.123,.09),(.083,.12),(.12,.033)]:rod('Black',(x,y,z),(x,y,z+h),r,20);z+=h
for s in [-1,1]:
 path('Line',[(-.011,s*.95,1.12),(-.011,s*.95,.57),(-.011,0,.49)],.012)
g='Guardrails'
for s in [-1,1]:
 X=[.08,.87,2.35,4,5.68,7.44,9.17,10.84,12.27,13.24,14.2]
 def P(x,h):return (x,s*(W(x)-.052),H(x)+h)
 for x in X:rod('Steel',P(x,0),P(x,.635),.019)
 for h in [.32,.63]:
  path('Steel',[P(x,h) for x in X],.009)
  for a,b in [(0,2),(-3,None)]:path('Steel',[P(x,h) for x in X[a:b]],.018)
 path('Steel',[P(.08,.63),(.08,s*.87,1.82),(.08,s*.87,1.21)],.02)
 path('Steel',[P(13.24,0),P(13.24,.63),P(14.2,.63),(14.35,0,2.095)],.023)
 path('Steel',[(13.15,s*.4,1.37),(14.91,s*.079,1.46),(14.25,0,.84)],.038)
rod('Steel',(14.8,0,1.46),(15.06,0,1.13),.05)
g='Rig'
rod('Alloy',(8.03,0,1.55),(7.75,0,18.86),.121,16,.075)
g='Boom'
rod('Alloy',(7.96,0,3.41),(2.12,0,3.53),.111,16)
rod('Steel',(7.96,0,1.85),(5.82,0,3.46),.052)
g='Rig'
for s in [-1,1]:
 p=[(7.54,s*1.84,1.21),(7.52,s*1.55,7.28),(7.5,s*1.18,12.92),(7.75,0,18.8)]
 path('Line',p,.013)
 for i in [1,2]:
  q=(8.06-.016*p[i][2],0,p[i][2]);rod('Alloy',q,p[i],.042);rod('Line',q,p[i-1],.01)
 rod('Line',(7.75,0,18.84),(.14,s*1.62,1.23),.013)
rod('Line',(7.75,0,18.84),(14.42,0,1.49),.026)
rod('Line',(7.79,0,15.7),(12.65,0,1.39),.014)
rod('Steel',(.32,1.59,1.21),(.32,1.59,4.7),.048)

g='TurbineYaw'
rod('Deck',(-.075,1.59,4.7),(.53,1.59,4.7),.084,16,.121)
rod('Steel',(-.51,1.59,4.7),(.32,1.59,4.7),.032)
solid('Canvas',*[[(-.48,y,4.7),(-.25,y,4.75),(-.4,y,5.03),(-.575,y,5.03)] for y in [1.576,1.604]])
g='TurbineRotor'
rod('Steel',(.536,1.59,4.7),(.686,1.59,4.7),.105,20,.056)
for i in range(3):
 t=i*tau/3
 def blade(x,r,w):return (x,1.59+r*cos(t)-w*sin(t),4.7+r*sin(t)+w*cos(t))
 for r,R,w,Wd,c in [(.055,.485,.055,.035,'Deck'),(.485,.568,.035,.026,'Boot')]:
  solid(c,*[[blade(x,r,-w),blade(x,R,-Wd),blade(x,R,Wd),blade(x,r,w)] for x in [.562,.595]])
# Open-top concept accommodation. Bow is +x, starboard is -y.
colors.update(Teal='236863',Walnut='794b32',Linen='e6d9be',Ivory='faf5e8',Copper='d0743b',Slate='364850')
g='Interior'
# tapered sole with longitudinal planks
for i in range(-14,15):
 y=i*.113
 start=1.05+abs(y)*.85;end=12.76-1.55*abs(y)
 box('Oak',(start+end)/2,y,.13,end-start,.109,.072)
for s in [-1,1]:
 for i in range(2):
  x=3.55+i*4.02
  box('Walnut',x,s*1.635,.39,4.02,.08,.43)
 # aft cabins
 y=s*.999
 box('Walnut',2.4,y,.283,2.12,1.03,.23)
 box('Linen',2.4,y,.48,2.12,1.03,.17)
 box('Teal',2.88,y,.58,1.14,1.04,.068)
 box('Ivory',1.65,y,.625,.4,.81,.14)
 box('Walnut',2.41,s*.43,.62,2.44,.064,.925)
 box('Oak',3.62,s*1.35,.59,.09,.78,.84)
 box('Walnut',8.57,s*1.08,.62,.09,1.35,.92)
 # forecabin side lockers
 box('Oak',9.24,s*1.18,.5,1.21,.42,.68)
 box('Ivory',9.24,s*1.18,.865,1.22,.44,.067)
 for x in [9.0,9.52]:box('Walnut',x,s*1.185,.902,.47,.31,.015)
# steps
for i in range(4):box('Walnut',3.54+i*.214,0,.806-i*.19,.225,.72,.076)
# port dinette
for x,y,l,w in [(6.44,1.46,3.04,.6),(5.21,.84,.58,.65),(7.67,.84,.58,.65)]:
 box('Walnut',x,y,.29,l,w,.25)
 box('Teal',x,y,.506,l-.025,w-.024,.18)
for i in range(5):
 box('Teal',5.25+i*.598,1.74,.72,.58,.125,.5)
for x in [5.2,7.7]:
 box('Copper',x,1.424,.674,.4,.345,.158)
for x in [5.94,6.94]:rod('Steel',(x,.723,.19),(x,.723,.86),.058)
box('Walnut',6.44,.72,.858,1.59,.763,.092)
box('Oak',6.44,.72,.909,1.465,.65,.027)
for i in [-1,1]:
 rod('Ivory',(6.44+i*.407,.7,.928),(6.44+i*.407,.7,.95),.133,24)
# starboard galley
for i in range(5):
 x=5.17+.583*i
 box('Walnut',x,-1.415,.585,.58,.626,.827)
 box('Oak',x,-1.09,.59,.53,.04,.7)
 box('Steel',x,-1.057,.822,.184,.038,.039)
box('Ivory',6.34,-1.42,1.028,2.99,.699,.079)
box('Slate',5.52,-1.42,1.074,.796,.526,.022)
for i in [-1,1]:
 for j in [-1,1]:rod('Steel',(5.52+.19*i,-1.42+.119*j,1.083),(5.52+.19*i,-1.42+.119*j,1.096),.091,20)
box('Steel',7.23,-1.404,1.076,.728,.48,.018)
box('Slate',7.23,-1.404,1.087,.61,.37,.012)
path('Steel',[(7.23,-1.67,1.07),(7.23,-1.67,1.29),(7.23,-1.49,1.29),(7.23,-1.49,1.23)],.019)
# chart desk and seat
box('Oak',4.295,1.12,.923,.91,.964,.08)
box('Black',4.65,1.112,1.11,.072,.57,.333)
box('Screen',4.61,1.112,1.11,.02,.51,.28)
rod('Steel',(4.06,.72,.16),(4.06,.72,.52),.069)
box('Canvas',4.06,.72,.58,.5,.56,.12)
# V berth
for z,h,c in [(.22,.242,'Walnut'),(.462,.182,'Linen'),(.644,.037,'Teal')]:
 x=10.42 if c=='Teal' else 9.77
 solid(c,*[[(x,-.86,k),(12.36,-.395,k),(12.36,.395,k),(x,.86,k)] for k in [z,z+h]])
for s in [-1,1]:box('Ivory',10.056,s*.404,.715,.397,.643,.126)
for main in [True,False]:
 g='Mainsail' if main else 'Genoa'
 def S(u,t):
  x,z=(7.86-.24*t,3.63+14.97*t) if main else (14.29-6.48*t,2.31+16.24*t)
  return A([x-u*((5.66 if main else 6.87)*(1-t)+(.33*sin(pi*t) if main else 0)),(.48 if main else .83)*(1-t)*(sin(pi*u)),z+u*(.12 if main else .68)*(1-t)])
 for j in range(24):
  for i in range(16):
   a,b=i/16,(i+1)/16;t,v=j/24,(j+1)/24
   face('Sail',S(a,t),S(b,t),S(b,v),S(a,v))
  if j%3==0:path('Seam',[S(i/16,t) for i in range(17)],.011)
 for u in [0,1]:path('Seam',[S(u,i/24) for i in range(25)],.018)
 g='MainSheet' if main else 'GenoaSheet'
 rod('Copper',S(1,0),(1.69 if main else 4.4,0 if main else -1.86,1.46),.023,10)

import sys
only=sys.argv[1] if len(sys.argv)>1 else None
out=only or 'Boreal-47-2'
pivots=dict(Propeller=[-4.61,-.665,0],Rudder=[-5.18,0,0],WheelPort=[-6.415,1.51,-1.14],WheelStarboard=[-6.415,1.51,1.14],TurbineYaw=[-6.86,4.7,-1.59],TurbineRotor=[-6.6,4.7,-1.59],Boom=[.78,3.41,0],Mainsail=[.68,3.63,0],Genoa=[7.11,2.31,0],MainSheet=[-5.49,1.46,0],GenoaSheet=[-2.78,1.46,1.86])

if only:data={k:v for k,v in data.items() if k[0]==only}
D=dict(asset=dict(version="2.0",generator="Boreal 47.2 | animated sailing lab v3"),scene=0,scenes=[dict(nodes=[])],nodes=[],meshes=[],accessors=[],bufferViews=[],materials=[])
raw=bytearray()
for c,h in colors.items():
 rgb=[(q/255)**2.2 for q in bytes.fromhex(h)]
 D['materials'].append(dict(name=c,doubleSided=True,pbrMetallicRoughness=dict(baseColorFactor=rgb+[1],metallicFactor=.48 if c in ['Alloy','Steel'] else .04,roughnessFactor=.23 if c=='Glass' else .54)))
for group in dict.fromkeys(k[0] for k in data):
 i=len(D['nodes']);D['nodes'].append(dict(name=group,mesh=i,translation=pivots.get(group,[0,0,0])));D['scenes'][0]['nodes'].append(i);pr=[];D['meshes'].append(dict(name=group,primitives=pr))
 for (gg,c),tri in data.items():
  if gg!=group:continue
  p=(A(tri)-[7.18,0,0])[:,:,[0,2,1]]*[1,1,-1]
  p-=pivots.get(group,[0,0,0])
  n=np.cross(p[:,1]-p[:,0],p[:,2]-p[:,0]);m=np.linalg.norm(n,axis=1);ok=m>1e-9;p=p[ok];n=n[ok]/m[ok,None]
  j=len(D['accessors'])
  pts,nrm=p.reshape(-1,3),n.repeat(3,axis=0)
  if c=='Sail':
   pts,idx=np.unique(pts.round(7),axis=0,return_inverse=True)
   idx=idx.reshape(-1).astype('<u2')
   avg=np.zeros_like(pts);np.add.at(avg,idx,nrm);nrm=avg/np.linalg.norm(avg,axis=1)[:,None]
  for v in (pts,nrm):
   v=v.astype('<f4');D['bufferViews'].append(dict(buffer=0,byteOffset=len(raw),byteLength=v.nbytes,target=34962))
   D['accessors'].append(dict(bufferView=len(D['bufferViews'])-1,componentType=5126,count=len(v),type='VEC3',min=v.min(0).tolist(),max=v.max(0).tolist()))
   raw+=v.tobytes()
  pr.append(dict(attributes=dict(POSITION=j,NORMAL=j+1),material=list(colors).index(c)))
  if c=='Sail':
   pr[-1]['indices']=len(D['accessors'])
   D['accessors'].append(dict(bufferView=len(D['bufferViews']),componentType=5123,count=len(idx),type='SCALAR',min=[0],max=[int(idx.max())]))
   D['bufferViews'].append(dict(buffer=0,byteOffset=len(raw),byteLength=idx.nbytes,target=34963))
   raw+=idx.tobytes()
D['buffers']=[dict(byteLength=len(raw))]
J=json.dumps(D).encode();J+=b' '*(-len(J)%4)
file=struct.pack('<4sIIII',b'glTF',2,len(J)+len(raw)+28,len(J),0x4e4f534a)+J+struct.pack('<II',len(raw),0x004e4942)+raw
open(out+'.glb','wb').write(file)
