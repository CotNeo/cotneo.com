import * as THREE from 'three';

/**
 * The avatar: a figure in a long black coat and dark glasses, built from
 * primitives so it needs no assets. Lit by the scene lights, so the wet
 * leather picks up highlights from whatever it walks past.
 */
export interface AvatarPose {
  /** 0 = not striking, otherwise progress through the swing (0…1). */
  strike: number;
  /** The third blow of a combo is a kick rather than a punch. */
  heavy: boolean;
  /** 1 while dashing. */
  dodge: number;
  /** 0…1 as the figure drops after running out of health. */
  down: number;
}

export interface Avatar {
  group: THREE.Group;
  /** speed01: 0 standing still … 1 sprinting. */
  update: (time: number, dt: number, speed01: number, pose: AvatarPose) => void;
  setAura: (on: boolean) => void;
}

export function createAvatar(accent: THREE.Color): Avatar {
  const group = new THREE.Group();
  const body = new THREE.Group();
  body.scale.setScalar(1.42);
  group.add(body);

  const leather = new THREE.MeshStandardMaterial({ color: 0x101413, roughness: 0.3, metalness: 0.4, side: THREE.DoubleSide });
  const cloth = new THREE.MeshStandardMaterial({ color: 0x08090a, roughness: 0.8 });
  const boot = new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.35, metalness: 0.3 });
  const skin = new THREE.MeshStandardMaterial({ color: 0xc79a78, roughness: 0.75 });
  const hairMat = new THREE.MeshStandardMaterial({ color: 0x0b0908, roughness: 0.6 });
  const lens = new THREE.MeshStandardMaterial({ color: 0x020403, roughness: 0.08, metalness: 0.9, emissive: 0x0c3a20, emissiveIntensity: 0.9 });

  // Legs with boots; each pivots at the hip.
  const legs = [-0.13, 0.13].map((x) => {
    const leg = new THREE.Group();
    leg.position.set(x, 0.9, 0);
    const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.095, 0.62, 4, 10), cloth);
    shin.position.y = -0.42;
    leg.add(shin);
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.14, 0.34), boot);
    shoe.position.set(0, -0.83, 0.06);
    leg.add(shoe);
    body.add(leg);
    return leg;
  });

  // Torso under the coat.
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.21, 0.42, 4, 12), cloth);
  torso.position.y = 1.32;
  body.add(torso);

  // The coat: fitted at the chest, falling to the calves, open at the front.
  const coat = new THREE.Group();
  coat.position.y = 1.62;
  body.add(coat);
  const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.255, 0.27, 0.62, 16, 1, true, 0.22, Math.PI * 2 - 0.44), leather);
  upper.position.y = -0.31;
  coat.add(upper);
  const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.46, 0.92, 16, 1, true, 0.3, Math.PI * 2 - 0.6), leather);
  skirt.position.y = -1.08;
  coat.add(skirt);
  const shoulders = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.42, 4, 10), leather);
  shoulders.rotation.z = Math.PI / 2;
  shoulders.position.y = -0.06;
  coat.add(shoulders);
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.19, 0.17, 12, 1, true, 0.7, Math.PI * 2 - 1.4), leather);
  collar.position.y = 0.1;
  coat.add(collar);

  const arms = [-0.36, 0.36].map((x) => {
    const arm = new THREE.Group();
    arm.position.set(x, 1.56, 0);
    const sleeve = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.6, 4, 8), leather);
    sleeve.position.y = -0.36;
    arm.add(sleeve);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.068, 10, 8), skin);
    hand.position.y = -0.76;
    arm.add(hand);
    body.add(arm);
    return arm;
  });

  const head = new THREE.Group();
  head.position.y = 1.93;
  body.add(head);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.14, 10), skin);
  neck.position.y = -0.17;
  head.add(neck);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.17, 20, 16), skin);
  skull.scale.set(0.92, 1.08, 1);
  head.add(skull);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.182, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.55), hairMat);
  hair.scale.set(0.94, 1.06, 1.02);
  hair.rotation.x = -0.32;
  hair.position.y = 0.012;
  head.add(hair);
  // The glasses.
  for (const x of [-0.068, 0.068]) {
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.05, 0.02), lens);
    glass.position.set(x, 0.022, 0.158);
    head.add(glass);
  }
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.014, 0.02), lens);
  bridge.position.set(0, 0.04, 0.15);
  head.add(bridge);

  // Contact shadow and a faint marker ring, so the figure never gets lost in the dark.
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.8, 28).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.5, depthWrite: false }),
  );
  shadow.position.y = 0.03;
  group.add(shadow);
  const marker = new THREE.Mesh(
    new THREE.RingGeometry(0.86, 0.93, 48).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  marker.position.y = 0.05;
  group.add(marker);

  const aura = new THREE.Mesh(
    new THREE.RingGeometry(1.1, 1.22, 6).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  aura.position.y = 0.06;
  aura.visible = false;
  group.add(aura);

  let stride = 0;
  let lean = 0;
  return {
    group,
    setAura: (on) => {
      aura.visible = on;
    },
    update: (time, dt, speed01, pose) => {
      const moving = Math.min(1, speed01 * 3.5);
      stride += dt * (4.5 + speed01 * 9) * moving;
      const swing = Math.sin(stride) * 0.7 * moving;
      legs[0].rotation.x = swing;
      legs[1].rotation.x = -swing;
      arms[0].rotation.x = -swing * 0.7;
      arms[1].rotation.x = swing * 0.7;
      arms[0].rotation.z = -0.08;
      arms[1].rotation.z = 0.08;
      lean += (speed01 * 0.22 - lean) * Math.min(1, dt * 8);
      body.rotation.x = lean;
      body.position.y = Math.abs(Math.sin(stride)) * 0.05 * moving + (moving < 0.05 ? Math.sin(time * 1.8) * 0.008 : 0);
      // The coat tail streams out behind when running and sways with each step.
      skirt.rotation.x = -lean * 1.5 - Math.abs(Math.sin(stride)) * 0.06 * moving;
      skirt.scale.set(1 + speed01 * 0.08, 1, 1 + speed01 * 0.3);
      skirt.position.z = -speed01 * 0.1;
      head.rotation.x = -lean * 0.6;
      marker.material.opacity = 0.34 + Math.sin(time * 3) * 0.1;
      aura.rotation.y = time * 1.2;

      // Combat poses override the walk cycle.
      body.rotation.y = 0;
      body.rotation.z = 0;
      if (pose.strike > 0) {
        const swing = Math.sin(Math.min(1, pose.strike * 1.25) * Math.PI);
        if (pose.heavy) {
          // Kick: the right leg comes up and through, the body leans away from it.
          legs[1].rotation.x = -1.55 * swing;
          body.rotation.x = -0.28 * swing;
          arms[0].rotation.x = 0.6 * swing;
          arms[1].rotation.x = 0.6 * swing;
        } else {
          arms[1].rotation.x = -1.65 * swing;
          arms[0].rotation.x = 0.5 * swing;
          body.rotation.y = -0.45 * swing;
          body.rotation.x = 0.16 * swing;
        }
      }
      if (pose.dodge > 0) {
        body.rotation.x = 0.75;
        body.position.y = -0.22;
        skirt.scale.set(1.1, 1, 1.5);
      }
      if (pose.down > 0) {
        body.rotation.x = -1.35 * pose.down;
        body.position.y = -0.1 * pose.down;
      }
    },
  };
}
