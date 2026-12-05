/**
 * Readability: a low-resolution map of where the page's visible text sits in
 * the viewport. The draw shader dims particles over it, so shapes read as
 * flowing behind the copy instead of across it. Text that is itself drawn
 * by particles (transparent fill, e.g. the home name and index words) and
 * aria-hidden decorations are left out.
 */

const SCALE = 1 / 8;
const PAD = 6; // css px around each line box
const MAX_NODES = 4000;

function alphaOf(c: string): number {
  if (!c || c === "transparent") return 0;
  const open = c.indexOf("(");
  if (open < 0) return 1;
  const slash = c.indexOf("/");
  if (slash > 0) return parseFloat(c.slice(slash + 1)) || 0;
  const parts = c.slice(open + 1, c.lastIndexOf(")")).split(",");
  return parts.length === 4 ? parseFloat(parts[3]) || 0 : 1;
}

export class TextOcclusion {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  /** line boxes in page coordinates: x, y, w, h */
  private rects = new Float32Array(0);
  private n = 0;
  private next = 0;
  private dirty = true;
  private lastScroll = NaN;

  constructor() {
    this.canvas = document.createElement("canvas");
    this.canvas.width = 8;
    this.canvas.height = 8;
    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("2d context unavailable");
    this.ctx = ctx;
  }

  /** Ask for a fresh collection no later than time `at` (stage seconds). */
  schedule(at: number) {
    this.next = Math.min(this.next, at);
  }

  private collect() {
    const root = document.querySelector("main") ?? document.body;
    const sx = window.scrollX;
    const sy = window.scrollY;
    const range = document.createRange();
    const ok = new Map<Element, boolean>();
    const visible = (el: Element) => {
      let v = ok.get(el);
      if (v === undefined) {
        const cs = getComputedStyle(el);
        // Gradient text (background-clip: text) is visible despite a
        // transparent fill; particle-drawn text has a transparent fill only.
        const clip = cs.getPropertyValue("background-clip") + cs.getPropertyValue("-webkit-background-clip");
        const inked =
          clip.includes("text") ||
          (alphaOf(cs.color) > 0.05 && alphaOf(cs.getPropertyValue("-webkit-text-fill-color") || cs.color) > 0.05);
        v = cs.visibility !== "hidden" && inked && !el.closest('[aria-hidden="true"]');
        ok.set(el, v);
      }
      return v;
    };
    const out: number[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let count = 0;
    for (let node = walker.nextNode(); node && count < MAX_NODES; node = walker.nextNode()) {
      const text = node.nodeValue;
      if (!text || !text.trim()) continue;
      const parent = node.parentElement;
      if (!parent || !visible(parent)) continue;
      count++;
      range.selectNodeContents(node);
      const list = range.getClientRects();
      for (let i = 0; i < list.length; i++) {
        const r = list[i];
        if (r.width < 2 || r.height < 2) continue;
        out.push(r.left + sx, r.top + sy, r.width, r.height);
      }
    }
    this.rects = Float32Array.from(out);
    this.n = out.length / 4;
    this.dirty = true;
  }

  /**
   * Refresh the map if due and redraw it for the current scroll position.
   * Returns true when the canvas changed and needs uploading.
   */
  update(t: number, scrollY: number, w: number, h: number, scrolling: boolean): boolean {
    if (t >= this.next) {
      try {
        this.collect();
      } catch {
        this.n = 0;
      }
      // Layout settles (fonts, images, reveal animations); keep the map
      // fresh, more often while the page is moving.
      this.next = t + (scrolling ? 0.5 : 2.5);
    }
    const cw = Math.max(8, Math.ceil(w * SCALE));
    const ch = Math.max(8, Math.ceil(h * SCALE));
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
      this.dirty = true;
    }
    if (!this.dirty && scrollY === this.lastScroll) return false;
    this.dirty = false;
    this.lastScroll = scrollY;
    const c = this.ctx;
    c.filter = "none";
    c.fillStyle = "#000";
    c.fillRect(0, 0, cw, ch);
    c.filter = "blur(1px)";
    c.fillStyle = "#fff";
    const sx = window.scrollX;
    const r = this.rects;
    for (let i = 0; i < this.n; i++) {
      const o = i * 4;
      const y = r[o + 1] - scrollY;
      const hh = r[o + 3];
      if (y + hh < -PAD || y > h + PAD) continue;
      const x = r[o] - sx;
      c.fillRect((x - PAD) * SCALE, (y - PAD) * SCALE, (r[o + 2] + PAD * 2) * SCALE, (hh + PAD * 2) * SCALE);
    }
    c.filter = "none";
    return true;
  }
}
