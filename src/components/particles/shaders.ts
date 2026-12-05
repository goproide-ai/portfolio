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
uniform int uMouseMode;            // 0 wake, 1 repel (scatter), 2 orbit rings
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
uniform vec4 uOrbit;               // orbit rings: share of particles that join, clearing, glow, -
uniform vec4 uPart;                // pointer parting: strength in scene A, B; radius (px) in scene A, B
uniform vec2 uPartAt;              // the pointer itself (uMouse is the eased copy the lens follows)
uniform vec4 uPartX;               // parting: push (px) in scene A, B; side push share in scene A, B
uniform vec2 uPartVel;             // the pointer's own velocity, lightly smoothed (px/s)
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
  vec2 part = useB ? uPart.yw : uPart.xz;
  vec2 partX = useB ? uPartX.yw : uPartX.xz;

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

  vec2 dm = p - uMouse;
  float rm = length(dm) + 0.001;
  float R = uMouseRadius;
  float fall = exp(-(rm * rm) / (R * R)) * uMouseOn;
  vec2 nd = dm / rm;
  vec2 tg = vec2(-nd.y, nd.x);

  // Orbit rings (mode 2): a small, fixed share of the particles settles on
  // three thin concentric rings around the cursor and circles it calmly,
  // inner rings a little faster; the rings travel with the cursor. Each
  // particle has its own lane, so the rings stay evenly thin.
  float orbit = 0.0;
  float onRing = 0.0;
  vec2 vOrbit = vec2(0.0);
  if (uMouseMode == 2) {
    float join = step(fract(aSeed.w * 7.31 + aSeed.y * 3.17), uOrbit.x);
    float lane = floor(fract(aSeed.y * 13.7 + aSeed.z * 5.1) * 3.0);
    float Rr = R * (0.42 + 0.29 * lane) + (fract(aSeed.z * 31.7) - 0.5) * 4.0;
    float omega = lane < 0.5 ? 1.25 : (lane < 1.5 ? 0.9 : 0.68);
    orbit = join * exp(-(rm * rm) / (R * R * 6.0)) * uMouseOn * (1.0 - w);
    vOrbit = tg * omega * Rr + nd * clamp((Rr - rm) * 3.2, -260.0, 260.0) + uMouseVel;
    float q = (rm - Rr) / 16.0;
    onRing = orbit * exp(-q * q);
  }

  // ---- forces
  vec4 fn = flowNoise(p * uFlow.x + aSeed.zw * 0.08, uTime * uFlow.y);
  vec2 acc = (fn.xy - fn.zw * 0.42 * uClump) * uFlow.z * depth * (1.0 - 0.85 * w) * (1.0 - 0.9 * min(orbit * 4.0, 1.0));
  acc += uDrift * depth * (1.0 - w);
  // Large-scale cloud density for free particles (stored in the brightness
  // slot while a particle is loose): bright banks and dark lanes.
  float cloud = mix(0.55, smoothstep(-0.45, 0.65, snoise(vec3(p * 0.0011, uTime * 0.025 + 7.0))), uClump);

  vec2 toT = target - p;
  float dist = length(toT);
  acc += toT * (18.0 + 78.0 * w) * w;
  acc += vec2(-toT.y, toT.x) * 0.8 * w * smoothstep(24.0, 320.0, dist);

  // Parting: a pointer passing through a shape opens a path. Its particles
  // give way in a soft vortex (a radial push with a swirl, fading out
  // smoothly at the radius) and spring back once it has gone. The push grows
  // with the spring that holds them, so the opening keeps its size however
  // firmly the lens has gathered the shape; its strength is its own (partX),
  // not the reach, so a wide reach on a big screen does not throw the letters
  // farther. The particles need a moment to give way, so a quick sweep must
  // not find the letters still standing where the pointer is: the parting
  // centres on the pointer itself (the eased uMouse trails a fast sweep by
  // tens of px), a little ahead of it along its motion, and a faster pointer
  // pushes harder (a resting one keeps the same opening). Both follow the
  // pointer's own velocity (uPartVel): the eased one lags a stop or a turn,
  // and the opening would run on ahead of a pointer that has already stopped.
  // No clean circle: each particle gives way a little more or less than its
  // neighbours (a sandy edge), the outline drifts in two slow lobes (angles
  // by multiple-angle formulas, no atan: undefined at the centre itself), and
  // behind a moving pointer the push eases so the path closes in its wake.
  // A click flash assembles the shape whole: the path stays shut while it
  // lasts.
  float calm = 0.0;
  if (has && part.x > 0.0) {
    vec2 pv = uPartVel;
    float msp = length(pv);
    // its centre runs 25 ms ahead of the pointer (at most half the radius)
    vec2 dq = p - uPartAt - pv * (0.025 * min(1.0, 0.5 * part.y / max(msp * 0.025, 1.0)));
    float rq = length(dq) + 0.001;
    vec2 nq = dq / rq;
    vec2 tq = vec2(-nq.y, nq.x);
    float u = max(1.0 - rq / max(part.y, 1.0), 0.0);
    calm = min(u * 2.5, 1.0) * uMouseOn * min(part.x, 1.0);
    float c3 = nq.x * (4.0 * nq.x * nq.x - 3.0);
    float s3 = nq.y * (3.0 - 4.0 * nq.y * nq.y);
    float c2 = nq.x * nq.x - nq.y * nq.y;
    float s2 = 2.0 * nq.x * nq.y;
    float a1 = uTime * 0.9;
    float a2 = 1.7 - uTime * 0.6;
    float lobe = 1.0 + 0.21 * (s3 * cos(a1) + c3 * sin(a1)) + 0.14 * (s2 * cos(a2) + c2 * sin(a2));
    float give = 0.8 + 0.4 * fract(aSeed.z * 9.7 + aSeed.w * 4.3);
    float behind = clamp(-dot(nq, pv) / max(msp, 1.0), 0.0, 1.0) * min(msp / 400.0, 1.0);
    float hold = 1.05 * (partX.x > 0.0 ? partX.x : part.y) * part.x * (18.0 + 78.0 * w) * w * uMouseOn * (1.0 - flash);
    float push = u * u * hold * (1.0 + 0.3 * min(msp / 1200.0, 1.0));
    // A quick pointer moves the particles in its path straight aside rather
    // than shoving them on ahead (a pile running before it, flung far when
    // it turns): a share of the push, growing with its speed, goes sideways,
    // only as far as a corridor of half the reach (80 to 96 px: about the
    // letters' own height, so it does not spill onto the line below) and only
    // from a little ahead of the pointer to well behind it.
    float side = clamp(partX.y, 0.0, 1.0) * min(msp / 600.0, 1.0);
    acc += (nq + tq * 0.5) * push * lobe * give * (1.0 - 0.7 * behind) * (1.0 - side);
    if (side > 0.0) {
      vec2 hv = pv / max(msp, 1.0);
      vec2 pr = vec2(-hv.y, hv.x);
      float along = dot(dq, hv);
      float across = dot(dq, pr);
      float ul = max(1.0 - abs(across) / clamp(0.5 * part.y, 80.0, 96.0), 0.0);
      float ga = along >= 0.0 ? max(1.0 - along / max(0.7 * part.y, 1.0), 0.0) : max(1.0 + along / max(1.2 * part.y, 1.0), 0.0);
      ga = ga * ga * (3.0 - 2.0 * ga);
      acc += pr * clamp(across * 0.25, -1.0, 1.0) * ul * ul * ga * hold * give * side;
    }
  }

  // Excited groups shimmer.
  acc += vec2(sin(uTime * 23.0 + aSeed.y * 80.0), cos(uTime * 19.0 + aSeed.x * 70.0)) * glow * 650.0;

  if (uMouseMode == 1) {
    acc += (nd * 5200.0 + tg * 2400.0) * fall * uMouseK;
    acc += uMouseVel * fall * 2.6 * (1.0 - 0.6 * w) * uMouseK;
  } else if (uMouseMode == 2) {
    // ring members match the orbit velocity (no overshoot, no spiralling
    // mess); the rest of the field eases out of the rings' way and only
    // feels a light wake
    acc += (vOrbit - v) * 7.0 * orbit * uMouseK;
    float clear = exp(-(rm * rm) / (R * R * 1.4)) * uMouseOn * (1.0 - w) * (1.0 - min(orbit * 4.0, 1.0));
    acc += nd * uOrbit.y * clear * uMouseK;
    acc += uMouseVel * fall * 1.2 * (1.0 - w) * (1.0 - min(orbit * 4.0, 1.0)) * uMouseK;
  } else {
    // (shape particles that a pointer parts answer to the parting alone:
    // dragged along as well, they would pile up ahead of a quick sweep)
    acc += uMouseVel * fall * 2.6 * (1.0 - 0.6 * w) * uMouseK * (has && part.x > 0.0 ? 1.0 - w : 1.0);
  }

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
  // Particles the pointer is moving aside draw short: a calm parting rather
  // than a burst of streaks. They streak again as they flow back.
  visVel *= 1.0 - 0.65 * calm;

  if (w < 0.03 && orbit < 0.05) {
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
  cloud = mix(cloud, uOrbit.z, clamp(onRing * 1.6, 0.0, 1.0));
  float shapeB = has ? T.a * (1.0 + 1.3 * glow) : 0.0;
  // Particles a pointer is parting dim and keep more of their tint (as the
  // first hero's did): the ones it crowds into a ring around a resting
  // pointer would otherwise add up to a hard, bright band.
  shapeB *= 1.0 - 0.5 * calm;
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
uniform float uTime;
uniform float uSparkle;  // 0 plain particles .. 1 twinkling glints and soft light orbs
uniform float uFreePop;  // share of the loose particles that is drawn
uniform float uFreeSize; // size of loose particles relative to shape particles
uniform vec4 uClicks[4]; // x, y, age (s), strength: a passing wave sets glints alight

out vec2 vLocal;
out float vHalfLen;
out float vRad;
out vec3 vColor;
out float vA;
out float vStar;         // 0 round mote .. 1 four-point star glint
out vec2 vRot;           // the glint's orientation (cos, sin)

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
    vStar = 0.0;
    vRot = vec2(1.0, 0.0);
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
  rad *= mix(uFreeSize, 1.0, rev);
  // loose particles riding an orbit ring (brightness above the cloud range)
  // are drawn a little larger and brighter, so the rings read as clean lines.
  // Only fully loose ones: a glowing shape that is partly revealed (a city
  // pulse, a hovered word) also runs above 1 and must not swell with it.
  float ringK = (1.0 - smoothstep(0.0, 0.05, rev)) * smoothstep(1.02, 1.4, bri);
  rad *= 1.0 + 0.45 * ringK;

  // Sparkle: part of the particles are star glints that twinkle each at its
  // own slow pace (brief, bright peaks), the others soft orbs of light that
  // breathe. The cursor's trail and a click wave set the glints alight.
  float star = 0.0;
  float twk = 1.0;
  if (uSparkle > 0.0) {
    float h1 = fract(aSeed.y * 17.3 + aSeed.z * 7.7);
    float h2 = fract(aSeed.z * 23.1 + aSeed.w * 5.3);
    star = step(h1, 0.55);
    float ph = h2 * 6.2831853;
    float s1 = sin(uTime * (0.45 + 0.9 * h1) + ph);
    float tw = 0.5 + 0.5 * s1;
    // a short peak once per cycle (sin^16: about a tenth of the time)
    float pk = max(s1, 0.0);
    pk *= pk;
    pk *= pk;
    pk *= pk;
    pk *= pk;
    float lit = warm;
    for (int k = 0; k < 4; k++) {
      vec4 c = uClicks[k];
      if (c.w <= 0.0) continue;
      float rc = length(pos - c.xy);
      float q = (rc - c.z * 420.0) / 70.0;
      // stage.ts drops a click once it is CLICK_LIFE (2.2 s) old: be dark by then
      float life = 1.0 - smoothstep(1.5, 2.15, c.z);
      lit = max(lit, exp(-q * q) * exp(-c.z * 0.8) * life);
    }
    float glint = max(pk, clamp(lit, 0.0, 1.0));
    // glints: a dim spark most of the time, a bright four-point star at the peak
    // orbs: larger, softer and slowly breathing
    twk = mix(0.55 + 0.45 * tw, 0.1 + 0.9 * glint, star);
    rad *= mix(1.0 + 2.4 * uSparkle, (0.6 + 0.75 * glint) * 3.4, star);
    // star glints take their orientation from vRot alone, not from their
    // motion (a scroll would otherwise swing all their rays at once)
    if (star > 0.5) dir = vec2(1.0, 0.0);
  }
  float len = min(sp * uStreak, 96.0) * (1.0 - star);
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
  // orbs of light keep their own tint, lifted towards white (shaded by depth
  // and density like ordinary motes, butter and coral turned a dusty brown)
  if (uSparkle > 0.0) col = mix(col, mix(base, vec3(1.0), 0.2), (1.0 - star) * (1.0 - rev) * uSparkle);
  float a = mix(uFreeAlpha * (0.3 + 0.7 * depth) * (0.18 + 1.05 * cloud), uShapeAlpha * (0.45 + 0.55 * min(bri, 1.6)), rev);
  a *= (1.0 + scan) * (1.0 + 0.6 * ringK);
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
  if (uSparkle > 0.0) {
    // glints run white-hot at the core on dark sections; orbs are fewer and
    // soft (on a light page an orb of light can only tint it: fainter still)
    float orbA = mix(1.0, uLight > 0.5 ? 0.16 : 0.5, uSparkle);
    float keepOrb = step(fract(aSeed.x * 13.1 + aSeed.y * 5.9), 0.45);
    a *= mix(orbA * mix(1.0, keepOrb, uSparkle), 2.6, star) * twk;
    if (uLight < 0.5) col = mix(col, vec3(1.0), 0.35 * star * twk);
  }
  // A sparser field of loose particles (snow) keeps the shapes whole: a
  // particle fades in as it joins a shape.
  if (uFreePop < 1.0) {
    float keep = step(fract(aSeed.w * 7.31 + aSeed.y * 3.17), uFreePop);
    a *= mix(keep, 1.0, smoothstep(0.05, 0.6, rev));
  }
  vColor = col;
  vA = clamp(a, 0.0, 1.0) * uAlpha;
  vStar = star;
  float ang = (fract(aSeed.x * 11.3 + aSeed.w * 2.9) - 0.5) * 0.9 + uTime * 0.08 * (fract(aSeed.z * 5.7) - 0.5);
  vRot = vec2(cos(ang), sin(ang));
}
`;

export const DRAW_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vLocal;
in float vHalfLen;
in float vRad;
in vec3 vColor;
in float vA;
in float vStar;
in vec2 vRot;
uniform float uSoft;     // 0 crisp dots .. 1 soft, bokeh-like motes
out vec4 o;
void main() {
  if (vStar > 0.5) {
    // A four-point glint: a small hot core, two thin tapering rays and a
    // faint halo. The quad spans the rays; the core is a third of it.
    vec2 q = vec2(vRot.x * vLocal.x + vRot.y * vLocal.y, -vRot.y * vLocal.x + vRot.x * vLocal.y) / vRad * 3.4;
    float r2 = dot(q, q);
    float core = exp(-r2 * 2.4);
    float rx = exp(-abs(q.y) * 9.0) * pow(max(0.0, 1.0 - abs(q.x) / 3.4), 2.0);
    float ry = exp(-abs(q.x) * 9.0) * pow(max(0.0, 1.0 - abs(q.y) / 3.4), 2.0);
    float a = clamp(core + 0.75 * max(rx, ry) + 0.18 * exp(-r2 * 0.45), 0.0, 1.0) * vA;
    if (a < 0.002) discard;
    vec3 c = mix(vColor, vec3(1.0), core * 0.5) * a;
    o = vec4(c, max(a, max(c.r, max(c.g, c.b))));
    return;
  }
  float dx = max(abs(vLocal.x) - vHalfLen, 0.0);
  float d = length(vec2(dx, vLocal.y)) / vRad;
  float alpha = mix(1.0 - smoothstep(0.3, 1.0, d), exp(-d * d * 3.2) * (1.0 - smoothstep(0.8, 1.0, d)), uSoft);
  float t = vHalfLen > 0.5 ? clamp((vLocal.x + vHalfLen) / (2.0 * vHalfLen), 0.0, 1.0) : 1.0;
  alpha *= mix(0.12, 1.0, t);
  alpha *= vA;
  if (alpha < 0.002) discard;
  // Bright tints run a little above 1: raise alpha with them so the
  // premultiplied output stays valid (rgb <= a); on black it looks the same.
  vec3 c = vColor * alpha;
  o = vec4(c, max(alpha, max(c.r, max(c.g, c.b))));
}
`;
