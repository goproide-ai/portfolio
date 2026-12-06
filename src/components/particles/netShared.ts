/** What the canvas overlays (network.ts, mesh.ts) share: their palettes and glow sprites. */

/** rgb triplets: [violet, sky, highlight] for light-on-dark and for ink-on-white */
export const DARK = ["167, 139, 250", "56, 189, 248", "255, 255, 255"];
export const INK = ["76, 29, 149", "3, 105, 161", "46, 16, 101"];
/** Christmas theme: frosty blue lines and warm, lamp-lit nodes */
export const FROST = ["176, 204, 255", "255, 226, 178", "255, 255, 255"];

export const SPRITE = 64;

export function clamp(v: number, a: number, b: number) {
  return v < a ? a : v > b ? b : v;
}

const sprites = new Map<string, HTMLCanvasElement>();

/** A soft round glow in the given colour, drawn once and kept. */
export function glowSprite(rgb: string) {
  let s = sprites.get(rgb);
  if (s) return s;
  s = document.createElement("canvas");
  s.width = s.height = SPRITE;
  const x = s.getContext("2d");
  if (x) {
    const c = SPRITE / 2;
    const g = x.createRadialGradient(c, c, 0, c, c, c);
    g.addColorStop(0, `rgba(${rgb}, 1)`);
    g.addColorStop(0.16, `rgba(${rgb}, 0.6)`);
    g.addColorStop(0.42, `rgba(${rgb}, 0.17)`);
    g.addColorStop(1, `rgba(${rgb}, 0)`);
    x.fillStyle = g;
    x.fillRect(0, 0, SPRITE, SPRITE);
  }
  sprites.set(rgb, s);
  return s;
}
