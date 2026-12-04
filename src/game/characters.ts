import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

/**
 * People. Every figure in the game — the player and the agents — is the same
 * rigged, motion-captured body (public/matrix/figure.glb, a Mixamo rig: 67
 * bones; idle, walk and run cycles), dressed in code:
 *
 *  - clothing is painted in the fragment shader from each vertex's bind-pose
 *    position (head and hands are skin, a V of shirt and a tie on the chest…),
 *    so one mesh serves every outfit;
 *  - hair, glasses, the coat's skirt and the weapon are small meshes parented
 *    to bones;
 *  - aiming, striking, flinching and falling are layered over the mocap by
 *    turning individual bones after the mixer has run.
 *
 * In the bind pose every bone's world orientation is the identity, which makes
 * "point this limb at that direction" a one-line quaternion.
 */

export interface Rig {
  scene: THREE.Object3D;
  idle: THREE.AnimationClip;
  walk: THREE.AnimationClip;
  run: THREE.AnimationClip;
}

export async function loadRig(url = '/matrix/figure.glb', timeoutMs = 15000): Promise<Rig | null> {
  try {
    const gltf = await Promise.race([
      new GLTFLoader().loadAsync(url),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timed out')), timeoutMs)),
    ]);
    const clip = (name: string) => gltf.animations.find((a) => a.name === name);
    const idle = clip('idle');
    const walk = clip('walk');
    const run = clip('run');
    if (!idle || !walk || !run) return null;
    return { scene: gltf.scene, idle, walk, run };
  } catch (error) {
    console.warn('[matrix] figure model unavailable, falling back to simple figures', error);
    return null;
  }
}

export type Outfit = 'coat' | 'suit';

export interface HumanoidPose {
  /** Ground speed, world units per second. */
  speed: number;
  /** 0…1: gun arm raised and pointing along `aimYaw`. */
  aim: number;
  /** World yaw the gun points to. */
  aimYaw: number;
  /** 0…1: off hand thrust forward, palm out. */
  halt: number;
  /** 0 = none, otherwise progress through a strike (0…1). */
  strike: number;
  /** The strike is a kick rather than a punch. */
  kick: boolean;
  /** 0…1: knocked back by a hit. */
  flinch: number;
  /** 0…1: bent backwards out of the way — the dodge. */
  lean: number;
  /** 0…1: collapsing. */
  down: number;
  /** Seconds since the last shot; drives recoil. */
  sinceShot: number;
}

export const RESTING_POSE: HumanoidPose = {
  speed: 0,
  aim: 0,
  aimYaw: 0,
  halt: 0,
  strike: 0,
  kick: false,
  flinch: 0,
  lean: 0,
  down: 0,
  sinceShot: 10,
};

/** Speeds at which the mocap cycles play without the feet sliding. */
const WALK_NATURAL = 1.5;
const RUN_NATURAL = 4.4;

const SKIN = new THREE.Color(0x9c7458);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const NEG_X = new THREE.Vector3(-1, 0, 0);
const DOWN = new THREE.Vector3(0, -1, 0);
const IDENTITY = new THREE.Quaternion();

/**
 * Standard PBR material whose base colour is decided per fragment from the
 * bind-pose position of the surface: which part of the body is this?
 */
function outfitMaterial(outfit: Outfit): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: outfit === 'coat' ? 0x131716 : 0x15181d,
    roughness: outfit === 'coat' ? 0.32 : 0.6,
    metalness: outfit === 'coat' ? 0.3 : 0.1,
    envMapIntensity: outfit === 'coat' ? 2.6 : 1.6,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSkin = { value: SKIN };
    shader.uniforms.uSuit = { value: outfit === 'suit' ? 1 : 0 };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBind;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBind = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBind;\nuniform vec3 uSkin;\nuniform float uSuit;\nfloat gSkin;\nfloat gGloss;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        {
          float ax = abs(vBind.x);
          float front = smoothstep(0.0, 0.03, vBind.z);
          // Skin: the head above the collar, and the hands past the cuffs.
          float head = smoothstep(1.545, 1.56, vBind.y);
          float hand = smoothstep(0.7, 0.715, ax);
          gSkin = max(head, hand);
          // Polished shoes.
          gGloss = 1.0 - smoothstep(0.085, 0.1, vBind.y);
          vec3 cloth = diffuseColor.rgb;
          if (uSuit > 0.5) {
            // A V of white shirt between the lapels, a collar, and a dark tie down the middle.
            float v = clamp((vBind.y - 1.2) / 0.3, 0.0, 1.0);
            float shirt = front * (1.0 - smoothstep(0.02 + v * 0.075, 0.03 + v * 0.085, ax)) * step(1.2, vBind.y);
            float collar = smoothstep(1.49, 1.5, vBind.y) * (1.0 - head);
            shirt = max(shirt, collar);
            float tie = front * (1.0 - smoothstep(0.016, 0.024, ax)) * step(1.18, vBind.y) * (1.0 - smoothstep(1.49, 1.5, vBind.y));
            cloth = mix(cloth, vec3(0.74, 0.76, 0.75), shirt);
            cloth = mix(cloth, vec3(0.02, 0.06, 0.035), tie);
            // Shirt cuffs.
            cloth = mix(cloth, vec3(0.74, 0.76, 0.75), smoothstep(0.672, 0.68, ax) * (1.0 - hand));
          } else {
            // Under the open coat: a black high-collared shirt, matte against the leather.
            gGloss = max(gGloss, 0.0);
          }
          cloth = mix(cloth, vec3(0.012), gGloss);
          diffuseColor.rgb = mix(cloth, uSkin, gSkin);
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(mix(roughnessFactor, 0.22, gGloss), 0.62, gSkin);',
      )
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - gSkin;');
  };
  material.customProgramCacheKey = () => `matrix-outfit-${outfit}`;
  return material;
}

function buildGun(kind: 'smg' | 'pistol'): { gun: THREE.Group; length: number } {
  // Modelled pointing along +z, grip below, origin at the grip.
  const gun = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: 0x0b0c0d, roughness: 0.38, metalness: 0.85 });
  const polymer = new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.7, metalness: 0.2 });
  const part = (w: number, h: number, d: number, x: number, y: number, z: number, material = steel) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z);
    gun.add(mesh);
    return mesh;
  };
  if (kind === 'smg') {
    // Compact machine pistol: boxy receiver, magazine through the grip, stubby barrel.
    part(0.05, 0.075, 0.27, 0, 0.065, 0.06); // receiver
    part(0.042, 0.02, 0.2, 0, 0.11, 0.05); // top cover / sights rail
    part(0.012, 0.022, 0.012, 0, 0.128, 0.15); // front sight
    part(0.012, 0.022, 0.012, 0, 0.128, -0.04); // rear sight
    part(0.036, 0.13, 0.05, 0, -0.03, 0, polymer); // grip
    part(0.03, 0.2, 0.038, 0, -0.14, 0.002); // magazine, protruding below the grip
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.1, 10), steel);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.07, 0.24);
    gun.add(barrel);
    part(0.008, 0.008, 0.2, 0.03, 0.06, -0.17); // folded wire stock, right
    part(0.008, 0.008, 0.2, -0.03, 0.06, -0.17); // left
    part(0.068, 0.008, 0.008, 0, 0.06, -0.27); // butt plate
    return { gun, length: 0.3 };
  }
  part(0.03, 0.04, 0.19, 0, 0.055, 0.06); // slide
  part(0.028, 0.105, 0.04, 0, -0.02, 0, polymer); // grip
  part(0.022, 0.02, 0.05, 0, 0.022, 0.07, polymer); // trigger guard
  return { gun, length: 0.17 };
}

/** Attachment built in metres, then scaled into bone space (the rig's bones are in centimetres). */
function onBone(bone: THREE.Object3D, boneWorld: THREE.Vector3): THREE.Group {
  const holder = new THREE.Group();
  holder.scale.setScalar(100);
  holder.position.copy(boneWorld).multiplyScalar(-100);
  bone.add(holder);
  return holder;
}

interface CoatPanel {
  pivot: THREE.Group;
  angle: number;
  velocity: number;
  /** -1 for the panel straight behind, +1 for the ones in front. */
  facing: number;
  side: number;
}

export class Humanoid {
  /** Feet at the origin, facing +z. Move and turn this. */
  readonly group = new THREE.Group();
  /** World-space muzzle position and direction, valid after update(). */
  readonly muzzle = new THREE.Vector3();
  readonly muzzleDir = new THREE.Vector3(0, 0, 1);
  /** World-space palm of the off hand, valid after update(). */
  readonly palm = new THREE.Vector3();

  private readonly model: THREE.Object3D | null = null;
  private readonly mixer: THREE.AnimationMixer | null = null;
  private readonly actions: { idle: THREE.AnimationAction; walk: THREE.AnimationAction; run: THREE.AnimationAction } | null = null;
  private readonly bones: Record<string, THREE.Bone> = {};
  private readonly skinned: THREE.SkinnedMesh[] = [];
  private readonly materials: THREE.MeshStandardMaterial[] = [];
  private readonly extras: THREE.Mesh[] = [];
  private readonly coat: CoatPanel[] = [];
  private readonly gun: THREE.Group;
  private readonly gunLength: number;
  private readonly shadow: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly fallbackParts: { legs: THREE.Object3D[]; arms: THREE.Object3D[]; body: THREE.Object3D } | null = null;
  private stride = 0;
  private wire: THREE.Material | null = null;
  private lastSpeed = 0;

  private readonly scratch = {
    q: new THREE.Quaternion(),
    parent: new THREE.Quaternion(),
    dir: new THREE.Vector3(),
    a: new THREE.Vector3(),
    b: new THREE.Vector3(),
    m: new THREE.Matrix4(),
    zero: new THREE.Vector3(),
  };

  constructor(rig: Rig | null, outfit: Outfit) {
    const { gun, length } = buildGun(outfit === 'coat' ? 'smg' : 'pistol');
    this.gun = gun;
    this.gunLength = length;
    this.group.add(gun);

    this.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.46, 24).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.55, depthWrite: false }),
    );
    this.shadow.position.y = 0.025;
    this.group.add(this.shadow);

    if (rig) {
      const model = cloneSkinned(rig.scene);
      this.model = model;
      this.group.add(model);
      const material = outfitMaterial(outfit);
      this.materials.push(material);
      model.traverse((obj) => {
        if ((obj as THREE.Bone).isBone) this.bones[obj.name.replace('mixamorig', '').replace(':', '')] = obj as THREE.Bone;
        if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
          const mesh = obj as THREE.SkinnedMesh;
          mesh.material = material;
          mesh.frustumCulled = false;
          this.skinned.push(mesh);
        }
      });
      this.mixer = new THREE.AnimationMixer(model);
      this.actions = {
        idle: this.mixer.clipAction(rig.idle),
        walk: this.mixer.clipAction(rig.walk),
        run: this.mixer.clipAction(rig.run),
      };
      for (const action of Object.values(this.actions)) {
        action.play();
        action.setEffectiveWeight(0);
      }
      this.actions.idle.setEffectiveWeight(1);
      // Start everyone at a different point of the cycle so a group never moves in step.
      this.mixer.update(Math.random() * 2);
      this.dress(outfit);
    } else {
      this.fallbackParts = this.buildFallback(outfit);
    }
  }

  /** Hair, glasses, collar, coat skirt — everything that is not the body itself. */
  private dress(outfit: Outfit): void {
    const head = this.bones.Head;
    const headWorld = new THREE.Vector3(0, 1.596, -0.01);
    const hairMat = new THREE.MeshStandardMaterial({ color: outfit === 'coat' ? 0x070605 : 0x17110c, roughness: 0.42, metalness: 0.1 });
    const lensMat = new THREE.MeshStandardMaterial({ color: 0x010202, roughness: 0.06, metalness: 1, emissive: outfit === 'coat' ? 0x0a3a1e : 0x000000, emissiveIntensity: 0.7 });
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x08090a, roughness: 0.3, metalness: 0.9 });
    this.materials.push(hairMat, lensMat, frameMat);

    if (head) {
      const holder = onBone(head, headWorld);
      const add = (mesh: THREE.Mesh) => {
        holder.add(mesh);
        this.extras.push(mesh);
        return mesh;
      };
      // Hair: a cap over the crown and down the back of the skull.
      const hair = add(new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.56), hairMat));
      hair.scale.set(0.094, 0.108, 0.132);
      hair.position.set(0, 1.705, -0.002);
      hair.rotation.x = outfit === 'coat' ? -0.42 : -0.3;
      if (outfit === 'suit') hair.scale.set(0.092, 0.104, 0.129);

      // Glasses: two dark lenses, a bridge, arms back to the ears.
      for (const x of [-0.033, 0.033]) {
        const lens = add(new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), lensMat));
        lens.scale.set(outfit === 'coat' ? 0.027 : 0.03, outfit === 'coat' ? 0.016 : 0.018, 0.006);
        lens.position.set(x, 1.668, 0.114);
        lens.rotation.y = x > 0 ? 0.22 : -0.22;
      }
      const bridge = add(new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.004, 0.004), frameMat));
      bridge.position.set(0, 1.672, 0.119);
      for (const x of [-0.074, 0.074]) {
        const arm = add(new THREE.Mesh(new THREE.BoxGeometry(0.003, 0.004, 0.12), frameMat));
        arm.position.set(x, 1.672, 0.058);
        arm.rotation.y = x > 0 ? -0.2 : 0.2;
      }
      if (outfit === 'suit') {
        // The earpiece: a pale coil dropping behind the right ear into the collar.
        const wireMat = new THREE.MeshStandardMaterial({ color: 0xd8dedb, roughness: 0.5 });
        this.materials.push(wireMat);
        const coil = add(new THREE.Mesh(new THREE.TorusGeometry(0.011, 0.0028, 6, 14), wireMat));
        coil.position.set(-0.089, 1.66, -0.005);
        coil.rotation.y = Math.PI / 2;
        const lead = add(new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0022, 0.11, 5), wireMat));
        lead.position.set(-0.088, 1.6, -0.03);
        lead.rotation.x = 0.35;
      }
    }

    if (outfit === 'coat') {
      const leather = new THREE.MeshStandardMaterial({ color: 0x131716, roughness: 0.3, metalness: 0.3, envMapIntensity: 2.6, side: THREE.DoubleSide });
      this.materials.push(leather);
      // Stand-up collar.
      const neck = this.bones.Neck;
      if (neck) {
        const holder = onBone(neck, new THREE.Vector3(0, 1.5, -0.027));
        const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.095, 0.075, 16, 1, true, 0.55, Math.PI * 2 - 1.1), leather);
        collar.position.set(0, 1.525, -0.012);
        holder.add(collar);
        this.extras.push(collar);
      }
      // The skirt of the coat: eight leather panels hinged at the belt, each on its own spring.
      const hips = this.bones.Hips;
      if (hips) {
        const holder = onBone(hips, new THREE.Vector3(0, 1.04, 0.021));
        const count = 8;
        const length = 0.66;
        for (let i = 0; i < count; i++) {
          // Leave the front open: panels cover everything but a slit facing forward.
          const t = (i + 0.5) / count;
          const theta = 0.34 + t * (Math.PI * 2 - 0.68); // measured from straight ahead
          const nx = Math.sin(theta);
          const nz = Math.cos(theta);
          const pivot = new THREE.Group();
          pivot.position.set(nx * 0.2, 1.07, nz * 0.145 + 0.01);
          pivot.rotation.y = Math.atan2(nx, nz);
          const hinge = new THREE.Group();
          pivot.add(hinge);
          const top = 0.14;
          const bottom = 0.25;
          const shape = new THREE.BufferGeometry();
          const rows = 4;
          const vertices: number[] = [];
          const indices: number[] = [];
          for (let r = 0; r <= rows; r++) {
            const k = r / rows;
            const half = (top + (bottom - top) * k) / 2;
            // A slight outward belly so the panels read as heavy leather rather than card.
            vertices.push(-half, -length * k, Math.sin(k * Math.PI) * 0.018, half, -length * k, Math.sin(k * Math.PI) * 0.018);
            if (r < rows) {
              const a = r * 2;
              indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
            }
          }
          shape.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
          shape.setIndex(indices);
          shape.computeVertexNormals();
          const panel = new THREE.Mesh(shape, leather);
          hinge.add(panel);
          holder.add(pivot);
          this.extras.push(panel);
          this.coat.push({ pivot: hinge, angle: 0.1, velocity: 0, facing: nz, side: nx });
        }
      }
    }
  }

  /** Simple capsule figure, used only if the model failed to load. */
  private buildFallback(outfit: Outfit): { legs: THREE.Object3D[]; arms: THREE.Object3D[]; body: THREE.Object3D } {
    const body = new THREE.Group();
    this.group.add(body);
    const cloth = new THREE.MeshStandardMaterial({ color: outfit === 'coat' ? 0x0b0d0d : 0x101216, roughness: 0.5 });
    const skin = new THREE.MeshStandardMaterial({ color: SKIN, roughness: 0.7 });
    this.materials.push(cloth, skin);
    const limb = (x: number, y: number, len: number) => {
      const holder = new THREE.Group();
      holder.position.set(x, y, 0);
      const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, len, 4, 8), cloth);
      mesh.position.y = -len / 2 - 0.05;
      holder.add(mesh);
      body.add(holder);
      this.extras.push(mesh);
      return holder;
    };
    const legs = [limb(-0.09, 0.95, 0.75), limb(0.09, 0.95, 0.75)];
    const arms = [limb(-0.24, 1.45, 0.55), limb(0.24, 1.45, 0.55)];
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.38, 4, 10), cloth);
    torso.position.y = 1.22;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.105, 16, 12), skin);
    head.position.y = 1.68;
    body.add(torso, head);
    this.extras.push(torso, head);
    return { legs, arms, body };
  }

  /** Emissive tint over the whole figure: white flash when hit, red for agents in code view. */
  setGlow(color: number, intensity: number): void {
    for (const material of this.materials) {
      material.emissive.setHex(color);
      material.emissiveIntensity = intensity;
    }
  }

  /** Replace every surface with one material (the derez wireframe), or restore the outfit with null. */
  setOverride(material: THREE.Material | null): void {
    if (this.wire === material) return;
    this.wire = material;
    const body = this.materials[0];
    for (const mesh of this.skinned) mesh.material = material ?? body;
    for (const mesh of this.extras) {
      if (material) {
        mesh.userData.original ??= mesh.material;
        mesh.material = material;
      } else if (mesh.userData.original) {
        mesh.material = mesh.userData.original as THREE.Material;
      }
    }
    this.gun.visible = !material;
  }

  /** Turn `bone` so that the limb that rests along `rest` points along `target` (both world space). */
  private point(bone: THREE.Bone | undefined, rest: THREE.Vector3, target: THREE.Vector3, weight: number): void {
    if (!bone || weight <= 0 || !bone.parent) return;
    const { q, parent } = this.scratch;
    bone.parent.getWorldQuaternion(parent);
    q.setFromUnitVectors(rest, target);
    q.premultiply(parent.invert());
    bone.quaternion.slerp(q, Math.min(1, weight));
  }

  private straighten(bone: THREE.Bone | undefined, weight: number): void {
    if (bone && weight > 0) bone.quaternion.slerp(IDENTITY, Math.min(1, weight));
  }

  update(dt: number, pose: HumanoidPose): void {
    const { dir, a, b } = this.scratch;
    const heading = this.group.rotation.y;

    if (this.model && this.mixer && this.actions) {
      // Blend idle → walk → run by ground speed, and play each cycle at the rate that matches it.
      const run = THREE.MathUtils.smoothstep(pose.speed, 2.3, 3.7);
      const walk = (1 - run) * THREE.MathUtils.smoothstep(pose.speed, 0.12, 0.7);
      this.actions.run.setEffectiveWeight(run);
      this.actions.walk.setEffectiveWeight(walk);
      this.actions.idle.setEffectiveWeight(Math.max(0, 1 - run - walk));
      this.actions.run.timeScale = THREE.MathUtils.clamp(pose.speed / RUN_NATURAL, 0.7, 2.1);
      this.actions.walk.timeScale = THREE.MathUtils.clamp(pose.speed / WALK_NATURAL, 0.6, 2);
      this.mixer.update(dt);

      // Whole-body states.
      this.model.rotation.x = -pose.down * 1.5;
      this.model.position.set(0, pose.down * 0.12, -pose.down * 0.5);
      // The caller has just moved the group; bring its world matrix up to date before reading bones.
      this.group.updateMatrixWorld(true);
      const spine = this.bones.Spine;
      const spine1 = this.bones.Spine1;
      const spine2 = this.bones.Spine2;
      const back = pose.flinch * 0.28 + pose.lean * 0.62;
      if (back > 0) {
        spine?.rotateX(-back);
        spine1?.rotateX(-back * 0.8);
        spine2?.rotateX(-back * 0.5);
        // Knees fold to keep the feet under a body that is bent over backwards.
        this.bones.LeftUpLeg?.rotateX(-pose.lean * 0.5);
        this.bones.RightUpLeg?.rotateX(-pose.lean * 0.5);
        this.bones.LeftLeg?.rotateX(pose.lean * 1.05);
        this.bones.RightLeg?.rotateX(pose.lean * 1.05);
      }
      if (pose.strike > 0 && !pose.kick) spine1?.rotateY(Math.sin(pose.strike * Math.PI) * 0.5);
      this.model.updateMatrixWorld(true);

      // Gun arm: straight out along the aim, kicking up a little with each shot.
      if (pose.aim > 0) {
        const recoil = Math.max(0, 1 - pose.sinceShot / 0.09) * 0.09;
        dir.set(Math.sin(pose.aimYaw), -0.06 + recoil, Math.cos(pose.aimYaw)).normalize();
        this.point(this.bones.RightArm, NEG_X, dir, pose.aim);
        this.straighten(this.bones.RightForeArm, pose.aim);
        this.straighten(this.bones.RightHand, pose.aim);
      }
      // Off hand: thrown forward to stop what is coming, or as a punch.
      const punch = pose.strike > 0 && !pose.kick ? Math.sin(Math.min(1, pose.strike * 1.3) * Math.PI) : 0;
      const reach = Math.max(pose.halt, punch);
      if (reach > 0) {
        dir.set(Math.sin(heading), pose.halt > punch ? 0.12 : 0.02, Math.cos(heading)).normalize();
        this.point(this.bones.LeftArm, X_AXIS, dir, reach);
        this.straighten(this.bones.LeftForeArm, reach);
        this.straighten(this.bones.LeftHand, reach);
      }
      if (pose.strike > 0 && pose.kick) {
        const swing = Math.sin(Math.min(1, pose.strike * 1.2) * Math.PI);
        dir.set(Math.sin(heading) * 0.9, 0.28 - (1 - swing) * 1.2, Math.cos(heading) * 0.9).normalize();
        this.point(this.bones.RightUpLeg, DOWN, dir, swing);
        this.straighten(this.bones.RightLeg, swing);
      }
      // Arms flung wide when bent back or going down.
      const fling = Math.max(pose.lean * 0.85, pose.down);
      if (fling > 0) {
        dir.set(Math.cos(heading) * 0.8, 0.25, -Math.sin(heading) * 0.8).normalize();
        this.point(this.bones.LeftArm, X_AXIS, dir, fling * (1 - reach));
        dir.set(-Math.cos(heading) * 0.8, 0.25, Math.sin(heading) * 0.8).normalize();
        this.point(this.bones.RightArm, NEG_X, dir, fling * (1 - pose.aim));
      }
      this.model.updateMatrixWorld(true);

      // The weapon rides in the right hand, in line with the forearm.
      const hand = this.bones.RightHand;
      const fore = this.bones.RightForeArm;
      if (hand && fore) {
        hand.getWorldPosition(a);
        fore.getWorldPosition(b);
        dir.subVectors(a, b).normalize();
        this.muzzleDir.copy(dir);
        this.gun.position.copy(this.group.worldToLocal(b.copy(a).addScaledVector(dir, 0.09)));
        // Barrel along the forearm, sights up — or towards the front when the arm hangs straight down.
        const up = Math.abs(dir.y) < 0.8 ? b.set(0, 1, 0) : b.set(Math.sin(heading), 0, Math.cos(heading));
        this.scratch.m.lookAt(dir, this.scratch.zero, up);
        this.gun.quaternion.setFromRotationMatrix(this.scratch.m).premultiply(this.group.getWorldQuaternion(this.scratch.q).invert());
        this.muzzle.copy(a).addScaledVector(dir, 0.09 + this.gunLength);
        this.muzzle.y += 0.07;
      }
      const palm = this.bones.LeftHand;
      if (palm) palm.getWorldPosition(this.palm);

      this.swingCoat(dt, pose);
    } else if (this.fallbackParts) {
      this.stride += dt * (3 + pose.speed * 1.3) * (pose.speed > 0.1 ? 1 : 0);
      const swing = Math.sin(this.stride) * Math.min(0.8, pose.speed * 0.2);
      this.fallbackParts.legs[0].rotation.x = swing;
      this.fallbackParts.legs[1].rotation.x = -swing;
      this.fallbackParts.arms[0].rotation.x = pose.aim > 0 ? -1.5 * pose.aim : -swing;
      this.fallbackParts.arms[1].rotation.x = pose.halt > 0 ? -1.5 * pose.halt : swing;
      this.fallbackParts.body.rotation.x = -pose.down * 1.5 - pose.lean * 0.7;
      this.muzzle.set(this.group.position.x + Math.sin(pose.aimYaw) * 0.8, 1.4, this.group.position.z + Math.cos(pose.aimYaw) * 0.8);
      this.muzzleDir.set(Math.sin(pose.aimYaw), 0, Math.cos(pose.aimYaw));
      this.palm.set(this.group.position.x + Math.sin(heading) * 0.7, 1.4, this.group.position.z + Math.cos(heading) * 0.7);
      this.gun.position.set(0.24, 1.4, 0.6);
    }

    this.shadow.material.opacity = 0.55 * (1 - pose.down * 0.6);
    this.lastSpeed = pose.speed;
  }

  /** Each coat panel is a damped pendulum pushed out by speed, by the legs and by sudden turns. */
  private swingCoat(dt: number, pose: HumanoidPose): void {
    if (this.coat.length === 0) return;
    const accel = (pose.speed - this.lastSpeed) / Math.max(dt, 0.001);
    this.stride += dt * Math.min(11, 2 + pose.speed * 1.7);
    for (const panel of this.coat) {
      // Panels behind stream out when moving; side panels flare a little; all of them bounce with the stride.
      const behind = Math.max(0, -panel.facing);
      const beat = Math.sin(this.stride + panel.side * 1.6) * 0.05 * Math.min(1, pose.speed * 0.4);
      let target = 0.07 + behind * pose.speed * 0.085 + (1 - Math.abs(panel.facing)) * pose.speed * 0.03 + beat;
      target += pose.lean * (0.25 + behind * 0.5) + pose.down * 0.5;
      target += THREE.MathUtils.clamp(-accel * 0.004 * panel.facing, -0.15, 0.3);
      const stiffness = 46;
      const damping = 7.5;
      panel.velocity += ((target - panel.angle) * stiffness - panel.velocity * damping) * dt;
      panel.angle = THREE.MathUtils.clamp(panel.angle + panel.velocity * dt, 0, 1.45);
      panel.pivot.rotation.x = -panel.angle;
    }
  }

  dispose(): void {
    this.mixer?.stopAllAction();
    for (const material of this.materials) material.dispose();
  }
}
