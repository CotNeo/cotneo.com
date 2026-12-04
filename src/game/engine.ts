import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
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
import { Humanoid, RESTING_POSE, loadRig, type HumanoidPose, type Rig } from './characters';
import { AgentSystem, inSafeZone } from './agents';
import { Ballistics } from './ballistics';
import {
  createBillboards,
  createCars,
  createCity,
  createCityTexture,
  createGlossTexture,
  createGround,
  createLampCones,
  createLandmark,
  createLightTexture,
  createPackets,
  createRain,
  createShards,
  createTraceTexture,
  layoutCity,
  type Box2,
  type Circle,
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
  /** Health, focus, ammunition and whether agents are on the player's trail — sent only when something changed. */
  onCombat: (state: CombatState) => void;
  /** The player ran out of health and is being put back at the spawn plaza. */
  onPlayerDown: () => void;
  onSound: (sound: GameSound) => void;
}

export type GameSound =
  | 'smg'
  | 'shot'
  | 'hurt'
  | 'strike'
  | 'hit'
  | 'heavy'
  | 'derez'
  | 'alert'
  | 'dodge'
  | 'slowIn'
  | 'slowOut'
  | 'halt'
  | 'drop'
  | 'reload'
  | 'empty'
  | 'whiff';

export interface CombatState {
  /** 0…100 */
  health: number;
  /** 0…1, the charge that slowing time, stopping bullets and dodging all draw on. */
  focus: number;
  /** At least one agent is hunting the player right now. */
  traced: boolean;
  /** Agents taken apart so far. */
  downed: number;
  ammo: number;
  reloading: boolean;
  /** Time is slowed. */
  slow: boolean;
  /** Rounds currently hanging in the air in front of the player. */
  held: number;
}

export interface WorldOptions {
  visited: NodeId[];
  shards: number[];
  projectCount: number;
  skillLevels: number[];
  /** The stack written on the billboards and around the spawn plaza. */
  core: CoreSign[];
  /** Whether agents hunt the player. Can be flipped later with setAgentsEnabled. */
  agents: boolean;
  /** Force a quality tier (0 best … 3 lightest) instead of adapting to the frame rate. */
  quality?: number;
}

export interface MinimapState {
  x: number;
  z: number;
  heading: number;
  taken: boolean[];
  agents: { x: number; z: number; chasing: boolean }[];
}

const BG = 0x050b08;
const PLAYER_RADIUS = 0.42;
const JOG_SPEED = 5.2;
const SPRINT_SPEED = 8.4;
const FOV = 40;
const ELEVATION = THREE.MathUtils.degToRad(49);
const CAMERA_DIR = new THREE.Vector3(0, Math.sin(ELEVATION), Math.cos(ELEVATION));
const CAMERA_DISTANCE = 18.5;
/** Radius of the "real" world when everything is code, and when everything is real. */
const ALL_CODE = -12;
const ALL_REAL = 600;
const WAVE_SECONDS = 2.1;

const MAGAZINE = 30;
const FIRE_INTERVAL = 0.078;
const RELOAD_SECONDS = 1.25;
const PLAYER_BULLET_SPEED = 72;
const AGENT_BULLET_SPEED = 30;
const DODGE_SECONDS = 0.3;
const DODGE_SPEED = 15;
const DODGE_COST = 0.14;
const STRIKE_SECONDS = 0.32;
/** The world runs at this fraction of normal speed while time is slowed. */
const SLOW_SCALE = 0.2;
const SLOW_DRAIN = 0.2;
const HALT_DRAIN = 0.24;
const HALT_RADIUS = 7.5;
const FOCUS_REGEN = 0.1;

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
    const fonts = Promise.race([
      Promise.all([document.fonts.load(`700 40px ${fontFamily}`), document.fonts.load(`500 20px ${fontFamily}`)]),
      new Promise((resolve) => setTimeout(resolve, 1500)),
    ]).catch(() => undefined);
    const [rig] = await Promise.all([loadRig(), fonts]);
    return new MatrixWorld(container, events, options, fontFamily, rig);
  }

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.3, 400);
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly grade: ShaderPass;
  private readonly shared: SharedUniforms;
  private readonly fog: THREE.Fog;
  private readonly sky: THREE.HemisphereLight;
  private readonly playerLight: THREE.PointLight;

  private readonly avatar: Humanoid;
  private readonly pose: HumanoidPose = { ...RESTING_POSE };
  private readonly playerRing: THREE.Mesh;
  private readonly aura: THREE.Mesh;
  private readonly palmGlow: THREE.Mesh;
  private readonly landmarks: Landmark[] = [];
  private readonly shards: Shards;
  private readonly packets: { update: (time: number) => void };
  private readonly colliders: Box2[];
  private readonly circles: Circle[];
  private readonly agents: AgentSystem;
  private readonly ballistics: Ballistics;
  private readonly marker: THREE.Mesh;
  private readonly bursts: { mesh: THREE.Mesh; life: number }[] = [];
  private agentsEnabled: boolean;

  private readonly pos = new THREE.Vector3(SPAWN.x, 0, SPAWN.z + 1.2);
  private readonly vel = new THREE.Vector3();
  private heading = 0;
  private readonly camTarget = new THREE.Vector3(SPAWN.x, 1, SPAWN.z);
  private camDistance = 90;
  private zoom = 1;
  private shake = 0;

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

  // Combat.
  private health = 100;
  private sinceHurt = 10;
  private hurtFlash = 0;
  private untouchableFor = 0;
  private dodgeFor = 0;
  private readonly dodgeDir = new THREE.Vector2();
  private strikeFor = 0;
  private strikeHeavy = false;
  private strikeLanded = false;
  private combo = 0;
  private sinceStrike = 10;
  private downFor = 0;
  private lastCombat = '';

  // The gun.
  private ammo = MAGAZINE;
  private reloadFor = 0;
  private fireIn = 0;
  private sinceShot = 10;
  private mouseFiring = false;
  private keyFiring = false;
  private buttonFiring = false;
  private readonly aimPoint = new THREE.Vector3();
  private hasAimPoint = false;
  private aimYaw = 0;
  private aimBlend = 0;

  // Focus: one charge, three uses — slow time, stop bullets, dodge.
  private charge = 1;
  private sinceFocusUse = 10;
  private slowHeld = false;
  private slowAmount = 0;
  private haltHeld = false;
  private haltAmount = 0;
  private wasSlow = false;
  private wasHalting = false;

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
    rig: Rig | null,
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

    // Something for wet leather, car paint and gun metal to reflect: a dim, blurred room of soft lights.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.scene.environment = pmrem.fromScene(room, 0.04).texture;
    this.scene.environmentIntensity = 0.32;
    room.dispose();
    pmrem.dispose();

    // Moonlight through rain cloud: dim, cool, slightly green.
    this.sky = new THREE.HemisphereLight(0xa8e6c1, 0x0a120e, 0.6);
    this.scene.add(this.sky);
    const moon = new THREE.DirectionalLight(0xcfeedd, 1.2);
    moon.position.set(-8, 14, 10);
    this.scene.add(moon);
    // Rim light from behind the scene, so dark coats and suits keep an edge against dark streets.
    const rim = new THREE.DirectionalLight(0xa6ffcb, 2.8);
    rim.position.set(2, 9, -14);
    this.scene.add(rim);
    // A little light travels with the player, as if every lamp they pass were theirs.
    this.playerLight = new THREE.PointLight(0xd4ffe2, 10, 8, 2);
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

    const layout = layoutCity();
    this.scene.add(
      createGround(this.shared, {
        city: createCityTexture(fontFamily, options.core, layout),
        light: createLightTexture(),
        gloss: createGlossTexture(),
        traces: createTraceTexture(fontFamily),
      }),
    );
    this.scene.add(createCity(this.shared, layout));
    this.scene.add(createCars(this.shared, layout));
    const billboards = createBillboards(options.core, fontFamily);
    this.scene.add(billboards.group);
    this.colliders = [...layout.colliders, ...billboards.colliders];
    this.circles = layout.circles;
    this.scene.add(createLampCones(this.shared));
    this.scene.add(createRain(this.shared, coarse ? 1100 : 2200));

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

    this.avatar = new Humanoid(rig, 'coat');
    this.avatar.group.position.copy(this.pos);
    this.scene.add(this.avatar.group);

    const flatRing = (inner: number, outer: number, segments: number, color: THREE.ColorRepresentation, opacity: number) => {
      const mesh = new THREE.Mesh(
        new THREE.RingGeometry(inner, outer, segments).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      mesh.position.y = 0.05;
      this.scene.add(mesh);
      return mesh;
    };
    this.playerRing = flatRing(0.5, 0.54, 48, accent, 0.45);
    this.aura = flatRing(0.66, 0.74, 6, 0xffffff, 0.9);
    this.aura.visible = false;
    this.marker = flatRing(0.32, 0.4, 32, accent, 0.9);
    this.marker.visible = false;
    // The shimmer in front of the outstretched hand while bullets are being held.
    this.palmGlow = new THREE.Mesh(
      new THREE.RingGeometry(0.5, 0.56, 48),
      new THREE.MeshBasicMaterial({ color: 0x6dffa8, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
    );
    this.palmGlow.visible = false;
    this.scene.add(this.palmGlow);

    for (let i = 0; i < 6; i++) {
      const mesh = flatRing(0.86, 1, 40, 0xffffff, 0);
      mesh.visible = false;
      mesh.position.y = 0.09;
      this.bursts.push({ mesh, life: 0 });
    }

    this.agentsEnabled = options.agents;
    this.ballistics = new Ballistics({
      blocked: (x, z, radius) => this.blocked(x, z, radius),
      hitPlayer: (damage) => this.hurt(damage),
      hitAgent: (x, z, dx, dz) => this.agents.shot(x, z, dx, dz),
      player: () => ({ x: this.pos.x, z: this.pos.z, untouchable: this.untouchableFor > 0, alive: this.downFor <= 0 }),
    });
    this.scene.add(this.ballistics.group);
    this.agents = new AgentSystem(
      {
        blocked: (x, z, radius) => this.blocked(x, z, radius),
        lineOfSight: (ax, az, bx, bz) => this.lineOfSight(ax, az, bx, bz),
        fire: (x, y, z, dx, dz) => {
          this.ballistics.fire('agent', x, y, z, dx, dz, AGENT_BULLET_SPEED, 14);
          this.events.onSound('shot');
        },
        onPlayerHit: (damage) => this.hurt(damage),
        onAgentHit: (x, z, heavy) => {
          if (heavy) this.burst(x, z, 0xffffff, 0.5);
          this.charge = Math.min(1, this.charge + 0.04);
          this.events.onSound(heavy ? 'heavy' : 'hit');
        },
        onAgentDodge: () => this.events.onSound('whiff'),
        onAgentDown: (x, z) => {
          this.burst(x, z, 0x3dff8b, 0.7);
          this.charge = Math.min(1, this.charge + 0.3);
          this.events.onSound('derez');
        },
        onSpotted: () => this.events.onSound('alert'),
      },
      rig,
      5,
    );
    this.scene.add(this.agents.group);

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
    this.agents.setCodeView(code);
  }

  get codeView(): boolean {
    return this.code;
  }

  /** Switch the hunt on or off. Off, the agents keep walking their beats and ignore the player. */
  setAgentsEnabled(enabled: boolean): void {
    this.agentsEnabled = enabled;
    if (!enabled) {
      this.agents.standDown();
      this.ballistics.clearHostile();
    }
  }

  setInputEnabled(enabled: boolean): void {
    this.inputEnabled = enabled;
    if (!enabled) {
      this.keys.clear();
      this.moveTarget = null;
      this.steerPointer = null;
      this.joystick.x = 0;
      this.joystick.y = 0;
      this.mouseFiring = false;
      this.keyFiring = false;
      this.buttonFiring = false;
      this.slowHeld = false;
      this.haltHeld = false;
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

  /** Hold the trigger from an on-screen button; the gun finds its own target. */
  setFiring(firing: boolean): void {
    this.buttonFiring = firing && this.inputEnabled;
  }

  /** Hold to slow time, from an on-screen button. */
  setSlow(on: boolean): void {
    this.slowHeld = on && this.inputEnabled;
  }

  /** Hold to stop incoming bullets, from an on-screen button. */
  setHalt(on: boolean): void {
    this.haltHeld = on && this.inputEnabled;
  }

  reload(): void {
    if (this.reloadFor > 0 || this.ammo === MAGAZINE || this.downFor > 0) return;
    this.reloadFor = RELOAD_SECONDS;
    this.events.onSound('reload');
  }

  /** Throw a strike at whatever is in front of the player; every third one in a row is a kick. */
  strike(): void {
    if (!this.inputEnabled || this.strikeFor > 0 || this.dodgeFor > 0 || this.downFor > 0 || this.haltAmount > 0.5) return;
    this.combo = this.sinceStrike < 0.9 ? this.combo + 1 : 1;
    this.sinceStrike = 0;
    this.strikeHeavy = this.combo % 3 === 0;
    this.strikeFor = STRIKE_SECONDS;
    this.strikeLanded = false;
    this.moveTarget = null;
    const target = this.agents.nearest(this.pos.x, this.pos.z, 2.4);
    if (target) this.heading = Math.atan2(target.x - this.pos.x, target.z - this.pos.z);
    this.events.onSound('strike');
  }

  /** A short dash, bent back out of the line of fire; nothing can touch the player while it lasts. */
  dodge(): void {
    if (!this.inputEnabled || this.dodgeFor > 0 || this.downFor > 0 || this.charge < DODGE_COST) return;
    const speed = Math.hypot(this.vel.x, this.vel.z);
    if (speed > 0.8) this.dodgeDir.set(this.vel.x / speed, this.vel.z / speed);
    else this.dodgeDir.set(-Math.sin(this.heading), -Math.cos(this.heading)); // standing still: straight back
    this.dodgeFor = DODGE_SECONDS;
    this.untouchableFor = 0.55;
    this.charge -= DODGE_COST;
    this.sinceFocusUse = 0;
    this.strikeFor = 0;
    this.moveTarget = null;
    this.events.onSound('dodge');
  }

  setVisited(id: NodeId): void {
    this.landmarks.find((l) => l.node.id === id)?.setVisited(true);
  }

  setAura(on: boolean): void {
    this.aura.visible = on;
  }

  /** Frame a landmark while its panel is open; `panelFraction` is the share of the width the panel covers on the right. */
  setFocus(id: NodeId | null, panelFraction = 0): void {
    this.focus = id ? { id, panelFraction } : null;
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
    // Jumping down a hard line shakes off anything that was following.
    this.agents.standDown();
    this.ballistics.clearHostile();
  }

  getMinimapState(): MinimapState {
    return {
      x: this.pos.x,
      z: this.pos.z,
      heading: this.heading,
      taken: this.shards.taken,
      agents: this.agentsEnabled ? this.agents.positions() : [],
    };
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
    this.scene.environment?.dispose();
    this.agents.dispose();
    this.avatar.dispose();
    this.ballistics.dispose();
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
      return;
    }
    if (e.repeat) return;
    switch (e.code) {
      case 'KeyE':
        e.preventDefault();
        this.interact();
        break;
      case 'Enter':
        // Leave Enter alone when a button has the focus, so the HUD stays keyboard-usable.
        if (tag !== 'BUTTON' && tag !== 'A') {
          e.preventDefault();
          this.interact();
        }
        break;
      case 'Space':
        e.preventDefault();
        this.dodge();
        break;
      case 'KeyF':
        this.strike();
        break;
      case 'KeyJ':
        this.keyFiring = true;
        break;
      case 'KeyQ':
        this.slowHeld = true;
        break;
      case 'KeyC':
        this.haltHeld = true;
        break;
      case 'KeyR':
        this.reload();
        break;
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
    if (e.code === 'KeyJ') this.keyFiring = false;
    if (e.code === 'KeyQ') this.slowHeld = false;
    if (e.code === 'KeyC') this.haltHeld = false;
  };

  private readonly onBlur = (): void => {
    this.keys.clear();
    this.mouseFiring = false;
    this.keyFiring = false;
    this.slowHeld = false;
    this.haltHeld = false;
  };

  private readonly onContextMenu = (e: Event): void => {
    e.preventDefault();
  };

  private groundPoint(clientX: number, clientY: number, height = 0): THREE.Vector3 | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    this.groundPlane.constant = -height;
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.groundPlane, hit)) return null;
    hit.x = THREE.MathUtils.clamp(hit.x, -WORLD_LIMIT, WORLD_LIMIT);
    hit.z = THREE.MathUtils.clamp(hit.z, -WORLD_LIMIT, WORLD_LIMIT);
    return hit;
  }

  /** Aim at chest height under the cursor, so the gun points where the pointer looks. */
  private aimAt(clientX: number, clientY: number): void {
    const hit = this.groundPoint(clientX, clientY, 1.3);
    if (hit) {
      this.aimPoint.copy(hit);
      this.hasAimPoint = true;
    }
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
    if (e.pointerType === 'mouse') {
      if (e.button === 2) {
        this.strike();
        return;
      }
      if (e.button !== 0) return;
      // With agents about, the left button is the trigger. In peace it walks you there.
      if (this.agentsEnabled) {
        this.mouseFiring = true;
        this.aimAt(e.clientX, e.clientY);
        return;
      }
    }
    this.steerPointer = e.pointerId;
    const hit = this.groundPoint(e.clientX, e.clientY);
    if (hit) {
      this.moveTarget = hit;
      this.stuckTime = 0;
    }
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse') this.aimAt(e.clientX, e.clientY);
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX;
    p.y = e.clientY;
    if (this.pointers.size === 2 && this.pinchStart > 0) {
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      this.zoom = THREE.MathUtils.clamp(this.pinchZoom * (this.pinchStart / Math.max(d, 1)), 0.7, 1.9);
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
    if (e.pointerType === 'mouse' && e.button === 0) this.mouseFiring = false;
    if (this.steerPointer === e.pointerId) this.steerPointer = null;
    if (this.pointers.size < 2) this.pinchStart = 0;
  };

  private readonly onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.zoom = THREE.MathUtils.clamp(this.zoom * Math.exp(e.deltaY * 0.0011), 0.7, 1.9);
  };

  /* ------------------------------ simulation ------------------------------ */

  private blocked(x: number, z: number, radius = PLAYER_RADIUS): boolean {
    if (Math.abs(x) > WORLD_LIMIT || Math.abs(z) > WORLD_LIMIT) return true;
    for (const b of this.colliders) {
      if (x > b.minX - radius && x < b.maxX + radius && z > b.minZ - radius && z < b.maxZ + radius) {
        return true;
      }
    }
    for (const c of this.circles) {
      const dx = x - c.x;
      const dz = z - c.z;
      const r = c.r + radius;
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  }

  /** Slab test of the segment against every building: can one end see the other? */
  private lineOfSight(ax: number, az: number, bx: number, bz: number): boolean {
    const dx = bx - ax;
    const dz = bz - az;
    for (const b of this.colliders) {
      let t0 = 0;
      let t1 = 1;
      if (Math.abs(dx) < 1e-6) {
        if (ax < b.minX || ax > b.maxX) continue;
      } else {
        const a = (b.minX - ax) / dx;
        const c = (b.maxX - ax) / dx;
        t0 = Math.max(t0, Math.min(a, c));
        t1 = Math.min(t1, Math.max(a, c));
      }
      if (Math.abs(dz) < 1e-6) {
        if (az < b.minZ || az > b.maxZ) continue;
      } else {
        const a = (b.minZ - az) / dz;
        const c = (b.maxZ - az) / dz;
        t0 = Math.max(t0, Math.min(a, c));
        t1 = Math.min(t1, Math.max(a, c));
      }
      if (t0 <= t1) return false;
    }
    return true;
  }

  private burst(x: number, z: number, color: THREE.ColorRepresentation, scale = 1): void {
    const slot = this.bursts.reduce((a, b) => (a.life <= b.life ? a : b));
    slot.life = 1;
    slot.mesh.visible = true;
    slot.mesh.position.set(x, 0.09, z);
    slot.mesh.userData.scale = scale;
    (slot.mesh.material as THREE.MeshBasicMaterial).color.set(color);
  }

  private hurt(damage: number): void {
    if (this.downFor > 0 || this.untouchableFor > 0) return;
    this.health = Math.max(0, this.health - damage);
    this.sinceHurt = 0;
    this.hurtFlash = 1;
    this.shake = Math.max(this.shake, 0.5);
    this.events.onSound('hurt');
    if (this.health <= 0) {
      // Traced. The connection drops and comes back at the spawn plaza a moment later.
      this.downFor = 1.9;
      this.inputEnabled = false;
      this.keys.clear();
      this.moveTarget = null;
      this.mouseFiring = false;
      this.keyFiring = false;
      this.buttonFiring = false;
      this.slowHeld = false;
      this.haltHeld = false;
      this.vel.set(0, 0, 0);
      this.agents.standDown();
      this.ballistics.clearHostile();
      this.events.onPlayerDown();
    }
  }

  private get wantsFire(): boolean {
    return this.mouseFiring || this.keyFiring || this.buttonFiring;
  }

  /** Player movement, plazas, shards. */
  private step(dt: number): void {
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
    let speed = sprint ? SPRINT_SPEED : JOG_SPEED;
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
        if (dist < 0.25) {
          this.moveTarget = null;
        } else {
          // Run when the target is far, ease in when it is close.
          const k = Math.min(1, dist / 1.2);
          if (dist > 11) speed = SPRINT_SPEED;
          ix = (dx / dist) * k;
          iz = (dz / dist) * k;
        }
      }
    } else if (mag > 0.92 && this.joystick.x * this.joystick.x + this.joystick.y * this.joystick.y > 0.9) {
      speed = SPRINT_SPEED * 0.92; // joystick pushed to the rim
    }
    if (!this.inputEnabled) {
      ix = 0;
      iz = 0;
    }
    // Shooting and holding bullets both cost footwork.
    if (this.aimBlend > 0.5) speed = Math.min(speed, JOG_SPEED * 0.72);
    if (this.haltAmount > 0.3) speed *= 0.35;
    if (this.strikeFor > 0) {
      ix *= 0.15;
      iz *= 0.15;
    }

    const accel = Math.min(1, dt * 12);
    this.vel.x += (ix * speed - this.vel.x) * accel;
    this.vel.z += (iz * speed - this.vel.z) * accel;
    if (this.dodgeFor > 0) {
      this.dodgeFor -= dt;
      this.vel.x = this.dodgeDir.x * DODGE_SPEED;
      this.vel.z = this.dodgeDir.y * DODGE_SPEED;
    }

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
      this.stuckTime = speedNow < 0.4 ? this.stuckTime + dt : 0;
      if (this.stuckTime > 0.45 && this.steerPointer === null) this.moveTarget = null;
    }

    // Face where the gun points while it is up; otherwise face the way of travel.
    const turning = this.aimBlend > 0.3 || this.haltAmount > 0.3;
    if (turning) {
      let diff = this.aimYaw - this.heading;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      this.heading += diff * Math.min(1, dt * 16);
    } else if (speedNow > 0.5 && this.dodgeFor <= 0) {
      const want = Math.atan2(this.vel.x, this.vel.z);
      let diff = want - this.heading;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      this.heading += diff * Math.min(1, dt * 12);
    }
    this.pose.speed = speedNow;

    // Shards.
    for (let i = 0; i < SHARD_POSITIONS.length; i++) {
      if (this.shards.taken[i]) continue;
      const [sx, sz] = SHARD_POSITIONS[i];
      if (Math.hypot(this.pos.x - sx, this.pos.z - sz) < 1.05) {
        this.shards.take(i);
        this.burst(sx, sz, 0xd8ffe6, 0.6);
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

  /** Where the gun should point: the cursor if the mouse is doing the shooting, otherwise the nearest agent in sight. */
  private pickAim(): void {
    if (this.mouseFiring && this.hasAimPoint) {
      const dx = this.aimPoint.x - this.pos.x;
      const dz = this.aimPoint.z - this.pos.z;
      if (Math.hypot(dx, dz) > 0.4) this.aimYaw = Math.atan2(dx, dz);
      return;
    }
    const target = this.agents.nearest(this.pos.x, this.pos.z, 20, true);
    if (target) this.aimYaw = Math.atan2(target.x - this.pos.x, target.z - this.pos.z);
    else if (this.aimBlend < 0.3) this.aimYaw = this.heading;
  }

  /** The gun, the focus abilities, health, and the things that fly. `worldDt` shrinks while time is slowed. */
  private updateCombat(dt: number, worldDt: number, now: number): void {
    this.sinceHurt += dt;
    this.sinceStrike += dt;
    this.sinceShot += dt;
    this.sinceFocusUse += dt;
    this.hurtFlash = Math.max(0, this.hurtFlash - dt * 2.2);
    this.untouchableFor = Math.max(0, this.untouchableFor - dt);
    this.shake = Math.max(0, this.shake - dt * 3.5);
    const alive = this.downFor <= 0;
    const active = alive && this.inputEnabled;

    // --- Focus: slow time -------------------------------------------------
    const wantSlow = active && this.slowHeld && this.charge > 0.01;
    if (wantSlow) {
      this.charge = Math.max(0, this.charge - SLOW_DRAIN * dt);
      this.sinceFocusUse = 0;
    }
    const dodgeSlow = this.dodgeFor > 0 || this.untouchableFor > 0.25;
    const slowTarget = wantSlow ? 1 : dodgeSlow ? 0.8 : 0;
    this.slowAmount += (slowTarget - this.slowAmount) * Math.min(1, dt * (slowTarget > this.slowAmount ? 12 : 5));
    if (wantSlow !== this.wasSlow) {
      this.wasSlow = wantSlow;
      this.events.onSound(wantSlow ? 'slowIn' : 'slowOut');
    }

    // --- Focus: stop bullets ----------------------------------------------
    const wantHalt = active && this.haltHeld && this.charge > 0.02 && this.dodgeFor <= 0;
    this.haltAmount += ((wantHalt ? 1 : 0) - this.haltAmount) * Math.min(1, dt * 14);
    if (wantHalt) {
      this.pickAim();
      this.charge = Math.max(0, this.charge - HALT_DRAIN * dt);
      this.sinceFocusUse = 0;
      const caught = this.ballistics.hold(this.pos.x, this.pos.z, HALT_RADIUS);
      if (caught > 0) this.charge = Math.max(0, this.charge - caught * 0.02);
    }
    if (wantHalt !== this.wasHalting) {
      this.wasHalting = wantHalt;
      if (wantHalt) this.events.onSound('halt');
      else if (this.ballistics.release() > 0) this.events.onSound('drop');
    }
    if (!wantSlow && !wantHalt && this.sinceFocusUse > 1.1) this.charge = Math.min(1, this.charge + FOCUS_REGEN * dt);

    // --- The gun ----------------------------------------------------------
    if (this.reloadFor > 0) {
      this.reloadFor -= dt;
      if (this.reloadFor <= 0) this.ammo = MAGAZINE;
    }
    const canShoot = active && this.agentsEnabled && this.haltAmount < 0.3 && this.strikeFor <= 0 && this.dodgeFor <= 0;
    const firing = canShoot && this.wantsFire;
    if (firing) this.pickAim();
    this.aimBlend += ((firing || this.sinceShot < 0.35 ? 1 : 0) - this.aimBlend) * Math.min(1, dt * 16);
    // The trigger runs on world time, so the gun's rhythm slows with everything else.
    this.fireIn -= worldDt;
    if (firing && this.aimBlend > 0.7 && this.fireIn <= 0 && this.reloadFor <= 0) {
      if (this.ammo <= 0) {
        this.reload();
        this.events.onSound('empty');
      } else {
        this.ammo--;
        this.fireIn = FIRE_INTERVAL;
        this.sinceShot = 0;
        const moving = Math.min(1, this.pose.speed / JOG_SPEED);
        const spread = (Math.random() - 0.5) * (0.035 + moving * 0.05);
        // Fire along the aim, not along wherever the arm happens to be mid-swing.
        const yaw = this.aimYaw + spread;
        const m = this.avatar.muzzle;
        this.ballistics.fire('player', m.x, m.y, m.z, Math.sin(yaw), Math.cos(yaw), PLAYER_BULLET_SPEED, 1);
        this.ballistics.casing(m.x, m.y, m.z, -Math.cos(this.aimYaw), Math.sin(this.aimYaw));
        this.shake = Math.max(this.shake, 0.16);
        this.events.onSound('smg');
        if (this.ammo === 0) this.reload();
      }
    }

    // --- Fists ------------------------------------------------------------
    if (this.strikeFor > 0) {
      this.strikeFor -= dt;
      // The blow connects a third of the way through the swing.
      if (!this.strikeLanded && this.strikeFor < STRIKE_SECONDS * 0.66) {
        this.strikeLanded = true;
        if (this.agents.strike(this.pos.x, this.pos.z, this.heading, this.strikeHeavy) > 0) this.shake = Math.max(this.shake, 0.3);
      }
    }

    // --- Health -----------------------------------------------------------
    if (this.downFor > 0) {
      this.downFor -= dt;
      if (this.downFor <= 0) {
        this.pos.set(SPAWN.x, 0, SPAWN.z + 1.2);
        this.camTarget.set(SPAWN.x, 1, SPAWN.z);
        this.health = 100;
        this.charge = 1;
        this.ammo = MAGAZINE;
        this.reloadFor = 0;
        this.heading = 0;
        this.inputEnabled = !this.focus;
        this.burst(this.pos.x, this.pos.z, 0x3dff8b, 0.6);
      }
    } else if (this.sinceHurt > 3.5 && this.health < 100) {
      this.health = Math.min(100, this.health + dt * 9);
    }

    // --- The figure -------------------------------------------------------
    const pose = this.pose;
    pose.aim = this.aimBlend;
    pose.aimYaw = this.aimYaw;
    pose.halt = this.haltAmount;
    pose.strike = this.strikeFor > 0 ? 1 - this.strikeFor / STRIKE_SECONDS : 0;
    pose.kick = this.strikeHeavy;
    pose.lean += ((this.dodgeFor > 0 ? 1 : 0) - pose.lean) * Math.min(1, dt * 14);
    pose.flinch = this.hurtFlash > 0.6 ? 1 : 0;
    pose.down = this.downFor > 0 ? Math.min(1, (1.9 - this.downFor) * 2.5) : 0;
    pose.sinceShot = this.sinceShot;
    this.avatar.group.position.copy(this.pos);
    this.avatar.group.rotation.y = this.heading;
    // The figure animates on world time too, but keeps a little more of its speed than everything else.
    this.avatar.update(THREE.MathUtils.lerp(dt, worldDt, 0.55), pose);

    this.playerRing.position.set(this.pos.x, 0.05, this.pos.z);
    (this.playerRing.material as THREE.MeshBasicMaterial).opacity = 0.32 + Math.sin(this.time * 3) * 0.1;
    this.aura.position.set(this.pos.x, 0.06, this.pos.z);
    this.aura.rotation.y = this.time * 1.2;
    this.playerLight.position.set(this.pos.x + 0.6, 3.4, this.pos.z + 2.4);
    this.palmGlow.visible = this.haltAmount > 0.05;
    if (this.palmGlow.visible) {
      this.palmGlow.position.copy(this.avatar.palm);
      this.palmGlow.position.x += Math.sin(this.heading) * 0.35;
      this.palmGlow.position.z += Math.cos(this.heading) * 0.35;
      this.palmGlow.rotation.set(0, this.heading, this.time * 2.5);
      // A ring of pressure that keeps pulsing outwards from the palm.
      const pulse = (now * 0.0022) % 1;
      this.palmGlow.scale.setScalar(0.5 + pulse * 1.3);
      (this.palmGlow.material as THREE.MeshBasicMaterial).opacity = this.haltAmount * (1 - pulse) * (0.45 + Math.min(0.5, this.ballistics.held * 0.1));
    }

    // --- Everyone else ----------------------------------------------------
    // Agents and their bullets freeze while a panel is being read: nobody gets shot in the back mid-paragraph.
    if (!this.focus) {
      this.agents.update(
        worldDt,
        {
          x: this.pos.x,
          z: this.pos.z,
          untouchable: this.untouchableFor > 0,
          safe: inSafeZone(this.pos.x, this.pos.z),
          alive: alive && this.entered,
        },
        this.agentsEnabled && this.entered,
      );
      this.ballistics.update(worldDt, dt, this.slowAmount);
    }

    const state: CombatState = {
      health: Math.round(this.health),
      focus: Math.round(this.charge * 50) / 50,
      traced: this.agentsEnabled && this.agents.chasing,
      downed: this.agents.downed,
      ammo: this.ammo,
      reloading: this.reloadFor > 0,
      slow: wantSlow,
      held: this.ballistics.held,
    };
    const key = `${state.health}|${state.focus}|${state.traced}|${state.downed}|${state.ammo}|${state.reloading}|${state.slow}|${state.held}`;
    if (key !== this.lastCombat) {
      this.lastCombat = key;
      this.events.onCombat(state);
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
    this.sky.intensity = 0.6 + flash * 3.5;
    return glitch;
  }

  private updateCamera(dt: number): void {
    const aspect = this.camera.aspect;
    const portraitBoost = THREE.MathUtils.clamp(1.2 / aspect, 1, 1.85);
    const desired = new THREE.Vector3();
    let distance: number;

    if (this.focus) {
      const node = NODE_BY_ID[this.focus.id];
      distance = 23 * portraitBoost;
      const viewWidth = 2 * distance * Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * aspect;
      desired.set(node.x + viewWidth * this.focus.panelFraction * 0.5, 2.6, node.z + 1.5);
    } else if (!this.entered) {
      // Boot screen: hover high above the spawn plaza, drifting slowly.
      distance = 74 * portraitBoost;
      desired.set(SPAWN.x + Math.sin(this.time * 0.11) * 9, 0, SPAWN.z + Math.cos(this.time * 0.09) * 6 - 4);
    } else {
      // Slowed time pulls the camera in a little; a raised gun pushes the view towards the target.
      distance = CAMERA_DISTANCE * portraitBoost * this.zoom * (1 - this.slowAmount * 0.1);
      const lead = this.aimBlend * 2.2;
      desired.set(
        this.pos.x + this.vel.x * 0.22 + Math.sin(this.aimYaw) * lead,
        1,
        this.pos.z + this.vel.z * 0.22 + Math.cos(this.aimYaw) * lead,
      );
    }

    const follow = this.focus ? 3.2 : 6.5;
    this.camTarget.lerp(desired, Math.min(1, dt * follow));
    this.camDistance += (distance - this.camDistance) * Math.min(1, dt * (this.entered ? 2.6 : 1.2));
    this.camera.position.copy(this.camTarget).addScaledVector(CAMERA_DIR, this.camDistance);
    if (this.shake > 0) {
      const s = this.shake * 0.22;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
    }
    this.camera.lookAt(this.camTarget);

    const near = this.camDistance * 1.6;
    const far = this.camDistance * 3.8;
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
    // Slowed time: the world drops to a fifth of its speed; the player keeps most of theirs.
    const worldDt = dt * (1 - this.slowAmount * (1 - SLOW_SCALE));
    this.time += worldDt;
    this.shared.uTime.value = this.time;

    this.step(dt * (1 - this.slowAmount * 0.38));
    this.updateCombat(dt, worldDt, now);
    const glitch = this.updateAtmosphere(dt);
    this.updateCamera(dt);

    for (const landmark of this.landmarks) landmark.update(this.time, worldDt);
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
      b.mesh.scale.setScalar((0.6 + t * 4.5) * ((b.mesh.userData.scale as number | undefined) ?? 1));
      (b.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, b.life);
      if (b.life <= 0) b.mesh.visible = false;
    }

    this.grade.uniforms.uTime.value = this.time;
    this.grade.uniforms.uGlitch.value = Math.max(glitch, this.downFor > 0 ? 1 : 0);
    this.grade.uniforms.uFocus.value = Math.max(this.slowAmount, this.haltAmount * 0.5);
    this.grade.uniforms.uHurt.value = Math.max(this.hurtFlash, this.health < 35 ? 0.35 + 0.2 * Math.sin(now * 0.008) : 0);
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
