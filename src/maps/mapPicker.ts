import { CITIES, DEFAULT_SELECTION, type CityId, type MapSelection } from './cities';
import { drawMap, svgEl } from './geography';
import { facade } from './facades';
import { mapNavigation } from './mapNavigation';

const yardMaps = import.meta.glob('./yard-maps/*.svg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

let selected = { ...DEFAULT_SELECTION };
let navigation: ReturnType<typeof mapNavigation> | undefined;
export function getSelection(): MapSelection { return { ...selected }; }
export function updateLocation(): void {
  const city = CITIES[selected.city], station = city.stations[selected.station];
  for (const id of ['selected-location', 'instruction-location', 'journal-location']) {
    document.getElementById(id)!.textContent = `${city.name} · ${station.name}`;
  }
  document.getElementById('board-location')!.textContent = station.name;
  const map = document.querySelector<HTMLImageElement>('#yard-map')!;
  map.src = yardMaps[`./yard-maps/${station.kind}.svg`];
  map.alt = `Карта местности у станции ${station.name}`;
  document.getElementById('station-traits')!.textContent = station.traits;
  facade(document.querySelector('#station-facade')!, station.kind);
  drawMap(document.querySelector('#location-map')!, selected, true);
}
export function showMapPicker(accept: () => void, cancel: () => void): void {
  const dialog = document.querySelector<HTMLDialogElement>('#map-picker')!;
  if (dialog.open) return;
  let candidate: MapSelection = { ...selected };
  let detail = false;
  navigation ??= mapNavigation(dialog.querySelector<SVGSVGElement>('#picker-map')!);
  const nav = navigation;
  dialog.querySelector<HTMLButtonElement>('#map-plus')!.onclick = () => nav.zoom(1.5);
  dialog.querySelector<HTMLButtonElement>('#map-minus')!.onclick = () => nav.zoom(1 / 1.5);
  dialog.querySelector<HTMLButtonElement>('#map-center')!.onclick = () => nav.reset();
  const cities = dialog.querySelector('#city-options')!;
  const stations = dialog.querySelector('#station-options')!;
  const render = () => {
    cities.replaceChildren(); stations.replaceChildren();
    for (const id of Object.keys(CITIES) as CityId[]) {
      const button = document.createElement('button'); button.type = 'button';
      button.textContent = CITIES[id].name; button.setAttribute('aria-pressed', String(candidate.city === id));
      button.onclick = () => { candidate = { city: id, station: 0 }; detail = false; render(); };
      cities.append(button);
    }
    CITIES[candidate.city].stations.forEach((station, i) => {
      const button = document.createElement('button'); button.type = 'button';
      button.setAttribute('aria-pressed', String(candidate.station === i));
      const image = svgEl('svg', { 'aria-hidden': 'true' }); facade(image, station.kind);
      const name = document.createElement('strong'); name.textContent = `${i + 1}. ${station.name}`;
      const description = document.createElement('span'); description.textContent = station.traits;
      button.append(image, name, description);
      button.onclick = () => { candidate.station = i; detail = true; render(); };
      stations.append(button);
    });
    nav.reset();
    drawMap(dialog.querySelector('#picker-map')!, candidate, detail);
    dialog.querySelector('#map-view')!.textContent = detail ? 'Показать весь город' : 'Приблизить вокзалы';
  };
  dialog.querySelector<HTMLButtonElement>('#map-view')!.onclick = () => { detail = !detail; render(); };
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'select') { selected = { ...candidate }; updateLocation(); accept(); }
    else cancel();
  }, { once: true });
  render(); dialog.returnValue = ''; dialog.showModal();
}
