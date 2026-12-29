// Navigate the map in its own SVG coordinates, including when letterboxed.
export function mapNavigation(svg: SVGSVGElement) {
  const base = { x: 0, y: 0, width: 760, height: 400 };
  let box = { ...base };
  let drag: { id: number; x: number; y: number; left: number; top: number } | null = null;
  const apply = () => {
    // Allow panning even at the overview scale, with a margin around the data.
    const marginX = box.width * .35, marginY = box.height * .35;
    box.x = Math.max(-marginX, Math.min(760 - box.width + marginX, box.x));
    box.y = Math.max(-marginY, Math.min(400 - box.height + marginY, box.y));
    svg.setAttribute('viewBox', `${box.x} ${box.y} ${box.width} ${box.height}`);
  };
  const point = (x: number, y: number) => {
    const matrix = svg.getScreenCTM();
    return matrix ? new DOMPoint(x, y).matrixTransform(matrix.inverse()) : new DOMPoint(x, y);
  };
  const zoom = (factor: number, x = box.x + box.width / 2, y = box.y + box.height / 2) => {
    const width = Math.max(95, Math.min(760, box.width / factor));
    const ratio = width / box.width;
    box = { x: x - (x - box.x) * ratio, y: y - (y - box.y) * ratio, width, height: width * 400 / 760 };
    apply();
  };
  svg.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, left: box.x, top: box.y };
    svg.setPointerCapture(e.pointerId);
  });
  svg.addEventListener('pointermove', e => {
    if (!drag || drag.id !== e.pointerId) return;
    const a = point(drag.x, drag.y), b = point(e.clientX, e.clientY);
    box.x = drag.left + a.x - b.x; box.y = drag.top + a.y - b.y; apply();
  });
  const stop = () => { drag = null; };
  svg.addEventListener('pointerup', stop); svg.addEventListener('pointercancel', stop);
  svg.addEventListener('lostpointercapture', stop);
  svg.addEventListener('wheel', e => {
    e.preventDefault(); const p = point(e.clientX, e.clientY); zoom(e.deltaY < 0 ? 1.3 : 1 / 1.3, p.x, p.y);
  }, { passive: false });
  return { zoom, reset() { box = { ...base }; apply(); } };
}
