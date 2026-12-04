import * as THREE from 'three';

/**
 * Glyph atlas + the "code rain" GLSL shared by the ground and the towers.
 * The atlas is drawn once on a 2D canvas (8×8 cells, mirrored half-width
 * katakana, digits and a few symbols) and sampled per cell in the shader.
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

const RAIN_GLSL = /* glsl */ `
uniform sampler2D uGlyphs;
uniform float uTime;

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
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
  float trail = pow(1.0 - phase, 2.6);
  float head = step(phase, 0.5 / len);
  float swap = floor(uTime * (0.4 + 2.0 * hash21(cell + seed)) + hash21(cell * 1.7) * 10.0);
  float gi = floor(hash21(cell + swap * 0.173 + seed) * 64.0);
  vec2 guv = (vec2(mod(gi, 8.0), floor(gi / 8.0)) + f) / 8.0;
  float g = textureGrad(uGlyphs, guv, dx / 8.0, dy / 8.0).r;
  return vec2(g * trail, g * head);
}
`;

export interface SharedUniforms {
  uTime: THREE.IUniform<number>;
  uGlyphs: THREE.IUniform<THREE.Texture>;
  uPlayer: THREE.IUniform<THREE.Vector3>;
  uColA: THREE.IUniform<THREE.Color>;
  uColB: THREE.IUniform<THREE.Color>;
  uFogColor: THREE.IUniform<THREE.Color>;
  uFogNear: THREE.IUniform<number>;
  uFogFar: THREE.IUniform<number>;
}

export function createGroundMaterial(shared: SharedUniforms, roads: THREE.Texture, extent: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uRoads: { value: roads },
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
      ${RAIN_GLSL}
      uniform sampler2D uRoads;
      uniform float uExtent;
      uniform vec3 uPlayer;
      uniform vec3 uColA;
      uniform vec3 uColB;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      varying vec3 vWorld;

      void main() {
        vec2 p = vWorld.xz;
        vec3 col = vec3(0.003, 0.016, 0.013);

        vec2 ruv = p / (2.0 * uExtent) + 0.5;
        vec3 road = vec3(0.0);
        if (ruv.x > 0.0 && ruv.x < 1.0 && ruv.y > 0.0 && ruv.y < 1.0) {
          road = texture2D(uRoads, ruv).rgb;
        }
        float mask = clamp(max(road.r, max(road.g, road.b)) * 3.0, 0.0, 1.0);

        // Code flowing south across the floor.
        vec2 uv = vec2(p.x, -p.y) * 1.15;
        vec2 r = codeRain(uv, 3.0, 0.4);
        vec3 rain = uColA * r.x * 0.15 + uColB * r.y * 0.24;
        col += rain * (1.0 - mask * 0.85);

        // Blueprint grid.
        vec2 g = abs(fract(p / 6.0 - 0.5) - 0.5) * 6.0;
        float gd = min(g.x, g.y);
        float gw = max(fwidth(p.x), fwidth(p.y));
        float line = 1.0 - smoothstep(0.02 + gw * 0.5, 0.05 + gw * 1.5, gd);
        col += uColA * line * 0.05 * (1.0 - mask);

        // Traces, plazas and floor lettering.
        float shimmer = 0.88 + 0.12 * sin(uTime * 2.2 + (p.x + p.y) * 0.45);
        col += road * shimmer;

        // A soft pool of light around the player.
        float dpl = distance(p, uPlayer.xz);
        col += uColA * 0.05 * exp(-dpl * dpl * 0.03);

        float fog = smoothstep(uFogNear, uFogFar, distance(vWorld, cameraPosition));
        col = mix(col, uFogColor, fog);

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createTowerMaterial(shared: SharedUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec3 vLocal;
      varying vec3 vSize;
      varying float vSeed;
      void main() {
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vNormal = normal;
        vLocal = position;
        vSize = vec3(instanceMatrix[0][0], instanceMatrix[1][1], instanceMatrix[2][2]);
        vSeed = aSeed;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${RAIN_GLSL}
      uniform vec3 uPlayer;
      uniform vec3 uColA;
      uniform vec3 uColB;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec3 vLocal;
      varying vec3 vSize;
      varying float vSeed;

      void main() {
        // Dissolve whatever stands between the camera and the player.
        vec3 toFrag = vWorld - cameraPosition;
        float fragDist = length(toFrag);
        vec3 dir = toFrag / fragDist;
        vec3 toP = uPlayer + vec3(0.0, 1.0, 0.0) - cameraPosition;
        float tP = dot(toP, dir);
        float dP = length(toP - dir * tP);
        float occl = (1.0 - smoothstep(1.4, 3.6, dP)) * step(fragDist, tP - 0.4);
        float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        if (occl * 0.94 > dither) discard;

        vec3 col = vec3(0.004, 0.018, 0.015);
        if (vNormal.y > 0.5) {
          float ex = (0.5 - abs(vLocal.x)) * vSize.x;
          float ez = (0.5 - abs(vLocal.z)) * vSize.z;
          float e = min(ex, ez);
          float rim = 1.0 - smoothstep(0.05, 0.16, e);
          float inner = (1.0 - smoothstep(0.0, 0.05, abs(e - 0.55))) * 0.35;
          float lit = 0.5 + 0.5 * sin(uTime * (0.6 + vSeed) + vSeed * 40.0);
          col += uColA * (rim * 0.42 + inner * lit * 0.5);
          col += uColA * 0.018;
        } else {
          vec2 uv = abs(vNormal.x) > 0.5 ? vec2(vWorld.z, vWorld.y) : vec2(vWorld.x, vWorld.y);
          uv *= 1.7;
          vec2 r = codeRain(uv, vSeed * 17.0 + 1.0, 1.0);
          float lift = smoothstep(0.0, 1.6, vWorld.y);
          col += (uColA * r.x * 0.7 + uColB * r.y * 0.95) * (0.35 + 0.65 * lift);
          float top = smoothstep(vSize.y - 0.14, vSize.y - 0.03, vWorld.y);
          col += uColA * top * 0.3;
        }

        float fog = smoothstep(uFogNear, uFogFar, fragDist);
        col = mix(col, uFogColor, fog);

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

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

/** Vertical light: opaque at the base, fading out upwards. Used for pads and beacons. */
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
        float a = pow(1.0 - vUv.y, 2.2) * uStrength;
        gl_FragColor = vec4(uColor * a, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}
