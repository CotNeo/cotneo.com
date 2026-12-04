import * as THREE from 'three';

/**
 * Everything that flies: bullets from both sides, the brass they leave behind,
 * sparks where they land, muzzle flashes, and — when time is slowed — the
 * rings each round punches through the air.
 *
 * Bullets are simulated, not hit-scanned, so they can be seen, side-stepped,
 * blocked by walls and cars, and stopped dead in the air.
 */

export type Owner = 'player' | 'agent';

export interface BallisticsDeps {
  /** Solid world geometry at this point? */
  blocked: (x: number, z: number, radius: number) => boolean;
  /** A round fired by an agent reached the player. */
  hitPlayer: (damage: number) => void;
  /** A round fired by the player is at (x, z): did it hit an agent, was it dodged, or is nobody there? */
  hitAgent: (x: number, z: number, dx: number, dz: number) => 'hit' | 'dodged' | null;
  player: () => { x: number; z: number; untouchable: boolean; alive: boolean };
}

interface Bullet {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  speed: number;
  life: number;
  owner: Owner;
  damage: number;
  state: 'fly' | 'held' | 'drop';
  sinceRing: number;
  fade: number;
  spin: number;
}

interface Ring {
  x: number;
  y: number;
  z: number;
  yaw: number;
  age: number;
  life: number;
  size: number;
  color: THREE.Color;
}

interface Casing {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  spin: number;
  life: number;
}

interface Spark {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  color: THREE.Color;
}

const MAX_BULLETS = 96;
const MAX_RINGS = 220;
const MAX_CASINGS = 60;
const MAX_SPARKS = 90;
const HOVER_HEIGHT = 1.3;

const PLAYER_TRACER = new THREE.Color(1.6, 1.5, 1.1);
const AGENT_TRACER = new THREE.Color(1.7, 1.2, 0.7);
const WAKE = new THREE.Color(0.5, 0.75, 0.6);
const STOPPED = new THREE.Color(0.35, 1.2, 0.6);
const BLACK = new THREE.Color(0, 0, 0);

function flashTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const glow = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  glow.addColorStop(0, 'rgba(255,255,240,1)');
  glow.addColorStop(0.25, 'rgba(255,214,140,0.85)');
  glow.addColorStop(0.6, 'rgba(255,150,60,0.25)');
  glow.addColorStop(1, 'rgba(255,120,40,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 128, 128);
  // Four spikes, like gas escaping a compensator.
  ctx.translate(64, 64);
  ctx.fillStyle = 'rgba(255,240,200,0.9)';
  for (let i = 0; i < 4; i++) {
    ctx.rotate(Math.PI / 4 + (i * Math.PI) / 2);
    ctx.beginPath();
    ctx.moveTo(0, -5);
    ctx.lineTo(60, 0);
    ctx.lineTo(0, 5);
    ctx.closePath();
    ctx.fill();
    ctx.rotate(-(Math.PI / 4 + (i * Math.PI) / 2));
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class Ballistics {
  readonly group = new THREE.Group();
  /** Brief light thrown by the player's own muzzle. */
  readonly muzzleLight = new THREE.PointLight(0xffd9a0, 0, 9, 2);

  private readonly bullets: Bullet[] = [];
  private readonly rings: Ring[] = [];
  private readonly casings: Casing[] = [];
  private readonly sparks: Spark[] = [];
  private readonly flashes: { sprite: THREE.Sprite; life: number }[] = [];

  private readonly tracerMesh: THREE.InstancedMesh;
  private readonly slugMesh: THREE.InstancedMesh;
  private readonly ringMesh: THREE.InstancedMesh;
  private readonly casingMesh: THREE.InstancedMesh;
  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();
  private readonly color = new THREE.Color();

  constructor(private readonly deps: BallisticsDeps) {
    const tracerGeo = new THREE.BoxGeometry(0.03, 0.03, 1);
    tracerGeo.translate(0, 0, -0.5);
    this.tracerMesh = new THREE.InstancedMesh(
      tracerGeo,
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
      MAX_BULLETS,
    );
    // The round itself: visible when it hangs in the air or crawls through slowed time.
    const slugGeo = new THREE.CapsuleGeometry(0.02, 0.05, 3, 8);
    slugGeo.rotateX(Math.PI / 2);
    this.slugMesh = new THREE.InstancedMesh(slugGeo, new THREE.MeshStandardMaterial({ color: 0xc79a55, roughness: 0.28, metalness: 1 }), MAX_BULLETS);
    this.ringMesh = new THREE.InstancedMesh(
      new THREE.TorusGeometry(1, 0.03, 6, 32),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
      MAX_RINGS,
    );
    this.casingMesh = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.012, 0.012, 0.042, 8),
      new THREE.MeshStandardMaterial({ color: 0xc9a14e, roughness: 0.3, metalness: 1 }),
      MAX_CASINGS,
    );
    this.sparkMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.022, 0.022, 0.12),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
      MAX_SPARKS,
    );
    for (const mesh of [this.tracerMesh, this.slugMesh, this.ringMesh, this.casingMesh, this.sparkMesh]) {
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.group.add(mesh);
    }
    // Instance colours must exist before the first frame, or the shader is built without them.
    for (const mesh of [this.tracerMesh, this.ringMesh, this.sparkMesh]) {
      mesh.setColorAt(0, BLACK);
    }

    const texture = flashTexture();
    for (let i = 0; i < 8; i++) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }),
      );
      sprite.visible = false;
      this.group.add(sprite);
      this.flashes.push({ sprite, life: 0 });
    }
    this.group.add(this.muzzleLight);
  }

  get held(): number {
    let n = 0;
    for (const b of this.bullets) if (b.state === 'held') n++;
    return n;
  }

  /** Number of hostile rounds currently in the air. */
  get incoming(): number {
    let n = 0;
    for (const b of this.bullets) if (b.state === 'fly' && b.owner === 'agent') n++;
    return n;
  }

  fire(owner: Owner, x: number, y: number, z: number, dx: number, dz: number, speed: number, damage: number): void {
    if (this.bullets.length >= MAX_BULLETS) return;
    this.bullets.push({
      x,
      y,
      z,
      vx: dx * speed,
      vy: 0,
      vz: dz * speed,
      speed,
      life: owner === 'player' ? 0.6 : 1.1,
      owner,
      damage,
      state: 'fly',
      sinceRing: 0.5,
      fade: 1,
      spin: Math.random() * 6,
    });
    const flash = this.flashes.reduce((a, b) => (a.life <= b.life ? a : b));
    flash.life = 0.055;
    flash.sprite.visible = true;
    flash.sprite.position.set(x + dx * 0.12, y, z + dz * 0.12);
    const size = (owner === 'player' ? 0.75 : 0.6) * (0.8 + Math.random() * 0.5);
    flash.sprite.scale.set(size, size, 1);
    flash.sprite.material.rotation = Math.random() * Math.PI;
    if (owner === 'player') {
      this.muzzleLight.position.set(x + dx * 0.3, y + 0.2, z + dz * 0.3);
      this.muzzleLight.intensity = 26;
    }
  }

  /** Eject a spent case to the shooter's right. */
  casing(x: number, y: number, z: number, rightX: number, rightZ: number): void {
    if (this.casings.length >= MAX_CASINGS) this.casings.shift();
    const kick = 1.6 + Math.random() * 1.2;
    this.casings.push({
      x,
      y,
      z,
      vx: rightX * kick + (Math.random() - 0.5) * 0.6,
      vy: 2 + Math.random() * 1.2,
      vz: rightZ * kick + (Math.random() - 0.5) * 0.6,
      spin: Math.random() * 20,
      life: 2.6,
    });
  }

  spark(x: number, y: number, z: number, count: number, color: THREE.ColorRepresentation = 0xffd9a0): void {
    for (let i = 0; i < count; i++) {
      if (this.sparks.length >= MAX_SPARKS) this.sparks.shift();
      const a = Math.random() * Math.PI * 2;
      const s = 2 + Math.random() * 5;
      this.sparks.push({ x, y, z, vx: Math.cos(a) * s, vy: 1 + Math.random() * 3.5, vz: Math.sin(a) * s, life: 0.18 + Math.random() * 0.22, color: new THREE.Color(color) });
    }
  }

  ring(x: number, y: number, z: number, yaw: number, size: number, life: number, color: THREE.Color): void {
    if (this.rings.length >= MAX_RINGS) this.rings.shift();
    this.rings.push({ x, y, z, yaw, age: 0, life, size, color });
  }

  /**
   * Stop hostile rounds that are inside `radius` of (x, z) and still heading towards it.
   * Returns how many were caught this call.
   */
  hold(x: number, z: number, radius: number): number {
    let caught = 0;
    for (const b of this.bullets) {
      if (b.state !== 'fly' || b.owner !== 'agent') continue;
      const dx = x - b.x;
      const dz = z - b.z;
      const dist = Math.hypot(dx, dz);
      if (dist > radius || dx * b.vx + dz * b.vz <= 0) continue;
      b.state = 'held';
      b.fade = 1;
      caught++;
      this.ring(b.x, b.y, b.z, Math.atan2(b.vx, b.vz), 0.55, 0.7, STOPPED);
    }
    return caught;
  }

  /** Let every stopped round fall. Returns how many there were. */
  release(): number {
    let dropped = 0;
    for (const b of this.bullets) {
      if (b.state !== 'held') continue;
      b.state = 'drop';
      b.vx = (Math.random() - 0.5) * 0.4;
      b.vz = (Math.random() - 0.5) * 0.4;
      b.vy = 0;
      dropped++;
    }
    return dropped;
  }

  /** Remove everything fired by agents — used when the player is taken down or jumps away. */
  clearHostile(): void {
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      if (this.bullets[i].owner === 'agent' && this.bullets[i].state === 'fly') this.bullets.splice(i, 1);
    }
  }

  /**
   * @param worldDt time step of the world (shrinks while time is slowed)
   * @param realDt  wall-clock step, for effects that should not slow down
   * @param slow    0…1 how slowed the world is — rounds leave rings in the air when it is
   */
  update(worldDt: number, realDt: number, slow: number): void {
    const player = this.deps.player();

    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      if (b.state === 'fly') {
        // Sub-step fast rounds so they cannot skip through a wall or a body.
        const steps = Math.max(1, Math.ceil((b.speed * worldDt) / 0.45));
        const h = worldDt / steps;
        let gone = false;
        for (let s = 0; s < steps && !gone; s++) {
          b.x += b.vx * h;
          b.z += b.vz * h;
          if (this.deps.blocked(b.x, b.z, 0.03)) {
            this.spark(b.x, b.y, b.z, 3);
            gone = true;
          } else if (b.owner === 'agent') {
            if (player.alive && Math.hypot(b.x - player.x, b.z - player.z) < 0.42) {
              gone = true;
              if (!player.untouchable) this.deps.hitPlayer(b.damage);
            }
          } else {
            const result = this.deps.hitAgent(b.x, b.z, b.vx / b.speed, b.vz / b.speed);
            if (result === 'hit') {
              this.spark(b.x, b.y, b.z, 4, 0x6dffa8);
              gone = true;
            }
          }
        }
        b.life -= worldDt;
        if (slow > 0.35) {
          b.sinceRing += b.speed * worldDt;
          if (b.sinceRing > 0.75) {
            b.sinceRing = 0;
            this.ring(b.x, b.y, b.z, Math.atan2(b.vx, b.vz), 0.2, 0.85, WAKE);
          }
        }
        if (gone || b.life <= 0) this.bullets.splice(i, 1);
      } else if (b.state === 'held') {
        b.vx *= Math.max(0, 1 - realDt * 14);
        b.vz *= Math.max(0, 1 - realDt * 14);
        b.x += b.vx * realDt * 0.2;
        b.z += b.vz * realDt * 0.2;
        b.y += (HOVER_HEIGHT - b.y) * Math.min(1, realDt * 3);
        b.spin += realDt * 2.5;
      } else {
        b.vy -= 12 * worldDt;
        b.y += b.vy * worldDt;
        b.x += b.vx * worldDt;
        b.z += b.vz * worldDt;
        if (b.y < 0.03) {
          b.y = 0.03;
          b.vy = Math.abs(b.vy) > 1.2 ? -b.vy * 0.28 : 0;
          b.fade -= worldDt * 1.4;
        }
        if (b.fade <= 0) this.bullets.splice(i, 1);
      }
    }

    for (let i = this.rings.length - 1; i >= 0; i--) {
      this.rings[i].age += realDt;
      if (this.rings[i].age >= this.rings[i].life) this.rings.splice(i, 1);
    }
    for (let i = this.casings.length - 1; i >= 0; i--) {
      const c = this.casings[i];
      c.life -= worldDt;
      c.vy -= 12 * worldDt;
      c.x += c.vx * worldDt;
      c.y += c.vy * worldDt;
      c.z += c.vz * worldDt;
      c.spin += worldDt * (c.y > 0.03 ? 22 : 0);
      if (c.y < 0.02) {
        c.y = 0.02;
        c.vy = Math.abs(c.vy) > 1 ? -c.vy * 0.32 : 0;
        c.vx *= 0.55;
        c.vz *= 0.55;
      }
      if (c.life <= 0) this.casings.splice(i, 1);
    }
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.life -= worldDt;
      s.vy -= 14 * worldDt;
      s.x += s.vx * worldDt;
      s.y = Math.max(0.02, s.y + s.vy * worldDt);
      s.z += s.vz * worldDt;
      if (s.life <= 0) this.sparks.splice(i, 1);
    }
    for (const flash of this.flashes) {
      if (flash.life <= 0) continue;
      flash.life -= realDt;
      if (flash.life <= 0) flash.sprite.visible = false;
    }
    this.muzzleLight.intensity = Math.max(0, this.muzzleLight.intensity - realDt * 420);

    this.draw(slow);
  }

  private draw(slow: number): void {
    const d = this.dummy;
    let tracers = 0;
    let slugs = 0;
    for (const b of this.bullets) {
      const yaw = Math.atan2(b.vx, b.vz);
      if (b.state === 'fly') {
        d.position.set(b.x, b.y, b.z);
        d.rotation.set(0, yaw, 0);
        // A long streak at full speed; in slowed time it shortens until the round itself can be seen.
        d.scale.set(1, 1, THREE.MathUtils.lerp(b.owner === 'player' ? 2.6 : 2, 0.35, slow));
        d.updateMatrix();
        this.tracerMesh.setMatrixAt(tracers, d.matrix);
        this.tracerMesh.setColorAt(tracers, b.owner === 'player' ? PLAYER_TRACER : AGENT_TRACER);
        tracers++;
      }
      if (b.state !== 'fly' || slow > 0.3) {
        d.position.set(b.x, b.y, b.z);
        d.rotation.set(b.state === 'drop' ? 1.4 : 0, b.state === 'held' ? yaw + Math.sin(b.spin) * 0.25 : yaw, 0);
        d.scale.setScalar(b.state === 'drop' ? Math.max(0.01, b.fade) * 1.6 : 1.7);
        d.updateMatrix();
        this.slugMesh.setMatrixAt(slugs++, d.matrix);
      }
    }
    this.tracerMesh.count = tracers;
    this.slugMesh.count = slugs;
    this.tracerMesh.instanceMatrix.needsUpdate = true;
    this.slugMesh.instanceMatrix.needsUpdate = true;
    if (this.tracerMesh.instanceColor) this.tracerMesh.instanceColor.needsUpdate = true;

    this.rings.forEach((r, i) => {
      const t = r.age / r.life;
      d.position.set(r.x, r.y, r.z);
      d.rotation.set(0, r.yaw, 0);
      d.scale.setScalar(r.size * (0.35 + t * 1.6));
      d.updateMatrix();
      this.ringMesh.setMatrixAt(i, d.matrix);
      this.ringMesh.setColorAt(i, this.color.copy(r.color).multiplyScalar((1 - t) * (1 - t)));
    });
    this.ringMesh.count = this.rings.length;
    this.ringMesh.instanceMatrix.needsUpdate = true;
    if (this.ringMesh.instanceColor) this.ringMesh.instanceColor.needsUpdate = true;

    this.casings.forEach((c, i) => {
      d.position.set(c.x, c.y, c.z);
      d.rotation.set(c.spin, c.spin * 0.7, Math.PI / 2);
      d.scale.setScalar(Math.min(1, c.life * 3) * 1.5);
      d.updateMatrix();
      this.casingMesh.setMatrixAt(i, d.matrix);
    });
    this.casingMesh.count = this.casings.length;
    this.casingMesh.instanceMatrix.needsUpdate = true;

    this.sparks.forEach((s, i) => {
      d.position.set(s.x, s.y, s.z);
      d.rotation.set(-Math.atan2(s.vy, Math.hypot(s.vx, s.vz)), Math.atan2(s.vx, s.vz), 0);
      d.scale.setScalar(1);
      d.updateMatrix();
      this.sparkMesh.setMatrixAt(i, d.matrix);
      this.sparkMesh.setColorAt(i, this.color.copy(s.color).multiplyScalar(Math.min(1, s.life * 6) * 1.6));
    });
    this.sparkMesh.count = this.sparks.length;
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    this.flashes[0]?.sprite.material.map?.dispose();
  }
}
