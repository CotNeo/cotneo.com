import * as THREE from 'three';
import {
  ALL_ROADS,
  BASE_COLOR,
  LANDMARK_RADIUS,
  MAP_EXTENT,
  NODES,
  PAD_RADIUS,
  PLAZA_RADIUS,
  RING,
  SHARD_POSITIONS,
  SPAWN,
  SPAWN_RADIUS,
  SPOKES,
  WORLD_LIMIT,
  distanceToRoads,
  mulberry32,
  padPosition,
  pointAlong,
  polylineLength,
  type NodeDef,
  type NodeId,
  type Pt,
} from './config';
import { createBeamMaterial, createGroundMaterial, createHoloMaterial, createTowerMaterial, type SharedUniforms } from './shaders';

export interface Box2 {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface Landmark {
  node: NodeDef;
  group: THREE.Group;
  update: (time: number, dt: number) => void;
  /** Pulsing pieces that calm down once the node has been visited. */
  setVisited: (visited: boolean) => void;
}

const ROAD_WIDTH = 3;
const DARK = 0x04110e;

function rgba(hex: string, alpha: number): string {
  const c = new THREE.Color(hex);
  return `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, ${alpha})`;
}

/* ------------------------------------------------------------------ */
/* Floor texture: traces, plazas, lettering                            */
/* ------------------------------------------------------------------ */

export function createRoadTexture(fontFamily: string): THREE.CanvasTexture {
  const size = 2048;
  const s = size / (MAP_EXTENT * 2);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);

  const px = (v: number) => (v + MAP_EXTENT) * s;
  const trace = (points: Pt[]) => {
    ctx.beginPath();
    points.forEach(([x, z], i) => (i === 0 ? ctx.moveTo(px(x), px(z)) : ctx.lineTo(px(x), px(z))));
  };

  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const drawRoad = (points: Pt[], color: string) => {
    trace(points);
    ctx.setLineDash([]);
    ctx.lineWidth = (ROAD_WIDTH + 2.2) * s;
    ctx.strokeStyle = rgba(color, 0.05);
    ctx.stroke();
    ctx.lineWidth = ROAD_WIDTH * s;
    ctx.strokeStyle = rgba(color, 0.62);
    ctx.stroke();
    ctx.lineWidth = ROAD_WIDTH * s - 4;
    ctx.strokeStyle = '#020907';
    ctx.stroke();
    ctx.strokeStyle = rgba(color, 0.07);
    ctx.stroke();
    ctx.setLineDash([0.9 * s, 1.5 * s]);
    ctx.lineCap = 'butt';
    ctx.lineWidth = 0.14 * s;
    ctx.strokeStyle = rgba(color, 0.42);
    ctx.stroke();
    ctx.lineCap = 'round';
    ctx.setLineDash([]);
  };

  for (const seg of RING) drawRoad(seg, BASE_COLOR);
  for (const node of NODES) drawRoad(SPOKES[node.id], node.color);

  const drawPlaza = (x: number, z: number, radius: number, color: string) => {
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(px(x), px(z), (radius + 0.9) * s, 0, Math.PI * 2);
    ctx.fillStyle = rgba(color, 0.05);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(px(x), px(z), radius * s, 0, Math.PI * 2);
    ctx.fillStyle = '#020907';
    ctx.fill();
    ctx.fillStyle = rgba(color, 0.06);
    ctx.fill();
    ctx.lineWidth = 0.2 * s;
    ctx.strokeStyle = rgba(color, 0.8);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(px(x), px(z), (radius - 1.1) * s, 0, Math.PI * 2);
    ctx.setLineDash([0.5 * s, 0.9 * s]);
    ctx.lineWidth = 0.1 * s;
    ctx.strokeStyle = rgba(color, 0.45);
    ctx.stroke();
    ctx.setLineDash([]);
    // Tick marks around the rim, like a dial.
    ctx.lineWidth = 0.1 * s;
    ctx.strokeStyle = rgba(color, 0.5);
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const r0 = radius - (i % 6 === 0 ? 0.9 : 0.5);
      ctx.beginPath();
      ctx.moveTo(px(x + Math.cos(a) * r0), px(z + Math.sin(a) * r0));
      ctx.lineTo(px(x + Math.cos(a) * (radius - 0.15)), px(z + Math.sin(a) * (radius - 0.15)));
      ctx.stroke();
    }
  };

  for (const node of NODES) drawPlaza(node.x, node.z, PLAZA_RADIUS, node.color);
  drawPlaza(SPAWN.x, SPAWN.z, SPAWN_RADIUS, BASE_COLOR);

  // Lettering on the floor. Canvas y is world z, so text reads upright from the camera.
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const node of NODES) {
    ctx.font = `700 ${Math.round(1.5 * s)}px ${fontFamily}`;
    ctx.fillStyle = rgba(node.color, 0.5);
    ctx.fillText(`${node.index} / ${node.label.toUpperCase()}`, px(node.x), px(node.z + PLAZA_RADIUS + 2.1));
  }
  ctx.font = `700 ${Math.round(1.15 * s)}px ${fontFamily}`;
  ctx.fillStyle = rgba(BASE_COLOR, 0.6);
  ctx.fillText('CV://MATRIX', px(SPAWN.x), px(SPAWN.z - 3.6));
  ctx.font = `500 ${Math.round(0.62 * s)}px ${fontFamily}`;
  ctx.fillStyle = rgba(BASE_COLOR, 0.42);
  ctx.fillText('ROOT · FURKAN AKAR', px(SPAWN.x), px(SPAWN.z + 3.7));

  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  return texture;
}

export function createGround(shared: SharedUniforms, roads: THREE.Texture): THREE.Mesh {
  const geometry = new THREE.PlaneGeometry(520, 520);
  geometry.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, createGroundMaterial(shared, roads, MAP_EXTENT));
  mesh.frustumCulled = false;
  return mesh;
}

/* ------------------------------------------------------------------ */
/* Code towers                                                         */
/* ------------------------------------------------------------------ */

export function createTowers(shared: SharedUniforms): { mesh: THREE.InstancedMesh; colliders: Box2[] } {
  const rng = mulberry32(20261204);
  const step = 5;
  const reach = 84;
  const items: { x: number; z: number; w: number; h: number; d: number; seed: number }[] = [];
  const colliders: Box2[] = [];

  for (let gx = -reach; gx <= reach; gx += step) {
    for (let gz = -reach; gz <= reach; gz += step) {
      const x = gx + (rng() - 0.5) * 1.6;
      const z = gz + (rng() - 0.5) * 1.6;
      const roll = rng();
      const hr = rng();
      const w = 2.2 + rng() * 1.7;
      const d = 2.2 + rng() * 1.7;
      const seed = rng();

      const outside = Math.abs(x) > WORLD_LIMIT + 2.5 || Math.abs(z) > WORLD_LIMIT + 2.5;
      if (outside) {
        // The rim of the map: a dense wall of tall code.
        items.push({ x, z, w: 4.3, h: 7 + hr * 12, d: 4.3, seed });
        continue;
      }

      const dRoad = distanceToRoads(x, z);
      if (dRoad < ROAD_WIDTH / 2 + 3.3) continue;
      if (Math.hypot(x - SPAWN.x, z - SPAWN.z) < SPAWN_RADIUS + 4) continue;
      if (NODES.some((n) => Math.hypot(x - n.x, z - n.z) < PLAZA_RADIUS + 4.2)) continue;
      if (SHARD_POSITIONS.some(([sx, sz]) => Math.hypot(x - sx, z - sz) < 4.2)) continue;
      if (roll > 0.64) continue;

      const h = Math.min(1.2 + hr * hr * 8, 1.4 + (dRoad - 4) * 0.85);
      items.push({ x, z, w, h, d, seed });
      colliders.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 });
    }
  }

  const geometry = new THREE.BoxGeometry(1, 1, 1);
  geometry.translate(0, 0.5, 0);
  const seeds = new Float32Array(items.length);
  const mesh = new THREE.InstancedMesh(geometry, createTowerMaterial(shared), items.length);
  const m = new THREE.Matrix4();
  items.forEach((it, i) => {
    m.makeScale(it.w, it.h, it.d);
    m.setPosition(it.x, 0, it.z);
    mesh.setMatrixAt(i, m);
    seeds[i] = it.seed;
  });
  geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  return { mesh, colliders };
}

/* ------------------------------------------------------------------ */
/* Small builders                                                      */
/* ------------------------------------------------------------------ */

function solid(color: number | THREE.Color = DARK): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color });
}

function glow(color: THREE.Color, opacity = 1): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity });
}

/** A dark solid with bright edges — the basic building block of every landmark. */
function edged(geometry: THREE.BufferGeometry, color: THREE.Color, fill: number | THREE.Color = DARK): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, solid(fill));
  const lines = new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 20), new THREE.LineBasicMaterial({ color }));
  mesh.add(lines);
  return mesh;
}

function wire(geometry: THREE.BufferGeometry, color: THREE.Color, opacity = 1): THREE.LineSegments {
  return new THREE.LineSegments(
    new THREE.EdgesGeometry(geometry, 1),
    new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity }),
  );
}

function ring(inner: number, outer: number, color: THREE.Color, opacity = 1): THREE.Mesh {
  const geometry = new THREE.RingGeometry(inner, outer, 64);
  geometry.rotateX(-Math.PI / 2);
  return new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    }),
  );
}

export function createLabel(text: string, color: string, fontFamily: string, width = 10): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;
  ctx.font = `700 76px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const spaced = text.split('').join(' ');
  const tw = Math.min(980, ctx.measureText(spaced).width + 70);
  ctx.fillStyle = 'rgba(2, 10, 8, 0.72)';
  ctx.fillRect((1024 - tw) / 2, 22, tw, 116);
  ctx.strokeStyle = rgba(color, 0.9);
  ctx.lineWidth = 3;
  ctx.strokeRect((1024 - tw) / 2, 22, tw, 116);
  ctx.fillStyle = rgba(color, 1);
  ctx.fillRect((1024 - tw) / 2, 22, 10, 116);
  ctx.fillStyle = '#f2fffb';
  ctx.fillText(spaced, 512, 84, 960);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false, fog: false }),
  );
  sprite.scale.set(width, (width * 160) / 1024, 1);
  sprite.renderOrder = 20;
  return sprite;
}

/* ------------------------------------------------------------------ */
/* Landmarks                                                           */
/* ------------------------------------------------------------------ */

type Animate = (time: number, dt: number) => void;

/** How high each node's name floats — just above the top of its landmark. */
const LABEL_HEIGHT: Record<NodeId, number> = {
  about: 9.4,
  experience: 10.6,
  projects: 8.2,
  skills: 7.8,
  github: 7.4,
  contact: 13.6,
  cv: 9.8,
};

function buildAbout(color: THREE.Color, shared: SharedUniforms, g: THREE.Group): Animate {
  const base = edged(new THREE.CylinderGeometry(2.3, 2.7, 0.6, 8), color);
  base.position.y = 0.3;
  g.add(base);

  // Portrait hologram, tilted back towards the camera.
  const photo = new THREE.TextureLoader().load('/profile.png');
  photo.colorSpace = THREE.SRGBColorSpace;
  const holo = new THREE.Mesh(new THREE.PlaneGeometry(3.5, 3.5), createHoloMaterial(shared, photo, color));
  holo.position.set(0, 3.7, 0.1);
  holo.rotation.x = -0.62;
  g.add(holo);
  const frame = wire(new THREE.PlaneGeometry(3.8, 3.8), color, 0.9);
  holo.add(frame);

  const gyro: THREE.Mesh[] = [];
  for (let i = 0; i < 2; i++) {
    const torus = new THREE.Mesh(new THREE.TorusGeometry(3.1 + i * 0.25, 0.028, 6, 72), glow(color, 0.85));
    torus.position.y = 3.6;
    g.add(torus);
    gyro.push(torus);
  }

  const projector = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 0.5, 2.6, 24, 1, true), createBeamMaterial(color, 0.3));
  projector.position.y = 1.9;
  projector.rotation.x = Math.PI;
  g.add(projector);

  return (time) => {
    gyro[0].rotation.set(Math.PI / 2 + Math.sin(time * 0.5) * 0.5, time * 0.6, 0);
    gyro[1].rotation.set(time * 0.45, Math.PI / 2 + Math.cos(time * 0.4) * 0.5, 0);
    holo.position.y = 3.7 + Math.sin(time * 1.2) * 0.1;
  };
}

function buildExperience(color: THREE.Color, _shared: SharedUniforms, g: THREE.Group): Animate {
  // Three roles, three spires — each taller than the last.
  const heights = [2.3, 3.8, 5.6];
  const caps: THREE.Mesh[] = [];
  heights.forEach((h, i) => {
    const x = (i - 1) * 2.05;
    const z = (1 - i) * 0.85;
    const spire = edged(new THREE.BoxGeometry(1.35, h, 1.35), color);
    spire.position.set(x, h / 2, z);
    g.add(spire);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.12, 1.55), glow(color));
    cap.position.set(x, h + 0.1, z);
    g.add(cap);
    caps.push(cap);
    // Floor markers — one notch per year-ish, purely decorative.
    for (let k = 1; k * 0.9 < h; k++) {
      const notch = new THREE.Mesh(new THREE.BoxGeometry(1.39, 0.03, 1.39), glow(color, 0.35));
      notch.position.set(x, k * 0.9, z);
      g.add(notch);
    }
  });
  const now = new THREE.Mesh(new THREE.OctahedronGeometry(0.42), glow(color));
  now.position.set(2.05, heights[2] + 1.1, -0.85);
  g.add(now);
  const halo = new THREE.Mesh(new THREE.TorusGeometry(0.8, 0.025, 6, 48), glow(color, 0.8));
  halo.position.copy(now.position);
  g.add(halo);

  return (time) => {
    now.rotation.y = time * 1.4;
    now.position.y = heights[2] + 1.1 + Math.sin(time * 2) * 0.12;
    halo.position.y = now.position.y;
    halo.rotation.set(Math.PI / 2 + Math.sin(time) * 0.4, time * 0.8, 0);
    caps.forEach((cap, i) => {
      (cap.material as THREE.MeshBasicMaterial).color.copy(color).multiplyScalar(0.55 + 0.45 * Math.max(0, Math.sin(time * 1.6 - i * 0.9)));
    });
  };
}

function buildProjects(color: THREE.Color, _shared: SharedUniforms, g: THREE.Group, count: number): Animate {
  const base = edged(new THREE.CylinderGeometry(1.5, 1.9, 0.8, 6), color);
  base.position.y = 0.4;
  g.add(base);
  const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.7), glow(color));
  core.position.y = 2.1;
  g.add(core);
  const coreShell = wire(new THREE.IcosahedronGeometry(1.15, 0), color, 0.7);
  coreShell.position.y = 2.1;
  g.add(coreShell);

  // One orbiting crate per project.
  const cubes: { mesh: THREE.Mesh; radius: number; height: number; phase: number; speed: number }[] = [];
  const lower = Math.ceil(count * 0.55);
  for (let i = 0; i < count; i++) {
    const inLower = i < lower;
    const n = inLower ? lower : count - lower;
    const k = inLower ? i : i - lower;
    const cube = edged(new THREE.BoxGeometry(0.7, 0.7, 0.7), color, new THREE.Color(color).multiplyScalar(0.12));
    g.add(cube);
    cubes.push({
      mesh: cube,
      radius: inLower ? 2.85 : 1.95,
      height: inLower ? 2.0 : 3.9,
      phase: (k / n) * Math.PI * 2,
      speed: inLower ? 0.35 : -0.5,
    });
  }

  return (time) => {
    core.rotation.y = time * 0.9;
    coreShell.rotation.set(time * 0.3, -time * 0.4, 0);
    for (const c of cubes) {
      const a = c.phase + time * c.speed;
      c.mesh.position.set(Math.cos(a) * c.radius, c.height + Math.sin(time * 1.3 + c.phase) * 0.18, Math.sin(a) * c.radius);
      c.mesh.rotation.set(time * 0.5 + c.phase, time * 0.7, 0);
    }
  };
}

function buildSkills(color: THREE.Color, _shared: SharedUniforms, g: THREE.Group, levels: number[]): Animate {
  // One bar per skill group; height follows how much of it is used in production.
  const bars: { mesh: THREE.Mesh; base: number; phase: number }[] = [];
  const geometry = new THREE.BoxGeometry(0.85, 1, 0.85);
  geometry.translate(0, 0.5, 0);
  levels.forEach((level, i) => {
    const a = (i / levels.length) * Math.PI * 2 - Math.PI / 2;
    const bar = edged(geometry, color, new THREE.Color(color).multiplyScalar(0.1));
    bar.position.set(Math.cos(a) * 2.75, 0, Math.sin(a) * 2.75);
    bar.rotation.y = -a;
    g.add(bar);
    bars.push({ mesh: bar, base: 1.1 + level * 0.62, phase: i * 0.7 });
  });
  const hub = wire(new THREE.IcosahedronGeometry(0.95, 1), color, 0.9);
  hub.position.y = 2.4;
  g.add(hub);
  const hubCore = new THREE.Mesh(new THREE.IcosahedronGeometry(0.4, 0), glow(color));
  hubCore.position.y = 2.4;
  g.add(hubCore);
  const floor = ring(0.9, 1.05, color, 0.7);
  floor.position.y = 0.04;
  g.add(floor);

  return (time) => {
    for (const b of bars) {
      b.mesh.scale.y = b.base + Math.sin(time * 2.2 + b.phase) * 0.45 + Math.sin(time * 5.1 + b.phase * 2.3) * 0.12;
    }
    hub.rotation.set(time * 0.4, time * 0.6, 0);
    hubCore.rotation.y = -time;
  };
}

function buildGithub(color: THREE.Color, _shared: SharedUniforms, g: THREE.Group): Animate {
  // A contribution graph you can walk up to.
  const cols = 15;
  const rows = 7;
  const pitch = 0.4;
  const palette = ['#0b2019', '#0e4429', '#006d32', '#26a641', '#39d353'].map((c) => new THREE.Color(c));
  palette[4].multiplyScalar(1.5);
  const wall = new THREE.Group();
  wall.position.set(0, 0.9, 0);
  wall.rotation.x = -0.5;
  g.add(wall);

  const cells = new THREE.InstancedMesh(new THREE.BoxGeometry(0.31, 0.31, 0.16), new THREE.MeshBasicMaterial(), cols * rows);
  const rng = mulberry32(77);
  const m = new THREE.Matrix4();
  const state: number[] = [];
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      const i = c * rows + r;
      m.makeTranslation((c - (cols - 1) / 2) * pitch, r * pitch + 0.3, 0);
      cells.setMatrixAt(i, m);
      const v = rng();
      const level = v < 0.22 ? 0 : v < 0.5 ? 1 : v < 0.74 ? 2 : v < 0.91 ? 3 : 4;
      state.push(level);
      cells.setColorAt(i, palette[level]);
    }
  }
  wall.add(cells);
  const back = edged(new THREE.BoxGeometry(cols * pitch + 0.5, rows * pitch + 0.5, 0.1), color, 0x030b09);
  back.position.set(0, (rows * pitch) / 2 + 0.12, -0.14);
  wall.add(back);

  const base = edged(new THREE.BoxGeometry(cols * pitch + 0.9, 0.5, 2.2), color);
  base.position.set(0, 0.25, 0.2);
  g.add(base);
  const cursor = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.38, 0.05), glow(new THREE.Color('#ffffff'), 0.9));
  wall.add(cursor);

  let nextCommit = 0;
  let cursorIndex = 0;
  return (time) => {
    if (time > nextCommit) {
      nextCommit = time + 0.35 + Math.random() * 0.6;
      cursorIndex = Math.floor(Math.random() * cols * rows);
      state[cursorIndex] = Math.min(4, state[cursorIndex] + 1 + Math.floor(Math.random() * 2));
      if (Math.random() < 0.35) {
        const fade = Math.floor(Math.random() * cols * rows);
        state[fade] = Math.max(0, state[fade] - 1);
        cells.setColorAt(fade, palette[state[fade]]);
      }
      cells.setColorAt(cursorIndex, palette[state[cursorIndex]]);
      if (cells.instanceColor) cells.instanceColor.needsUpdate = true;
      const c = Math.floor(cursorIndex / rows);
      const r = cursorIndex % rows;
      cursor.position.set((c - (cols - 1) / 2) * pitch, r * pitch + 0.3, 0.1);
    }
    (cursor.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.55 * Math.abs(Math.sin(time * 6));
  };
}

function buildContact(color: THREE.Color, _shared: SharedUniforms, g: THREE.Group): Animate {
  const base = edged(new THREE.CylinderGeometry(1.5, 2.1, 0.5, 4), color);
  base.position.y = 0.25;
  base.rotation.y = Math.PI / 4;
  g.add(base);
  const lattice = wire(new THREE.ConeGeometry(1.5, 6.4, 4, 5, true), color, 0.9);
  lattice.position.y = 3.7;
  lattice.rotation.y = Math.PI / 4;
  g.add(lattice);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2, 6), glow(color));
  mast.position.y = 7.6;
  g.add(mast);
  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.26, 16, 12), glow(new THREE.Color('#ffffff')));
  tip.position.y = 8.7;
  g.add(tip);

  const waves: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const wave = ring(0.92, 1, color, 1);
    wave.position.y = 8.7;
    g.add(wave);
    waves.push(wave);
  }
  // Dish on the side of the mast.
  const dish = wire(new THREE.SphereGeometry(0.9, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2.6), color, 0.85);
  dish.position.set(0.9, 5.2, 0.9);
  dish.rotation.set(-0.9, 0, -0.9);
  g.add(dish);

  return (time) => {
    waves.forEach((wave, i) => {
      const t = (time * 0.45 + i / waves.length) % 1;
      const s = 0.4 + t * 4.2;
      wave.scale.set(s, 1, s);
      (wave.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.9;
    });
    const blink = 0.5 + 0.5 * Math.sin(time * 5);
    tip.scale.setScalar(0.85 + blink * 0.4);
  };
}

function drawCvPage(fontFamily: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 720;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0d1512';
  ctx.fillRect(0, 0, 512, 720);
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 40px ${fontFamily}`;
  ctx.fillText('FURKAN AKAR', 40, 76);
  ctx.fillStyle = '#9fb8b0';
  ctx.font = `500 17px ${fontFamily}`;
  ctx.fillText('Full-Stack & Mobile Software Developer', 40, 108);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(40, 130, 432, 3);
  const rng = mulberry32(9);
  let y = 168;
  for (const heading of ['EXPERIENCE', 'PROJECTS', 'SKILLS', 'EDUCATION']) {
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 19px ${fontFamily}`;
    ctx.fillText(heading, 40, y);
    y += 20;
    const lines = heading === 'EXPERIENCE' ? 7 : heading === 'EDUCATION' ? 2 : 4;
    for (let i = 0; i < lines; i++) {
      ctx.fillStyle = i % 4 === 0 ? '#c6d6d0' : '#6f867e';
      ctx.fillRect(40, y, 180 + rng() * 250, 8);
      y += 19;
    }
    y += 22;
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function buildCv(color: THREE.Color, shared: SharedUniforms, g: THREE.Group, fontFamily: string): Animate {
  const base = edged(new THREE.BoxGeometry(3.4, 0.6, 2.4), color);
  base.position.y = 0.3;
  g.add(base);
  for (let i = 0; i < 4; i++) {
    const sheet = edged(new THREE.BoxGeometry(2.2, 0.05, 1.6), color, 0x0c1512);
    sheet.position.set((i % 2) * 0.12 - 0.06, 0.66 + i * 0.07, 0.1);
    sheet.rotation.y = (i - 1.5) * 0.07;
    g.add(sheet);
  }
  const page = new THREE.Mesh(new THREE.PlaneGeometry(3, 4.2), createHoloMaterial(shared, drawCvPage(fontFamily), color));
  page.position.set(0, 4, 0);
  page.rotation.x = -0.6;
  g.add(page);
  const frame = wire(new THREE.PlaneGeometry(3.25, 4.45), color, 0.9);
  page.add(frame);
  const scan = new THREE.Mesh(new THREE.PlaneGeometry(3.25, 0.07), glow(color));
  scan.position.z = 0.03;
  page.add(scan);
  const lift = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.1, 2.4, 4, 1, true), createBeamMaterial(color, 0.22));
  lift.position.y = 1.9;
  lift.rotation.set(Math.PI, Math.PI / 4, 0);
  g.add(lift);

  return (time) => {
    page.position.y = 4 + Math.sin(time * 1.1) * 0.16;
    page.rotation.y = Math.sin(time * 0.5) * 0.16;
    scan.position.y = (((time * 0.35) % 1) - 0.5) * 4.3;
  };
}

export function createLandmark(
  node: NodeDef,
  shared: SharedUniforms,
  fontFamily: string,
  data: { projectCount: number; skillLevels: number[] },
): Landmark {
  const color = new THREE.Color(node.color);
  const group = new THREE.Group();
  group.position.set(node.x, 0, node.z);

  const structure = new THREE.Group();
  structure.scale.setScalar(1.2);
  group.add(structure);
  const builders: Record<NodeId, () => Animate> = {
    about: () => buildAbout(color, shared, structure),
    experience: () => buildExperience(color, shared, structure),
    projects: () => buildProjects(color, shared, structure, data.projectCount),
    skills: () => buildSkills(color, shared, structure, data.skillLevels),
    github: () => buildGithub(color, shared, structure),
    contact: () => buildContact(color, shared, structure),
    cv: () => buildCv(color, shared, structure, fontFamily),
  };
  const animate = builders[node.id]();

  // Ping on the floor while the node is still unvisited.
  const ping = ring(LANDMARK_RADIUS + 0.2, LANDMARK_RADIUS + 0.42, color, 0.8);
  ping.position.y = 0.05;
  group.add(ping);

  // Access pad.
  const [padX, padZ] = padPosition(node);
  const pad = new THREE.Group();
  pad.position.set(padX - node.x, 0, padZ - node.z);
  const disc = new THREE.Mesh(new THREE.CircleGeometry(PAD_RADIUS, 40).rotateX(-Math.PI / 2), glow(color, 0.2));
  (disc.material as THREE.MeshBasicMaterial).depthWrite = false;
  disc.position.y = 0.04;
  pad.add(disc);
  const padRing = ring(PAD_RADIUS - 0.12, PAD_RADIUS, color, 1);
  padRing.position.y = 0.06;
  pad.add(padRing);
  const dashGeo = new THREE.RingGeometry(PAD_RADIUS + 0.25, PAD_RADIUS + 0.36, 48, 1, 0, Math.PI * 0.35).rotateX(-Math.PI / 2);
  const dashes = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const dash = new THREE.Mesh(dashGeo, glow(color, 0.9));
    dash.rotation.y = (i / 3) * Math.PI * 2;
    dash.position.y = 0.06;
    dashes.add(dash);
  }
  pad.add(dashes);
  const padBeam = new THREE.Mesh(new THREE.CylinderGeometry(PAD_RADIUS, PAD_RADIUS, 3.4, 40, 1, true), createBeamMaterial(color, 0.3));
  padBeam.position.y = 1.7;
  pad.add(padBeam);
  group.add(pad);

  const label = createLabel(`${node.index} / ${node.label.toUpperCase()}`, node.color, fontFamily);
  label.position.set(0, LABEL_HEIGHT[node.id], -1.5);
  group.add(label);

  let visited = false;
  return {
    node,
    group,
    setVisited: (v) => {
      visited = v;
    },
    update: (time, dt) => {
      animate(time, dt);
      dashes.rotation.y = time * 0.9;
      const pulse = 0.5 + 0.5 * Math.sin(time * 3);
      (disc.material as THREE.MeshBasicMaterial).opacity = 0.08 + pulse * 0.14;
      (padBeam.material as THREE.ShaderMaterial).uniforms.uStrength.value = 0.16 + pulse * 0.16;
      if (visited) {
        ping.scale.setScalar(1);
        (ping.material as THREE.MeshBasicMaterial).opacity = 0.35;
      } else {
        const t = (time * 0.5) % 1;
        ping.scale.setScalar(1 + t * 1.15);
        (ping.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.85;
      }
    },
  };
}

/* ------------------------------------------------------------------ */
/* Data shards and road traffic                                        */
/* ------------------------------------------------------------------ */

export interface Shards {
  mesh: THREE.InstancedMesh;
  taken: boolean[];
  update: (time: number) => void;
  take: (index: number) => void;
}

export function createShards(alreadyTaken: number[]): Shards {
  const mesh = new THREE.InstancedMesh(
    new THREE.OctahedronGeometry(0.42),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#d8fff4') }),
    SHARD_POSITIONS.length,
  );
  mesh.frustumCulled = false;
  const taken = SHARD_POSITIONS.map((_, i) => alreadyTaken.includes(i));
  const dummy = new THREE.Object3D();
  const update = (time: number) => {
    SHARD_POSITIONS.forEach(([x, z], i) => {
      dummy.position.set(x, 1.15 + Math.sin(time * 2.2 + i) * 0.22, z);
      dummy.rotation.set(0, time * 1.8 + i, 0);
      dummy.scale.set(taken[i] ? 0 : 0.8, taken[i] ? 0 : 1.25, taken[i] ? 0 : 0.8);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  };
  update(0);
  return {
    mesh,
    taken,
    update,
    take: (index) => {
      taken[index] = true;
    },
  };
}

/** Little packets of light travelling along every trace. */
export function createPackets(): { mesh: THREE.InstancedMesh; update: (time: number) => void } {
  const lanes: { road: Pt[]; length: number; offset: number; speed: number; color: THREE.Color }[] = [];
  const rng = mulberry32(5);
  for (const node of NODES) {
    const road = SPOKES[node.id];
    const length = polylineLength(road);
    for (let i = 0; i < 3; i++) {
      lanes.push({ road, length, offset: (i / 3 + rng() * 0.2) * length, speed: 7 + rng() * 5, color: new THREE.Color(node.color) });
    }
  }
  for (const road of RING) {
    const length = polylineLength(road);
    for (let i = 0; i < 2; i++) {
      lanes.push({ road, length, offset: (i / 2 + rng() * 0.3) * length, speed: 6 + rng() * 4, color: new THREE.Color(BASE_COLOR) });
    }
  }
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.34, 0.1, 0.34), new THREE.MeshBasicMaterial(), lanes.length);
  mesh.frustumCulled = false;
  const dummy = new THREE.Object3D();
  lanes.forEach((lane, i) => mesh.setColorAt(i, lane.color.clone().lerp(new THREE.Color('#ffffff'), 0.35)));
  const update = (time: number) => {
    lanes.forEach((lane, i) => {
      const [x, z] = pointAlong(lane.road, (lane.offset + time * lane.speed) % lane.length);
      dummy.position.set(x, 0.14, z);
      dummy.rotation.y = Math.PI / 4;
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  };
  update(0);
  return { mesh, update };
}

/** Every road as line segments, for the minimap. */
export const MINIMAP_ROADS: Pt[][] = ALL_ROADS;
