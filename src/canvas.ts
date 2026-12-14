/**
 * Size a canvas's backing store to `w` by `h` CSS pixels at the screen's density (at most 2x, to
 * bound the cost on dense screens), then clear it and scale its context so drawing is in CSS pixels.
 * Null while the canvas is not mounted or has no 2D context.
 */
export function prepareCanvas(el: HTMLCanvasElement | null, w: number, h: number) {
  if (!el) return null;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (el.width !== Math.round(w * dpr)) el.width = Math.round(w * dpr);
  if (el.height !== Math.round(h * dpr)) el.height = Math.round(h * dpr);
  const c = el.getContext("2d");
  if (!c) return null;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, w, h);
  return c;
}
