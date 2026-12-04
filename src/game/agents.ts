import * as THREE from 'three';
import { NODES, PLAZA_RADIUS, RING, SPAWN, SPAWN_RADIUS, pointAlong, polylineLength, type Pt } from './config';

/**
 * Agents: programs in dark suits that patrol the ring road and hunt the player.
 *
 *  patrol → (sees the player) → chase: closes in, fires at range, strikes up close
 *  chase  → (loses sight for a while, or the player reaches a plaza) → search → patrol
 *  any    → (hit) → stunned → chase        any → (out of health) → down → respawn later
 *
 * Plazas are safe ground: an agent never steps onto one, and gives up on a
 * player who is standing there.
 */

export interface AgentDeps {
  /** True when a body of the given radius cannot stand at (x, z). */
  blocked: (x: number, z: number, radius: number) => boolean;
  /** True when nothing solid lies between the two points. */
  lineOfSight: (ax: number, az: number, bx: number, bz: number) => boolean;
  onShot: (x: number, z: number) => void;
  onPlayerHit: (damage: number, kind: 'bullet' | 'melee') => void;
  onAgentHit: (x: number, z: number, heavy: boolean) => void;
  onAgentDown: (x: number, z: number, total: number) => void;
  onSpotted: () => void;
}

export interface PlayerState {
  x: number;
  z: number;
  /** Mid-dodge: nothing can touch them. */
  untouchable: boolean;
  /** Standing on a plaza. */
  safe: boolean;
  alive: boolean;
}

type Mode = 'patrol' | 'chase' | 'search' | 'down';

const AGENT_RADIUS = 0.6;
const PATROL_SPEED = 3.4;
const CHASE_SPEED = 10.6;
const SIGHT = 19;
const BULLET_SPEED = 30;
const BULLET_LIFE = 1.25;
const MAX_BULLETS = 28;
const AGENT_HP = 4;

export function inSafeZone(x: number, z: number, margin = 0.6): boolean {
  if (Math.hypot(x - SPAWN.x, z - SPAWN.z) < SPAWN_RADIUS + margin) return true;
  for (const node of NODES) {
    if (Math.hypot(x - node.x, z - node.z) < PLAZA_RADIUS + margin) return true;
  }
  return false;
}

interface Figure {
  group: THREE.Group;
  body: THREE.Group;
  legs: THREE.Group[];
  arms: THREE.Group[];
  materials: THREE.MeshStandardMaterial[];
  laser: THREE.Mesh;
  flash: THREE.Mesh;
}

function createFigure(): Figure {
  const group = new THREE.Group();
  const body = new THREE.Group();
  body.scale.setScalar(1.42);
  group.add(body);

  const suit = new THREE.MeshStandardMaterial({ color: 0x0c0e11, roughness: 0.55, metalness: 0.15 });
  const shirt = new THREE.MeshStandardMaterial({ color: 0xcfd6d2, roughness: 0.8 });
  const tie = new THREE.MeshStandardMaterial({ color: 0x0c1f15, roughness: 0.6 });
  const shoe = new THREE.MeshStandardMaterial({ color: 0x040404, roughness: 0.3, metalness: 0.4 });
  const skin = new THREE.MeshStandardMaterial({ color: 0xc9a48c, roughness: 0.75 });
  const hair = new THREE.MeshStandardMaterial({ color: 0x1a140f, roughness: 0.55 });
  const lens = new THREE.MeshStandardMaterial({ color: 0x010101, roughness: 0.05, metalness: 1 });
  const gunMetal = new THREE.MeshStandardMaterial({ color: 0x0a0a0b, roughness: 0.3, metalness: 0.9 });
  const materials = [suit, shirt, tie, shoe, skin, hair, lens, gunMetal];

  const legs = [-0.12, 0.12].map((x) => {
    const leg = new THREE.Group();
    leg.position.set(x, 0.9, 0);
    const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.095, 0.62, 4, 8), suit);
    shin.position.y = -0.42;
    leg.add(shin);
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.13, 0.34), shoe);
    foot.position.set(0, -0.83, 0.06);
    leg.add(foot);
    body.add(leg);
    return leg;
  });

  const jacket = new THREE.Mesh(new THREE.CapsuleGeometry(0.235, 0.46, 4, 12), suit);
  jacket.position.y = 1.3;
  jacket.scale.set(1.08, 1, 0.82);
  body.add(jacket);
  const shirtFront = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.36, 0.03), shirt);
  shirtFront.position.set(0, 1.47, 0.19);
  body.add(shirtFront);
  const tieMesh = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.34, 0.03), tie);
  tieMesh.position.set(0, 1.45, 0.205);
  body.add(tieMesh);
  const shoulders = new THREE.Mesh(new THREE.CapsuleGeometry(0.125, 0.4, 4, 8), suit);
  shoulders.rotation.z = Math.PI / 2;
  shoulders.position.y = 1.58;
  body.add(shoulders);

  const arms = [-0.35, 0.35].map((x, i) => {
    const arm = new THREE.Group();
    arm.position.set(x, 1.57, 0);
    const sleeve = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.6, 4, 8), suit);
    sleeve.position.y = -0.36;
    arm.add(sleeve);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.068, 8, 6), skin);
    hand.position.y = -0.76;
    arm.add(hand);
    if (i === 1) {
      // Sidearm in the right hand, pointing along the arm.
      const gun = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.34, 0.1), gunMetal);
      gun.position.set(0, -0.93, 0.03);
      arm.add(gun);
    }
    body.add(arm);
    return arm;
  });

  const head = new THREE.Group();
  head.position.y = 1.93;
  body.add(head);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.14, 8), skin);
  neck.position.y = -0.17;
  head.add(neck);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 12), skin);
  skull.scale.set(0.92, 1.08, 1);
  head.add(skull);
  const hairCap = new THREE.Mesh(new THREE.SphereGeometry(0.178, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.42), hair);
  hairCap.rotation.x = -0.2;
  hairCap.position.y = 0.012;
  head.add(hairCap);
  const shades = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.055, 0.03), lens);
  shades.position.set(0, 0.025, 0.155);
  head.add(shades);
  // The earpiece: a pale coil running down behind the right ear.
  const earpiece = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.2, 5), shirt);
  earpiece.position.set(0.165, -0.08, -0.02);
  head.add(earpiece);

  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.8, 24).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.5, depthWrite: false }),
  );
  shadow.position.y = 0.03;
  group.add(shadow);

  // Aiming line, shown for a moment before every shot — the warning to move.
  const laserGeo = new THREE.BoxGeometry(0.035, 0.035, 1);
  laserGeo.translate(0, 0, 0.5);
  const laser = new THREE.Mesh(
    laserGeo,
    new THREE.MeshBasicMaterial({ color: 0xff2a2a, transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  laser.visible = false;
  const flash = new THREE.Mesh(new THREE.SphereGeometry(0.26, 8, 6), new THREE.MeshBasicMaterial({ color: 0xfff1c9 }));
  flash.visible = false;

  return { group, body, legs, arms, materials, laser, flash };
}

interface Agent {
  figure: Figure;
  route: Pt[];
  routeLength: number;
  along: number;
  direction: 1 | -1;
  mode: Mode;
  x: number;
  z: number;
  heading: number;
  hp: number;
  stride: number;
  stun: number;
  knockX: number;
  knockZ: number;
  sees: boolean;
  sightTimer: number;
  lostFor: number;
  fireIn: number;
  aim: number;
  aimX: number;
  aimZ: number;
  punchIn: number;
  windup: number;
  stuck: number;
  swerve: number;
  swerveSign: 1 | -1;
  searchX: number;
  searchZ: number;
  respawnIn: number;
  fade: number;
  flashFor: number;
  hurt: number;
}

interface Bullet {
  x: number;
  z: number;
  vx: number;
  vz: number;
  life: number;
}

export class AgentSystem {
  readonly group = new THREE.Group();
  /** How many agents have been taken apart so far. */
  downed = 0;

  private readonly agents: Agent[] = [];
  private readonly bullets: Bullet[] = [];
  private readonly bulletMesh: THREE.InstancedMesh;
  private readonly trailMesh: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();
  private readonly derez = new THREE.MeshBasicMaterial({ color: 0x3dff8b, wireframe: true, transparent: true, opacity: 0.9 });
  private codeView = false;
  private wasChasing = false;

  constructor(
    private readonly deps: AgentDeps,
    count: number,
  ) {
    const margin = PLAZA_RADIUS + 3;
    for (let i = 0; i < count; i++) {
      const route = RING[(i * 3) % RING.length];
      const routeLength = polylineLength(route);
      const figure = createFigure();
      this.group.add(figure.group, figure.laser, figure.flash);
      const along = margin + ((i * 0.37) % 1) * (routeLength - margin * 2);
      const [x, z] = pointAlong(route, along);
      this.agents.push({
        figure,
        route,
        routeLength,
        along,
        direction: i % 2 === 0 ? 1 : -1,
        mode: 'patrol',
        x,
        z,
        heading: 0,
        hp: AGENT_HP,
        stride: i,
        stun: 0,
        knockX: 0,
        knockZ: 0,
        sees: false,
        sightTimer: i * 0.07,
        lostFor: 0,
        fireIn: 1.2 + i * 0.3,
        aim: 0,
        aimX: 0,
        aimZ: 0,
        punchIn: 0,
        windup: 0,
        stuck: 0,
        swerve: 0,
        swerveSign: 1,
        searchX: x,
        searchZ: z,
        respawnIn: 0,
        fade: 1,
        flashFor: 0,
        hurt: 0,
      });
    }

    const bulletGeo = new THREE.BoxGeometry(0.1, 0.1, 0.8);
    this.bulletMesh = new THREE.InstancedMesh(bulletGeo, new THREE.MeshBasicMaterial({ color: 0xfff3cf }), MAX_BULLETS);
    const trailGeo = new THREE.BoxGeometry(0.04, 0.04, 1);
    trailGeo.translate(0, 0, -0.5);
    this.trailMesh = new THREE.InstancedMesh(
      trailGeo,
      new THREE.MeshBasicMaterial({ color: 0xffe2a1, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending }),
      MAX_BULLETS,
    );
    this.bulletMesh.frustumCulled = false;
    this.trailMesh.frustumCulled = false;
    this.bulletMesh.count = 0;
    this.trailMesh.count = 0;
    this.group.add(this.bulletMesh, this.trailMesh);
    this.place();
  }

  /** True while at least one agent is actively hunting the player. */
  get chasing(): boolean {
    return this.agents.some((a) => a.mode === 'chase');
  }

  positions(): { x: number; z: number; chasing: boolean }[] {
    return this.agents.filter((a) => a.mode !== 'down').map((a) => ({ x: a.x, z: a.z, chasing: a.mode === 'chase' }));
  }

  /** In code view agents show up as what they are: hostile processes, glowing red. */
  setCodeView(on: boolean): void {
    this.codeView = on;
    for (const agent of this.agents) this.tint(agent);
  }

  /** Everyone forgets the player and walks back to their beat. Bullets in the air vanish. */
  standDown(): void {
    for (const agent of this.agents) {
      if (agent.mode === 'chase' || agent.mode === 'search') {
        agent.mode = 'search';
        [agent.searchX, agent.searchZ] = pointAlong(agent.route, agent.along);
      }
      agent.aim = 0;
      agent.windup = 0;
      agent.lostFor = 0;
    }
    this.bullets.length = 0;
  }

  /**
   * The player throws a strike from (x, z) facing `heading`. Returns how many agents it connected with.
   * A heavy strike does double damage and sends them further.
   */
  strike(x: number, z: number, heading: number, heavy: boolean): number {
    let hits = 0;
    const fx = Math.sin(heading);
    const fz = Math.cos(heading);
    for (const agent of this.agents) {
      if (agent.mode === 'down') continue;
      const dx = agent.x - x;
      const dz = agent.z - z;
      const dist = Math.hypot(dx, dz);
      if (dist > 3) continue;
      if (dist > 0.8 && (dx * fx + dz * fz) / dist < 0.25) continue;
      hits++;
      agent.hp -= heavy ? 2 : 1;
      agent.stun = heavy ? 0.85 : 0.5;
      agent.hurt = 0.18;
      agent.aim = 0;
      agent.windup = 0;
      const push = (heavy ? 15 : 9) / Math.max(dist, 0.5);
      agent.knockX = dx * push;
      agent.knockZ = dz * push;
      if (agent.mode !== 'chase') {
        agent.mode = 'chase';
        agent.lostFor = 0;
      }
      this.deps.onAgentHit(agent.x, agent.z, heavy);
      if (agent.hp <= 0) {
        agent.mode = 'down';
        agent.fade = 1;
        agent.respawnIn = 24 + Math.random() * 14;
        this.downed++;
        for (const mesh of this.meshes(agent)) mesh.material = this.derez;
        this.deps.onAgentDown(agent.x, agent.z, this.downed);
      }
    }
    return hits;
  }

  /** Nearest living agent within `range`, for turning the player towards what they are hitting. */
  nearest(x: number, z: number, range: number): { x: number; z: number } | null {
    let best: Agent | null = null;
    let bestDist = range;
    for (const agent of this.agents) {
      if (agent.mode === 'down') continue;
      const d = Math.hypot(agent.x - x, agent.z - z);
      if (d < bestDist) {
        best = agent;
        bestDist = d;
      }
    }
    return best ? { x: best.x, z: best.z } : null;
  }

  update(dt: number, time: number, player: PlayerState, enabled: boolean): void {
    for (const agent of this.agents) {
      if (agent.mode === 'down') this.updateDown(agent, dt, player);
      else this.updateAgent(agent, dt, player, enabled);
    }
    this.updateBullets(dt, player);
    this.place();

    const chasing = enabled && this.chasing;
    if (chasing && !this.wasChasing) this.deps.onSpotted();
    this.wasChasing = chasing;
    void time;
  }

  dispose(): void {
    this.derez.dispose();
  }

  /* ------------------------------------------------------------------ */

  private meshes(agent: Agent): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    agent.figure.body.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) out.push(obj as THREE.Mesh);
    });
    return out;
  }

  private tint(agent: Agent): void {
    const hurt = agent.hurt > 0;
    for (const material of agent.figure.materials) {
      material.emissive.setHex(hurt ? 0xffffff : this.codeView ? 0xff2424 : 0x000000);
      material.emissiveIntensity = hurt ? 0.9 : this.codeView ? 0.75 : 0;
    }
  }

  private move(agent: Agent, vx: number, vz: number, dt: number): number {
    const beforeX = agent.x;
    const beforeZ = agent.z;
    const nx = agent.x + vx * dt;
    if (!this.deps.blocked(nx, agent.z, AGENT_RADIUS) && !inSafeZone(nx, agent.z, 0.9)) agent.x = nx;
    const nz = agent.z + vz * dt;
    if (!this.deps.blocked(agent.x, nz, AGENT_RADIUS) && !inSafeZone(agent.x, nz, 0.9)) agent.z = nz;
    return Math.hypot(agent.x - beforeX, agent.z - beforeZ);
  }

  private updateAgent(agent: Agent, dt: number, player: PlayerState, enabled: boolean): void {
    const dx = player.x - agent.x;
    const dz = player.z - agent.z;
    const dist = Math.hypot(dx, dz) || 0.0001;
    let speed = 0;

    if (agent.hurt > 0) {
      agent.hurt -= dt;
      this.tint(agent);
    }

    // Line of sight is the expensive question, so each agent only asks it a few times a second.
    agent.sightTimer -= dt;
    if (agent.sightTimer <= 0) {
      agent.sightTimer = 0.16;
      agent.sees =
        enabled && player.alive && !player.safe && dist < SIGHT + (agent.mode === 'chase' ? 9 : 0) && (dist < 5 || this.deps.lineOfSight(agent.x, agent.z, player.x, player.z));
    }

    // Being knocked back takes priority over everything else.
    if (agent.stun > 0) {
      agent.stun -= dt;
      this.move(agent, agent.knockX, agent.knockZ, dt);
      agent.knockX *= Math.max(0, 1 - dt * 7);
      agent.knockZ *= Math.max(0, 1 - dt * 7);
      agent.aim = 0;
      agent.windup = 0;
      this.pose(agent, dt, 0, false, 0);
      return;
    }

    if (agent.mode === 'patrol') {
      agent.along += agent.direction * PATROL_SPEED * dt;
      const margin = PLAZA_RADIUS + 3;
      if (agent.along > agent.routeLength - margin) agent.direction = -1;
      if (agent.along < margin) agent.direction = 1;
      const [tx, tz] = pointAlong(agent.route, agent.along);
      const hx = tx - agent.x;
      const hz = tz - agent.z;
      if (Math.hypot(hx, hz) > 0.01) agent.heading = this.turn(agent.heading, Math.atan2(hx, hz), dt * 6);
      agent.x = tx;
      agent.z = tz;
      speed = PATROL_SPEED;
      if (agent.sees) {
        agent.mode = 'chase';
        agent.lostFor = 0;
        agent.fireIn = 0.7 + Math.random() * 0.6;
      }
    } else if (agent.mode === 'search') {
      // Walk back to the beat; if the player shows up on the way, the hunt is back on.
      const sx = agent.searchX - agent.x;
      const sz = agent.searchZ - agent.z;
      const sd = Math.hypot(sx, sz);
      if (agent.sees) {
        agent.mode = 'chase';
        agent.lostFor = 0;
      } else if (sd < 0.6) {
        agent.mode = 'patrol';
      } else {
        const moved = this.move(agent, (sx / sd) * PATROL_SPEED * 1.6, (sz / sd) * PATROL_SPEED * 1.6, dt);
        agent.heading = this.turn(agent.heading, Math.atan2(sx, sz), dt * 6);
        speed = PATROL_SPEED * 1.6;
        agent.stuck = moved < PATROL_SPEED * dt * 0.4 ? agent.stuck + dt : 0;
        if (agent.stuck > 1.5) {
          // Boxed in: step through the code back onto the route.
          [agent.x, agent.z] = [agent.searchX, agent.searchZ];
          agent.stuck = 0;
        }
      }
    } else {
      speed = this.chase(agent, dt, player, dx, dz, dist);
    }

    this.pose(agent, dt, speed, agent.aim > 0, agent.windup);
  }

  private chase(agent: Agent, dt: number, player: PlayerState, dx: number, dz: number, dist: number): number {
    agent.lostFor = agent.sees ? 0 : agent.lostFor + dt;
    if (agent.lostFor > (player.safe ? 2.2 : 5) || !player.alive) {
      agent.mode = 'search';
      agent.aim = 0;
      agent.windup = 0;
      [agent.searchX, agent.searchZ] = pointAlong(agent.route, agent.along);
      return 0;
    }
    agent.heading = this.turn(agent.heading, Math.atan2(dx, dz), dt * 9);

    // Up close: a wind-up, then the blow lands unless the player has moved.
    if (agent.windup > 0) {
      agent.windup -= dt;
      if (agent.windup <= 0) {
        agent.punchIn = 0.75;
        if (dist < 2.5 && !player.untouchable && player.alive) this.deps.onPlayerHit(13, 'melee');
      }
      return 0;
    }
    agent.punchIn -= dt;
    if (dist < 2 && agent.punchIn <= 0 && player.alive && !player.safe) {
      agent.windup = 0.32;
      agent.aim = 0;
      return 0;
    }

    // At range: the laser shows where the shot will go, then it goes there.
    if (agent.aim > 0) {
      agent.aim -= dt;
      if (agent.aim > 0.2) {
        agent.aimX = player.x;
        agent.aimZ = player.z;
      }
      if (agent.aim <= 0) this.fire(agent);
      return 0;
    }
    agent.fireIn -= dt;
    if (agent.sees && agent.fireIn <= 0 && dist > 5 && dist < 26) {
      agent.aim = 0.55;
      agent.aimX = player.x;
      agent.aimZ = player.z;
      agent.fireIn = 1.5 + Math.random() * 1.1;
      return 0;
    }

    // Otherwise close the distance, swerving around whatever is in the way.
    let ux = dx / dist;
    let uz = dz / dist;
    if (agent.swerve > 0) {
      agent.swerve -= dt;
      const a = 1.15 * agent.swerveSign;
      [ux, uz] = [ux * Math.cos(a) - uz * Math.sin(a), ux * Math.sin(a) + uz * Math.cos(a)];
    }
    if (dist < 1.5) return 0;
    const moved = this.move(agent, ux * CHASE_SPEED, uz * CHASE_SPEED, dt);
    if (moved < CHASE_SPEED * dt * 0.35) {
      agent.stuck += dt;
      if (agent.stuck > 0.3) {
        agent.stuck = 0;
        agent.swerve = 0.7;
        agent.swerveSign = agent.swerveSign === 1 ? -1 : 1;
      }
    } else {
      agent.stuck = 0;
    }
    return CHASE_SPEED;
  }

  private fire(agent: Agent): void {
    if (this.bullets.length >= MAX_BULLETS) return;
    const dx = agent.aimX - agent.x;
    const dz = agent.aimZ - agent.z;
    const d = Math.hypot(dx, dz) || 1;
    this.bullets.push({ x: agent.x + (dx / d) * 0.9, z: agent.z + (dz / d) * 0.9, vx: (dx / d) * BULLET_SPEED, vz: (dz / d) * BULLET_SPEED, life: BULLET_LIFE });
    agent.flashFor = 0.07;
    this.deps.onShot(agent.x, agent.z);
  }

  private updateDown(agent: Agent, dt: number, player: PlayerState): void {
    agent.fade = Math.max(0, agent.fade - dt * 1.3);
    agent.figure.laser.visible = false;
    agent.figure.flash.visible = false;
    agent.respawnIn -= dt;
    if (agent.respawnIn > 0) return;
    // Come back at whichever end of the beat is further from the player.
    const margin = PLAZA_RADIUS + 3;
    const a = pointAlong(agent.route, margin);
    const b = pointAlong(agent.route, agent.routeLength - margin);
    const farA = Math.hypot(a[0] - player.x, a[1] - player.z);
    const farB = Math.hypot(b[0] - player.x, b[1] - player.z);
    if (Math.max(farA, farB) < 26) {
      agent.respawnIn = 4;
      return;
    }
    agent.along = farA > farB ? margin : agent.routeLength - margin;
    [agent.x, agent.z] = farA > farB ? a : b;
    agent.hp = AGENT_HP;
    agent.mode = 'patrol';
    agent.stun = 0;
    agent.fade = 1;
    const figure = createFigure();
    this.group.remove(agent.figure.group, agent.figure.laser, agent.figure.flash);
    this.group.add(figure.group, figure.laser, figure.flash);
    agent.figure = figure;
    this.tint(agent);
  }

  private updateBullets(dt: number, player: PlayerState): void {
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      b.life -= dt;
      b.x += b.vx * dt;
      b.z += b.vz * dt;
      let gone = b.life <= 0 || this.deps.blocked(b.x, b.z, 0.05) || inSafeZone(b.x, b.z, -0.4);
      if (!gone && player.alive && Math.hypot(b.x - player.x, b.z - player.z) < 0.75) {
        gone = true;
        if (!player.untouchable) this.deps.onPlayerHit(15, 'bullet');
      }
      if (gone) this.bullets.splice(i, 1);
    }
  }

  private turn(from: number, to: number, amount: number): number {
    const diff = Math.atan2(Math.sin(to - from), Math.cos(to - from));
    return from + diff * Math.min(1, amount);
  }

  private pose(agent: Agent, dt: number, speed: number, aiming: boolean, windup: number): void {
    const { legs, arms } = agent.figure;
    const run = Math.min(1, speed / CHASE_SPEED);
    agent.stride += dt * (3.5 + run * 10) * (speed > 0.1 ? 1 : 0);
    const swing = Math.sin(agent.stride) * (0.35 + run * 0.45) * (speed > 0.1 ? 1 : 0);
    legs[0].rotation.x = swing;
    legs[1].rotation.x = -swing;
    arms[0].rotation.x = -swing * 0.8;
    // Right arm: level while aiming, cocked back and thrown forward for a strike.
    const target = aiming ? -1.5 : windup > 0 ? -2.1 + (windup / 0.32) * 2.6 : swing * 0.8;
    arms[1].rotation.x += (target - arms[1].rotation.x) * Math.min(1, dt * 18);
    agent.figure.body.rotation.x = run * 0.16;
  }

  private place(): void {
    for (const agent of this.agents) {
      const { group, laser, flash } = agent.figure;
      group.position.set(agent.x, 0, agent.z);
      group.rotation.y = agent.heading;
      if (agent.mode === 'down') {
        // Taken apart: the figure collapses into wireframe and sinks.
        group.visible = agent.fade > 0;
        group.scale.set(1 + (1 - agent.fade) * 0.5, Math.max(0.02, agent.fade), 1 + (1 - agent.fade) * 0.5);
        this.derez.opacity = 0.9;
        continue;
      }
      group.visible = true;
      group.scale.setScalar(1);

      const gunX = agent.x + Math.sin(agent.heading) * 0.9;
      const gunZ = agent.z + Math.cos(agent.heading) * 0.9;
      laser.visible = agent.aim > 0;
      if (laser.visible) {
        const lx = agent.aimX - gunX;
        const lz = agent.aimZ - gunZ;
        laser.position.set(gunX, 2.05, gunZ);
        laser.rotation.y = Math.atan2(lx, lz);
        laser.scale.set(1, 1, Math.hypot(lx, lz) + 3);
        (laser.material as THREE.MeshBasicMaterial).opacity = agent.aim < 0.2 ? 1 : 0.45;
      }
      agent.flashFor -= 1 / 60;
      flash.visible = agent.flashFor > 0;
      flash.position.set(gunX, 2.05, gunZ);
    }

    this.bulletMesh.count = this.bullets.length;
    this.trailMesh.count = this.bullets.length;
    this.bullets.forEach((b, i) => {
      this.dummy.position.set(b.x, 2, b.z);
      this.dummy.rotation.set(0, Math.atan2(b.vx, b.vz), 0);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      this.bulletMesh.setMatrixAt(i, this.dummy.matrix);
      this.dummy.scale.set(1, 1, Math.min(7, (BULLET_LIFE - b.life) * BULLET_SPEED));
      this.dummy.updateMatrix();
      this.trailMesh.setMatrixAt(i, this.dummy.matrix);
    });
    this.bulletMesh.instanceMatrix.needsUpdate = true;
    this.trailMesh.instanceMatrix.needsUpdate = true;
  }
}
