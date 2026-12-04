import * as THREE from 'three';
import {
  ALL_ROADS,
  BASE_COLOR,
  BILLBOARD_POSITIONS,
  BILLBOARD_SIZE,
  CONTAINER_SIZE,
  CONTAINER_STACKS,
  LAMPS,
  LANDMARK_RADIUS,
  MAP_EXTENT,
  NODES,
  NODE_BY_ID,
  PAD_RADIUS,
  PLAZA_RADIUS,
  RING,
  ROAD_HALF,
  SHARD_POSITIONS,
  SIDEWALK_HALF,
  SPAWN,
  SPAWN_RADIUS,
  SPOKES,
  WORLD_LIMIT,
  distanceToRoads,
  mulberry32,
  padPosition,
  pointAlong,
  polylineLength,
  towardsSpawn,
  type NodeDef,
  type NodeId,
  type Pt,
} from './config';
import {
  createBeamMaterial,
  createCityMaterial,
  createGroundMaterial,
  createHoloMaterial,
  createLampConeMaterial,
  createRainMaterial,
  type SharedUniforms,
} from './shaders';

export interface Box2 {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface Circle {
  x: number;
  z: number;
  r: number;
}

export interface Landmark {
  node: NodeDef;
  group: THREE.Group;
  update: (time: number, dt: number) => void;
  /** Pulsing pieces that calm down once the node has been visited. */
  setVisited: (visited: boolean) => void;
}

export interface CoreSign {
  name: string;
  detail: string;
}

const DARK = 0x04110e;
const LAMP_HEIGHT = 6.4;

function rgba(hex: string, alpha: number): string {
  const c = new THREE.Color(hex);
  return `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, ${alpha})`;
}

function canvasTexture(canvas: HTMLCanvasElement, anisotropy = 8): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  return texture;
}

/* ------------------------------------------------------------------ */
/* Ground textures                                                     */
/* ------------------------------------------------------------------ */

/** The city floor as it looks in the real world: asphalt, pavements, paint. Albedo only — light comes from the lightmap. */
export function createCityTexture(fontFamily: string, core: CoreSign[], layout: CityLayout): THREE.CanvasTexture {
  const size = 2048;
  const s = size / (MAP_EXTENT * 2);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rng = mulberry32(404);
  const px = (v: number) => (v + MAP_EXTENT) * s;
  const trace = (points: Pt[]) => {
    ctx.beginPath();
    points.forEach(([x, z], i) => (i === 0 ? ctx.moveTo(px(x), px(z)) : ctx.lineTo(px(x), px(z))));
  };

  // Paved city blocks.
  ctx.fillStyle = '#343a37';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 2600; i++) {
    const w = 8 + rng() * 60;
    ctx.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.07)';
    ctx.fillRect(rng() * size, rng() * size, w, 8 + rng() * 60);
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.16)';
  ctx.lineWidth = 1;
  for (let v = 0; v < size; v += 2.5 * s) {
    ctx.beginPath();
    ctx.moveTo(v, 0);
    ctx.lineTo(v, size);
    ctx.moveTo(0, v);
    ctx.lineTo(size, v);
    ctx.stroke();
  }

  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // Pavements first, so they merge at junctions; then kerbs; then asphalt.
  for (const road of ALL_ROADS) {
    trace(road);
    ctx.lineWidth = SIDEWALK_HALF * 2 * s;
    ctx.strokeStyle = '#5d6460';
    ctx.stroke();
  }
  for (const road of ALL_ROADS) {
    trace(road);
    ctx.lineWidth = (ROAD_HALF * 2 + 0.5) * s;
    ctx.strokeStyle = '#8a918c';
    ctx.stroke();
  }
  for (const road of ALL_ROADS) {
    trace(road);
    ctx.lineWidth = ROAD_HALF * 2 * s;
    ctx.strokeStyle = '#2a2e2f';
    ctx.stroke();
  }
  // Worn patches and tyre-dark lanes on the asphalt.
  for (const road of ALL_ROADS) {
    const length = polylineLength(road);
    for (let d = 0; d < length; d += 2.5) {
      const [x, z] = pointAlong(road, d);
      const r = (1.2 + rng() * 2.2) * s;
      const gx = px(x + (rng() - 0.5) * 4.5);
      const gz = px(z + (rng() - 0.5) * 4.5);
      const g = ctx.createRadialGradient(gx, gz, 0, gx, gz, r);
      g.addColorStop(0, rng() > 0.45 ? 'rgba(0,0,0,0.3)' : 'rgba(255,255,255,0.05)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(gx - r, gz - r, r * 2, r * 2);
    }
  }
  // Centre lines: plain paint on the ring, each spoke in the colour of the node it leads to.
  ctx.lineCap = 'butt';
  ctx.setLineDash([1.7 * s, 2.3 * s]);
  ctx.lineWidth = 0.24 * s;
  for (const seg of RING) {
    trace(seg);
    ctx.strokeStyle = 'rgba(214, 226, 216, 0.8)';
    ctx.stroke();
  }
  for (const node of NODES) {
    trace(SPOKES[node.id]);
    ctx.strokeStyle = rgba(node.color, 0.9);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.lineCap = 'round';

  // Manhole covers.
  for (let i = 0; i < 16; i++) {
    const road = ALL_ROADS[Math.floor(rng() * ALL_ROADS.length)];
    const [x, z] = pointAlong(road, rng() * polylineLength(road));
    ctx.beginPath();
    ctx.arc(px(x + 1.4), px(z + 0.6), 0.55 * s, 0, Math.PI * 2);
    ctx.fillStyle = '#1b1e1e';
    ctx.fill();
    ctx.lineWidth = 0.1 * s;
    ctx.strokeStyle = '#4a504d';
    ctx.stroke();
  }

  // Barcode painted across the street that leads to Experience — the day job in one mark.
  {
    const node = NODE_BY_ID.experience;
    const [ux, uz] = towardsSpawn(node);
    const cx = node.x + ux * 15;
    const cz = node.z + uz * 15;
    ctx.save();
    ctx.translate(px(cx), px(cz));
    ctx.rotate(Math.atan2(uz, ux));
    ctx.fillStyle = 'rgba(226, 235, 228, 0.88)';
    let x = -3.4;
    const bars = mulberry32(128);
    while (x < 3.4) {
      const w = 0.09 + Math.floor(bars() * 3) * 0.09;
      ctx.fillRect(x * s, -ROAD_HALF * 0.82 * s, w * s, ROAD_HALF * 1.64 * s);
      x += w + 0.09 + Math.floor(bars() * 3) * 0.09;
    }
    ctx.restore();
  }

  const drawPlaza = (x: number, z: number, radius: number, color: string) => {
    ctx.beginPath();
    ctx.arc(px(x), px(z), (radius + 0.5) * s, 0, Math.PI * 2);
    ctx.fillStyle = '#8a918c';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(px(x), px(z), radius * s, 0, Math.PI * 2);
    ctx.fillStyle = '#474d4a';
    ctx.fill();
    // Paving: concentric courses and radial joints.
    ctx.strokeStyle = 'rgba(0,0,0,0.28)';
    ctx.lineWidth = 1.3;
    for (let r = 1.3; r < radius; r += 1.3) {
      ctx.beginPath();
      ctx.arc(px(x), px(z), r * s, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(px(x + Math.cos(a) * 1.3), px(z + Math.sin(a) * 1.3));
      ctx.lineTo(px(x + Math.cos(a) * radius), px(z + Math.sin(a) * radius));
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(px(x), px(z), (radius - 0.5) * s, 0, Math.PI * 2);
    ctx.lineWidth = 0.3 * s;
    ctx.strokeStyle = rgba(color, 0.95);
    ctx.stroke();
  };
  for (const node of NODES) drawPlaza(node.x, node.z, PLAZA_RADIUS, node.color);
  drawPlaza(SPAWN.x, SPAWN.z, SPAWN_RADIUS, BASE_COLOR);

  // Stencilled lettering. Canvas y is world z, so it reads upright from the camera.
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const node of NODES) {
    ctx.font = `700 ${Math.round(1.55 * s)}px ${fontFamily}`;
    ctx.fillStyle = 'rgba(226, 235, 228, 0.8)';
    ctx.fillText(`${node.index} / ${node.label.toUpperCase()}`, px(node.x), px(node.z + PLAZA_RADIUS + 2.3));
  }
  ctx.font = `700 ${Math.round(1.1 * s)}px ${fontFamily}`;
  ctx.fillStyle = rgba(BASE_COLOR, 0.9);
  ctx.fillText('CV://MATRIX', px(SPAWN.x), px(SPAWN.z - 3.5));
  ctx.font = `500 ${Math.round(0.6 * s)}px ${fontFamily}`;
  ctx.fillStyle = 'rgba(226, 235, 228, 0.75)';
  ctx.fillText('ROOT · FURKAN AKAR', px(SPAWN.x), px(SPAWN.z + 3.7));

  // The core stack, painted in a ring around the spawn plaza.
  {
    const text = `${core.map((c) => c.name.toUpperCase()).join('  ·  ')}  ·  `;
    const radius = SPAWN_RADIUS + 2.5;
    ctx.font = `700 ${Math.round(1.28 * s)}px ${fontFamily}`;
    ctx.fillStyle = 'rgba(226, 235, 228, 0.86)';
    const chars = Array.from(text);
    const widths = chars.map((ch) => ctx.measureText(ch).width);
    const total = widths.reduce((a, b) => a + b, 0);
    const circumference = Math.PI * 2 * radius * s;
    const spacing = (circumference - total) / chars.length;
    // Start at the top-left so the first word reads across the top of the plaza.
    let angle = -Math.PI / 2 - Math.PI / 3;
    chars.forEach((ch, i) => {
      const advance = (widths[i] + spacing) / (radius * s);
      const a = angle + advance / 2;
      ctx.save();
      ctx.translate(px(SPAWN.x + Math.cos(a) * radius), px(SPAWN.z + Math.sin(a) * radius));
      ctx.rotate(a + Math.PI / 2);
      ctx.fillText(ch, 0, 0);
      ctx.restore();
      angle += advance;
    });
  }

  // Zebra crossings where each street meets its plaza.
  for (const node of NODES) {
    const [ux, uz] = towardsSpawn(node);
    const cx = node.x + ux * (PLAZA_RADIUS + 2.2);
    const cz = node.z + uz * (PLAZA_RADIUS + 2.2);
    ctx.save();
    ctx.translate(px(cx), px(cz));
    ctx.rotate(Math.atan2(uz, ux));
    ctx.fillStyle = 'rgba(226, 235, 228, 0.82)';
    for (let lane = -ROAD_HALF + 0.35; lane < ROAD_HALF - 0.3; lane += 0.9) {
      ctx.fillRect(-1.1 * s, lane * s, 2.2 * s, 0.5 * s);
    }
    ctx.restore();
  }

  // Shadows. Buildings throw them away from the moon; everything else just darkens the ground it stands on.
  ctx.save();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.9)';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
  for (const b of layout.buildings) {
    ctx.shadowBlur = 0.9 * s;
    ctx.shadowOffsetX = Math.min(2.4, b.h * 0.2) * s;
    ctx.shadowOffsetY = -Math.min(3.4, b.h * 0.3) * s;
    ctx.fillRect(px(b.x - b.hx), px(b.z - b.hz), b.hx * 2 * s, b.hz * 2 * s);
    // Contact shadow all the way round the base.
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.shadowBlur = 0.5 * s;
    ctx.fillRect(px(b.x - b.hx), px(b.z - b.hz), b.hx * 2 * s, b.hz * 2 * s);
  }
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.shadowBlur = 0.6 * s;
  ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  for (const car of layout.cars) {
    ctx.save();
    ctx.translate(px(car.x), px(car.z));
    ctx.rotate(-car.yaw);
    ctx.fillRect(-2.05 * s, -0.8 * s, 4.1 * s, 1.6 * s);
    ctx.restore();
  }
  for (const [x, z, stack] of CONTAINER_STACKS) {
    ctx.shadowOffsetX = stack * 0.5 * s;
    ctx.shadowOffsetY = -stack * 0.7 * s;
    ctx.fillRect(px(x - CONTAINER_SIZE.length / 2), px(z - CONTAINER_SIZE.width / 2), CONTAINER_SIZE.length * s, CONTAINER_SIZE.width * s);
  }
  ctx.restore();

  return canvasTexture(canvas);
}

/** Baked night lighting: pools under the street lamps, colour spilling from every plaza, glow under the billboards. */
export function createLightTexture(): THREE.CanvasTexture {
  const size = 512;
  const s = size / (MAP_EXTENT * 2);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'lighter';
  const px = (v: number) => (v + MAP_EXTENT) * s;
  const pool = (x: number, z: number, radius: number, color: string, strength: number) => {
    const g = ctx.createRadialGradient(px(x), px(z), 0, px(x), px(z), radius * s);
    g.addColorStop(0, rgba(color, strength));
    g.addColorStop(0.3, rgba(color, strength * 0.34));
    g.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(px(x - radius), px(z - radius), radius * 2 * s, radius * 2 * s);
  };
  for (const lamp of LAMPS) pool(lamp.hx, lamp.hz, 7, '#c9ffd9', 0.72);
  for (const node of NODES) pool(node.x, node.z, 12, node.color, 0.45);
  pool(SPAWN.x, SPAWN.z, 10, BASE_COLOR, 0.32);
  for (const [x, z] of BILLBOARD_POSITIONS) pool(x, z + 3.5, 7, '#b8ffd2', 0.3);
  return canvasTexture(canvas, 2);
}

/**
 * Reflections on the wet street. The camera always looks north, so every light
 * smears towards the viewer (+z): lamps as thin streaks, billboards as broad
 * sheets, plazas as a wash of their own colour. The shader breaks these up with
 * noise so they read as light on rough, wet asphalt.
 */
export function createGlossTexture(): THREE.CanvasTexture {
  const size = 512;
  const s = size / (MAP_EXTENT * 2);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'lighter';
  const px = (v: number) => (v + MAP_EXTENT) * s;
  const smear = (x: number, z: number, width: number, length: number, color: string, strength: number) => {
    const g = ctx.createLinearGradient(0, px(z), 0, px(z + length));
    g.addColorStop(0, rgba(color, strength));
    g.addColorStop(0.25, rgba(color, strength * 0.55));
    g.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = g;
    // Soft sides: a few overlapping strips of decreasing width.
    for (const k of [1, 0.62, 0.3]) {
      ctx.globalAlpha = 0.45;
      ctx.fillRect(px(x - (width * k) / 2), px(z), width * k * s, length * s);
    }
    ctx.globalAlpha = 1;
  };
  for (const lamp of LAMPS) smear(lamp.hx, lamp.hz - 0.5, 1.5, 11, '#c9ffd9', 0.9);
  for (const [x, z] of BILLBOARD_POSITIONS) smear(x, z + 0.5, BILLBOARD_SIZE.width * 0.9, 10, '#7dffb0', 0.6);
  for (const node of NODES) smear(node.x, node.z + 2, 7, 12, node.color, 0.5);
  return canvasTexture(canvas, 2);
}

/** The same streets as glowing traces — what the floor looks like in code view. */
export function createTraceTexture(fontFamily: string): THREE.CanvasTexture {
  const size = 1024;
  const s = size / (MAP_EXTENT * 2);
  const width = 3;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  const px = (v: number) => (v + MAP_EXTENT) * s;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const drawRoad = (points: Pt[], color: string) => {
    ctx.beginPath();
    points.forEach(([x, z], i) => (i === 0 ? ctx.moveTo(px(x), px(z)) : ctx.lineTo(px(x), px(z))));
    ctx.setLineDash([]);
    ctx.lineWidth = width * s;
    ctx.strokeStyle = rgba(color, 0.62);
    ctx.stroke();
    ctx.lineWidth = width * s - 3;
    ctx.strokeStyle = '#010604';
    ctx.stroke();
    ctx.strokeStyle = rgba(color, 0.07);
    ctx.stroke();
    ctx.setLineDash([0.9 * s, 1.5 * s]);
    ctx.lineCap = 'butt';
    ctx.lineWidth = 0.16 * s;
    ctx.strokeStyle = rgba(color, 0.45);
    ctx.stroke();
    ctx.lineCap = 'round';
    ctx.setLineDash([]);
  };
  for (const seg of RING) drawRoad(seg, BASE_COLOR);
  for (const node of NODES) drawRoad(SPOKES[node.id], node.color);

  const drawPlaza = (x: number, z: number, radius: number, color: string) => {
    ctx.beginPath();
    ctx.arc(px(x), px(z), radius * s, 0, Math.PI * 2);
    ctx.fillStyle = '#010604';
    ctx.fill();
    ctx.fillStyle = rgba(color, 0.06);
    ctx.fill();
    ctx.lineWidth = 0.22 * s;
    ctx.strokeStyle = rgba(color, 0.8);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(px(x), px(z), (radius - 1.1) * s, 0, Math.PI * 2);
    ctx.setLineDash([0.5 * s, 0.9 * s]);
    ctx.lineWidth = 0.12 * s;
    ctx.strokeStyle = rgba(color, 0.45);
    ctx.stroke();
    ctx.setLineDash([]);
  };
  for (const node of NODES) drawPlaza(node.x, node.z, PLAZA_RADIUS, node.color);
  drawPlaza(SPAWN.x, SPAWN.z, SPAWN_RADIUS, BASE_COLOR);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const node of NODES) {
    ctx.font = `700 ${Math.round(1.5 * s)}px ${fontFamily}`;
    ctx.fillStyle = rgba(node.color, 0.5);
    ctx.fillText(`${node.index} / ${node.label.toUpperCase()}`, px(node.x), px(node.z + PLAZA_RADIUS + 2.3));
  }
  ctx.font = `700 ${Math.round(1.1 * s)}px ${fontFamily}`;
  ctx.fillStyle = rgba(BASE_COLOR, 0.6);
  ctx.fillText('CV://MATRIX', px(SPAWN.x), px(SPAWN.z - 3.5));
  return canvasTexture(canvas, 4);
}

export function createGround(
  shared: SharedUniforms,
  textures: { city: THREE.Texture; light: THREE.Texture; gloss: THREE.Texture; traces: THREE.Texture },
): THREE.Mesh {
  const geometry = new THREE.PlaneGeometry(560, 560);
  geometry.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, createGroundMaterial(shared, textures, MAP_EXTENT));
  mesh.frustumCulled = false;
  return mesh;
}

/* ------------------------------------------------------------------ */
/* Buildings, rooftop clutter, lamp posts, containers                  */
/* ------------------------------------------------------------------ */

interface BoxItem {
  matrix: THREE.Matrix4;
  seed: number;
  kind: number;
  tint: [number, number, number];
}

export interface Building {
  x: number;
  z: number;
  hx: number;
  hz: number;
  h: number;
}

export interface ParkedCar {
  x: number;
  z: number;
  yaw: number;
  paint: [number, number, number];
}

/** Where everything solid stands. Computed once; the floor texture, the meshes and the collision all read from it. */
export interface CityLayout {
  buildings: Building[];
  boxes: BoxItem[];
  cars: ParkedCar[];
  colliders: Box2[];
  circles: Circle[];
}

const WALL_TINTS: [number, number, number][] = [
  [0.42, 0.44, 0.43],
  [0.38, 0.25, 0.2],
  [0.27, 0.31, 0.35],
  [0.47, 0.43, 0.36],
  [0.3, 0.33, 0.31],
  [0.23, 0.25, 0.26],
  [0.4, 0.27, 0.22],
];
const CONTAINER_TINTS: [number, number, number][] = [
  [0.5, 0.2, 0.11],
  [0.12, 0.26, 0.45],
  [0.12, 0.38, 0.22],
  [0.55, 0.45, 0.12],
  [0.5, 0.5, 0.48],
];
const CAR_PAINT: [number, number, number][] = [
  [0.015, 0.016, 0.018],
  [0.05, 0.055, 0.06],
  [0.32, 0.34, 0.35],
  [0.55, 0.56, 0.55],
  [0.03, 0.07, 0.16],
  [0.22, 0.03, 0.035],
  [0.03, 0.1, 0.07],
];

/** One storey, in world units. A figure is 1.8 tall. */
export const FLOOR_HEIGHT = 2.9;

function parkedCars(): ParkedCar[] {
  const rng = mulberry32(88);
  const cars: ParkedCar[] = [];
  for (const road of ALL_ROADS) {
    const length = polylineLength(road);
    let side = rng() > 0.5 ? 1 : -1;
    for (let d = 14; d < length - 12; d += 8 + rng() * 8) {
      side = -side;
      const [ax, az] = pointAlong(road, d - 0.5);
      const [bx, bz] = pointAlong(road, d + 0.5);
      const len = Math.hypot(bx - ax, bz - az) || 1;
      const tx = (bx - ax) / len;
      const tz = (bz - az) / len;
      const [cx, cz] = pointAlong(road, d);
      const x = cx - tz * side * (ROAD_HALF - 1.02);
      const z = cz + tx * side * (ROAD_HALF - 1.02);
      if (rng() < 0.28) continue;
      if (Math.hypot(x - SPAWN.x, z - SPAWN.z) < SPAWN_RADIUS + 8) continue;
      if (NODES.some((n) => Math.hypot(x - n.x, z - n.z) < PLAZA_RADIUS + 8)) continue;
      if (SHARD_POSITIONS.some(([sx, sz]) => Math.hypot(x - sx, z - sz) < 3.4)) continue;
      if (cars.some((c) => Math.hypot(c.x - x, c.z - z) < 7)) continue;
      // Stay clear of junctions, where another street would run straight through the car.
      if (distanceToRoads(x, z) < ROAD_HALF - 1.4) continue;
      // Parked nose-out as often as nose-in.
      const flip = rng() > 0.5 ? Math.PI : 0;
      cars.push({ x, z, yaw: Math.atan2(-tz, tx) + flip, paint: CAR_PAINT[Math.floor(rng() * CAR_PAINT.length)] });
    }
  }
  return cars;
}

export function layoutCity(): CityLayout {
  const rng = mulberry32(20261204);
  const boxes: BoxItem[] = [];
  const buildings: Building[] = [];
  const colliders: Box2[] = [];
  const circles: Circle[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);

  const box = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    kind: number,
    tint: [number, number, number],
    seed = 0,
    yaw = 0,
  ) => {
    q.setFromAxisAngle(up, yaw);
    m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(w, h, d));
    boxes.push({ matrix: m.clone(), seed, kind, tint });
  };

  const yard: Box2 = { minX: -57, maxX: -39.5, minZ: -53.5, maxZ: -39.5 };
  const step = 8.5;
  const reach = 93.5;

  for (let gx = -reach; gx <= reach; gx += step) {
    for (let gz = -reach; gz <= reach; gz += step) {
      const x = gx + (rng() - 0.5) * 2.2;
      const z = gz + (rng() - 0.5) * 2.2;
      let hx = 2.5 + rng() * 1.3;
      let hz = 2.5 + rng() * 1.3;
      const hr = rng();
      const seed = rng();
      const base = WALL_TINTS[Math.floor(rng() * WALL_TINTS.length)];
      const shade = 0.85 + rng() * 0.3;
      const tint: [number, number, number] = [base[0] * shade, base[1] * shade, base[2] * shade];
      const roll = rng();

      if (Math.abs(x) > WORLD_LIMIT + 4 || Math.abs(z) > WORLD_LIMIT + 4) {
        // Past the edge of the simulated city nothing was ever rendered: only raw code stands there.
        // Kept low on the camera's side, so the camera never ends up inside one.
        const tall = gz > WORLD_LIMIT ? 6 + hr * 4 : 10 + hr * 9;
        box(gx, 0, gz, 7.6, tall, 7.6, 3, tint, seed);
        continue;
      }

      // How much room is there before a street, a plaza or a sign gets in the way?
      let room = distanceToRoads(x, z) - (SIDEWALK_HALF + 0.3);
      room = Math.min(room, Math.hypot(x - SPAWN.x, z - SPAWN.z) - (SPAWN_RADIUS + 4.4));
      for (const n of NODES) room = Math.min(room, Math.hypot(x - n.x, z - n.z) - (PLAZA_RADIUS + 1.4));
      for (const [bx, bz] of BILLBOARD_POSITIONS) {
        room = Math.min(room, Math.max(Math.abs(x - bx) - BILLBOARD_SIZE.width / 2 - 1, Math.abs(z - bz) - 6));
      }
      for (const [sx, sz] of SHARD_POSITIONS) room = Math.min(room, Math.hypot(x - sx, z - sz) - 2.2);
      if (x > yard.minX - 4 && x < yard.maxX + 4 && z > yard.minZ - 4 && z < yard.maxZ + 4) room = 0;

      const fit = Math.min(1, room / Math.hypot(hx, hz));
      hx *= fit;
      hz *= fit;
      if (Math.min(hx, hz) < 1.7 || roll > 0.92) continue;

      // Two to four storeys; the taller ones only where there is room around them.
      const floors = Math.min(2 + Math.floor(Math.pow(hr, 1.2) * 3), room > 5 ? 4 : room > 2.5 ? 3 : 2);
      const h = floors * FLOOR_HEIGHT + 0.7;
      box(x, 0, z, hx * 2, h, hz * 2, 0, tint, seed);
      buildings.push({ x, z, hx, hz, h });
      colliders.push({ minX: x - hx, maxX: x + hx, minZ: z - hz, maxZ: z + hz });

      // Rooftop clutter: air handlers, a water tank, a stair head, an aerial with a warning light.
      const units = Math.floor(rng() * 3);
      for (let i = 0; i < units; i++) {
        box(x + (rng() - 0.5) * hx * 1.1, h, z + (rng() - 0.5) * hz * 1.1, 0.95, 0.5, 0.75, 1, [0.4, 0.43, 0.42]);
      }
      if (rng() > 0.7) box(x + hx * 0.45, h, z - hz * 0.45, 1.15, 1.5, 1.15, 1, [0.36, 0.28, 0.2]);
      if (rng() > 0.55 && Math.min(hx, hz) > 2.3) box(x - hx * 0.35, h, z + hz * 0.3, 1.5, 2.1, 1.9, 1, tint);
      if (rng() > 0.8) {
        box(x - hx * 0.5, h, z - hz * 0.5, 0.06, 2.6, 0.06, 1, [0.3, 0.32, 0.31]);
        box(x - hx * 0.5, h + 2.6, z - hz * 0.5, 0.14, 0.14, 0.14, 2, [1, 0.12, 0.1], 0.6 + rng() * 0.39);
      }
    }
  }

  // Street lamps: post, arm reaching over the kerb, lit head.
  for (const lamp of LAMPS) {
    const dx = lamp.hx - lamp.x;
    const dz = lamp.hz - lamp.z;
    const len = Math.hypot(dx, dz);
    const yaw = Math.atan2(-dz, dx);
    box(lamp.x, 0, lamp.z, 0.14, LAMP_HEIGHT, 0.14, 1, [0.2, 0.23, 0.22]);
    box(lamp.x, 0, lamp.z, 0.26, 0.5, 0.26, 1, [0.17, 0.2, 0.19]);
    box(lamp.x + dx / 2, LAMP_HEIGHT - 0.06, lamp.z + dz / 2, len + 0.2, 0.08, 0.08, 1, [0.2, 0.23, 0.22], 0, yaw);
    box(lamp.hx, LAMP_HEIGHT - 0.2, lamp.hz, 0.62, 0.12, 0.3, 1, [0.2, 0.23, 0.22], 0, yaw);
    box(lamp.hx, LAMP_HEIGHT - 0.23, lamp.hz, 0.5, 0.04, 0.22, 2, [0.86, 1, 0.9], 0, yaw);
  }

  // Container yard beside Experience — logistics, stacked.
  const tints = mulberry32(31);
  for (const [x, z, stack] of CONTAINER_STACKS) {
    for (let level = 0; level < stack; level++) {
      const tint = CONTAINER_TINTS[Math.floor(tints() * CONTAINER_TINTS.length)];
      box(x + (tints() - 0.5) * 0.3, level * CONTAINER_SIZE.height, z, CONTAINER_SIZE.length, CONTAINER_SIZE.height - 0.06, CONTAINER_SIZE.width, 1, tint);
    }
    colliders.push({
      minX: x - CONTAINER_SIZE.length / 2 - 0.15,
      maxX: x + CONTAINER_SIZE.length / 2 + 0.15,
      minZ: z - CONTAINER_SIZE.width / 2,
      maxZ: z + CONTAINER_SIZE.width / 2,
    });
  }

  const cars = parkedCars();
  for (const car of cars) {
    // Two circles along its length stand in for the car: good enough to walk around and to hide behind.
    for (const lx of [1.12, -1.12]) circles.push({ x: car.x + lx * Math.cos(car.yaw), z: car.z - lx * Math.sin(car.yaw), r: 1 });
  }

  return { buildings, boxes, cars, colliders, circles };
}

export function createCity(shared: SharedUniforms, layout: CityLayout): THREE.InstancedMesh {
  const items = layout.boxes;
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  geometry.translate(0, 0.5, 0);
  const seeds = new Float32Array(items.length);
  const kinds = new Float32Array(items.length);
  const tintArray = new Float32Array(items.length * 3);
  const mesh = new THREE.InstancedMesh(geometry, createCityMaterial(shared), items.length);
  items.forEach((item, i) => {
    mesh.setMatrixAt(i, item.matrix);
    seeds[i] = item.seed;
    kinds[i] = item.kind;
    tintArray.set(item.tint, i * 3);
  });
  geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
  geometry.setAttribute('aKind', new THREE.InstancedBufferAttribute(kinds, 1));
  geometry.setAttribute('aTint', new THREE.InstancedBufferAttribute(tintArray, 3));
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  return mesh;
}

/* ------------------------------------------------------------------ */
/* Parked cars                                                         */
/* ------------------------------------------------------------------ */

/** A saloon car: the side profile, wheel arches included, extruded to width with rounded edges. */
function carBodyGeometry(): THREE.BufferGeometry {
  const profile = new THREE.Shape();
  profile.moveTo(-2.18, 0.34);
  profile.lineTo(-2.2, 0.62);
  profile.quadraticCurveTo(-2.2, 0.86, -1.98, 0.9); // tail
  profile.lineTo(-1.42, 0.95); // boot lid
  profile.quadraticCurveTo(-1.18, 0.98, -0.98, 1.2); // rear screen
  profile.quadraticCurveTo(-0.8, 1.4, -0.5, 1.42);
  profile.lineTo(0.28, 1.42); // roof
  profile.quadraticCurveTo(0.56, 1.4, 0.82, 1.14); // windscreen
  profile.quadraticCurveTo(0.98, 0.98, 1.2, 0.94);
  profile.lineTo(1.9, 0.84); // bonnet
  profile.quadraticCurveTo(2.2, 0.8, 2.2, 0.58); // nose
  profile.lineTo(2.16, 0.34);
  // Underside, with an arch over each wheel.
  profile.lineTo(1.78, 0.34);
  profile.absarc(1.36, 0.34, 0.42, 0, Math.PI, false);
  profile.lineTo(-0.94, 0.34);
  profile.absarc(-1.36, 0.34, 0.42, 0, Math.PI, false);
  profile.lineTo(-2.18, 0.34);
  const width = 1.74;
  const geometry = new THREE.ExtrudeGeometry(profile, {
    depth: width - 0.16,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.07,
    bevelSegments: 3,
    curveSegments: 10,
  });
  geometry.translate(0, 0, -(width - 0.16) / 2);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Makes a lit standard material follow the code/real front like the rest of the city,
 * and exposes the surface's object-space position and normal to a custom colouring block.
 */
function patchForCity(material: THREE.MeshStandardMaterial, shared: SharedUniforms, key: string, colouring: string): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRealR = shared.uRealR;
    shader.uniforms.uWaveCenter = shared.uWaveCenter;
    shader.uniforms.uColA = shared.uColA;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObj;\nvarying vec3 vObjN;\nvarying vec3 vWorldP;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vObj = position;
        vObjN = normal;
        #ifdef USE_INSTANCING
          vWorldP = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz;
        #else
          vWorldP = (modelMatrix * vec4(position, 1.0)).xyz;
        #endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vObj;\nvarying vec3 vObjN;\nvarying vec3 vWorldP;\nuniform float uRealR;\nuniform vec3 uWaveCenter;\nuniform vec3 uColA;\nfloat gGlass;\nfloat gLamp;',
      )
      .replace('#include <color_fragment>', `#include <color_fragment>\n${colouring}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.06, gGlass);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(0.55, 0.02, 0.02) * gLamp;')
      .replace(
        '#include <dithering_fragment>',
        `#include <dithering_fragment>
        float codeAmt = smoothstep(uRealR - 1.6, uRealR + 1.6, distance(vWorldP.xz, uWaveCenter.xz));
        float wireY = 1.0 - smoothstep(0.0, 0.03, abs(fract(vObj.y * 5.0) - 0.5) - 0.44);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uColA * (0.05 + 0.35 * wireY), codeAmt);`,
      );
  };
  material.customProgramCacheKey = () => key;
}

export function createCars(shared: SharedUniforms, layout: CityLayout): THREE.Group {
  const group = new THREE.Group();
  const cars = layout.cars;
  if (cars.length === 0) return group;

  const paint = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.34, metalness: 0.55, clearcoat: 1, clearcoatRoughness: 0.12 });
  patchForCity(
    paint,
    shared,
    'matrix-car-body',
    /* glsl */ `{
      // Glass: the band between the waistline and the roof, minus the pillars.
      float band = smoothstep(1.0, 1.03, vObj.y) * (1.0 - smoothstep(1.35, 1.38, vObj.y));
      float side = step(0.6, abs(vObjN.z)) * step(-1.02, vObj.x) * step(vObj.x, 0.78);
      float pillar = 1.0 - smoothstep(0.035, 0.05, abs(vObj.x + 0.14));
      float screens = step(abs(vObjN.z), 0.5) * step(0.25, abs(vObjN.x)) * step(0.2, vObjN.y) * step(abs(vObj.z), 0.74);
      gGlass = band * max(side * (1.0 - pillar), screens);
      // Tail lamps, left on.
      gLamp = step(vObj.x, -2.1) * smoothstep(0.6, 0.63, vObj.y) * (1.0 - smoothstep(0.8, 0.83, vObj.y)) * step(0.42, abs(vObj.z));
      // Head lamps: clear lenses.
      float head = step(2.08, vObj.x) * smoothstep(0.58, 0.61, vObj.y) * (1.0 - smoothstep(0.76, 0.79, vObj.y)) * step(0.4, abs(vObj.z));
      // Bumpers and sills in dark plastic.
      float trim = 1.0 - smoothstep(0.43, 0.46, vObj.y);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012), trim);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.008, 0.014, 0.012), gGlass);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5, 0.52, 0.5), head);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.25, 0.01, 0.01), gLamp);
    }`,
  );
  const body = new THREE.InstancedMesh(carBodyGeometry(), paint, cars.length);

  const tyre = new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.85, metalness: 0 });
  patchForCity(
    tyre,
    shared,
    'matrix-car-wheel',
    /* glsl */ `{
      // Alloy in the middle of the tyre.
      float hub = 1.0 - smoothstep(0.2, 0.22, length(vObj.xz));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.32, 0.34, 0.34), hub * step(0.5, abs(vObjN.y)));
      gGlass = 0.0;
      gLamp = 0.0;
    }`,
  );
  const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.22, 20);
  const wheels = new THREE.InstancedMesh(wheelGeo, tyre, cars.length * 4);

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  cars.forEach((car, i) => {
    dummy.position.set(car.x, 0, car.z);
    dummy.rotation.set(0, car.yaw, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    body.setMatrixAt(i, dummy.matrix);
    body.setColorAt(i, color.setRGB(car.paint[0], car.paint[1], car.paint[2]));
    const cos = Math.cos(car.yaw);
    const sin = Math.sin(car.yaw);
    [
      [1.36, 0.78],
      [1.36, -0.78],
      [-1.36, 0.78],
      [-1.36, -0.78],
    ].forEach(([lx, lz], k) => {
      dummy.position.set(car.x + lx * cos + lz * sin, 0.34, car.z - lx * sin + lz * cos);
      // The cylinder's axis is y; lay it across the car.
      dummy.rotation.set(Math.PI / 2, car.yaw, 0, 'YXZ');
      dummy.updateMatrix();
      wheels.setMatrixAt(i * 4 + k, dummy.matrix);
    });
  });
  body.instanceMatrix.needsUpdate = true;
  wheels.instanceMatrix.needsUpdate = true;
  if (body.instanceColor) body.instanceColor.needsUpdate = true;
  body.frustumCulled = false;
  wheels.frustumCulled = false;
  group.add(body, wheels);
  return group;
}

export function createLampCones(shared: SharedUniforms): THREE.InstancedMesh {
  const height = LAMP_HEIGHT - 0.25;
  const geometry = new THREE.ConeGeometry(3.6, height, 24, 1, true);
  const mesh = new THREE.InstancedMesh(geometry, createLampConeMaterial(shared), LAMPS.length);
  const m = new THREE.Matrix4();
  LAMPS.forEach((lamp, i) => {
    m.makeTranslation(lamp.hx, height / 2, lamp.hz);
    mesh.setMatrixAt(i, m);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return mesh;
}

export function createRain(shared: SharedUniforms, count: number): THREE.LineSegments {
  const boxSize = 64;
  const height = 26;
  const rng = mulberry32(7);
  const base = new Float32Array(count * 2 * 3);
  const speed = new Float32Array(count * 2);
  const end = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const x = rng() * boxSize;
    const y = rng() * height;
    const z = rng() * boxSize;
    const v = 22 + rng() * 14;
    for (let k = 0; k < 2; k++) {
      base.set([x, y, z], (i * 2 + k) * 3);
      speed[i * 2 + k] = v;
      end[i * 2 + k] = k;
    }
  }
  const geometry = new THREE.BufferGeometry();
  // "position" is unused by the shader but three needs it to size the draw call.
  geometry.setAttribute('position', new THREE.BufferAttribute(base, 3));
  geometry.setAttribute('aBase', new THREE.BufferAttribute(base, 3));
  geometry.setAttribute('aSpeed', new THREE.BufferAttribute(speed, 1));
  geometry.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
  const rain = new THREE.LineSegments(geometry, createRainMaterial(shared, boxSize, height));
  rain.frustumCulled = false;
  rain.renderOrder = 6;
  return rain;
}

/* ------------------------------------------------------------------ */
/* Billboards: the core stack, lit and impossible to miss               */
/* ------------------------------------------------------------------ */

function drawBillboard(sign: CoreSign, index: number, total: number, fontFamily: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 448;
  const ctx = canvas.getContext('2d')!;
  const bg = ctx.createLinearGradient(0, 0, 0, 448);
  bg.addColorStop(0, '#04190e');
  bg.addColorStop(1, '#020b06');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1024, 448);
  // LED pitch.
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  for (let y = 0; y < 448; y += 4) ctx.fillRect(0, y, 1024, 1);
  ctx.strokeStyle = '#3dff8b';
  ctx.lineWidth = 6;
  ctx.strokeRect(14, 14, 996, 420);
  ctx.fillStyle = '#3dff8b';
  ctx.fillRect(14, 14, 20, 420);

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = `500 30px ${fontFamily}`;
  ctx.fillStyle = '#3dff8b';
  ctx.fillText(`CORE STACK  ${String(index + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`, 64, 62);

  const name = sign.name.toUpperCase();
  let fontSize = 210;
  do {
    ctx.font = `700 ${fontSize}px ${fontFamily}`;
    fontSize -= 8;
  } while (ctx.measureText(name).width > 900 && fontSize > 60);
  ctx.shadowColor = '#3dff8b';
  ctx.shadowBlur = 34;
  ctx.fillStyle = '#f4fff8';
  ctx.fillText(name, 60, 222);
  ctx.shadowBlur = 0;

  let detailSize = 40;
  do {
    ctx.font = `500 ${detailSize}px ${fontFamily}`;
    detailSize -= 2;
  } while (ctx.measureText(sign.detail).width > 900 && detailSize > 20);
  ctx.fillStyle = '#9dffc2';
  ctx.fillText(sign.detail, 64, 374);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

export function createBillboards(core: CoreSign[], fontFamily: string): { group: THREE.Group; colliders: Box2[] } {
  const group = new THREE.Group();
  const colliders: Box2[] = [];
  const steel = new THREE.MeshStandardMaterial({ color: 0x1b211f, roughness: 0.55, metalness: 0.6 });
  const { width, height } = BILLBOARD_SIZE;
  BILLBOARD_POSITIONS.forEach(([x, z], i) => {
    const sign = core[i % core.length];
    const board = new THREE.Group();
    board.position.set(x, 0, z);
    for (const px of [-width / 2 + 0.9, width / 2 - 0.9]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 3.1, 8), steel);
      post.position.set(px, 1.55, 0);
      board.add(post);
    }
    const panel = new THREE.Group();
    panel.position.set(0, 2.9 + height / 2, 0);
    panel.rotation.x = -0.42; // leaning back, towards the camera
    const frame = new THREE.Mesh(new THREE.BoxGeometry(width + 0.3, height + 0.3, 0.22), steel);
    frame.position.z = -0.13;
    panel.add(frame);
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      new THREE.MeshBasicMaterial({ map: drawBillboard(sign, i, BILLBOARD_POSITIONS.length, fontFamily), toneMapped: false, fog: false }),
    );
    panel.add(face);
    // Gantry lamps along the top edge.
    for (const lx of [-width / 3, 0, width / 3]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.9), steel);
      arm.position.set(lx, height / 2 + 0.1, 0.4);
      panel.add(arm);
      const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.08, 0.14), new THREE.MeshBasicMaterial({ color: 0xd8ffe6 }));
      bulb.position.set(lx, height / 2 + 0.06, 0.86);
      panel.add(bulb);
    }
    board.add(panel);
    group.add(board);
    colliders.push({ minX: x - width / 2, maxX: x + width / 2, minZ: z - 0.5, maxZ: z + 0.5 });
  });
  return { group, colliders };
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

/** A dark solid with bright edges — the basic building block of every hologram. */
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

export function createLabel(text: string, color: string, fontFamily: string, width = 6.6): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;
  ctx.font = `700 76px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const spaced = text.split('').join(' ');
  const tw = Math.min(980, ctx.measureText(spaced).width + 70);
  ctx.fillStyle = 'rgba(2, 10, 6, 0.78)';
  ctx.fillRect((1024 - tw) / 2, 22, tw, 116);
  ctx.strokeStyle = rgba(color, 0.9);
  ctx.lineWidth = 3;
  ctx.strokeRect((1024 - tw) / 2, 22, tw, 116);
  ctx.fillStyle = rgba(color, 1);
  ctx.fillRect((1024 - tw) / 2, 22, 10, 116);
  ctx.fillStyle = '#f2fff7';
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
  contact: 6.2,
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

  // A parcel riding a scanner beam in front of the spires: the barcode work, in miniature.
  const parcel = new THREE.Mesh(
    new THREE.BoxGeometry(0.8, 0.55, 0.6),
    new THREE.MeshStandardMaterial({ color: 0x8a6a45, roughness: 0.9 }),
  );
  parcel.position.set(-1.6, 0.5, 2.3);
  g.add(parcel);
  const belt = edged(new THREE.BoxGeometry(5.2, 0.18, 0.9), color);
  belt.position.set(0, 0.12, 2.3);
  g.add(belt);
  const scan = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 1.5), glow(new THREE.Color('#ff3b3b'), 0.9));
  scan.position.set(0.6, 1, 2.3);
  g.add(scan);

  return (time) => {
    now.rotation.y = time * 1.4;
    now.position.y = heights[2] + 1.1 + Math.sin(time * 2) * 0.12;
    halo.position.y = now.position.y;
    halo.rotation.set(Math.PI / 2 + Math.sin(time) * 0.4, time * 0.8, 0);
    caps.forEach((cap, i) => {
      (cap.material as THREE.MeshBasicMaterial).color.copy(color).multiplyScalar(0.55 + 0.45 * Math.max(0, Math.sin(time * 1.6 - i * 0.9)));
    });
    const travel = (time * 0.9) % 4.8;
    parcel.position.x = -2.4 + travel;
    (scan.material as THREE.MeshBasicMaterial).opacity = Math.abs(parcel.position.x - 0.6) < 0.5 ? 1 : 0.25;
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

function buildContact(color: THREE.Color, _shared: SharedUniforms, g: THREE.Group, fontFamily: string): Animate {
  // A phone booth on a wet square, and the phone is ringing.
  const steel = new THREE.MeshStandardMaterial({ color: 0x16201c, roughness: 0.45, metalness: 0.7 });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x9fffd0,
    roughness: 0.1,
    metalness: 0.2,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  // Human scale: the landmark group is drawn at 1.2×, so this comes out a little over two metres tall.
  const w = 0.92;
  const h = 2.02;

  const plinth = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.16, w + 0.3), steel);
  plinth.position.y = 0.08;
  g.add(plinth);
  for (const [x, z] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.07, h, 0.07), steel);
    post.position.set((x * w) / 2, h / 2 + 0.16, (z * w) / 2);
    g.add(post);
  }
  for (const y of [0.62, h + 0.1]) {
    const band = new THREE.Mesh(new THREE.BoxGeometry(w + 0.1, 0.08, w + 0.1), steel);
    band.position.y = y;
    g.add(band);
  }
  const panes = new THREE.Mesh(new THREE.BoxGeometry(w, h - 0.62, w), glass);
  panes.position.y = 0.66 + (h - 0.62) / 2;
  g.add(panes);
  const kick = new THREE.Mesh(new THREE.BoxGeometry(w, 0.5, w), steel);
  kick.position.y = 0.4;
  g.add(kick);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.18, 0.2, w + 0.18), steel);
  roof.position.y = h + 0.24;
  g.add(roof);

  // Lit sign band under the roof.
  const signCanvas = document.createElement('canvas');
  signCanvas.width = 256;
  signCanvas.height = 48;
  const sctx = signCanvas.getContext('2d')!;
  sctx.fillStyle = '#eafff2';
  sctx.fillRect(0, 0, 256, 48);
  sctx.fillStyle = '#06140c';
  sctx.font = `700 30px ${fontFamily}`;
  sctx.textAlign = 'center';
  sctx.textBaseline = 'middle';
  sctx.fillText('TELEPHONE', 128, 26);
  const signTexture = new THREE.CanvasTexture(signCanvas);
  signTexture.colorSpace = THREE.SRGBColorSpace;
  for (let i = 0; i < 4; i++) {
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(w, 0.2), new THREE.MeshBasicMaterial({ map: signTexture }));
    const a = (i * Math.PI) / 2;
    sign.position.set(Math.sin(a) * (w / 2 + 0.05), h - 0.06, Math.cos(a) * (w / 2 + 0.05));
    sign.rotation.y = a;
    g.add(sign);
  }

  // Inside: a strip light, the phone and its handset.
  const tube = new THREE.Mesh(new THREE.BoxGeometry(w * 0.7, 0.04, 0.12), glow(new THREE.Color('#e8fff0')));
  tube.position.y = h - 0.04;
  g.add(tube);
  const interior = new THREE.PointLight(0xd8ffe6, 6, 6, 2);
  interior.position.y = h - 0.4;
  g.add(interior);
  const phone = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.44, 0.14), new THREE.MeshStandardMaterial({ color: 0x080a09, roughness: 0.4, metalness: 0.5 }));
  phone.position.set(0, 1.22, -w / 2 + 0.12);
  g.add(phone);
  const handset = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.3, 0.07), new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.3 }));
  handset.position.set(-0.2, 1.25, -w / 2 + 0.17);
  g.add(handset);
  const ringLamp = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 10), glow(color));
  ringLamp.position.y = h + 0.45;
  g.add(ringLamp);

  // The ring, made visible.
  const waves: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const wave = ring(0.95, 1, color, 1);
    wave.position.y = h + 0.45;
    g.add(wave);
    waves.push(wave);
  }

  return (time) => {
    // Two rings, a pause — like a real phone.
    const cycle = time % 3;
    const ringing = cycle < 0.7 || (cycle > 1 && cycle < 1.7);
    waves.forEach((wave, i) => {
      const t = (time * 0.6 + i / waves.length) % 1;
      const s = 0.3 + t * 2.4;
      wave.scale.set(s, 1, s);
      (wave.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.7;
    });
    handset.rotation.z = ringing ? Math.sin(time * 60) * 0.07 : 0;
    ringLamp.scale.setScalar(ringing ? 1.5 : 0.8);
    interior.intensity = 9 + (ringing ? Math.sin(time * 40) * 2 : 0);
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
    contact: () => buildContact(color, shared, structure, fontFamily),
    cv: () => buildCv(color, shared, structure, fontFamily),
  };
  const animate = builders[node.id]();

  // Strip of light set into the rim of the plaza.
  const rim = ring(PLAZA_RADIUS - 0.62, PLAZA_RADIUS - 0.38, color, 0.75);
  rim.position.y = 0.03;
  group.add(rim);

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
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#d8ffe6') }),
    SHARD_POSITIONS.length,
  );
  mesh.frustumCulled = false;
  const taken = SHARD_POSITIONS.map((_, i) => alreadyTaken.includes(i));
  const dummy = new THREE.Object3D();
  const update = (time: number) => {
    SHARD_POSITIONS.forEach(([x, z], i) => {
      dummy.position.set(x, 1 + Math.sin(time * 2.2 + i) * 0.14, z);
      dummy.rotation.set(0, time * 1.8 + i, 0);
      dummy.scale.set(taken[i] ? 0 : 0.5, taken[i] ? 0 : 0.8, taken[i] ? 0 : 0.5);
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

/** Pulses of light running under the centre line of every street, in the colour of the node they lead to. */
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
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.3, 0.06, 0.3), new THREE.MeshBasicMaterial(), lanes.length);
  mesh.frustumCulled = false;
  const dummy = new THREE.Object3D();
  lanes.forEach((lane, i) => mesh.setColorAt(i, lane.color.clone().lerp(new THREE.Color('#ffffff'), 0.35)));
  const update = (time: number) => {
    lanes.forEach((lane, i) => {
      const [x, z] = pointAlong(lane.road, (lane.offset + time * lane.speed) % lane.length);
      dummy.position.set(x, 0.08, z);
      dummy.rotation.y = Math.PI / 4;
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  };
  update(0);
  return { mesh, update };
}
