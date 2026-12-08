/**
 * Delaunay triangulation of a few hundred points (Bowyer–Watson), made to be
 * rebuilt every frame: no allocation once its buffers have grown, and each
 * point is simply tested against every triangle so far (a few hundred
 * thousand circle tests for 500 points, well under a millisecond).
 *
 * The points are expected in general position, as drifting nodes are. A
 * build that comes out wrong all the same (numerically ambiguous input can
 * open a cavity that is not a simple polygon) reports false and leaves the
 * previous triangles in place. Along the outline of the points a few very
 * thin triangles may be left out (the triangle everything starts from is
 * large, not infinite).
 */
export class Triangulation {
  /** vertex indices, three per triangle */
  tri = new Int32Array(0);
  /** number of triangles in tri */
  count = 0;

  private work = new Int32Array(0);
  private px = new Float64Array(0);
  private py = new Float64Array(0);
  private cx = new Float64Array(0);
  private cy = new Float64Array(0);
  private r2 = new Float64Array(0);
  private bad = new Int32Array(0);
  private poly = new Int32Array(0);
  private cap = 0;

  private grow(n: number) {
    // a triangulation of n + 3 points has fewer than 2 (n + 3) triangles
    const cap = 2 * (n + 3) + 8;
    if (cap <= this.cap) return;
    this.cap = cap;
    this.work = new Int32Array(cap * 3);
    this.tri = new Int32Array(cap * 3);
    this.cx = new Float64Array(cap);
    this.cy = new Float64Array(cap);
    this.r2 = new Float64Array(cap);
    this.bad = new Int32Array(cap);
    this.poly = new Int32Array(cap * 6);
    this.px = new Float64Array(n + 3);
    this.py = new Float64Array(n + 3);
    this.count = 0;
  }

  /** Triangulates the first n points of xs, ys. False: failed, the last result stands. */
  build(xs: ArrayLike<number>, ys: ArrayLike<number>, n: number): boolean {
    if (n < 3) {
      this.count = 0;
      return true;
    }
    this.grow(n);
    const { px, py, cx, cy, r2, bad, poly, cap } = this;
    const tri = this.work;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const x = xs[i];
      const y = ys[i];
      if (!(x - x === 0) || !(y - y === 0)) return false; // NaN or infinite
      px[i] = x;
      py[i] = y;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    // a triangle far around everything; triangles that touch it go at the end
    const span = Math.max(x1 - x0, y1 - y0, 1);
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    px[n] = mx - 60 * span;
    py[n] = my - 3 * span;
    px[n + 1] = mx;
    py[n + 1] = my + 60 * span;
    px[n + 2] = mx + 60 * span;
    py[n + 2] = my - 3 * span;
    let nt = 0;
    const add = (a: number, b: number, c: number) => {
      const ax = px[a];
      const ay = py[a];
      const bx = px[b] - ax;
      const by = py[b] - ay;
      const dx = px[c] - ax;
      const dy = py[c] - ay;
      const d = 2 * (bx * dy - by * dx);
      const t = nt++;
      tri[t * 3] = a;
      tri[t * 3 + 1] = b;
      tri[t * 3 + 2] = c;
      if (Math.abs(d) < 1e-9) {
        // three points in a line: no circle; the next point replaces it
        cx[t] = ax;
        cy[t] = ay;
        r2[t] = Infinity;
        return;
      }
      const bl = bx * bx + by * by;
      const dl = dx * dx + dy * dy;
      const ux = (dy * bl - by * dl) / d;
      const uy = (bx * dl - dx * bl) / d;
      cx[t] = ax + ux;
      cy[t] = ay + uy;
      r2[t] = ux * ux + uy * uy;
    };
    add(n, n + 1, n + 2);

    for (let i = 0; i < n; i++) {
      const x = px[i];
      const y = py[i];
      // the triangles whose circle holds the point make way for it
      let nb = 0;
      for (let t = 0; t < nt; t++) {
        const dx = x - cx[t];
        const dy = y - cy[t];
        if (dx * dx + dy * dy < r2[t]) bad[nb++] = t;
      }
      // the rim of the hole they leave: edges that only one of them has
      let ne = 0;
      for (let b = 0; b < nb; b++) {
        const t = bad[b] * 3;
        for (let e = 0; e < 3; e++) {
          const p = tri[t + e];
          const q = tri[t + (e + 1) % 3];
          let shared = false;
          for (let c = 0; c < nb; c++) {
            if (c === b) continue;
            const u = bad[c] * 3;
            const u0 = tri[u];
            const u1 = tri[u + 1];
            const u2 = tri[u + 2];
            if ((p === u0 || p === u1 || p === u2) && (q === u0 || q === u1 || q === u2)) {
              shared = true;
              break;
            }
          }
          if (!shared) {
            poly[ne++] = p;
            poly[ne++] = q;
          }
        }
      }
      // a simple hole of nb triangles has nb + 2 edges around it
      if (ne !== 2 * (nb + 2) || nt - nb + ne / 2 > cap) return false;
      // (from the last: the triangle moved into a gap is never one still to go)
      for (let b = nb - 1; b >= 0; b--) {
        const t = bad[b];
        const last = --nt;
        if (t !== last) {
          tri[t * 3] = tri[last * 3];
          tri[t * 3 + 1] = tri[last * 3 + 1];
          tri[t * 3 + 2] = tri[last * 3 + 2];
          cx[t] = cx[last];
          cy[t] = cy[last];
          r2[t] = r2[last];
        }
      }
      for (let e = 0; e < ne; e += 2) add(poly[e], poly[e + 1], i);
    }

    const out = this.tri;
    let k = 0;
    for (let t = 0; t < nt; t++) {
      const a = tri[t * 3];
      const b = tri[t * 3 + 1];
      const c = tri[t * 3 + 2];
      if (a >= n || b >= n || c >= n) continue;
      out[k * 3] = a;
      out[k * 3 + 1] = b;
      out[k * 3 + 2] = c;
      k++;
    }
    this.count = k;
    return true;
  }
}
