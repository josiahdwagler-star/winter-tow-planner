"""Builds routes.js: distances and road shape from OSRM, zones/time zones/elevation from weather.gov."""
import json,subprocess,sys,sys as _s
_s.setrecursionlimit(20000)
from concurrent.futures import ThreadPoolExecutor
# id: name, state, lat, lon, kind (t = town to overnight in, p = pass or exposed spot)
W={
'sterling':('Sterling','KS',38.2100,-98.2070,'t'),'osborne':('Osborne','KS',39.4400,-98.6950,'p'),'smithcenter':('Smith Center','KS',39.7790,-98.7850,'t'),
'kearney':('Kearney','NE',40.6690,-99.0810,'t'),'northplatte':('North Platte','NE',41.1120,-100.7630,'t'),
'sidney':('Sidney','NE',41.1130,-102.9770,'t'),'cheyenne':('Cheyenne','WY',41.1140,-104.8510,'t'),
'wheatland':('Wheatland','WY',42.0540,-104.9690,'p'),'douglas':('Douglas','WY',42.7560,-105.4080,'t'),'casper':('Casper','WY',42.8600,-106.3130,'t'),
'kaycee':('Kaycee','WY',43.7100,-106.6420,'p'),'buffalo':('Buffalo','WY',44.3560,-106.6880,'t'),'sheridan':('Sheridan','WY',44.7990,-106.9300,'t'),
'hardin':('Hardin','MT',45.7380,-107.6110,'p'),'billings':('Billings','MT',45.7560,-108.5400,'t'),'bigtimber':('Big Timber','MT',45.8330,-109.9500,'p'),
'livingston':('Livingston','MT',45.6440,-110.5700,'p'),'bozemanpass':('Bozeman Pass','MT',45.6660,-110.8050,'p'),'bozeman':('Bozeman','MT',45.7000,-111.0350,'t'),
'homestake':('Homestake Pass','MT',45.9230,-112.4110,'p'),'butte':('Butte','MT',45.9800,-112.5080,'t'),'deerlodge':('Deer Lodge','MT',46.4000,-112.7250,'p'),
'missoula':('Missoula','MT',46.8960,-114.0400,'t'),'stregis':('St. Regis','MT',47.2990,-115.1000,'p'),'lookout':('Lookout Pass','MT',47.4560,-115.6960,'p'),
'kellogg':('Kellogg','ID',47.5430,-116.1300,'p'),'fourth':('Fourth of July Pass','ID',47.6210,-116.5280,'p'),'postfalls':('Post Falls','ID',47.7130,-116.9480,'t'),
'summit80':('Sherman Summit','WY',41.2370,-105.4370,'p'),'laramie':('Laramie','WY',41.3000,-105.6090,'t'),'arlington':('Arlington / Elk Mountain','WY',41.5940,-106.2080,'p'),
'rawlins':('Rawlins','WY',41.7830,-107.2200,'t'),'wamsutter':('Wamsutter','WY',41.6680,-107.9760,'p'),'rocksprings':('Rock Springs','WY',41.5930,-109.2250,'t'),
'evanston':('Evanston','WY',41.2610,-110.9500,'t'),'ogden':('Ogden','UT',41.2230,-112.0110,'t'),'tremonton':('Tremonton','UT',41.7130,-112.1970,'t'),
'malad':('Malad Summit','ID',42.3400,-112.2300,'p'),'pocatello':('Pocatello','ID',42.8950,-112.4310,'t'),'idahofalls':('Idaho Falls','ID',43.4960,-112.0560,'t'),
'monida':('Monida Pass','MT',44.5590,-112.3060,'p'),'dillon':('Dillon','MT',45.2110,-112.6460,'t'),
'sweetzer':('Sweetzer Summit','ID',42.1700,-112.9700,'p'),'twinfalls':('Twin Falls / Jerome','ID',42.6450,-114.4540,'t'),'mthome':('Mountain Home','ID',43.1350,-115.6690,'t'),
'boise':('Boise','ID',43.5680,-116.2130,'t'),'ontario':('Ontario','OR',44.0300,-116.9480,'t'),'bakercity':('Baker City','OR',44.7810,-117.8080,'t'),
'lagrande':('La Grande','OR',45.3270,-118.0720,'t'),'meacham':('Meacham / Cabbage Hill','OR',45.5080,-118.4180,'p'),'pendleton':('Pendleton','OR',45.6600,-118.8060,'t'),
'pasco':('Tri-Cities','WA',46.2500,-119.1100,'t'),'ritzville':('Ritzville','WA',47.1190,-118.3700,'p'),'spokane':('Spokane','WA',47.6520,-117.4200,'t')}
plains='sterling osborne smithcenter kearney northplatte sidney cheyenne'
mt='butte deerlodge missoula stregis lookout kellogg fourth postfalls'
i80='summit80 laramie arlington rawlins wamsutter rocksprings evanston ogden tremonton'
R={'north':f'{plains} wheatland douglas casper kaycee buffalo sheridan hardin billings bigtimber livingston bozemanpass bozeman homestake {mt}',
'monida':f'{plains} {i80} malad pocatello idahofalls monida dillon {mt}',
'boise':f'{plains} {i80} sweetzer twinfalls mthome boise ontario bakercity lagrande meacham pendleton pasco ritzville spokane postfalls'}
def get(u):
    r=subprocess.run(['curl','-fsS','-m','40','--retry','4','--retry-all-errors','-A','route-weather-site',u],capture_output=True)
    if r.returncode: sys.exit(u+r.stderr.decode())
    return json.loads(r.stdout)
def simp(p,e):
    if len(p)<3:return p
    (x1,y1),(x2,y2)=p[0],p[-1];L=((x2-x1)**2+(y2-y1)**2)**.5 or 1e-9
    d,i=max((abs((x2-x1)*(y1-y)-(x1-x)*(y2-y1))/L,i) for i,(x,y) in enumerate(p[1:-1],1))
    return simp(p[:i+1],e)[:-1]+simp(p[i:],e) if d>e else [p[0],p[-1]]
import math
def hav(a,b):
    p=math.radians;d=math.sin(p(b[1]-a[1])/2)**2+math.cos(p(a[1]))*math.cos(p(b[1]))*math.sin(p(b[0]-a[0])/2)**2
    return 7917.5*math.asin(d**.5)
# Shaping points keep OSRM on the interstates; every stop is then projected onto the road line.
SHAPE={'north':'sterling kearney cheyenne casper billings missoula postfalls','monida':'sterling kearney cheyenne ogden butte missoula postfalls','boise':'sterling kearney cheyenne ogden boise pendleton pasco spokane postfalls'}
def road(k):
    c=';'.join(f'{W[x][3]},{W[x][2]}' for x in SHAPE[k].split())
    r=get(f'https://router.project-osrm.org/route/v1/driving/{c}?overview=full&geometries=geojson')['routes'][0]
    L=r['geometry']['coordinates'];cum=[0]
    for p,q in zip(L,L[1:]):cum.append(cum[-1]+hav(p,q))
    f=r['distance']/1609.344/cum[-1];res={};i0=0;names=R[k].split()
    idx=[]
    for n in names:
        t=(W[n][3],W[n][2]);j=min(range(i0,len(L)),key=lambda i:hav(L[i],t));off=hav(L[j],t)
        if off>3:print('OFF ROUTE',k,n,round(off,1))
        idx.append(j);i0=j
    idx[-1]=len(L)-1;idx[0]=0
    for a,b,i,j in zip(names,names[1:],idx,idx[1:]):
        res[a+'-'+b]={'mi':round((cum[j]-cum[i])*f,1),'line':[[round(x,2),round(y,2)] for x,y in simp(L[i:j+1],.025)]}
    return res
def pt(k):
    n,s,la,lo,kind=W[k]
    p=get(f'https://api.weather.gov/points/{la},{lo}')['properties']
    g=get(p['forecastGridData'])['properties']
    z=[p[x].rsplit('/',1)[1] for x in('forecastZone','county')]
    return k,{'name':n,'st':s,'lat':la,'lon':lo,'town':kind=='t','tz':p['timeZone'],'ft':round(g['elevation']['value']*3.28084),'zones':z,'grid':p['forecastGridData'].split('gridpoints/')[1]}
legs={}
with ThreadPoolExecutor(3) as ex:
    for d in ex.map(road,R):
        for q,v in d.items(): legs.setdefault(q,v)
with ThreadPoolExecutor(8) as ex: pts=dict(ex.map(pt,W))
out={'points':pts,'legs':legs,'routes':{k:v.split() for k,v in R.items()}}
open('routes.js','w').write('window.ROUTE_DATA='+json.dumps(out,separators=(',',':')).replace('"},"','"},\n"')+';\n')
for k,v in out['routes'].items():
    print(k,round(sum(legs[a+'-'+b]['mi'] for a,b in zip(v,v[1:]))),[(b,round(legs[a+'-'+b]['mi'])) for a,b in zip(v,v[1:])])
