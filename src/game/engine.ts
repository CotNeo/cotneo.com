import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import {
  BASE_COLOR,
  LANDMARK_RADIUS,
  NODES,
  NODE_BY_ID,
  PAD_RADIUS,
  PLAZA_RADIUS,
  SHARD_POSITIONS,
  SPAWN,
  WORLD_LIMIT,
  arrivalPosition,
  padPosition,
  type NodeId,
} from './config';
import { GradeShader, SanitizeShader, createGlyphAtlas, type SharedUniforms } from './shaders';
import { createAvatar, type Avatar } from './player';
import {
  createBillboards,
  createCity,
  createCityTexture,
  createGround,
  createLampCones,
  createLandmark,
  createLightTexture,
  createPackets,
  createRain,
  createShards,
  createTraceTexture,
  type Box2,
  type CoreSign,
  type Landmark,
  type Shards,
} from './world';

export interface WorldEvents {
  /** The player walked onto, or off, a node plaza. */
  onNear: (id: NodeId | null) => void;
  /** The player stepped on an access pad or pressed the interact key on a plaza. */
  onAccess: (id: NodeId) => void;
  onShard: (collected: number, total: number) => void;
  /** Lightning just struck somewhere over the city. */
  onThunder: () => void;
}

export interface WorldOptions {
  visited: NodeId[];
  shards: number[];
  projectCount: number;
  skillLevels: number[];
  /** The stack written on the billboards and around the spawn plaza. */
  core: CoreSign[];
  /** Force a quality tier (0 best … 3 lightest) instead of adapting to the frame rate. */
  quality?: number;
}

export interface MinimapState {
  x: number;
  z: number;
  heading: number;
  taken: boolean[];
}

const BG = 0x050b08;
const PLAYER_RADIUS = 0.7;
const WALK_SPEED = 9.5;
const SPRINT_SPEED = 15.5;
const FOV = 40;
const ELEVATION = THREE.MathUtils.degToRad(51);
const CAMERA_DIR = new THREE.Vector3(0, Math.sin(ELEVATION), Math.cos(ELEVATION));
/** Radius of the "real" world when everything is code, and when everything is real. */
const ALL_CODE = -12;
const ALL_REAL = 600;
const WAVE_SECONDS = 2.1;

const QUALITY = [
  { pixelRatio: 1.5, bloom: true },
  { pixelRatio: 1, bloom: true },
  { pixelRatio: 1, bloom: false },
  { pixelRatio: 0.75, bloom: false },
];

const MOVE_KEYS: Record<string, [number, number]> = {
  KeyW: [0, -1],
  ArrowUp: [0, -1],
  KeyS: [0, 1],
  ArrowDown: [0, 1],
  KeyA: [-1, 0],
  ArrowLeft: [-1, 0],
  KeyD: [1, 0],
  ArrowRight: [1, 0],
};

export class MatrixWorld {
  static async create(container: HTMLElement, events: WorldEvents, options: WorldOptions): Promise<MatrixWorld> {
    // Signs, labels and road lettering are drawn on canvases, so the site's mono font must be loaded first.
    const cssFont = getComputedStyle(document.documentElement).getPropertyValue('--font-jetbrains').trim();
    const fontFamily = cssFont ? `${cssFont}, ui-monospace, monospace` : 'ui-monospace, monospace';
    try {
      await Promise.race([
        Promise.all([document.fonts.load(`700 40px ${fontFamily}`), document.fonts.load(`500 20px ${fontFamily}`)]),
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
    } catch {
      /* fall back to whatever monospace the browser has */
    }
    return new MatrixWorld(container, events, options, fontFamily);
  }

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.5, 400);
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly grade: ShaderPass;
  private readonly shared: SharedUniforms;
  private readonly fog: THREE.Fog;
  private readonly sky: THREE.HemisphereLight;
  private readonly playerLight: THREE.PointLight;

  private readonly avatar: Avatar;
  private readonly landmarks: Landmark[] = [];
  private readonly shards: Shards;
  private readonly packets: { update: (time: number) => void };
  private readonly colliders: Box2[];
  private readonly marker: THREE.Mesh;
  private readonly bursts: { mesh: THREE.Mesh; life: number }[] = [];

  private readonly pos = new THREE.Vector3(SPAWN.x, 0, SPAWN.z + 1.2);
  private readonly vel = new THREE.Vector3();
  private heading = 0;
  private readonly camTarget = new THREE.Vector3(SPAWN.x, 1, SPAWN.z);
  private camDistance = 90;
  private zoom = 1;

  private readonly keys = new Set<string>();
  private readonly joystick = { x: 0, y: 0 };
  private moveTarget: THREE.Vector3 | null = null;
  private stuckTime = 0;
  private steerPointer: number | null = null;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private pinchStart = 0;
  private pinchZoom = 1;
  private readonly pointerNdc = new THREE.Vector2();
  private readonly raycaster = new THREE.Raycaster();
  private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  private entered = false;
  private inputEnabled = false;
  private focus: { id: NodeId; panelFraction: number } | null = null;
  private near: NodeId | null = null;
  private readonly armed = new Map<NodeId, boolean>();

  // The world starts as raw code; "jacking in" lets reality spread out from the player.
  private code = true;
  private realR = ALL_CODE;
  private wave: { toReal: boolean; t: number } | null = null;
  private flashAge = 10;
  private nextFlash = 18;

  private time = 0;
  private last = 0;
  private raf = 0;
  private disposed = false;
  private tier = 0;
  private autoQuality = true;
  private fpsFrames = 0;
  private fpsTime = 0;
  private warmup = 2;
  private readonly resizeObserver: ResizeObserver;

  private constructor(
    private readonly container: HTMLElement,
    private readonly events: WorldEvents,
    options: WorldOptions,
    fontFamily: string,
  ) {
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(BG);
    this.renderer.toneMapping = THREE.NoToneMapping;
    const canvas = this.renderer.domElement;
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;outline:none;';
    canvas.setAttribute('aria-label', 'Matrix CV — 3D map of the portfolio');
    container.appendChild(canvas);

    if (typeof options.quality === 'number' && options.quality >= 0 && options.quality < QUALITY.length) {
      this.tier = Math.floor(options.quality);
      this.autoQuality = false;
    } else if (coarse) {
      this.tier = 1;
    }

    this.scene.background = new THREE.Color(BG);
    this.fog = new THREE.Fog(BG, 60, 135);
    this.scene.fog = this.fog;
    // Moonlight through rain cloud: dim, cool, slightly green.
    this.sky = new THREE.HemisphereLight(0xa8e6c1, 0x0a120e, 0.75);
    this.scene.add(this.sky);
    const moon = new THREE.DirectionalLight(0xcfeedd, 1.15);
    moon.position.set(-8, 14, 10);
    this.scene.add(moon);
    // A little light travels with the player, as if every lamp they pass were theirs.
    this.playerLight = new THREE.PointLight(0xd4ffe2, 30, 13, 2);
    this.scene.add(this.playerLight);

    const accent = new THREE.Color(BASE_COLOR);
    this.shared = {
      uTime: { value: 0 },
      uGlyphs: { value: createGlyphAtlas() },
      uPlayer: { value: this.pos },
      uWaveCenter: { value: new THREE.Vector3(SPAWN.x, 0, SPAWN.z) },
      uRealR: { value: ALL_CODE },
      uFlash: { value: 0 },
      uColA: { value: new THREE.Color('#12d968') },
      uColB: { value: new THREE.Color('#d6ffe2') },
      uFogColor: { value: new THREE.Color(BG) },
      uFogNear: { value: 60 },
      uFogFar: { value: 135 },
    };

    this.scene.add(
      createGround(this.shared, {
        city: createCityTexture(fontFamily, options.core),
        light: createLightTexture(),
        traces: createTraceTexture(fontFamily),
      }),
    );
    const city = createCity(this.shared);
    this.scene.add(city.mesh);
    const billboards = createBillboards(options.core, fontFamily);
    this.scene.add(billboards.group);
    this.colliders = [...city.colliders, ...billboards.colliders];
    this.scene.add(createLampCones(this.shared));
    this.scene.add(createRain(this.shared, coarse ? 900 : 1700));

    for (const node of NODES) {
      const landmark = createLandmark(node, this.shared, fontFamily, {
        projectCount: options.projectCount,
        skillLevels: options.skillLevels,
      });
      landmark.setVisited(options.visited.includes(node.id));
      this.landmarks.push(landmark);
      this.scene.add(landmark.group);
      this.armed.set(node.id, true);
    }

    this.shards = createShards(options.shards);
    this.scene.add(this.shards.mesh);
    const packets = createPackets();
    this.packets = packets;
    this.scene.add(packets.mesh);

    this.avatar = createAvatar(accent);
    this.avatar.group.position.copy(this.pos);
    this.scene.add(this.avatar.group);

    this.marker = new THREE.Mesh(
      new THREE.RingGeometry(0.5, 0.62, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    this.marker.position.y = 0.07;
    this.marker.visible = false;
    this.scene.add(this.marker);

    for (let i = 0; i < 5; i++) {
      const mesh = new THREE.Mesh(
        new THREE.RingGeometry(0.86, 1, 40).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      mesh.visible = false;
      mesh.position.y = 0.09;
      this.scene.add(mesh);
      this.bursts.push({ mesh, life: 0 });
    }

    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: coarse ? 0 : 4 });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(new ShaderPass(SanitizeShader));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.5, 0.5, 0.45);
    this.composer.addPass(this.bloom);
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
    this.composer.addPass(new OutputPass());

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('contextmenu', this.onContextMenu);

    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  /* ------------------------------ public API ------------------------------ */

  /** Leave the boot screen: the camera drops down to the player and input is switched on. */
  enter(): void {
    this.entered = true;
    this.inputEnabled = true;
  }

  /**
   * Switch between the rain-soaked city (false) and the code underneath it (true).
   * The change spreads from, or closes in on, wherever the player is standing.
   */
  setCodeView(code: boolean): void {
    if (this.code === code) return;
    this.code = code;
    this.wave = { toReal: !code, t: 0 };
    this.shared.uWaveCenter.value.copy(this.pos);
  }

  get codeView(): boolean {
    return this.code;
  }

  setInputEnabled(enabled: boolean): void {
    this.inputEnabled = enabled;
    if (!enabled) {
      this.keys.clear();
      this.moveTarget = null;
      this.steerPointer = null;
      this.joystick.x = 0;
      this.joystick.y = 0;
    }
  }

  setJoystick(x: number, y: number): void {
    this.joystick.x = x;
    this.joystick.y = y;
    if (x !== 0 || y !== 0) this.moveTarget = null;
  }

  /** Open whatever node the player is standing next to. */
  interact(): void {
    if (this.inputEnabled && this.near) this.events.onAccess(this.near);
  }

  /** Frame a landmark while its panel is open; `panelFraction` is the share of the width the panel covers on the right. */
  setFocus(id: NodeId | null, panelFraction = 0): void {
    this.focus = id ? { id, panelFraction } : null;
  }

  setVisited(id: NodeId): void {
    this.landmarks.find((l) => l.node.id === id)?.setVisited(true);
  }

  setAura(on: boolean): void {
    this.avatar.setAura(on);
  }

  warpTo(id: NodeId): void {
    const node = NODE_BY_ID[id];
    const [x, z] = arrivalPosition(node);
    this.burst(this.pos.x, this.pos.z, node.color);
    this.pos.set(x, 0, z);
    this.vel.set(0, 0, 0);
    this.moveTarget = null;
    this.heading = Math.atan2(node.x - x, node.z - z);
    this.camTarget.set(x, 1, z);
    for (const n of NODES) this.armed.set(n.id, true);
    this.burst(x, z, node.color);
  }

  getMinimapState(): MinimapState {
    return { x: this.pos.x, z: this.pos.z, heading: this.heading, taken: this.shards.taken };
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    const canvas = this.renderer.domElement;
    canvas.removeEventListener('pointerdown', this.onPointerDown);
    canvas.removeEventListener('pointermove', this.onPointerMove);
    canvas.removeEventListener('pointerup', this.onPointerUp);
    canvas.removeEventListener('pointercancel', this.onPointerUp);
    canvas.removeEventListener('wheel', this.onWheel);
    canvas.removeEventListener('contextmenu', this.onContextMenu);
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      mesh.geometry?.dispose?.();
      const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
      for (const material of materials) {
        for (const value of Object.values(material as unknown as Record<string, unknown>)) {
          if (value instanceof THREE.Texture) value.dispose();
        }
        const uniforms = (material as THREE.ShaderMaterial).uniforms;
        if (uniforms) {
          for (const uniform of Object.values(uniforms)) {
            if (uniform.value instanceof THREE.Texture) uniform.value.dispose();
          }
        }
        material.dispose();
      }
    });
    this.composer.dispose();
    this.renderer.dispose();
    canvas.remove();
  }

  /* -------------------------------- input -------------------------------- */

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (!this.inputEnabled || e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (MOVE_KEYS[e.code] || e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      this.keys.add(e.code);
      if (MOVE_KEYS[e.code]) {
        this.moveTarget = null;
        e.preventDefault();
      }
    } else if ((e.code === 'KeyE' || e.code === 'Enter' || e.code === 'Space') && !e.repeat) {
      // Leave Enter/Space alone when a button has the focus, so the HUD stays keyboard-usable.
      if (e.code !== 'KeyE' && (tag === 'BUTTON' || tag === 'A')) return;
      e.preventDefault();
      this.interact();
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly onBlur = (): void => {
    this.keys.clear();
  };

  private readonly onContextMenu = (e: Event): void => {
    e.preventDefault();
  };

  private groundPoint(clientX: number, clientY: number): THREE.Vector3 | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.groundPlane, hit)) return null;
    hit.x = THREE.MathUtils.clamp(hit.x, -WORLD_LIMIT, WORLD_LIMIT);
    hit.z = THREE.MathUtils.clamp(hit.z, -WORLD_LIMIT, WORLD_LIMIT);
    return hit;
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (!this.inputEnabled) return;
    this.renderer.domElement.setPointerCapture?.(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.pinchStart = Math.hypot(a.x - b.x, a.y - b.y);
      this.pinchZoom = this.zoom;
      this.steerPointer = null;
      this.moveTarget = null;
      return;
    }
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    this.steerPointer = e.pointerId;
    const hit = this.groundPoint(e.clientX, e.clientY);
    if (hit) {
      this.moveTarget = hit;
      this.stuckTime = 0;
    }
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX;
    p.y = e.clientY;
    if (this.pointers.size === 2 && this.pinchStart > 0) {
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      this.zoom = THREE.MathUtils.clamp(this.pinchZoom * (this.pinchStart / Math.max(d, 1)), 0.6, 1.7);
      return;
    }
    if (this.steerPointer === e.pointerId && this.inputEnabled) {
      const hit = this.groundPoint(e.clientX, e.clientY);
      if (hit) {
        this.moveTarget = hit;
        this.stuckTime = 0;
      }
    }
  };

  private readonly onPointerUp = (e: PointerEvent): void => {
    this.pointers.delete(e.pointerId);
    if (this.steerPointer === e.pointerId) this.steerPointer = null;
    if (this.pointers.size < 2) this.pinchStart = 0;
  };

  private readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.zoom = THREE.MathUtils.clamp(this.zoom * Math.exp(e.deltaY * 0.0011), 0.6, 1.7);
  };

  /* ------------------------------ simulation ------------------------------ */

  private blocked(x: number, z: number): boolean {
    if (Math.abs(x) > WORLD_LIMIT || Math.abs(z) > WORLD_LIMIT) return true;
    for (const b of this.colliders) {
      if (x > b.minX - PLAYER_RADIUS && x < b.maxX + PLAYER_RADIUS && z > b.minZ - PLAYER_RADIUS && z < b.maxZ + PLAYER_RADIUS) {
        return true;
      }
    }
    return false;
  }

  private burst(x: number, z: number, color: string | number): void {
    const slot = this.bursts.reduce((a, b) => (a.life <= b.life ? a : b));
    slot.life = 1;
    slot.mesh.visible = true;
    slot.mesh.position.set(x, 0.09, z);
    (slot.mesh.material as THREE.MeshBasicMaterial).color.set(color);
  }

  private step(dt: number): void {
    // Desired direction: keyboard and joystick first, then the pointer target.
    let ix = this.joystick.x;
    let iz = this.joystick.y;
    for (const code of this.keys) {
      const dir = MOVE_KEYS[code];
      if (dir) {
        ix += dir[0];
        iz += dir[1];
      }
    }
    const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    let speed = sprint ? SPRINT_SPEED : WALK_SPEED;
    let mag = Math.hypot(ix, iz);
    if (mag > 1) {
      ix /= mag;
      iz /= mag;
      mag = 1;
    }
    if (mag < 0.08) {
      ix = 0;
      iz = 0;
      if (this.moveTarget && this.inputEnabled) {
        const dx = this.moveTarget.x - this.pos.x;
        const dz = this.moveTarget.z - this.pos.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.35) {
          this.moveTarget = null;
        } else {
          // Run when the target is far, ease in when it is close.
          const k = Math.min(1, dist / 1.6);
          if (dist > 16) speed = SPRINT_SPEED;
          ix = (dx / dist) * k;
          iz = (dz / dist) * k;
        }
      }
    } else if (mag > 0.92 && this.joystick.x * this.joystick.x + this.joystick.y * this.joystick.y > 0.9) {
      speed = SPRINT_SPEED * 0.9; // joystick pushed to the rim
    }
    if (!this.inputEnabled) {
      ix = 0;
      iz = 0;
    }

    const accel = Math.min(1, dt * 11);
    this.vel.x += (ix * speed - this.vel.x) * accel;
    this.vel.z += (iz * speed - this.vel.z) * accel;

    const beforeX = this.pos.x;
    const beforeZ = this.pos.z;
    const nx = this.pos.x + this.vel.x * dt;
    if (!this.blocked(nx, this.pos.z)) this.pos.x = nx;
    else this.vel.x = 0;
    const nz = this.pos.z + this.vel.z * dt;
    if (!this.blocked(this.pos.x, nz)) this.pos.z = nz;
    else this.vel.z = 0;

    // Landmarks are round: slide around them instead of stopping dead.
    for (const node of NODES) {
      const dx = this.pos.x - node.x;
      const dz = this.pos.z - node.z;
      const dist = Math.hypot(dx, dz);
      const min = LANDMARK_RADIUS + PLAYER_RADIUS;
      if (dist < min && dist > 0.0001) {
        this.pos.x = node.x + (dx / dist) * min;
        this.pos.z = node.z + (dz / dist) * min;
      }
    }

    const moved = Math.hypot(this.pos.x - beforeX, this.pos.z - beforeZ);
    const speedNow = dt > 0 ? moved / dt : 0;
    if (this.moveTarget) {
      this.stuckTime = speedNow < 0.6 ? this.stuckTime + dt : 0;
      if (this.stuckTime > 0.45 && this.steerPointer === null) this.moveTarget = null;
    }

    if (speedNow > 0.8) {
      const want = Math.atan2(this.vel.x, this.vel.z);
      let diff = want - this.heading;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      this.heading += diff * Math.min(1, dt * 12);
    }
    this.avatar.group.position.copy(this.pos);
    this.avatar.group.rotation.y = this.heading;
    this.avatar.update(this.time, dt, Math.min(1, speedNow / SPRINT_SPEED));
    this.playerLight.position.set(this.pos.x + 0.6, 3.6, this.pos.z + 2.2);

    // Shards.
    for (let i = 0; i < SHARD_POSITIONS.length; i++) {
      if (this.shards.taken[i]) continue;
      const [sx, sz] = SHARD_POSITIONS[i];
      if (Math.hypot(this.pos.x - sx, this.pos.z - sz) < 1.35) {
        this.shards.take(i);
        this.burst(sx, sz, 0xd8ffe6);
        this.events.onShard(this.shards.taken.filter(Boolean).length, SHARD_POSITIONS.length);
      }
    }

    // Plazas and access pads.
    let near: NodeId | null = null;
    for (const node of NODES) {
      if (Math.hypot(this.pos.x - node.x, this.pos.z - node.z) < PLAZA_RADIUS + 0.7) near = node.id;
      const [px, pz] = padPosition(node);
      const onPad = Math.hypot(this.pos.x - px, this.pos.z - pz);
      if (onPad < PAD_RADIUS * 0.85) {
        if (this.armed.get(node.id) && this.inputEnabled) {
          this.armed.set(node.id, false);
          this.moveTarget = null;
          this.events.onAccess(node.id);
        }
      } else if (onPad > PAD_RADIUS + 0.9) {
        this.armed.set(node.id, true);
      }
    }
    if (near !== this.near) {
      this.near = near;
      this.events.onNear(near);
    }
  }

  /** Advance the code/real front and the weather. Returns how hard the picture should glitch (0…1). */
  private updateAtmosphere(dt: number): number {
    let glitch = 0;
    if (this.wave) {
      this.wave.t = Math.min(1, this.wave.t + dt / WAVE_SECONDS);
      const k = this.wave.toReal ? this.wave.t : 1 - this.wave.t;
      this.realR = -2 + 240 * Math.pow(k, 2.4);
      glitch = Math.sin(Math.PI * this.wave.t);
      if (this.wave.t >= 1) {
        this.realR = this.wave.toReal ? ALL_REAL : ALL_CODE;
        this.wave = null;
      }
    }
    this.shared.uRealR.value = this.realR;

    // Lightning: only over the real city, never while a panel is being read.
    this.flashAge += dt;
    if (!this.code && !this.wave && !this.focus && this.entered && this.time > this.nextFlash) {
      this.nextFlash = this.time + 16 + Math.random() * 26;
      this.flashAge = 0;
      this.events.onThunder();
    }
    const a = this.flashAge;
    const flash = a > 0.9 ? 0 : Math.max(Math.exp(-a * 16), a > 0.17 ? 0.75 * Math.exp(-(a - 0.17) * 12) : 0);
    this.shared.uFlash.value = flash;
    this.sky.intensity = 0.75 + flash * 3.5;
    return glitch;
  }

  private updateCamera(dt: number): void {
    const aspect = this.camera.aspect;
    const portraitBoost = THREE.MathUtils.clamp(1.2 / aspect, 1, 1.85);
    const desired = new THREE.Vector3();
    let distance: number;

    if (this.focus) {
      const node = NODE_BY_ID[this.focus.id];
      distance = 27 * portraitBoost;
      const viewWidth = 2 * distance * Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * aspect;
      desired.set(node.x + viewWidth * this.focus.panelFraction * 0.5, 3, node.z + 1.5);
    } else if (!this.entered) {
      // Boot screen: hover high above the spawn plaza, drifting slowly.
      distance = 78 * portraitBoost;
      desired.set(SPAWN.x + Math.sin(this.time * 0.11) * 9, 0, SPAWN.z + Math.cos(this.time * 0.09) * 6 - 4);
    } else {
      distance = 33 * portraitBoost * this.zoom;
      desired.set(this.pos.x + this.vel.x * 0.24, 1, this.pos.z + this.vel.z * 0.24);
    }

    const follow = this.focus ? 3.2 : 6.5;
    this.camTarget.lerp(desired, Math.min(1, dt * follow));
    this.camDistance += (distance - this.camDistance) * Math.min(1, dt * (this.entered ? 2.6 : 1.2));
    this.camera.position.copy(this.camTarget).addScaledVector(CAMERA_DIR, this.camDistance);
    this.camera.lookAt(this.camTarget);

    const near = this.camDistance * 1.45;
    const far = this.camDistance * 3.3;
    this.fog.near = near;
    this.fog.far = far;
    this.shared.uFogNear.value = near;
    this.shared.uFogFar.value = far;
  }

  private readonly frame = (now: number): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    const raw = (now - this.last) / 1000;
    this.last = now;
    const dt = Math.min(0.05, Math.max(0, raw));
    this.time += dt;
    this.shared.uTime.value = this.time;

    this.step(dt);
    const glitch = this.updateAtmosphere(dt);
    this.updateCamera(dt);

    for (const landmark of this.landmarks) landmark.update(this.time, dt);
    this.shards.update(this.time);
    this.packets.update(this.time);

    if (this.moveTarget) {
      this.marker.visible = true;
      this.marker.position.set(this.moveTarget.x, 0.07, this.moveTarget.z);
      this.marker.scale.setScalar(1 + Math.sin(this.time * 9) * 0.14);
    } else {
      this.marker.visible = false;
    }
    for (const b of this.bursts) {
      if (b.life <= 0) continue;
      b.life -= dt * 1.9;
      const t = 1 - Math.max(0, b.life);
      b.mesh.scale.setScalar(0.6 + t * 4.5);
      (b.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, b.life);
      if (b.life <= 0) b.mesh.visible = false;
    }

    this.grade.uniforms.uTime.value = this.time;
    this.grade.uniforms.uGlitch.value = glitch;
    this.composer.render(dt);

    this.watchFrameRate(raw);
  };

  /** Step down a quality tier when the device cannot hold ~30 fps. Never steps back up. */
  private watchFrameRate(raw: number): void {
    if (!this.autoQuality || this.tier >= QUALITY.length - 1 || raw > 0.5) return;
    if (this.warmup > 0) {
      this.warmup -= raw;
      return;
    }
    this.fpsFrames++;
    this.fpsTime += raw;
    if (this.fpsTime >= 2.5) {
      const fps = this.fpsFrames / this.fpsTime;
      this.fpsFrames = 0;
      this.fpsTime = 0;
      if (fps < 30) {
        this.tier++;
        this.warmup = 1;
        this.resize();
      }
    }
  }

  private resize(): void {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const quality = QUALITY[this.tier];
    const pixelRatio = Math.min(window.devicePixelRatio || 1, quality.pixelRatio);
    this.bloom.enabled = quality.bloom;
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }
}
