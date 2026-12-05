/**
 * GLSL for the GPU particle system.
 *
 * Simulation runs in a vertex shader with transform feedback (WebGL2 core,
 * no float render-target extension needed). Each particle carries
 *   aPosVel = (x, y, vx, vy)            in CSS pixels / pixels per second
 *   aInfo   = (reveal, brightness, visualVx, visualVy)
 *   aSeed   = four static random numbers
 *
 * Targets for every particle in every scene live in an RGBA32F texture:
 *   r, g = target x / y (viewport or page px)   — rig: (t along bone, normal offset)
 *   b    = mode * 16 + group                    — mode 0 free, 1 viewport, 2 page, 3 rig
 *   a    = brightness 0..1
 */

const NOISE = /* glsl */ `
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(
            i.z + vec4(0.0, i1.z, i2.z, 1.0))
          + i.y + vec4(0.0, i1.y, i2.y, 1.0))
          + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

// Flow from one scalar noise potential: xy = curl (divergence-free swirl),
// zw = gradient (drives particles into filaments so the field clumps like a
// nebula instead of staying uniformly spread).
vec4 flowNoise(vec2 p, float t) {
  const float e = 0.25;
  vec3 q = vec3(p, t);
  float n0 = snoise(q);
  float nx = snoise(q + vec3(e, 0.0, 0.0));
  float ny = snoise(q + vec3(0.0, e, 0.0));
  vec2 grad = vec2(nx - n0, ny - n0) / e;
  return vec4(grad.y, -grad.x, grad);
}
`;

export const SIM_VS = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

layout(location = 0) in vec4 aPosVel;
layout(location = 1) in vec4 aInfo;
layout(location = 2) in vec4 aSeed;

out vec4 vPosVel;
out vec4 vInfo;

uniform float uDt;
uniform float uTime;
uniform vec2 uView;
uniform float uScroll;
uniform float uScrollDelta;
uniform vec2 uMouse;
uniform vec2 uMouseVel;
uniform float uMouseOn;
uniform float uMouseRadius;
uniform int uMouseMode;            // 0 wake, 1 repel (scatter), 2 attract (orbit)
uniform sampler2D uTrail;          // lens memory, red channel
uniform sampler2D uShapes;
uniform int uTexW;
uniform int uRows;
uniform int uSceneA;
uniform int uSceneB;
uniform float uMix;
uniform vec4 uParamA;              // reveal, lens, sigma, lens sharpening
uniform vec4 uParamB;
uniform vec2 uGroup[16];           // per-group gates: x base reveal, y lens reveal (group 0 is always 1)
uniform float uGlow[16];           // per-group excitement
uniform vec2 uSweep;               // flash front x (px) and softness (px)
uniform vec2 uJoints[8];           // rig joints, viewport px
uniform float uFlash;
uniform vec4 uClicks[4];           // x, y, age (s), strength
uniform vec3 uFlow;                // scale (1/px), speed, strength (px/s^2)
uniform vec2 uDrift;               // steady drift of loose particles (px/s^2)
uniform float uMouseK;             // scales the pointer forces
uniform float uClump;              // 0 evenly spread dust .. 1 nebula banks and lanes
uniform float uTeleport;           // reduced motion: snap to targets

${NOISE}

void main() {
  int id = gl_VertexID;
  vec2 p = aPosVel.xy;
  vec2 v = aPosVel.zw;
  float dt = uDt;
  float depth = 0.35 + aSeed.w * 0.65;

  // Staggered morph: each particle hands over to scene B at its own moment.
  bool useB = uMix > (0.06 + aSeed.x * 0.88);
  int scene = useB ? uSceneB : uSceneA;
  vec4 prm = useB ? uParamB : uParamA;

  vec4 T = texelFetch(uShapes, ivec2(id % uTexW, id / uTexW + scene * uRows), 0);
  int code = int(T.z + 0.5);
  int mode = code / 16;
  int grp = code - mode * 16;
  bool has = mode > 0;

  vec2 target = p;
  if (mode == 1) {
    target = T.xy;
  } else if (mode == 2) {
    target = vec2(T.x, T.y - uScroll);
  } else if (mode == 3) {
    vec2 a = uJoints[grp];
    vec2 b = uJoints[min(grp + 1, 7)];
    vec2 d = b - a;
    float L = max(length(d), 0.001);
    vec2 nrm = vec2(-d.y, d.x) / L;
    target = a + d * T.x + nrm * T.y;
  }

  vec2 g = (mode == 3 || grp == 0) ? vec2(1.0) : uGroup[grp];
  float glow = (mode == 3) ? 0.0 : uGlow[grp];
  vec2 uv0 = target / uView;
  float inside = (uv0.x > -0.02 && uv0.x < 1.02 && uv0.y > -0.02 && uv0.y < 1.02) ? 1.0 : 0.0;
  float trail = texture(uTrail, clamp(uv0, 0.0, 1.0)).r * inside;
  float sweep = 1.0 - smoothstep(uSweep.x - uSweep.y, uSweep.x + uSweep.y, target.x);
  float flash = uFlash * sweep * inside;

  // Diffusion: gaussian jitter around the target that collapses as sigma -> 0.
  // The lens and a flash both "denoise" locally.
  float sigma = prm.z * (1.0 - clamp(prm.w * trail * g.y, 0.0, 1.0)) * (1.0 - flash);
  if (has && sigma > 0.5) {
    float r = sqrt(-2.0 * log(max(aSeed.y, 1e-4)));
    float th = 6.2831853 * aSeed.z + uTime * (0.35 + aSeed.w * 0.5);
    target += vec2(cos(th), sin(th)) * r * sigma;
  }

  // Gentle breathing so assembled shapes feel alive.
  target += vec2(sin(uTime * 1.3 + aSeed.y * 40.0), cos(uTime * 1.1 + aSeed.z * 40.0)) * 0.55;

  vec2 uv = target / uView;
  // Targets far outside the viewport release their particles (no smoothstep
  // with reversed edges: that is undefined in GLSL ES).
  float vis = smoothstep(-0.35, 0.02, uv.y) * (1.0 - smoothstep(0.98, 1.35, uv.y))
            * smoothstep(-0.35, 0.02, uv.x) * (1.0 - smoothstep(0.98, 1.35, uv.x));

  float w = 0.0;
  if (has) {
    w = max(prm.x * g.x, prm.y * trail * g.y);
    w = max(w, flash * max(g.x, g.y));
    w = clamp(w * vis, 0.0, 1.0);
  }

  // ---- forces
  vec4 fn = flowNoise(p * uFlow.x + aSeed.zw * 0.08, uTime * uFlow.y);
  vec2 acc = (fn.xy - fn.zw * 0.42 * uClump) * uFlow.z * depth * (1.0 - 0.85 * w);
  acc += uDrift * depth * (1.0 - w);
  // Large-scale cloud density for free particles (stored in the brightness
  // slot while a particle is loose): bright banks and dark lanes.
  float cloud = mix(0.55, smoothstep(-0.45, 0.65, snoise(vec3(p * 0.0011, uTime * 0.025 + 7.0))), uClump);

  vec2 toT = target - p;
  float dist = length(toT);
  acc += toT * (18.0 + 78.0 * w) * w;
  acc += vec2(-toT.y, toT.x) * 0.8 * w * smoothstep(24.0, 320.0, dist);

  // Excited groups shimmer.
  acc += vec2(sin(uTime * 23.0 + aSeed.y * 80.0), cos(uTime * 19.0 + aSeed.x * 70.0)) * glow * 650.0;

  vec2 dm = p - uMouse;
  float rm = length(dm) + 0.001;
  float R = uMouseRadius;
  float fall = exp(-(rm * rm) / (R * R)) * uMouseOn;
  vec2 nd = dm / rm;
  vec2 tg = vec2(-nd.y, nd.x);
  if (uMouseMode == 1) {
    acc += (nd * 5200.0 + tg * 2400.0) * fall * uMouseK;
  } else if (uMouseMode == 2) {
    float f2 = exp(-(rm * rm) / (R * R * 9.0)) * uMouseOn;
    acc += (-nd * 1100.0 * smoothstep(24.0, 160.0, rm) + tg * 820.0) * f2 * (1.0 - w) * uMouseK;
  }
  acc += uMouseVel * fall * 2.6 * (1.0 - 0.6 * w) * uMouseK;

  for (int k = 0; k < 4; k++) {
    vec4 c = uClicks[k];
    if (c.w <= 0.0) continue;
    vec2 dc = p - c.xy;
    float rc = length(dc) + 0.001;
    float front = c.z * 980.0;
    // Squares by multiplication: pow() with a negative base is undefined in
    // GLSL ES (NaN on some GPUs, which would stick in the feedback buffers).
    float q = (rc - front) / 75.0;
    float ring = exp(-q * q);
    acc += (dc / rc) * ring * c.w * 15000.0 * exp(-c.z * 2.0);
  }

  float damp = pow(mix(0.965, 0.84, w), dt * 60.0);
  v = (v + acc * dt) * damp;
  float sp = length(v);
  if (sp > 2800.0) v *= 2800.0 / sp;
  p += v * dt;

  // Scroll parallax for loose particles: they sit in a deep layer behind the page.
  float par = (1.0 - w) * depth * 0.55;
  p.y -= uScrollDelta * par;
  vec2 visVel = v + vec2(0.0, -uScrollDelta / max(dt, 0.001) * par);

  if (w < 0.03) {
    float m = 40.0;
    if (p.x < -m) p.x += uView.x + 2.0 * m; else if (p.x > uView.x + m) p.x -= uView.x + 2.0 * m;
    if (p.y < -m) p.y += uView.y + 2.0 * m; else if (p.y > uView.y + m) p.y -= uView.y + 2.0 * m;
  }

  float rs = 1.0 - exp(-dt * 5.0);
  if (uTeleport > 0.5) {
    // Loose particles get a fixed spot of their own: with no flow they would
    // otherwise stay frozen in the outline of the shape they just left.
    // (Hashed from the seeds rather than aSeed.yz itself: those also set
    // the size and the tint, which would turn into a size gradient across
    // the screen and bands of colour down it.)
    p = w > 0.05 ? target : fract(aSeed.yz * 61.0 + aSeed.wx * 23.0) * uView;
    v = vec2(0.0);
    visVel = vec2(0.0);
    rs = 1.0;
  }

  float rev = mix(aInfo.x, w, rs);
  float shapeB = has ? T.a * (1.0 + 1.3 * glow) : 0.0;
  float bri = mix(aInfo.y, mix(cloud, shapeB, clamp(w * 1.6, 0.0, 1.0)), rs);
  vPosVel = vec4(p, v);
  vInfo = vec4(rev, bri, visVel);
}
`;

export const SIM_FS = /* glsl */ `#version 300 es
precision mediump float;
out vec4 o;
void main() { o = vec4(0.0); }
`;

export const DRAW_VS = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec4 aPosVel;
layout(location = 1) in vec4 aInfo;
layout(location = 2) in vec4 aSeed;

uniform vec2 uView;
uniform float uSize;
uniform float uStreak;
uniform float uHue;
uniform float uLight;
uniform float uAlpha;
uniform float uFreeAlpha;
uniform float uShapeAlpha;
uniform vec4 uScan;     // x, width, strength, -
uniform sampler2D uText; // where page copy sits (r = coverage)
uniform float uTextDim;
uniform vec3 uPal[3];    // light tints (additive, on dark backgrounds)
uniform vec3 uInk[2];    // ink tints (on light backgrounds)
uniform float uPop;      // share of the particles that is drawn
uniform sampler2D uTrail; // lens memory (r)
uniform float uWarm;     // particles glow along the lens memory
uniform vec3 uWarmCol;

out vec2 vLocal;
out float vHalfLen;
out float vRad;
out vec3 vColor;
out float vA;

void main() {
  // A sparser page simply leaves part of the particles undrawn (outside the
  // clip volume, so they cost no fragments).
  if (aSeed.x > uPop) {
    gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
    vLocal = vec2(0.0);
    vHalfLen = 0.0;
    vRad = 1.0;
    vColor = vec3(0.0);
    vA = 0.0;
    return;
  }
  int c = gl_VertexID;
  vec2 corner = vec2(float(c & 1) * 2.0 - 1.0, float((c >> 1) & 1) * 2.0 - 1.0);
  vec2 pos = aPosVel.xy;
  vec2 vel = aInfo.zw;
  float rev = clamp(aInfo.x, 0.0, 1.0);
  float bri = aInfo.y;
  float depth = 0.35 + aSeed.w * 0.65;
  float warm = uWarm > 0.0 ? texture(uTrail, clamp(pos / uView, 0.0, 1.0)).r * uWarm : 0.0;

  float sp = length(vel);
  vec2 dir = sp > 0.5 ? vel / sp : vec2(1.0, 0.0);
  float rad = uSize * (0.55 + aSeed.y * 0.9) * mix(0.75 + 0.5 * depth, 1.15, rev) * (1.0 + 0.45 * warm);
  float len = min(sp * uStreak, 96.0);
  float halfLen = len * 0.5;
  vec2 center = pos - dir * halfLen;
  vec2 nrm = vec2(-dir.y, dir.x);
  vec2 local = vec2(corner.x * (halfLen + rad), corner.y * rad);
  vec2 world = center + dir * local.x + nrm * local.y;
  vec2 clip = world / uView * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  vLocal = local;
  vHalfLen = halfLen;
  vRad = rad;

  float m = fract(aSeed.z + uHue);
  vec3 base = mix(uPal[0], uPal[1], smoothstep(0.25, 0.75, m));
  base = mix(base, uPal[2], smoothstep(0.9, 1.0, m) * 0.75);

  float sq = (pos.x - uScan.x) / uScan.y;
  float scan = uScan.z > 0.0 ? exp(-sq * sq) * uScan.z * rev : 0.0;
  float cloud = clamp(bri, 0.0, 1.0);
  vec3 lit = mix(base, vec3(1.0), clamp(0.3 + 0.4 * bri, 0.0, 0.92));
  vec3 col = mix(base * (0.5 + 0.5 * depth) * (0.8 + 0.45 * cloud), lit, rev);
  col = mix(col, vec3(1.0), clamp(scan * 0.6, 0.0, 0.7));
  float a = mix(uFreeAlpha * (0.3 + 0.7 * depth) * (0.18 + 1.05 * cloud), uShapeAlpha * (0.45 + 0.55 * min(bri, 1.6)), rev);
  a *= 1.0 + scan;
  a *= clamp((rad * 2.0) / (rad * 2.0 + len * 0.55), 0.22, 1.0);

  // Keep the copy readable: particles thin out behind text. Dense shapes
  // and dark ink (which competes with dark type) thin out further.
  float occ = texture(uText, clamp(pos / uView, 0.0, 1.0)).r;
  float dimTo = uTextDim * (uLight > 0.5 ? 0.6 : 1.0) * mix(1.0, 0.5, rev);
  a *= mix(1.0, dimTo, occ);

  if (uLight > 0.5) {
    vec3 ink = mix(uInk[0], uInk[1], smoothstep(0.25, 0.75, m));
    col = mix(ink, ink * 0.55, rev);
    a *= 0.9;
    // Where the cursor passed, ink turns a lighter golden honey (on a light
    // page a glow cannot add light; a darker tint would read as a stain).
    col = mix(col, mix(uInk[0], uWarmCol, 0.4), clamp(warm * 0.75, 0.0, 0.75));
    a *= 1.0 + 0.6 * warm;
  } else {
    col = mix(col, uWarmCol, clamp(warm * 0.75, 0.0, 0.75));
    a *= 1.0 + 1.6 * warm;
  }
  vColor = col;
  vA = clamp(a, 0.0, 1.0) * uAlpha;
}
`;

export const DRAW_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vLocal;
in float vHalfLen;
in float vRad;
in vec3 vColor;
in float vA;
uniform float uSoft;     // 0 crisp dots .. 1 soft, bokeh-like motes
out vec4 o;
void main() {
  float dx = max(abs(vLocal.x) - vHalfLen, 0.0);
  float d = length(vec2(dx, vLocal.y)) / vRad;
  float alpha = mix(1.0 - smoothstep(0.3, 1.0, d), exp(-d * d * 3.2) * (1.0 - smoothstep(0.8, 1.0, d)), uSoft);
  float t = vHalfLen > 0.5 ? clamp((vLocal.x + vHalfLen) / (2.0 * vHalfLen), 0.0, 1.0) : 1.0;
  alpha *= mix(0.12, 1.0, t);
  alpha *= vA;
  if (alpha < 0.002) discard;
  o = vec4(vColor * alpha, alpha);
}
`;
