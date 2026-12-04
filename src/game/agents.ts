import * as THREE from 'three';
import { NODES, PLAZA_RADIUS, RING, SPAWN, SPAWN_RADIUS, pointAlong, polylineLength, type Pt } from './config';
import { Humanoid, RESTING_POSE, type HumanoidPose, type Rig } from './characters';

/**
 * Agents: programs in dark suits that patrol the ring road and hunt the player.
 *
 *  patrol → (sees the player) → chase: closes in, fires at range, strikes up close
 *  chase  → (loses sight for a while, or the player reaches a plaza) → search → patrol
 *  any    → (hit) → staggered → chase       any → (out of health) → down → respawn later
 *
 * They are not easy to shoot: an agent that is on the move slips most rounds
 * fired at it. It is exposed while it stands still to aim, while it winds up a
 * punch, and while it is reeling from a hit — and it cannot slip a fist.
 *
 * Plazas are safe ground: an agent never steps onto one, and gives up on a
 * player who is standing there.
 */

export interface AgentDeps {
  /** True when a body of the given radius cannot stand at (x, z). */
  blocked: (x: number, z: number, radius: number) => boolean;
  /** True when nothing solid lies between the two points. */
  lineOfSight: (ax: number, az: number, bx: number, bz: number) => boolean;
  /** Put a round in the air from the agent's muzzle. */
  fire: (x: number, y: number, z: number, dx: number, dz: number) => void;
  onPlayerHit: (damage: number) => void;
  onAgentHit: (x: number, z: number, heavy: boolean) => void;
  onAgentDodge: (x: number, z: number) => void;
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

export const AGENT_RADIUS = 0.42;
const PATROL_SPEED = 1.45;
const CHASE_SPEED = 6.3;
const SIGHT = 14;
const AGENT_HP = 6;
const AIM_SECONDS = 0.6;
const WINDUP_SECONDS = 0.34;

export function inSafeZone(x: number, z: number, margin = 0.6): boolean {
  if (Math.hypot(x - SPAWN.x, z - SPAWN.z) < SPAWN_RADIUS + margin) return true;
  for (const node of NODES) {
    if (Math.hypot(x - node.x, z - node.z) < PLAZA_RADIUS + margin) return true;
  }
  return false;
}

interface Agent {
  body: Humanoid;
  laser: THREE.Mesh;
  pose: HumanoidPose;
  route: Pt[];
  routeLength: number;
  along: number;
  direction: 1 | -1;
  mode: Mode;
  x: number;
  z: number;
  heading: number;
  hp: number;
  speed: number;
  stun: number;
  knockX: number;
  knockZ: number;
  sees: boolean;
  sightTimer: number;
  lostFor: number;
  fireIn: number;
  burst: number;
  aim: number;
  aimX: number;
  aimZ: number;
  punchIn: number;
  windup: number;
  stuck: number;
  swerve: number;
  swerveSign: 1 | -1;
  slip: number;
  slipSign: 1 | -1;
  slipCooldown: number;
  searchX: number;
  searchZ: number;
  respawnIn: number;
  fallen: number;
  hurt: number;
}

export class AgentSystem {
  readonly group = new THREE.Group();
  /** How many agents have been taken apart so far. */
  downed = 0;

  private readonly agents: Agent[] = [];
  private readonly derez = new THREE.MeshBasicMaterial({ color: 0x3dff8b, wireframe: true, transparent: true, opacity: 0.9 });
  private codeView = false;
  private wasChasing = false;

  constructor(
    private readonly deps: AgentDeps,
    rig: Rig | null,
    count: number,
  ) {
    const margin = PLAZA_RADIUS + 3;
    for (let i = 0; i < count; i++) {
      const route = RING[(i * 3) % RING.length];
      const routeLength = polylineLength(route);
      const body = new Humanoid(rig, 'suit');
      // Aiming line, shown for a moment before every shot — the warning to move.
      const laserGeo = new THREE.BoxGeometry(0.018, 0.018, 1);
      laserGeo.translate(0, 0, 0.5);
      const laser = new THREE.Mesh(
        laserGeo,
        new THREE.MeshBasicMaterial({ color: 0xff2a2a, transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      laser.visible = false;
      this.group.add(body.group, laser);
      const along = margin + ((i * 0.37) % 1) * (routeLength - margin * 2);
      const [x, z] = pointAlong(route, along);
      this.agents.push({
        body,
        laser,
        pose: { ...RESTING_POSE },
        route,
        routeLength,
        along,
        direction: i % 2 === 0 ? 1 : -1,
        mode: 'patrol',
        x,
        z,
        heading: 0,
        hp: AGENT_HP,
        speed: 0,
        stun: 0,
        knockX: 0,
        knockZ: 0,
        sees: false,
        sightTimer: i * 0.07,
        lostFor: 0,
        fireIn: 1 + i * 0.3,
        burst: 0,
        aim: 0,
        aimX: 0,
        aimZ: 0,
        punchIn: 0,
        windup: 0,
        stuck: 0,
        swerve: 0,
        swerveSign: 1,
        slip: 0,
        slipSign: 1,
        slipCooldown: 0,
        searchX: x,
        searchZ: z,
        respawnIn: 0,
        fallen: 0,
        hurt: 0,
      });
    }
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

  /** Everyone forgets the player and walks back to their beat. */
  standDown(): void {
    for (const agent of this.agents) {
      if (agent.mode === 'chase' || agent.mode === 'search') {
        agent.mode = 'search';
        [agent.searchX, agent.searchZ] = pointAlong(agent.route, agent.along);
      }
      agent.aim = 0;
      agent.windup = 0;
      agent.burst = 0;
      agent.lostFor = 0;
    }
  }

  /** Nearest living agent within `range`, optionally only those with a clear line from (x, z). */
  nearest(x: number, z: number, range: number, needSight = false): { x: number; z: number } | null {
    let best: Agent | null = null;
    let bestDist = range;
    for (const agent of this.agents) {
      if (agent.mode === 'down') continue;
      const d = Math.hypot(agent.x - x, agent.z - z);
      if (d >= bestDist) continue;
      if (needSight && !this.deps.lineOfSight(x, z, agent.x, agent.z)) continue;
      best = agent;
      bestDist = d;
    }
    return best ? { x: best.x, z: best.z } : null;
  }

  /**
   * The player throws a punch or a kick from (x, z) facing `heading`.
   * Returns how many agents it connected with. Nobody slips a fist.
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
      if (dist > 1.9) continue;
      if (dist > 0.5 && (dx * fx + dz * fz) / dist < 0.2) continue;
      hits++;
      const push = (heavy ? 9 : 5) / Math.max(dist, 0.4);
      this.damage(agent, heavy ? 3 : 2, heavy ? 0.8 : 0.45, dx * push, dz * push);
      this.deps.onAgentHit(agent.x, agent.z, heavy);
    }
    return hits;
  }

  /**
   * A round fired by the player is passing (x, z), travelling along (dx, dz).
   * 'hit' if it struck an agent, 'dodged' if one slipped it, null if nobody is there.
   */
  shot(x: number, z: number, dx: number, dz: number): 'hit' | 'dodged' | null {
    for (const agent of this.agents) {
      if (agent.mode === 'down') continue;
      if (Math.hypot(agent.x - x, agent.z - z) > 0.4) continue;
      const exposed = agent.aim > 0 || agent.windup > 0 || agent.stun > 0 || agent.mode !== 'chase';
      if (agent.slip > 0) return 'dodged';
      if (!exposed && agent.slipCooldown <= 0 && Math.random() < 0.62) {
        // Slip sideways out of the line of fire.
        agent.slip = 0.26;
        agent.slipSign = Math.random() > 0.5 ? 1 : -1;
        agent.slipCooldown = 0.5;
        this.deps.onAgentDodge(agent.x, agent.z);
        return 'dodged';
      }
      this.damage(agent, 1, 0.14, dx * 2.2, dz * 2.2);
      this.deps.onAgentHit(agent.x, agent.z, false);
      return 'hit';
    }
    return null;
  }

  private damage(agent: Agent, amount: number, stun: number, knockX: number, knockZ: number): void {
    agent.hp -= amount;
    agent.stun = Math.max(agent.stun, stun);
    agent.hurt = 0.1;
    agent.aim = 0;
    agent.windup = 0;
    agent.burst = 0;
    agent.knockX = knockX;
    agent.knockZ = knockZ;
    if (agent.mode !== 'chase') {
      agent.mode = 'chase';
      agent.lostFor = 0;
    }
    if (agent.hp <= 0) {
      agent.mode = 'down';
      agent.fallen = 0;
      agent.respawnIn = 24 + Math.random() * 14;
      agent.laser.visible = false;
      this.downed++;
      agent.body.setOverride(this.derez);
      this.deps.onAgentDown(agent.x, agent.z, this.downed);
    }
  }

  update(dt: number, player: PlayerState, enabled: boolean): void {
    for (const agent of this.agents) {
      if (agent.mode === 'down') this.updateDown(agent, dt, player);
      else this.updateAgent(agent, dt, player, enabled);
      this.place(agent, dt);
    }
    const chasing = enabled && this.chasing;
    if (chasing && !this.wasChasing) this.deps.onSpotted();
    this.wasChasing = chasing;
  }

  dispose(): void {
    this.derez.dispose();
    for (const agent of this.agents) agent.body.dispose();
  }

  /* ------------------------------------------------------------------ */

  private tint(agent: Agent): void {
    // A hit shows as a flinch and sparks, not a glow: just enough lift to read at a glance.
    if (agent.hurt > 0) agent.body.setGlow(0xbfffd6, 0.14);
    else if (this.codeView) agent.body.setGlow(0xff2424, 0.75);
    else agent.body.setGlow(0x000000, 0);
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
    agent.speed = 0;
    agent.slipCooldown -= dt;

    if (agent.hurt > 0) {
      agent.hurt -= dt;
      this.tint(agent);
    }

    // Line of sight is the expensive question, so each agent only asks it a few times a second.
    agent.sightTimer -= dt;
    if (agent.sightTimer <= 0) {
      agent.sightTimer = 0.16;
      agent.sees =
        enabled && player.alive && !player.safe && dist < SIGHT + (agent.mode === 'chase' ? 6 : 0) && (dist < 3.5 || this.deps.lineOfSight(agent.x, agent.z, player.x, player.z));
    }

    // Slipping a round: a quick sidestep, during which nothing else happens.
    if (agent.slip > 0) {
      agent.slip -= dt;
      const sx = Math.cos(agent.heading) * agent.slipSign;
      const sz = -Math.sin(agent.heading) * agent.slipSign;
      this.move(agent, sx * 5.5, sz * 5.5, dt);
      return;
    }

    // Reeling from a hit takes priority over everything else.
    if (agent.stun > 0) {
      agent.stun -= dt;
      this.move(agent, agent.knockX, agent.knockZ, dt);
      agent.knockX *= Math.max(0, 1 - dt * 7);
      agent.knockZ *= Math.max(0, 1 - dt * 7);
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
      if (Math.hypot(hx, hz) > 0.001) agent.heading = this.turn(agent.heading, Math.atan2(hx, hz), dt * 5);
      agent.x = tx;
      agent.z = tz;
      agent.speed = PATROL_SPEED;
      if (agent.sees) {
        agent.mode = 'chase';
        agent.lostFor = 0;
        agent.fireIn = 0.5 + Math.random() * 0.6;
      }
    } else if (agent.mode === 'search') {
      // Walk back to the beat; if the player shows up on the way, the hunt is back on.
      const sx = agent.searchX - agent.x;
      const sz = agent.searchZ - agent.z;
      const sd = Math.hypot(sx, sz);
      if (agent.sees) {
        agent.mode = 'chase';
        agent.lostFor = 0;
      } else if (sd < 0.5) {
        agent.mode = 'patrol';
      } else {
        const pace = PATROL_SPEED * 1.9;
        const moved = this.move(agent, (sx / sd) * pace, (sz / sd) * pace, dt);
        agent.heading = this.turn(agent.heading, Math.atan2(sx, sz), dt * 6);
        agent.speed = pace;
        agent.stuck = moved < pace * dt * 0.4 ? agent.stuck + dt : 0;
        if (agent.stuck > 1.5) {
          // Boxed in: step through the code back onto the route.
          [agent.x, agent.z] = [agent.searchX, agent.searchZ];
          agent.stuck = 0;
        }
      }
    } else {
      this.chase(agent, dt, player, dx, dz, dist);
    }
  }

  private chase(agent: Agent, dt: number, player: PlayerState, dx: number, dz: number, dist: number): void {
    agent.lostFor = agent.sees ? 0 : agent.lostFor + dt;
    if (agent.lostFor > (player.safe ? 2.2 : 5) || !player.alive) {
      agent.mode = 'search';
      agent.aim = 0;
      agent.windup = 0;
      agent.burst = 0;
      [agent.searchX, agent.searchZ] = pointAlong(agent.route, agent.along);
      return;
    }
    agent.heading = this.turn(agent.heading, Math.atan2(dx, dz), dt * 9);

    // Up close: a wind-up, then the blow lands unless the player has moved.
    if (agent.windup > 0) {
      agent.windup -= dt;
      if (agent.windup <= 0) {
        agent.punchIn = 0.7;
        if (dist < 1.5 && !player.untouchable && player.alive) this.deps.onPlayerHit(12);
      }
      return;
    }
    agent.punchIn -= dt;
    if (dist < 1.25 && agent.punchIn <= 0 && player.alive && !player.safe) {
      agent.windup = WINDUP_SECONDS;
      agent.aim = 0;
      agent.burst = 0;
      return;
    }

    // At range: the laser shows where the shots will go, then a short burst follows it.
    if (agent.aim > 0) {
      agent.aim -= dt;
      if (agent.aim > 0.18) {
        agent.aimX = player.x;
        agent.aimZ = player.z;
      }
      if (agent.aim <= 0) {
        this.fire(agent);
        if (--agent.burst > 0) agent.aim = 0.17;
      }
      return;
    }
    agent.fireIn -= dt;
    if (agent.sees && agent.fireIn <= 0 && dist > 3 && dist < 15) {
      agent.aim = AIM_SECONDS;
      agent.burst = 2 + Math.floor(Math.random() * 2);
      agent.aimX = player.x;
      agent.aimZ = player.z;
      agent.fireIn = 1.3 + Math.random() * 1.2;
      return;
    }

    // Otherwise close the distance, swerving around whatever is in the way.
    let ux = dx / dist;
    let uz = dz / dist;
    if (agent.swerve > 0) {
      agent.swerve -= dt;
      const a = 1.15 * agent.swerveSign;
      [ux, uz] = [ux * Math.cos(a) - uz * Math.sin(a), ux * Math.sin(a) + uz * Math.cos(a)];
    }
    if (dist < 1.05) return;
    const moved = this.move(agent, ux * CHASE_SPEED, uz * CHASE_SPEED, dt);
    agent.speed = CHASE_SPEED;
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
  }

  private fire(agent: Agent): void {
    const m = agent.body.muzzle;
    const dx = agent.aimX - m.x;
    const dz = agent.aimZ - m.z;
    const d = Math.hypot(dx, dz) || 1;
    // Agents are good shots, not perfect ones.
    const spread = (Math.random() - 0.5) * 0.05;
    const ux = dx / d;
    const uz = dz / d;
    this.deps.fire(m.x, m.y, m.z, ux * Math.cos(spread) - uz * Math.sin(spread), ux * Math.sin(spread) + uz * Math.cos(spread));
    agent.pose.sinceShot = 0;
  }

  private updateDown(agent: Agent, dt: number, player: PlayerState): void {
    agent.fallen += dt;
    agent.speed = 0;
    agent.respawnIn -= dt;
    if (agent.respawnIn > 0) return;
    // Come back at whichever end of the beat is further from the player.
    const margin = PLAZA_RADIUS + 3;
    const a = pointAlong(agent.route, margin);
    const b = pointAlong(agent.route, agent.routeLength - margin);
    const farA = Math.hypot(a[0] - player.x, a[1] - player.z);
    const farB = Math.hypot(b[0] - player.x, b[1] - player.z);
    if (Math.max(farA, farB) < 22) {
      agent.respawnIn = 4;
      return;
    }
    agent.along = farA > farB ? margin : agent.routeLength - margin;
    [agent.x, agent.z] = farA > farB ? a : b;
    agent.hp = AGENT_HP;
    agent.mode = 'patrol';
    agent.stun = 0;
    agent.fallen = 0;
    agent.body.setOverride(null);
    this.tint(agent);
  }

  private turn(from: number, to: number, amount: number): number {
    const diff = Math.atan2(Math.sin(to - from), Math.cos(to - from));
    return from + diff * Math.min(1, amount);
  }

  private place(agent: Agent, dt: number): void {
    const { body, pose, laser } = agent;
    body.group.position.set(agent.x, 0, agent.z);
    body.group.rotation.y = agent.heading;

    const down = agent.mode === 'down';
    // Taken apart: the figure goes over backwards, turns to wireframe and sinks into the street.
    const sink = down ? Math.max(0, agent.fallen - 0.7) : 0;
    body.group.visible = !down || sink < 0.9;
    body.group.scale.setScalar(1);
    body.group.position.y = -sink * 1.2;

    pose.speed = agent.speed;
    const aiming = !down && (agent.aim > 0 || agent.burst > 0);
    pose.aim += ((aiming ? 1 : 0) - pose.aim) * Math.min(1, dt * 14);
    pose.aimYaw = Math.atan2(agent.aimX - agent.x, agent.aimZ - agent.z);
    pose.strike = agent.windup > 0 ? 1 - agent.windup / WINDUP_SECONDS : 0;
    pose.kick = false;
    pose.flinch += ((agent.stun > 0 ? 1 : 0) - pose.flinch) * Math.min(1, dt * 16);
    pose.lean += ((agent.slip > 0 ? 0.55 : 0) - pose.lean) * Math.min(1, dt * 18);
    pose.down = down ? Math.min(1, agent.fallen * 2.4) : 0;
    pose.sinceShot += dt;
    body.update(dt, pose);

    laser.visible = !down && agent.aim > 0;
    if (laser.visible) {
      const m = body.muzzle;
      const lx = agent.aimX - m.x;
      const lz = agent.aimZ - m.z;
      laser.position.copy(m);
      laser.rotation.y = Math.atan2(lx, lz);
      laser.scale.set(1, 1, Math.hypot(lx, lz) + 2);
      (laser.material as THREE.MeshBasicMaterial).opacity = agent.aim < 0.18 ? 1 : 0.4;
    }
  }
}
