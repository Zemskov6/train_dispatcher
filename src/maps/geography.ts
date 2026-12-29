import raw from './geography.json?raw';
import { CITIES, type MapSelection, type CityId } from './cities';

type Point = [number, number];
interface Geometry { type: string; coordinates: Point[] | Point[][] | Point[][][] }
interface Feature { geometry: Geometry }
interface Geography { boundary: Feature; roads: Feature[]; rail: Feature[]; river: Feature[]; water: Feature[]; coast: Feature[] }
const geography = JSON.parse(raw) as Record<CityId, Geography>;
export function svgEl(tag: string, attrs: Record<string, string | number>): SVGElement {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  return el;
}
function points(value: unknown): Point[] {
  if (!Array.isArray(value)) return [];
  if (typeof value[0] === 'number') return [value as Point];
  return value.flatMap(points);
}
const mercator = ([lon, lat]: Point): Point => [lon * Math.PI / 180, -Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360))];
export function projection(bounds: Point[], width: number, height: number): (point: Point) => Point {
  const projected = bounds.map(mercator);
  const xs = projected.map(p => p[0]), ys = projected.map(p => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const scale = Math.min((width - 72) / Math.max(maxX - minX, 0.00001), (height - 72) / Math.max(maxY - minY, 0.00001));
  return (point) => {
    const [x, y] = mercator(point);
    return [width / 2 + (x - (minX + maxX) / 2) * scale, height / 2 + (y - (minY + maxY) / 2) * scale];
  };
}
export function drawMap(svg: SVGElement, selection: MapSelection, detail = false): void {
  const city = CITIES[selection.city], data = geography[selection.city];
  const locations = city.stations.map(s => [s.lon, s.lat] as Point);
  const project = projection(detail ? locations : [...points(data.boundary.geometry.coordinates), ...locations], 760, 400);
  const line = (coordinates: Point[], closed = false) => coordinates.map((p, i) => `${i ? 'L' : 'M'}${project(p).map(n => n.toFixed(2)).join(',')}`).join('') + (closed ? 'Z' : '');
  const path = ({ geometry: g }: Feature): string => {
    switch (g.type) {
      case 'LineString': return line(g.coordinates as Point[]);
      case 'MultiLineString': return (g.coordinates as Point[][]).map(p => line(p)).join('');
      case 'Polygon': return (g.coordinates as Point[][]).map(p => line(p, true)).join('');
      case 'MultiPolygon': return (g.coordinates as Point[][][]).flatMap(p => p.map(r => line(r, true))).join('');
      default: return '';
    }
  };
  svg.replaceChildren(); svg.setAttribute('viewBox', '0 0 760 400');
  svg.setAttribute('aria-label', `Карта: ${city.name}`);
  svg.append(svgEl('rect', { width: 760, height: 400, fill: '#dce7ec' }));
  const layers: [Feature[], string, string, number][] = [
    [[data.boundary], '#edf1ee', '#9cafa9', 1], [data.roads, 'none', '#ccd4d5', .7],
    [data.water, '#b8d5e0', 'none', 0], [data.river, 'none', '#a8c9d8', 2],
    [data.coast, 'none', '#8eb8c9', 1], [data.rail, 'none', '#637a8a', 1.1],
  ];
  for (const [features, fill, stroke, width] of layers) svg.append(svgEl('path', {
    d: features.map(path).join(''), fill, stroke, 'stroke-width': width, 'fill-rule': 'evenodd',
  }));
  city.stations.forEach((station, i) => {
    const [x, y] = project([station.lon, station.lat]);
    const group = svgEl('g', { 'data-station': i });
    group.append(svgEl('circle', { cx: x, cy: y, r: i === selection.station ? 10 : 7, fill: i === selection.station ? '#1a54c8' : '#f4f7f8', stroke: '#1d3346', 'stroke-width': 2 }));
    const title = svgEl('title', {}); title.textContent = station.name; group.append(title);
    // Numbered markers stay legible even for neighbouring Kazan and Yaroslavl terminals.
    const label = svgEl('text', { x: x + 14, y: y + (i % 2 ? -13 : 20), fill: '#12202c', 'font-size': 14, 'font-family': 'monospace', 'paint-order': 'stroke', stroke: '#f4f7f8', 'stroke-width': 4 });
    label.textContent = `${i + 1}`; group.append(label); svg.append(group);
  });
}
