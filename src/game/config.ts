/**
 * Map layout of the playable CV at /matrix.
 *
 * World axes: +x is east (screen right), +z is south (towards the camera).
 * Each site section is a "node" on the map; the roads are the circuit traces
 * that lead to it from the spawn plaza, plus one ring road joining neighbours.
 */

export type NodeId = 'about' | 'experience' | 'projects' | 'skills' | 'github' | 'contact' | 'cv';

export interface NodeDef {
  id: NodeId;
  /** Section number, as on the main site ("01 / about"). */
  index: string;
  label: string;
  /** Name of the landmark standing on the plaza. */
  landmark: string;
  /** One line shown in the HUD while standing on the plaza. */
  hint: string;
  color: string;
  x: number;
  z: number;
}

export const NODES: NodeDef[] = [
  {
    id: 'about',
    index: '01',
    label: 'About',
    landmark: 'Identity Core',
    hint: 'Who is behind this construct',
    color: '#3dff8b',
    x: -48,
    z: 2,
  },
  {
    id: 'experience',
    index: '02',
    label: 'Experience',
    landmark: 'Timeline Spires',
    hint: 'Roles, shipped work, production systems',
    color: '#fbbf24',
    x: -34,
    z: -34,
  },
  {
    id: 'projects',
    index: '03',
    label: 'Projects',
    landmark: 'The Forge',
    hint: 'Products and experiments built end to end',
    color: '#38bdf8',
    x: 0,
    z: -48,
  },
  {
    id: 'skills',
    index: '04',
    label: 'Skills',
    landmark: 'Stack Equalizer',
    hint: 'Languages, frameworks, hardware integrations',
    color: '#f472b6',
    x: 34,
    z: -34,
  },
  {
    id: 'github',
    index: '05',
    label: 'GitHub',
    landmark: 'Commit Wall',
    hint: 'Live numbers from github.com/CotNeo',
    color: '#c4b5fd',
    x: 48,
    z: 2,
  },
  {
    id: 'contact',
    index: '06',
    label: 'Contact',
    landmark: 'The Phone Booth',
    hint: 'Pick up — open a channel',
    color: '#ff5252',
    x: 30,
    z: 38,
  },
  {
    id: 'cv',
    index: '07',
    label: 'CV',
    landmark: 'The Archive',
    hint: 'Take the PDF with you',
    color: '#f1f5f9',
    x: -30,
    z: 38,
  },
];

export const NODE_BY_ID = Object.fromEntries(NODES.map((n) => [n.id, n])) as Record<NodeId, NodeDef>;

export const SPAWN = { x: 0, z: 0 };

/** The player cannot walk further than this from the origin on either axis. */
export const WORLD_LIMIT = 64;
/** Half-size of the square covered by the road texture and the minimap. */
export const MAP_EXTENT = 80;

export const PLAZA_RADIUS = 8;
/** Streets: asphalt from the centre line out to ROAD_HALF, pavement out to SIDEWALK_HALF. */
export const ROAD_HALF = 3.2;
export const SIDEWALK_HALF = 4.9;
export const SPAWN_RADIUS = 6;
/** Solid core of every landmark. */
export const LANDMARK_RADIUS = 4;
/** The access pad sits this far from the node centre, on the side facing the spawn. */
export const PAD_DISTANCE = 6.1;
export const PAD_RADIUS = 1.45;

export const BASE_COLOR = '#3dff8b';

export type Pt = [number, number];

/** Trace from the spawn plaza to each node. */
export const SPOKES: Record<NodeId, Pt[]> = {
  about: [
    [0, 0],
    [-28, 0],
    [-30, 2],
    [-48, 2],
  ],
  experience: [
    [0, 0],
    [-34, -34],
  ],
  projects: [
    [0, 0],
    [0, -48],
  ],
  skills: [
    [0, 0],
    [34, -34],
  ],
  github: [
    [0, 0],
    [28, 0],
    [30, 2],
    [48, 2],
  ],
  contact: [
    [0, 0],
    [0, 12],
    [26, 38],
    [30, 38],
  ],
  cv: [
    [0, 0],
    [0, 12],
    [-26, 38],
    [-30, 38],
  ],
};

/** Ring road, clockwise from About. */
export const RING: Pt[][] = [
  [
    [-48, 2],
    [-48, -20],
    [-34, -34],
  ],
  [
    [-34, -34],
    [-20, -48],
    [0, -48],
  ],
  [
    [0, -48],
    [20, -48],
    [34, -34],
  ],
  [
    [34, -34],
    [48, -20],
    [48, 2],
  ],
  [
    [48, 2],
    [48, 20],
    [30, 38],
  ],
  [
    [30, 38],
    [-30, 38],
  ],
  [
    [-30, 38],
    [-48, 20],
    [-48, 2],
  ],
];

export const ALL_ROADS: Pt[][] = [...Object.values(SPOKES), ...RING];

/** Unit vector from a node towards the spawn plaza (the side its access pad is on). */
export function towardsSpawn(node: NodeDef): Pt {
  const dx = SPAWN.x - node.x;
  const dz = SPAWN.z - node.z;
  const len = Math.hypot(dx, dz) || 1;
  return [dx / len, dz / len];
}

export function padPosition(node: NodeDef): Pt {
  const [ux, uz] = towardsSpawn(node);
  return [node.x + ux * PAD_DISTANCE, node.z + uz * PAD_DISTANCE];
}

/** Where a warp drops the player: on the plaza edge, facing the landmark, off the pad. */
export function arrivalPosition(node: NodeDef): Pt {
  const [ux, uz] = towardsSpawn(node);
  return [node.x + ux * (PLAZA_RADIUS + 0.4), node.z + uz * (PLAZA_RADIUS + 0.4)];
}

export function polylineLength(points: Pt[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  }
  return total;
}

/** Point at `distance` along a polyline (clamped to its ends). */
export function pointAlong(points: Pt[], distance: number): Pt {
  let left = Math.max(0, distance);
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1];
    const [bx, bz] = points[i];
    const seg = Math.hypot(bx - ax, bz - az);
    if (left <= seg) {
      const t = seg === 0 ? 0 : left / seg;
      return [ax + (bx - ax) * t, az + (bz - az) * t];
    }
    left -= seg;
  }
  return points[points.length - 1];
}

export function distanceToSegment(px: number, pz: number, a: Pt, b: Pt): number {
  const abx = b[0] - a[0];
  const abz = b[1] - a[1];
  const len2 = abx * abx + abz * abz;
  let t = len2 === 0 ? 0 : ((px - a[0]) * abx + (pz - a[1]) * abz) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (a[0] + abx * t), pz - (a[1] + abz * t));
}

export function distanceToRoads(px: number, pz: number): number {
  let best = Infinity;
  for (const road of ALL_ROADS) {
    for (let i = 1; i < road.length; i++) {
      const d = distanceToSegment(px, pz, road[i - 1], road[i]);
      if (d < best) best = d;
    }
  }
  return best;
}

/** Small deterministic PRNG so the city is the same on every visit. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Data shards to collect: two on every spoke, one on every ring segment and a
 * few tucked between the towers. Positions are fixed so progress can be saved by index.
 */
export const SHARD_POSITIONS: Pt[] = (() => {
  const out: Pt[] = [];
  for (const node of NODES) {
    const spoke = SPOKES[node.id];
    const len = polylineLength(spoke);
    out.push(pointAlong(spoke, len * 0.38));
    out.push(pointAlong(spoke, len * 0.66));
  }
  for (const seg of RING) {
    out.push(pointAlong(seg, polylineLength(seg) * 0.5));
  }
  out.push([-58, -52], [58, -52], [0, 58]);
  return out;
})();

/** Billboards carrying the core stack, placed in the wedges between the streets around the spawn. */
export const BILLBOARD_SIZE = { width: 6.4, height: 2.8 };
export const BILLBOARD_POSITIONS: Pt[] = [
  [-17.5, -5.6],
  [17.5, -5.6],
  [-11.5, 10.5],
  [11.5, 10.5],
  [-9.3, -20.6],
  [9.3, -20.6],
];

/** Container yard next to the Experience plaza: [x, z, stack height]. */
export const CONTAINER_STACKS: [number, number, number][] = [
  [-44.5, -43.2, 2],
  [-51.3, -43.2, 1],
  [-44.5, -46.4, 3],
  [-51.3, -46.4, 2],
  [-44.5, -49.6, 1],
  [-51.3, -49.6, 2],
];
export const CONTAINER_SIZE = { length: 6.1, height: 2.6, width: 2.45 };

export interface Lamp {
  /** Foot of the post. */
  x: number;
  z: number;
  /** Where the lamp head hangs — over the edge of the street. */
  hx: number;
  hz: number;
}

/** Street lamps: every dozen metres along each street, alternating sides. */
export const LAMPS: Lamp[] = (() => {
  const lamps: Lamp[] = [];
  const offset = SIDEWALK_HALF - 0.6;
  for (const road of ALL_ROADS) {
    const length = polylineLength(road);
    let side = 1;
    for (let d = 7; d < length - 4; d += 12) {
      const [ax, az] = pointAlong(road, d - 0.5);
      const [bx, bz] = pointAlong(road, d + 0.5);
      const len = Math.hypot(bx - ax, bz - az) || 1;
      const nx = (-(bz - az) / len) * side;
      const nz = ((bx - ax) / len) * side;
      const [cx, cz] = pointAlong(road, d);
      const x = cx + nx * offset;
      const z = cz + nz * offset;
      side = -side;
      if (Math.hypot(x - SPAWN.x, z - SPAWN.z) < SPAWN_RADIUS + 2.5) continue;
      if (NODES.some((n) => Math.hypot(x - n.x, z - n.z) < PLAZA_RADIUS + 1.2)) continue;
      if (distanceToRoads(x, z) < offset - 0.3) continue;
      if (lamps.some((l) => Math.hypot(l.x - x, l.z - z) < 5)) continue;
      lamps.push({ x, z, hx: cx + nx * (offset - 1.5), hz: cz + nz * (offset - 1.5) });
    }
  }
  return lamps;
})();
