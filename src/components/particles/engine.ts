/**
 * Low-level WebGL2 particle engine: transform-feedback simulation plus an
 * instanced "streak" renderer. Knows nothing about pages or the DOM; the
 * controller in stage.ts feeds it shapes and per-frame uniforms.
 */

import { DRAW_FS, DRAW_VS, SIM_FS, SIM_VS } from "./shaders";

export const TEX_W = 512;
const STATE_FLOATS = 8; // posvel (4) + info (4)

export interface SimUniforms {
  dt: number;
  time: number;
  scroll: number;
  scrollDelta: number;
  mouse: [number, number];
  mouseVel: [number, number];
  mouseOn: number;
  mouseRadius: number;
  mouseMode: number;
  sceneA: number;
  sceneB: number;
  mix: number;
  paramA: [number, number, number, number];
  paramB: [number, number, number, number];
  groups: Float32Array; // 32 (16 x vec2: base gate, lens gate)
  glow: Float32Array; // 16
  sweep: [number, number]; // flash front x, softness
  joints: Float32Array; // 16 (8 x vec2)
  flash: number;
  clicks: Float32Array; // 16 (4 x vec4)
  flow: [number, number, number];
  /** steady drift of loose particles, px/s^2 */
  drift: [number, number];
  /** the drift scales with depth^fallPow (1: in proportion to depth; more:
   *  near particles fall faster still, as near snow does) */
  fallPow: number;
  /** scales the pointer forces */
  mouseK: number;
  /** 0 evenly spread .. 1 nebula banks and lanes */
  clump: number;
  /** orbit rings (mouse mode 2): share that joins, clearing push, ring glow, - */
  orbit: [number, number, number, number];
  /** pointer parting of shape particles: strength in scene A, B; radius (px) in scene A, B */
  part: [number, number, number, number];
  /** where the parting centres: the pointer itself (a little ahead of a quick
   *  one), not the eased `mouse` */
  partAt: [number, number];
  /** the parting's push (px) in scene A, B; its floor (page y, px; 0 none) in scene A, B */
  partX: [number, number, number, number];
  /** where the pointer was over the last half second, for the parting: 4 x
   *  (x, y), newest first */
  partPath: Float32Array;
  /** the pointer's presence for the parting's push, 0..1: it comes and goes
   *  within a tenth of a second (`mouseOn` eases in over half a second) */
  partOn: number;
  teleport: boolean;
  /** snow gathered into a scene's shapes: sweep front x (px), its softness
   *  (px), release 0..1, scene + 1 (0: none) */
  gather: [number, number, number, number];
  /** a page's own snowfall: the snow is taking over from shapes (1: what
   *  they let go of turns up spread across the screen), snow falling out
   *  at the bottom comes back in somewhere new (1), and every loose
   *  particle starts again somewhere new (1, for one frame: the theme has
   *  just turned to snow, out of sight, or the page has just been arrived at) */
  refill: [number, number, number];
}

export interface DrawUniforms {
  size: number;
  streak: number;
  hue: number;
  light: boolean;
  alpha: number;
  freeAlpha: number;
  shapeAlpha: number;
  scan: [number, number, number, number];
  /** alpha multiplier for particles over page text (1 = no dimming) */
  textDim: number;
  /** three light tints then two ink tints, rgb 0..1 (15 floats) */
  palette: Float32Array;
  /** share of the particles that is drawn, 0..1 */
  pop: number;
  /** glow along the lens memory, 0..1, and its colour */
  warm: number;
  warmCol: [number, number, number];
  /** 0 crisp dots .. 1 soft, bokeh-like motes */
  soft: number;
  /** seconds, for twinkling */
  time: number;
  /** 0 plain particles .. 1 twinkling glints and soft light orbs */
  sparkle: number;
  /** share of the loose particles that is drawn, and their size */
  freePop: number;
  freeSize: number;
  /** a page's own snowfall: depth 0..1 (size and brightness follow it),
   *  sway (px), share of warm glints among the shape particles, brightness
   *  of the nearest flakes 0..1 */
  snow: [number, number, number, number];
  /** a page's snow is taking over from shapes (SimUniforms.refill[0]) */
  refillOn: number;
  /** click waves (4 x vec4: x, y, age, strength) */
  clicks: Float32Array;
}

type Locs = Map<string, WebGLUniformLocation | null>;

function compile(gl: WebGL2RenderingContext, type: number, src: string) {
  const sh = gl.createShader(type);
  if (!sh) throw new Error("createShader failed");
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error("shader compile: " + log);
  }
  return sh;
}

function link(gl: WebGL2RenderingContext, vs: string, fs: string, varyings?: string[]) {
  const prog = gl.createProgram();
  if (!prog) throw new Error("createProgram failed");
  const v = compile(gl, gl.VERTEX_SHADER, vs);
  const f = compile(gl, gl.FRAGMENT_SHADER, fs);
  gl.attachShader(prog, v);
  gl.attachShader(prog, f);
  if (varyings) gl.transformFeedbackVaryings(prog, varyings, gl.INTERLEAVED_ATTRIBS);
  gl.linkProgram(prog);
  gl.deleteShader(v);
  gl.deleteShader(f);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error("program link: " + gl.getProgramInfoLog(prog));
  }
  return prog;
}

export function webgl2Supported(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2");
    if (!gl) return false;
    const ok = typeof gl.transformFeedbackVaryings === "function";
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return ok;
  } catch {
    return false;
  }
}

export class GLParticles {
  readonly gl: WebGL2RenderingContext;
  count = 0;
  private capacity = 0;
  private sim: WebGLProgram;
  private draw: WebGLProgram;
  private simLocs: Locs = new Map();
  private drawLocs: Locs = new Map();
  private state: WebGLBuffer[] = [];
  private seed: WebGLBuffer | null = null;
  private simVao: WebGLVertexArrayObject[] = [];
  private drawVao: WebGLVertexArrayObject[] = [];
  private cur = 0;
  private shapeTex: WebGLTexture;
  private trailTex: WebGLTexture;
  private textTex: WebGLTexture;
  private rows = 1;
  private sceneCount = 1;
  private viewW = 1;
  private viewH = 1;
  lost = false;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance",
    });
    if (!gl) throw new Error("WebGL2 unavailable");
    this.gl = gl;
    this.sim = link(gl, SIM_VS, SIM_FS, ["vPosVel", "vInfo"]);
    this.draw = link(gl, DRAW_VS, DRAW_FS);

    const shapeTex = gl.createTexture();
    const trailTex = gl.createTexture();
    const textTex = gl.createTexture();
    if (!shapeTex || !trailTex || !textTex) throw new Error("createTexture failed");
    this.shapeTex = shapeTex;
    this.trailTex = trailTex;
    this.textTex = textTex;

    for (const t of [trailTex, textTex]) {
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    }

    gl.bindTexture(gl.TEXTURE_2D, shapeTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  private loc(prog: WebGLProgram, cache: Locs, name: string) {
    if (!cache.has(name)) cache.set(name, this.gl.getUniformLocation(prog, name));
    return cache.get(name) ?? null;
  }

  /** (Re)create particle buffers. Positions are scattered over the view. */
  init(count: number, viewW: number, viewH: number) {
    const gl = this.gl;
    this.releaseBuffers();
    this.count = count;
    this.capacity = count;
    this.rows = Math.ceil(count / TEX_W);
    this.viewW = viewW;
    this.viewH = viewH;

    const data = new Float32Array(count * STATE_FLOATS);
    const seeds = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const o = i * STATE_FLOATS;
      data[o] = Math.random() * viewW;
      data[o + 1] = Math.random() * viewH;
      seeds[i * 4] = Math.random();
      seeds[i * 4 + 1] = Math.random();
      seeds[i * 4 + 2] = Math.random();
      seeds[i * 4 + 3] = Math.random();
    }
    for (let k = 0; k < 2; k++) {
      const b = gl.createBuffer();
      if (!b) throw new Error("createBuffer failed");
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_COPY);
      this.state.push(b);
    }
    this.seed = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.seed);
    gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.STATIC_DRAW);

    for (let k = 0; k < 2; k++) {
      this.simVao.push(this.makeVao(this.state[k], 0));
      this.drawVao.push(this.makeVao(this.state[k], 1));
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    this.cur = 0;
    // Start with an empty scene set so the sampler is always valid.
    this.setShapes(new Float32Array(TEX_W * this.rows * 4), 1);
  }

  private makeVao(stateBuf: WebGLBuffer, divisor: number) {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    if (!vao) throw new Error("createVertexArray failed");
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, stateBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, STATE_FLOATS * 4, 0);
    gl.vertexAttribDivisor(0, divisor);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, STATE_FLOATS * 4, 16);
    gl.vertexAttribDivisor(1, divisor);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.seed);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 16, 0);
    gl.vertexAttribDivisor(2, divisor);
    gl.bindVertexArray(null);
    return vao;
  }

  private releaseBuffers() {
    const gl = this.gl;
    this.simVao.forEach((v) => gl.deleteVertexArray(v));
    this.drawVao.forEach((v) => gl.deleteVertexArray(v));
    this.state.forEach((b) => gl.deleteBuffer(b));
    if (this.seed) gl.deleteBuffer(this.seed);
    this.simVao = [];
    this.drawVao = [];
    this.state = [];
    this.seed = null;
  }

  /**
   * Simulate and draw only the first n particles (a lower quality tier)
   * without touching any particle state or the target layout.
   */
  setActiveCount(n: number) {
    this.count = Math.max(0, Math.min(n, this.capacity));
  }

  get rowsPerScene() {
    return this.rows;
  }

  /** Upload all scene targets: TEX_W x (rows * scenes) RGBA32F texels. */
  setShapes(data: Float32Array, scenes: number) {
    const gl = this.gl;
    this.sceneCount = Math.max(1, scenes);
    gl.bindTexture(gl.TEXTURE_2D, this.shapeTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, TEX_W, this.rows * this.sceneCount, 0, gl.RGBA, gl.FLOAT, data);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  /** Replace the targets of one scene (rows [i*rows, (i+1)*rows)). */
  updateScene(index: number, data: Float32Array) {
    const gl = this.gl;
    if (index < 0 || index >= this.sceneCount) return;
    gl.bindTexture(gl.TEXTURE_2D, this.shapeTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, index * this.rows, TEX_W, this.rows, gl.RGBA, gl.FLOAT, data);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  get scenes() {
    return this.sceneCount;
  }

  uploadTrail(src: HTMLCanvasElement) {
    this.uploadCanvas(this.trailTex, src);
  }

  uploadText(src: HTMLCanvasElement) {
    this.uploadCanvas(this.textTex, src);
  }

  private uploadCanvas(tex: WebGLTexture, src: HTMLCanvasElement) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  resize(cssW: number, cssH: number, dpr: number) {
    this.viewW = cssW;
    this.viewH = cssH;
    const w = Math.max(1, Math.round(cssW * dpr));
    const h = Math.max(1, Math.round(cssH * dpr));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  step(u: SimUniforms) {
    const gl = this.gl;
    if (!this.count) return;
    const prog = this.sim;
    const L = (n: string) => this.loc(prog, this.simLocs, n);
    gl.useProgram(prog);
    gl.uniform1f(L("uDt"), u.dt);
    gl.uniform1f(L("uTime"), u.time);
    gl.uniform2f(L("uView"), this.viewW, this.viewH);
    gl.uniform1f(L("uScroll"), u.scroll);
    gl.uniform1f(L("uScrollDelta"), u.scrollDelta);
    gl.uniform2f(L("uMouse"), u.mouse[0], u.mouse[1]);
    gl.uniform2f(L("uMouseVel"), u.mouseVel[0], u.mouseVel[1]);
    gl.uniform1f(L("uMouseOn"), u.mouseOn);
    gl.uniform1f(L("uMouseRadius"), u.mouseRadius);
    gl.uniform1i(L("uMouseMode"), u.mouseMode);
    gl.uniform1i(L("uTexW"), TEX_W);
    gl.uniform1i(L("uRows"), this.rows);
    gl.uniform1i(L("uSceneA"), Math.min(u.sceneA, this.sceneCount - 1));
    gl.uniform1i(L("uSceneB"), Math.min(u.sceneB, this.sceneCount - 1));
    gl.uniform1f(L("uMix"), u.mix);
    gl.uniform4fv(L("uParamA"), u.paramA);
    gl.uniform4fv(L("uParamB"), u.paramB);
    gl.uniform2fv(L("uGroup"), u.groups);
    gl.uniform2f(L("uSweep"), u.sweep[0], Math.max(1, u.sweep[1]));
    gl.uniform1fv(L("uGlow"), u.glow);
    gl.uniform2fv(L("uJoints"), u.joints);
    gl.uniform1f(L("uFlash"), u.flash);
    gl.uniform4fv(L("uClicks"), u.clicks);
    gl.uniform3f(L("uFlow"), u.flow[0], u.flow[1], u.flow[2]);
    gl.uniform2f(L("uDrift"), u.drift[0], u.drift[1]);
    gl.uniform1f(L("uFallPow"), u.fallPow);
    gl.uniform1f(L("uMouseK"), u.mouseK);
    gl.uniform1f(L("uClump"), u.clump);
    gl.uniform4f(L("uOrbit"), u.orbit[0], u.orbit[1], u.orbit[2], u.orbit[3]);
    gl.uniform4f(L("uPart"), u.part[0], u.part[1], u.part[2], u.part[3]);
    gl.uniform2f(L("uPartAt"), u.partAt[0], u.partAt[1]);
    gl.uniform4f(L("uPartX"), u.partX[0], u.partX[1], u.partX[2], u.partX[3]);
    gl.uniform2fv(L("uPartPath"), u.partPath);
    gl.uniform1f(L("uPartOn"), u.partOn);
    gl.uniform1f(L("uTeleport"), u.teleport ? 1 : 0);
    gl.uniform4f(L("uGather"), u.gather[0], u.gather[1], u.gather[2], u.gather[3]);
    gl.uniform3f(L("uRefill"), u.refill[0], u.refill[1], u.refill[2]);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.trailTex);
    gl.uniform1i(L("uTrail"), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.shapeTex);
    gl.uniform1i(L("uShapes"), 1);

    const read = this.cur;
    const write = 1 - this.cur;
    gl.bindVertexArray(this.simVao[read]);
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, this.state[write]);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, this.count);
    gl.endTransformFeedback();
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
    gl.disable(gl.RASTERIZER_DISCARD);
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
    this.cur = write;
  }

  render(u: DrawUniforms) {
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!this.count) return;
    const prog = this.draw;
    const L = (n: string) => this.loc(prog, this.drawLocs, n);
    gl.useProgram(prog);
    gl.uniform2f(L("uView"), this.viewW, this.viewH);
    gl.uniform1f(L("uSize"), u.size);
    gl.uniform1f(L("uStreak"), u.streak);
    gl.uniform1f(L("uHue"), u.hue);
    gl.uniform1f(L("uLight"), u.light ? 1 : 0);
    gl.uniform1f(L("uAlpha"), u.alpha);
    gl.uniform1f(L("uFreeAlpha"), u.freeAlpha);
    gl.uniform1f(L("uShapeAlpha"), u.shapeAlpha);
    gl.uniform4fv(L("uScan"), u.scan);
    gl.uniform1f(L("uTextDim"), u.textDim);
    gl.uniform3fv(L("uPal"), u.palette.subarray(0, 9));
    gl.uniform3fv(L("uInk"), u.palette.subarray(9, 15));
    gl.uniform1f(L("uPop"), u.pop);
    gl.uniform1f(L("uWarm"), u.warm);
    gl.uniform3f(L("uWarmCol"), u.warmCol[0], u.warmCol[1], u.warmCol[2]);
    gl.uniform1f(L("uSoft"), u.soft);
    gl.uniform1f(L("uTime"), u.time);
    gl.uniform1f(L("uSparkle"), u.sparkle);
    gl.uniform1f(L("uFreePop"), u.freePop);
    gl.uniform1f(L("uFreeSize"), u.freeSize);
    gl.uniform4f(L("uSnow"), u.snow[0], u.snow[1], u.snow[2], u.snow[3]);
    gl.uniform1f(L("uRefillOn"), u.refillOn);
    gl.uniform4fv(L("uClicks"), u.clicks);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.textTex);
    gl.uniform1i(L("uText"), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.trailTex);
    gl.uniform1i(L("uTrail"), 1);
    gl.enable(gl.BLEND);
    if (u.light) {
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    } else {
      // Additive light. Alpha is additive too so rgb never exceeds alpha and
      // the canvas stays a valid premultiplied image for the compositor.
      gl.blendFunc(gl.ONE, gl.ONE);
    }
    gl.bindVertexArray(this.drawVao[this.cur]);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  dispose() {
    const gl = this.gl;
    this.releaseBuffers();
    gl.deleteTexture(this.shapeTex);
    gl.deleteTexture(this.trailTex);
    gl.deleteTexture(this.textTex);
    gl.deleteProgram(this.sim);
    gl.deleteProgram(this.draw);
    // The context itself is left alone: the same canvas may be handed to a
    // new engine (React strict mode remounts, context restore).
  }
}
