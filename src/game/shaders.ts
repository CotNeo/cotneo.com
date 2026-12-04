import * as THREE from 'three';

/**
 * Every surface in /matrix has two looks:
 *
 *  - REAL: a rain-soaked city at night — asphalt, lit windows, street lamps.
 *  - CODE: what it is made of — green glyphs streaming over black.
 *
 * A circular front (uRealR, centred on uWaveCenter) separates the two: inside
 * the radius the world is real, outside it is code. Animating that radius is
 * the "jack in" moment and the code-view toggle.
 */

const GLYPHS = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜ0123456789Z:.=*+-<>¦';

export function createGlyphAtlas(): THREE.CanvasTexture {
  const size = 512;
  const cells = 8;
  const cell = size / cells;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${Math.round(cell * 0.62)}px ui-monospace, "JetBrains Mono", "Noto Sans Mono CJK JP", "MS Gothic", monospace`;
  const chars = Array.from(GLYPHS);
  for (let i = 0; i < cells * cells; i++) {
    const ch = chars[i % chars.length];
    const cx = (i % cells) * cell + cell / 2;
    const cy = Math.floor(i / cells) * cell + cell / 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(-1, 1); // mirrored, as code seen from the inside
    ctx.fillText(ch, 0, 2);
    ctx.restore();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  return texture;
}

const COMMON_GLSL = /* glsl */ `
uniform sampler2D uGlyphs;
uniform float uTime;
uniform float uRealR;
uniform float uFlash;
uniform vec3 uWaveCenter;
uniform vec3 uPlayer;
uniform vec3 uColA;
uniform vec3 uColB;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  return vnoise(p) * 0.6 + vnoise(p * 2.3 + 11.0) * 0.3 + vnoise(p * 5.1 + 27.0) * 0.1;
}

// 0 inside the real world, 1 where only the code is left.
float codeAmount(vec3 w) {
  return smoothstep(uRealR - 1.6, uRealR + 1.6, distance(w.xz, uWaveCenter.xz));
}

// Bright seam along the front between the two looks.
float waveEdge(vec3 w) {
  return exp(-abs(distance(w.xz, uWaveCenter.xz) - uRealR) * 0.85);
}

// uv is in glyph cells. Returns x: trail intensity, y: head-of-stream intensity.
vec2 codeRain(vec2 uv, float seed, float flow) {
  vec2 dx = dFdx(uv);
  vec2 dy = dFdy(uv);
  vec2 cell = floor(uv);
  vec2 f = fract(uv);
  float cr = hash21(vec2(cell.x * 1.37 + seed, seed * 3.1 + 0.5));
  float speed = 3.0 + cr * 9.0;
  float len = 10.0 + floor(hash21(vec2(cell.x, seed + 9.0)) * 18.0);
  float t = floor(uTime * speed * flow + cr * 200.0);
  float phase = mod(cell.y + t, len) / len;
  float trail = pow(clamp(1.0 - phase, 0.0, 1.0), 2.6);
  float head = step(phase, 0.5 / len);
  float swap = floor(uTime * (0.4 + 2.0 * hash21(cell + seed)) + hash21(cell * 1.7) * 10.0);
  float gi = floor(hash21(cell + swap * 0.173 + seed) * 64.0);
  vec2 guv = (vec2(mod(gi, 8.0), floor(gi / 8.0)) + f) / 8.0;
  float g = textureGrad(uGlyphs, guv, dx / 8.0, dy / 8.0).r;
  return vec2(g * trail, g * head);
}

// Night ambient, with the occasional lightning flash folded in.
vec3 ambientLight() {
  return vec3(0.105, 0.155, 0.125) * (1.0 + uFlash * 7.0);
}
`;

export interface SharedUniforms {
  uTime: THREE.IUniform<number>;
  uGlyphs: THREE.IUniform<THREE.Texture>;
  uPlayer: THREE.IUniform<THREE.Vector3>;
  uWaveCenter: THREE.IUniform<THREE.Vector3>;
  /** Radius of the real world around uWaveCenter; negative means "all code". */
  uRealR: THREE.IUniform<number>;
  uFlash: THREE.IUniform<number>;
  uColA: THREE.IUniform<THREE.Color>;
  uColB: THREE.IUniform<THREE.Color>;
  uFogColor: THREE.IUniform<THREE.Color>;
  uFogNear: THREE.IUniform<number>;
  uFogFar: THREE.IUniform<number>;
}

/* ------------------------------------------------------------------ */
/* Ground                                                              */
/* ------------------------------------------------------------------ */

export function createGroundMaterial(
  shared: SharedUniforms,
  textures: { city: THREE.Texture; light: THREE.Texture; gloss: THREE.Texture; traces: THREE.Texture },
  extent: number,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uCity: { value: textures.city },
      uLight: { value: textures.light },
      uGloss: { value: textures.gloss },
      uTraces: { value: textures.traces },
      uExtent: { value: extent },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${COMMON_GLSL}
      uniform sampler2D uCity;
      uniform sampler2D uLight;
      uniform sampler2D uGloss;
      uniform sampler2D uTraces;
      uniform float uExtent;
      varying vec3 vWorld;

      vec3 groundReal(vec2 p, vec2 ruv, float inside) {
        vec3 albedo = mix(vec3(0.05, 0.055, 0.052), texture2D(uCity, ruv).rgb, inside);
        vec3 light = texture2D(uLight, ruv).rgb * inside;

        float grain = 0.8 + 0.4 * vnoise(p * 7.0);
        float patches = fbm(p * 0.17);
        float puddle = smoothstep(0.5, 0.64, fbm(p * 0.13 + 13.7));

        vec3 lit = albedo * (ambientLight() + light * 1.15) * mix(0.78, 1.18, patches) * grain;

        // Rain rings on the wet ground.
        vec2 g = p * 3.4;
        vec2 id = floor(g);
        vec2 f = fract(g) - 0.5;
        float h = hash21(id);
        float t = fract(uTime * (0.8 + h) + h * 7.0);
        vec2 jitter = (vec2(hash21(id + 3.1), hash21(id + 7.7)) - 0.5) * 0.5;
        float ripple = (1.0 - t) * (1.0 - smoothstep(0.0, 0.05, abs(length(f - jitter) - t * 0.4)));

        // Wet asphalt mirrors whatever light is above it; puddles do it properly.
        vec3 mirror = light * 0.55 + vec3(0.008, 0.02, 0.014) * (1.0 + uFlash * 10.0);
        lit = mix(lit, lit * 0.35 + mirror, puddle * 0.75);
        lit += mirror * 0.1 * (1.0 - puddle);
        lit += (light * 0.45 + vec3(0.015, 0.035, 0.025)) * ripple * (0.15 + puddle * 0.85);

        // Streaks of reflected light, wobbling where the water is disturbed and
        // broken up where the asphalt is rough.
        vec2 wobble = vec2(vnoise(vec2(p.x * 2.6, p.y * 0.7 + uTime * 0.6)) - 0.5, 0.0) * 0.006;
        vec3 gloss = texture2D(uGloss, ruv + wobble).rgb * inside;
        float rough = 0.35 + 0.65 * vnoise(vec2(p.x * 5.0, p.y * 1.3));
        lit += gloss * rough * (0.16 + puddle * 0.7) * (1.0 + ripple);
        return lit;
      }

      vec3 groundCode(vec2 p, vec2 ruv, float inside) {
        vec3 col = vec3(0.002, 0.012, 0.006);
        vec3 road = texture2D(uTraces, ruv).rgb * inside;
        float mask = clamp(max(road.r, max(road.g, road.b)) * 3.0, 0.0, 1.0);
        vec2 uv = vec2(p.x, -p.y) * 1.15;
        vec2 r = codeRain(uv, 3.0, 0.4);
        col += (uColA * r.x * 0.2 + uColB * r.y * 0.3) * (1.0 - mask * 0.85);
        vec2 gr = abs(fract(p / 6.0 - 0.5) - 0.5) * 6.0;
        float gw = max(fwidth(p.x), fwidth(p.y));
        float line = 1.0 - smoothstep(0.02 + gw * 0.5, 0.05 + gw * 1.5, min(gr.x, gr.y));
        col += uColA * line * 0.06 * (1.0 - mask);
        col += road * (0.88 + 0.12 * sin(uTime * 2.2 + (p.x + p.y) * 0.45));
        return col;
      }

      void main() {
        vec2 p = vWorld.xz;
        vec2 ruv = p / (2.0 * uExtent) + 0.5;
        float inside = step(0.0, ruv.x) * step(ruv.x, 1.0) * step(0.0, ruv.y) * step(ruv.y, 1.0);
        ruv = clamp(ruv, 0.0, 1.0);

        float code = codeAmount(vWorld);
        vec3 col = vec3(0.0);
        if (code < 0.999) col += groundReal(p, ruv, inside) * (1.0 - code);
        if (code > 0.001) col += groundCode(p, ruv, inside) * code;
        col += uColB * waveEdge(vWorld) * 0.8;

        float fog = smoothstep(uFogNear, uFogFar, distance(vWorld, cameraPosition));
        col = mix(col, uFogColor, fog);

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/* ------------------------------------------------------------------ */
/* Buildings, rooftop clutter, lamp posts — one instanced box mesh     */
/* ------------------------------------------------------------------ */

/**
 * aKind: 0 building · 1 prop (painted metal) · 2 light (emissive, aTint is its colour)
 *        3 building beyond the edge of the map, which never resolves out of code.
 */
export function createCityMaterial(shared: SharedUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      attribute float aKind;
      attribute vec3 aTint;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec3 vLocal;
      varying vec3 vSize;
      varying vec3 vTint;
      varying float vSeed;
      varying float vKind;
      void main() {
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vNormal = normalize(mat3(instanceMatrix) * normal);
        vLocal = position;
        vSize = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
        vTint = aTint;
        vSeed = aSeed;
        vKind = aKind;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${COMMON_GLSL}
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec3 vLocal;
      varying vec3 vSize;
      varying vec3 vTint;
      varying float vSeed;
      varying float vKind;

      const vec3 MOON = vec3(-0.33, 0.52, 0.79);

      const vec2 CELL = vec2(1.9, 2.9);

      // A room behind the glass, traced as a box: walls, floor, ceiling with a light, something on the back wall.
      vec3 roomBehind(vec2 wf, vec3 view, vec3 tangent, float r, float depthUnits) {
        vec3 d = vec3(dot(view, tangent) / CELL.x, view.y / CELL.y, max(-dot(view, vNormal), 0.02) / depthUnits);
        vec3 p = vec3(wf, 0.0);
        float tx = d.x > 0.0 ? (1.0 - p.x) / max(d.x, 1e-4) : -p.x / min(d.x, -1e-4);
        float ty = d.y > 0.0 ? (1.0 - p.y) / max(d.y, 1e-4) : -p.y / min(d.y, -1e-4);
        float tz = 1.0 / d.z;
        float t = min(tx, min(ty, tz));
        vec3 h = p + d * t;
        vec3 col;
        if (t == tz) {
          col = vec3(0.56, 0.5, 0.42);
          float door = step(0.6, h.x) * step(h.x, 0.84) * step(h.y, 0.74);
          col = mix(col, vec3(0.15, 0.11, 0.08), door * step(0.5, r));
          float frame = step(0.16, h.x) * step(h.x, 0.44) * step(0.42, h.y) * step(h.y, 0.72);
          col = mix(col, vec3(0.2, 0.32, 0.36), frame * step(r, 0.62));
          float shelf = step(0.08, h.x) * step(h.x, 0.52) * step(h.y, 0.34);
          col = mix(col, vec3(0.12, 0.09, 0.07), shelf * step(0.3, r));
        } else if (t == ty) {
          if (d.y > 0.0) {
            col = vec3(0.7, 0.68, 0.62);
            col += vec3(2.2) * (1.0 - smoothstep(0.04, 0.2, distance(h.xz, vec2(0.5, 0.45))));
          } else {
            col = vec3(0.24, 0.18, 0.13) * (0.8 + 0.2 * step(0.5, fract(h.x * 4.0)));
          }
        } else {
          col = vec3(0.5, 0.46, 0.4);
        }
        return col * (1.0 - h.z * 0.5);
      }

      vec3 facadeReal(vec2 fuv) {
        vec3 view = normalize(vWorld - cameraPosition);
        vec3 tangent = abs(vNormal.x) > 0.5 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
        float span = abs(vNormal.x) > 0.5 ? vSize.z : vSize.x;
        float along = ((abs(vNormal.x) > 0.5 ? vLocal.z : vLocal.x) + 0.5) * span;

        // Bays are fitted to the wall, so no window is ever cut by a corner.
        float bays = max(1.0, floor((span - 0.5) / CELL.x));
        float bay = (along - (span - bays * CELL.x) * 0.5) / CELL.x;
        vec2 wuv = vec2(bay, (fuv.y - 0.25) / CELL.y);
        vec2 wc = floor(wuv);
        vec2 wf = fract(wuv);
        float inBays = step(0.0, bay) * step(bay, bays);
        float storey = wc.y;
        float top = floor((vSize.y - 0.7) / CELL.y);
        float ground = 1.0 - step(0.5, storey);
        float r = hash21(wc + vSeed * 37.0);

        // --- the wall itself ---------------------------------------------
        float brick = step(vTint.b * 1.22, vTint.r);
        vec2 buv = vec2(fuv.x / 0.42 + step(0.5, fract(fuv.y / 0.22)) * 0.5, fuv.y / 0.11);
        vec2 bf = fract(buv);
        float mortar = (1.0 - smoothstep(0.0, 0.07, min(bf.x, 1.0 - bf.x) * 0.42 * 2.0)) + (1.0 - smoothstep(0.0, 0.12, min(bf.y, 1.0 - bf.y)));
        float bricks = 0.82 + 0.3 * hash21(floor(buv) + vSeed) - clamp(mortar, 0.0, 1.0) * 0.28;
        float n1 = vnoise(fuv * vec2(2.6, 1.1) + vSeed * 10.0);
        float streak = vnoise(vec2(fuv.x * 2.2 + vSeed * 5.0, fuv.y * 0.16));
        float panels = 1.0 - 0.22 * (1.0 - smoothstep(0.0, 0.03, abs(wf.y - 0.02))) * step(0.0, storey);
        vec3 wall = vTint * mix(panels * (0.78 + 0.3 * n1), bricks, brick) * (0.76 + 0.34 * streak);
        // Cornice under the parapet, and the dirty band where the wall meets the pavement.
        wall *= 1.0 - 0.3 * smoothstep(vSize.y - 0.95, vSize.y - 0.7, fuv.y) * (1.0 - smoothstep(vSize.y - 0.7, vSize.y - 0.62, fuv.y));
        wall *= 0.62 + 0.38 * smoothstep(0.0, 0.5, fuv.y);

        float diffuse = 0.4 + 0.6 * max(dot(vNormal, MOON), 0.0);
        float street = exp(-fuv.y * 0.3);
        vec3 col = wall * (ambientLight() * diffuse * 1.5 + vec3(0.13, 0.2, 0.155) * street);

        // --- openings ------------------------------------------------------
        vec2 lo = mix(vec2(0.2, 0.3), vec2(0.07, 0.08), ground);
        vec2 hi = mix(vec2(0.8, 0.8), vec2(0.93, 0.74), ground);
        vec2 edge = min(wf - lo, hi - wf);
        float inWin = step(0.0, min(edge.x, edge.y)) * inBays * step(0.0, storey) * step(storey, top - 0.5);
        // Sill under each upper window.
        float sill = step(lo.x - 0.04, wf.x) * step(wf.x, hi.x + 0.04) * step(lo.y - 0.045, wf.y) * step(wf.y, lo.y) * (1.0 - ground) * inBays * step(0.0, storey) * step(storey, top - 0.5);
        col = mix(col, col * 1.7 + 0.004, sill);

        if (inWin > 0.5) {
          float lit = step(mix(0.74, 0.5, ground), r);
          float kind = fract(r * 17.0);
          vec3 lamp = kind < 0.56 ? vec3(1.0, 0.74, 0.4) : (kind < 0.84 ? vec3(0.52, 1.0, 0.68) : vec3(0.42, 0.62, 1.0));
          float flick = kind < 0.84 ? 1.0 : 0.55 + 0.45 * step(0.5, fract(uTime * (1.3 + r * 3.0) + r * 9.0));
          vec2 roomUv = (wf - lo) / (hi - lo);
          vec3 room = roomBehind(roomUv, view, tangent, r, mix(2.6, 4.0, ground));
          // Net curtains in some windows, blinds part-way down in others.
          float curtain = step(hash21(wc + vSeed * 11.0 + 3.0), 0.3) * (1.0 - ground);
          room = mix(room, vec3(0.62, 0.56, 0.46) * (0.75 + 0.25 * sin(roomUv.x * 38.0)), curtain * 0.85);
          float blind = step(1.0 - hash21(wc + 9.0) * 0.5, roomUv.y) * step(0.5, hash21(wc + 21.0)) * (1.0 - ground);
          room = mix(room, vec3(0.5, 0.48, 0.42) * (0.7 + 0.3 * step(0.5, fract(roomUv.y * 22.0))), blind);

          float fres = pow(1.0 - max(dot(-view, vNormal), 0.0), 3.0);
          vec3 glass = vec3(0.008, 0.016, 0.014) + vec3(0.03, 0.06, 0.05) * (fres + 0.15) * (1.0 + uFlash * 8.0);
          vec3 win = glass + room * lamp * lit * flick * 0.9 + room * 0.012 * (1.0 - lit);
          // Frame and glazing bars.
          float frame = 1.0 - smoothstep(0.0, 0.035, min(edge.x * CELL.x, edge.y * CELL.y));
          float bars = (1.0 - smoothstep(0.0, 0.02, abs(roomUv.x - 0.5) * (hi.x - lo.x) * CELL.x)) * (1.0 - ground);
          bars = max(bars, (1.0 - smoothstep(0.0, 0.02, abs(roomUv.y - 0.58) * (hi.y - lo.y) * CELL.y)) * (1.0 - ground));
          win = mix(win, vec3(0.012, 0.014, 0.013), max(frame, bars));
          col = win;
        }

        // Signboard over each shop: lit lettering on a dark fascia.
        float fascia = step(0.78, wf.y) * step(wf.y, 0.93) * step(0.06, wf.x) * step(wf.x, 0.94) * ground * inBays;
        if (fascia > 0.5) {
          float open = step(0.42, hash21(wc + vSeed * 5.0 + 40.0));
          float hue = hash21(wc + vSeed * 3.0 + 70.0);
          vec3 neon = hue < 0.4 ? vec3(0.35, 1.0, 0.55) : (hue < 0.7 ? vec3(1.0, 0.72, 0.32) : (hue < 0.87 ? vec3(0.4, 0.8, 1.0) : vec3(1.0, 0.35, 0.5)));
          vec2 g = vec2((wf.x - 0.06) / 0.88 * 9.0, (wf.y - 0.78) / 0.15);
          float glyph = step(0.25, g.y) * step(g.y, 0.75) * step(0.2, fract(g.x)) * step(fract(g.x), 0.85) * step(0.3, hash21(floor(g.xx) + wc + vSeed));
          glyph *= step(1.0, g.x) * step(g.x, 8.0);
          col = vec3(0.012, 0.016, 0.014) + neon * glyph * open * 1.5;
        }
        return col;
      }

      vec3 roofReal() {
        vec2 size = vSize.xz;
        vec2 local = vLocal.xz * size;
        vec2 fromEdge = size * 0.5 - abs(local);
        float e = min(fromEdge.x, fromEdge.y);
        float parapet = 1.0 - smoothstep(0.22, 0.27, e);
        // The parapet shades the strip of roof just inside it.
        float shade = 0.55 + 0.45 * smoothstep(0.27, 0.95, e);
        vec2 q = vWorld.xz;
        // Gravel over roofing felt, stained where water sits, lapped in strips.
        float gravel = 0.72 + 0.56 * vnoise(q * 11.0) * vnoise(q * 27.0 + 3.0);
        float stains = 0.68 + 0.5 * fbm(q * 0.6 + vSeed * 9.0);
        vec3 col = vTint * 0.44 * gravel * stains;
        float lap = abs(fract(q.x / 1.1 + vSeed) - 0.5);
        col *= 0.84 + 0.16 * smoothstep(0.0, 0.03, lap);
        col = mix(col * shade, vTint * (0.8 + 0.2 * vnoise(q * 6.0)), parapet);
        float pud = smoothstep(0.58, 0.7, vnoise(q * 0.8 + vSeed * 5.0)) * (1.0 - parapet);
        col = mix(col, vec3(0.08, 0.13, 0.11), pud * 0.6);
        vec3 lit = col * ambientLight() * 1.35;
        lit += vec3(0.02, 0.04, 0.03) * pud * (1.0 + uFlash * 12.0);

        // A skylight on the bigger roofs: wired glass in a raised frame, lit from the stairwell below on some.
        if (min(size.x, size.y) > 4.4) {
          vec2 centre = (vec2(hash21(vec2(vSeed, 1.0)), hash21(vec2(vSeed, 2.0))) - 0.5) * size * 0.3;
          vec2 sk = abs(local - centre);
          float box = step(sk.x, 0.85) * step(sk.y, 0.55);
          float glass = step(sk.x, 0.76) * step(sk.y, 0.46);
          float wires = step(0.08, abs(fract(local.x * 2.2) - 0.5)) * step(0.06, abs(fract(local.y * 2.2) - 0.5));
          float on = step(0.5, hash21(vec2(vSeed, 5.0)));
          vec3 pane = mix(vec3(0.012, 0.022, 0.02), vec3(0.95, 0.74, 0.42) * 0.7, on) * (0.6 + 0.4 * wires);
          lit = mix(lit, vTint * 0.08, box);
          lit = mix(lit, pane, glass);
        }
        return lit;
      }

      vec3 buildingCode() {
        vec3 col = vec3(0.002, 0.012, 0.006);
        if (vNormal.y > 0.5) {
          float ex = (0.5 - abs(vLocal.x)) * vSize.x;
          float ez = (0.5 - abs(vLocal.z)) * vSize.z;
          float e = min(ex, ez);
          float rim = 1.0 - smoothstep(0.05, 0.16, e);
          float inner = (1.0 - smoothstep(0.0, 0.05, abs(e - 0.55))) * 0.3;
          float lit = 0.5 + 0.5 * sin(uTime * (0.6 + vSeed) + vSeed * 40.0);
          col += uColA * (rim * 0.42 + inner * lit * 0.5 + 0.018);
        } else {
          vec2 uv = abs(vNormal.x) > 0.5 ? vec2(vWorld.z, vWorld.y) : vec2(vWorld.x, vWorld.y);
          vec2 r = codeRain(uv * 1.7, vSeed * 17.0 + 1.0, 1.0);
          float lift = smoothstep(0.0, 1.6, vWorld.y);
          col += (uColA * r.x * 0.7 + uColB * r.y * 0.95) * (0.35 + 0.65 * lift);
          col += uColA * smoothstep(vSize.y - 0.14, vSize.y - 0.03, vWorld.y) * 0.3;
        }
        return col;
      }

      void main() {
        // Dissolve whatever stands between the camera and the player.
        vec3 toFrag = vWorld - cameraPosition;
        float fragDist = length(toFrag);
        vec3 dir = toFrag / fragDist;
        vec3 toP = uPlayer + vec3(0.0, 0.9, 0.0) - cameraPosition;
        float tP = dot(toP, dir);
        float dP = length(toP - dir * tP);
        float occl = (1.0 - smoothstep(1.2, 3.1, dP)) * step(fragDist, tP - 0.4);
        float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        if (occl * 0.95 > dither) discard;

        float code = vKind > 2.5 ? 1.0 : codeAmount(vWorld);
        vec3 col = vec3(0.0);

        if (vKind < 0.5 || vKind > 2.5) {
          if (code < 0.999) {
            vec2 fuv = abs(vNormal.x) > 0.5 ? vec2(vWorld.z, vWorld.y) : vec2(vWorld.x, vWorld.y);
            col += (vNormal.y > 0.5 ? roofReal() : facadeReal(fuv)) * (1.0 - code);
          }
          if (code > 0.001) col += buildingCode() * code;
        } else if (vKind < 1.5) {
          float diffuse = 0.35 + 0.65 * max(dot(vNormal, MOON), 0.0);
          // Shipping containers get their corrugation; smaller props stay plain.
          float big = step(4.0, vSize.x) * step(2.0, vSize.y);
          float ribs = mix(1.0, 0.72 + 0.28 * step(0.5, fract((vLocal.x + vLocal.z) * vSize.x * 2.2)), big * (1.0 - step(0.5, vNormal.y)));
          vec3 real = vTint * ribs * (ambientLight() * diffuse * 1.6 + vec3(0.045, 0.07, 0.055) * exp(-vWorld.y * 0.25));
          // Wet paint and metal catch the sky: a soft sheen on anything facing up, a glint towards the moon.
          vec3 view = normalize(cameraPosition - vWorld);
          float glint = pow(max(dot(reflect(-MOON, vNormal), view), 0.0), 18.0);
          real += vec3(0.06, 0.1, 0.08) * (max(vNormal.y, 0.0) * 0.55 + glint * 1.4) * (1.0 + uFlash * 6.0);
          col = mix(real, uColA * 0.16, code);
        } else {
          float blink = vSeed > 0.5 ? step(0.55, fract(uTime * 0.6 + vSeed * 7.0)) : 1.0;
          col = mix(vTint * 2.2 * blink, uColB * 0.7, code);
        }

        col += uColB * waveEdge(vWorld) * 0.8 * step(vKind, 2.5);
        float fog = smoothstep(uFogNear, uFogFar, fragDist);
        col = mix(col, uFogColor, fog);

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/* ------------------------------------------------------------------ */
/* Weather and light                                                   */
/* ------------------------------------------------------------------ */

/** Falling rain: line segments that wrap around the player, so the storm follows them. */
export function createRainMaterial(shared: SharedUniforms, box: number, height: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: shared.uTime,
      uPlayer: shared.uPlayer,
      uRealR: shared.uRealR,
      uWaveCenter: shared.uWaveCenter,
      uFlash: shared.uFlash,
      uBox: { value: box },
      uHeight: { value: height },
    },
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      attribute vec3 aBase;
      attribute float aSpeed;
      attribute float aEnd;
      uniform float uTime;
      uniform float uBox;
      uniform float uHeight;
      uniform float uRealR;
      uniform vec3 uPlayer;
      uniform vec3 uWaveCenter;
      varying float vAlpha;
      void main() {
        vec3 p = aBase;
        p.xz = uPlayer.xz + mod(aBase.xz - uPlayer.xz + uBox * 0.5, uBox) - uBox * 0.5;
        p.y = mod(aBase.y - uTime * aSpeed, uHeight);
        // The second vertex of each streak trails behind, slanted by the wind.
        p += vec3(0.09, 1.0, 0.03) * aEnd * (0.55 + aSpeed * 0.016);
        float real = 1.0 - smoothstep(uRealR - 1.6, uRealR + 1.6, distance(p.xz, uWaveCenter.xz));
        vAlpha = real * (0.1 + 0.2 * aEnd) * smoothstep(0.0, 1.5, p.y);
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uFlash;
      varying float vAlpha;
      void main() {
        gl_FragColor = vec4(vec3(0.62, 0.86, 0.72) * (1.0 + uFlash * 3.0), vAlpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/** Cone of light under every street lamp; rain and mist make it visible. */
export function createLampConeMaterial(shared: SharedUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: shared.uTime,
      uRealR: shared.uRealR,
      uWaveCenter: shared.uWaveCenter,
      uColor: { value: new THREE.Color('#c9ffd9') },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorld;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uRealR;
      uniform vec3 uWaveCenter;
      uniform vec3 uColor;
      varying vec2 vUv;
      varying vec3 vWorld;
      void main() {
        float real = 1.0 - smoothstep(uRealR - 1.6, uRealR + 1.6, distance(vWorld.xz, uWaveCenter.xz));
        float a = (0.012 + 0.085 * pow(clamp(vUv.y, 0.0, 1.0), 2.4)) * real;
        // rain catching the light
        a *= 0.8 + 0.2 * sin(vUv.x * 90.0 + vUv.y * 30.0 - uTime * 14.0);
        gl_FragColor = vec4(uColor * a, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/* ------------------------------------------------------------------ */
/* Holograms                                                           */
/* ------------------------------------------------------------------ */

/** Hologram plane: a photo or canvas tinted, scan-lined and softly flickering. */
export function createHoloMaterial(shared: SharedUniforms, map: THREE.Texture, color: THREE.Color): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: shared.uTime,
      uMap: { value: map },
      uColor: { value: color },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uTime;
      uniform vec3 uColor;
      varying vec2 vUv;
      void main() {
        vec2 uv = vUv;
        float jitter = step(0.985, fract(sin(floor(uTime * 9.0) * 12.9898) * 43758.5453));
        uv.x += jitter * 0.02 * sin(uv.y * 60.0);
        vec3 tex = texture2D(uMap, uv).rgb;
        float lum = dot(tex, vec3(0.299, 0.587, 0.114));
        float scan = 0.78 + 0.22 * sin(uv.y * 240.0 - uTime * 5.0);
        float sweep = smoothstep(0.0, 0.05, abs(fract(uv.y - uTime * 0.18) - 0.5) - 0.44);
        vec3 col = mix(uColor * 0.9, vec3(1.0), lum * 0.55) * (0.12 + lum * 1.05) * scan;
        col += uColor * sweep * 0.35;
        vec2 e = min(uv, 1.0 - uv);
        float edge = smoothstep(0.0, 0.06, min(e.x, e.y));
        float alpha = (0.5 + lum * 0.5) * edge * (0.9 + 0.1 * sin(uTime * 13.0));
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/** Vertical light: opaque at the base, fading out upwards. Used for pads and projectors. */
export function createBeamMaterial(color: THREE.Color, strength = 0.5): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: color },
      uStrength: { value: strength },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uStrength;
      varying vec2 vUv;
      void main() {
        float a = pow(clamp(1.0 - vUv.y, 0.0, 1.0), 2.2) * uStrength;
        gl_FragColor = vec4(uColor * a, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/* ------------------------------------------------------------------ */
/* Post-processing                                                     */
/* ------------------------------------------------------------------ */

/**
 * Runs straight after the scene render. A single NaN or infinite pixel in the
 * float render target is smeared by the bloom blur into screen-sized black
 * blocks, so anything that is not a finite colour is replaced before bloom
 * ever sees it.
 */
export const SanitizeShader = {
  name: 'MatrixSanitize',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      if (any(isnan(c)) || any(isinf(c))) c = vec3(0.0);
      gl_FragColor = vec4(clamp(c, 0.0, 24.0), 1.0);
    }
  `,
};


/**
 * Last pass before output: the green cast, a little desaturation, a vignette,
 * fine film grain and a trace of chromatic fringing towards the corners.
 */
export const GradeShader = {
  name: 'MatrixGrade',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uGlitch: { value: 0 },
    uFocus: { value: 0 },
    uHurt: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uGlitch;
    uniform float uFocus;
    uniform float uHurt;
    varying vec2 vUv;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(12.9898, 78.233)) + uTime * 3.7) * 43758.5453);
    }

    void main() {
      vec2 uv = vUv;
      vec2 c = uv - 0.5;
      float d = dot(c, c);

      // Horizontal tearing while the world is being rewritten.
      float band = step(0.93, fract(sin(floor(uv.y * 46.0) * 91.7 + floor(uTime * 24.0) * 13.1) * 43758.5453));
      uv.x += band * uGlitch * 0.035;

      // Focus pulls the edges of the frame outwards, as if time were stretching.
      uv -= c * d * uFocus * 0.12;
      vec2 fringe = c * (0.002 + uGlitch * 0.012 + uFocus * 0.01) * (0.4 + d * 2.4);
      vec3 col = vec3(
        texture2D(tDiffuse, uv + fringe).r,
        texture2D(tDiffuse, uv).g,
        texture2D(tDiffuse, uv - fringe).b
      );

      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(col, vec3(lum), 0.22);
      col *= vec3(0.8, 1.06, 0.84);
      col += vec3(0.0, 0.006, 0.003) * (1.0 - smoothstep(0.0, 0.25, lum));
      col = max(col, 0.0);
      col = pow(col, vec3(1.06));

      col *= 1.0 - d * (0.95 + uFocus * 1.1);
      col = mix(col, col * vec3(0.72, 1.12, 0.8) * 1.12, uFocus * 0.7);
      // Taking damage: red closes in from the corners.
      col = mix(col, vec3(0.4, 0.02, 0.02) + col * vec3(1.0, 0.4, 0.4), clamp(uHurt * d * d * 3.0, 0.0, 0.5));
      col += (hash(gl_FragCoord.xy) - 0.5) * 0.016;

      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }
  `,
};
