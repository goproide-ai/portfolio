/**
 * Readability: a low-resolution map of where the page's visible text sits in
 * the viewport. The draw shader dims particles over it, so shapes read as
 * flowing behind the copy instead of across it. Text that is itself drawn
 * by particles (transparent fill, e.g. the home name and index words),
 * copy the page has veiled (--pveil: 1) and aria-hidden decorations are
 * left out.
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
  /** requested collection times still ahead (each is honoured on its own) */
  private due: number[] = [];
  private dirty = true;
  private lastScroll = NaN;
  /** a same-origin iframe that holds the page's copy (Sleev), if any */
  private frame: HTMLIFrameElement | null = null;

  constructor() {
    this.canvas = document.createElement("canvas");
    this.canvas.width = 8;
    this.canvas.height = 8;
    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("2d context unavailable");
    this.ctx = ctx;
  }

  /**
   * Ask for a collection at time `at` (stage seconds). Every request gets
   * its own collection, so an earlier routine refresh cannot absorb a
   * request meant for after a fade has finished.
   */
  schedule(at: number) {
    if (this.due.length < 16) this.due.push(at);
    this.next = Math.min(this.next, at);
  }

  /**
   * Read the copy from a same-origin iframe instead of the page (or from the
   * page again with null). Its coordinates join the page's: frame document
   * position plus the iframe's offset, scrolled by the frame's own scroll.
   */
  setFrame(frame: HTMLIFrameElement | null) {
    if (frame === this.frame) return;
    this.frame = frame;
    this.next = 0;
  }

  private collect() {
    let doc: Document = document;
    let view: Window = window;
    let ox = 0;
    let oy = 0;
    if (this.frame) {
      try {
        const d = this.frame.contentDocument;
        if (d?.defaultView) {
          doc = d;
          view = d.defaultView;
          const off = this.frame.getBoundingClientRect();
          ox = off.left;
          oy = off.top;
        }
      } catch {
        /* cross-origin: fall back to the page */
      }
    }
    const root = doc.querySelector("main") ?? doc.body;
    if (!root) {
      this.n = 0;
      this.dirty = true;
      return;
    }
    const sx = view.scrollX + ox;
    const sy = view.scrollY + oy;
    const range = doc.createRange();
    const ok = new Map<Element, boolean>();
    const visible = (el: Element) => {
      let v = ok.get(el);
      if (v === undefined) {
        const cs = view.getComputedStyle(el);
        // Gradient text (background-clip: text) is visible despite a
        // transparent fill; particle-drawn text has a transparent fill only.
        const clip = cs.getPropertyValue("background-clip") + cs.getPropertyValue("-webkit-background-clip");
        const inked =
          clip.includes("text") ||
          (alphaOf(cs.color) > 0.05 && alphaOf(cs.getPropertyValue("-webkit-text-fill-color") || cs.color) > 0.05);
        // Copy a page has veiled for now (the inherited custom property
        // --pveil: 1, as on the Christmas Home until the snow forms the name)
        // is not seen: the particles behind it are not dimmed either.
        const veiled = cs.getPropertyValue("--pveil").trim() === "1";
        v = cs.visibility !== "hidden" && inked && !veiled && !el.closest('[aria-hidden="true"]');
        ok.set(el, v);
      }
      return v;
    };
    const out: number[] = [];
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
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
      this.due = this.due.filter((d) => d > t);
      let next = t + (scrolling ? 0.5 : 2.5);
      for (const d of this.due) next = Math.min(next, d);
      this.next = next;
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
    let sx = window.scrollX;
    try {
      if (this.frame?.contentWindow) sx = this.frame.contentWindow.scrollX;
    } catch {
      /* cross-origin */
    }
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
