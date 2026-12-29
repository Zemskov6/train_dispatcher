"""Build local SVG maps from Overpass `out geom` JSON. See README for inputs."""
import json, math, sys
from pathlib import Path
from html import escape

STATIONS = {
    'kiev': ('moscow', 55.7431, 37.5672), 'kazan': ('moscow', 55.7736, 37.6556),
    'yaroslav': ('moscow', 55.7764, 37.6573), 'moskov': ('petersburg', 59.9297, 30.3622),
    'vitebsk': ('petersburg', 59.9199, 30.3289), 'finland': ('petersburg', 59.9557, 30.3566),
    'vlad': ('vladivostok', 43.1111, 131.8814), 'second': ('vladivostok', 43.1641, 131.9045),
    'ugol': ('vladivostok', 43.3042, 132.0603),
}
ENTRY_Y = {'kiev':170,'kazan':140,'yaroslav':75,'moskov':65,'vitebsk':170,'finland':215,'vlad':170,'second':115,'ugol':65}
SCALE = 1.45  # metres per logical pixel

def simplify(pts, tolerance=.55):
    if len(pts) <= 2: return pts
    ax, ay = pts[0]; bx, by = pts[-1]; dx, dy = bx-ax, by-ay
    den = dx*dx + dy*dy
    distances = []
    for x,y in pts[1:-1]:
        t = max(0, min(1, ((x-ax)*dx+(y-ay)*dy)/den)) if den else 0
        distances.append((x-ax-t*dx)**2 + (y-ay-t*dy)**2)
    if not distances or max(distances) <= tolerance*tolerance: return [pts[0],pts[-1]]
    i = distances.index(max(distances))+1
    return simplify(pts[:i+1], tolerance)[:-1] + simplify(pts[i:], tolerance)

def build(kind, elements, lat, lon):
    kx = 111320 * math.cos(math.radians(lat)); ky = 111320
    def metres(p): return ((p['lon']-lon)*kx, (p['lat']-lat)*ky)
    nearest = None
    for e in elements:
        if e.get('tags',{}).get('railway') != 'rail': continue
        coords = [metres(p) for p in e.get('geometry',[]) if p]
        for (ax,ay),(bx,by) in zip(coords,coords[1:]):
            dx,dy = bx-ax,by-ay; length = math.hypot(dx,dy)
            if length < 1: continue
            t = max(0,min(1,-(ax*dx+ay*dy)/(length*length)))
            x,y = ax+t*dx,ay+t*dy; d = x*x+y*y
            if nearest is None or d < nearest[0]: nearest = (d,x,y,dx/length,dy/length)
    if nearest is None: raise ValueError(f'No railway near {kind}')
    _, ox, oy, tx, ty = nearest
    if tx < 0: tx,ty = -tx,-ty
    # Anchor the selected station's nearest mapped rail at the centre of the yard.
    def project(p):
        x,y = metres(p); x -= ox; y -= oy
        return (760+(x*tx+y*ty)/SCALE, ENTRY_Y[kind]+(x*ty-y*tx)/SCALE)
    layers = {k:[] for k in ['land','water','buildings','roads','rail']}
    labels = []; occupied = []
    for e in elements:
        tags = e.get('tags',{}); raw = [p for p in e.get('geometry',[]) if p]
        if len(raw)<2: continue
        pts = [project(p) for p in raw]
        if max(p[0] for p in pts)<-10 or min(p[0] for p in pts)>970 or max(p[1] for p in pts)<-120 or min(p[1] for p in pts)>470: continue
        closed = len(raw)>3 and raw[0]==raw[-1]
        if tags.get('natural')=='water' or tags.get('waterway'): layer='water'
        elif tags.get('building') and closed: layer='buildings'
        elif tags.get('leisure')=='park' or tags.get('landuse'): layer='land'
        elif tags.get('railway')=='rail': layer='rail'
        elif tags.get('highway'): layer='roads'
        else: continue
        pts = simplify(pts, .45 if layer in ['buildings','rail'] else .8)
        if len(pts)<2 or (closed and len(pts)<4): continue
        d='M'+'L'.join(f'{x:.1f},{y:.1f}' for x,y in pts)+('Z' if closed else '')
        layers[layer].append(d)
        if layer=='roads' and tags.get('name') and tags.get('highway') in ['primary','secondary','tertiary']:
            x,y=pts[len(pts)//2]
            if 90<x<850 and -75<y<430: labels.append((x,y,tags['name']))
    out=['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -110 960 570" width="1920" height="1140">',
         '<rect y="-110" width="960" height="570" fill="#e6e9e2"/>']
    styles = [('land','#cedcc7','#c5d3c0',.7),('water','#b3d2e0','#9cbfcc',.8),
              ('buildings','#cfc8ba','#bcb4a7',.65),('roads','none','#c4bfb3',5.5),
              ('roads','none','#f8f6ef',3.5),('rail','none','#91a0a5',1.25)]
    for layer,fill,stroke,width in styles:
        if layers[layer]: out.append(f'<path d="{"".join(layers[layer])}" fill="{fill}" stroke="{stroke}" stroke-width="{width}" stroke-linejoin="round" stroke-linecap="round"/>')
    for x,y,name in labels:
        if any(abs(x-a)<135 and abs(y-b)<22 for a,b in occupied): continue
        occupied.append((x,y))
        if len(occupied)>9: break
        out.append(f'<text x="{x:.0f}" y="{y:.0f}" font-family="Arial,sans-serif" font-size="11" fill="#59666b" stroke="#f4f3e9" stroke-width="3" paint-order="stroke">{escape(name[:32])}</text>')
    # North direction is expressed in the same rotated coordinate system as the map.
    nx,ny=ty,-tx
    out.append(f'<g transform="translate(450 -84)"><circle r="15" fill="#f4f7f8" stroke="#8194a3"/><path d="M{nx*11:.1f} {ny*11:.1f} L{-ny*4:.1f} {nx*4:.1f} L{ny*4:.1f} {-nx*4:.1f} Z" fill="#1d3346"/><text x="19" y="4" font-size="11" fill="#1d3346" font-family="monospace">С</text></g>')
    out.append('<g transform="translate(650 442)"><path d="M0 0v5h69v-5" fill="none" stroke="#37474f" stroke-width="2"/><text x="34" y="-3" text-anchor="middle" font-size="11" fill="#37474f" stroke="#f4f7f8" stroke-width="3" paint-order="stroke" font-family="monospace">100 м</text></g>')
    out.append('</svg>')
    return ''.join(out)

if __name__ == '__main__':
    # Supply a directory containing <kind>.json or <city>.json Overpass exports.
    source=Path(sys.argv[1]); dest=Path(__file__).resolve().parents[1]/'src/maps/yard-maps'; dest.mkdir(parents=True,exist_ok=True)
    for kind,(city,lat,lon) in STATIONS.items():
        path=source/f'{kind}.json'
        if not path.exists(): path=source/f'{city}.json'
        elements=json.loads(path.read_text())['elements']
        (dest/f'{kind}.svg').write_text(build(kind,elements,lat,lon))
        print(kind, len(elements))
