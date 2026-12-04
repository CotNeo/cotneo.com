import * as THREE from 'three';

/**
 * The avatar: a long dark coat, glowing glasses. Built from primitives so it
 * needs no assets; lit by the scene lights so it reads as a solid figure
 * against the flat neon of the city.
 */
export interface Avatar {
  group: THREE.Group;
  /** speed01: 0 standing still … 1 sprinting. */
  update: (time: number, dt: number, speed01: number) => void;
  setAura: (on: boolean) => void;
}

export function createAvatar(accent: THREE.Color): Avatar {
  const group = new THREE.Group();
  group.scale.setScalar(1.45);
  const body = new THREE.Group();
  group.add(body);

  const coatMat = new THREE.MeshStandardMaterial({ color: 0x10211e, roughness: 0.5, metalness: 0.3 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x060b0a, roughness: 0.7 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xc9a182, roughness: 0.8 });
  const neon = new THREE.MeshBasicMaterial({ color: accent });
  const edgeMat = new THREE.LineBasicMaterial({ color: accent, transparent: true, opacity: 0.9 });

  const legGeo = new THREE.BoxGeometry(0.2, 0.86, 0.22);
  legGeo.translate(0, -0.43, 0);
  const legs = [-0.15, 0.15].map((x) => {
    const leg = new THREE.Mesh(legGeo, darkMat);
    leg.position.set(x, 0.86, 0);
    body.add(leg);
    return leg;
  });

  // Coat: narrow at the shoulders, flaring out to the hem.
  const coatGeo = new THREE.CylinderGeometry(0.3, 0.6, 1.25, 10, 1, true);
  const coat = new THREE.Mesh(coatGeo, coatMat);
  coat.material.side = THREE.DoubleSide;
  coat.position.y = 0.98;
  body.add(coat);
  // Seams of light down the coat, so the figure reads from far above.
  coat.add(new THREE.LineSegments(new THREE.EdgesGeometry(coatGeo, 30), new THREE.LineBasicMaterial({ color: accent, transparent: true, opacity: 0.55 })));
  const hem = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.022, 6, 28), neon);
  hem.rotation.x = Math.PI / 2;
  hem.position.y = -0.62;
  coat.add(hem);
  const seam = new THREE.Mesh(new THREE.BoxGeometry(0.03, 1.2, 0.03), neon);
  seam.position.set(0, 0, 0.46);
  seam.rotation.x = -0.24;
  coat.add(seam);

  const shoulders = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.26, 0.38), coatMat);
  shoulders.position.y = 1.62;
  body.add(shoulders);
  shoulders.add(new THREE.LineSegments(new THREE.EdgesGeometry(shoulders.geometry), edgeMat));

  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.26, 0.16, 8, 1, true), coatMat);
  collar.position.y = 1.78;
  body.add(collar);

  const armGeo = new THREE.BoxGeometry(0.17, 0.82, 0.19);
  armGeo.translate(0, -0.38, 0);
  const arms = [-0.47, 0.47].map((x) => {
    const arm = new THREE.Mesh(armGeo, coatMat);
    arm.position.set(x, 1.7, 0);
    body.add(arm);
    return arm;
  });

  const head = new THREE.Group();
  head.position.y = 2.02;
  body.add(head);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.25, 18, 14), skinMat);
  head.add(skull);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.265, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.52), darkMat);
  hair.rotation.x = -0.28;
  head.add(hair);
  // The glasses — the whole point of the character.
  for (const x of [-0.105, 0.105]) {
    const lens = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.085, 0.03), neon);
    lens.position.set(x, 0.025, 0.235);
    head.add(lens);
  }
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.022, 0.03), neon);
  bridge.position.set(0, 0.05, 0.225);
  head.add(bridge);

  // Floor glow under the feet.
  const under = new THREE.Mesh(
    new THREE.RingGeometry(0.62, 0.78, 40).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  under.position.y = 0.05;
  group.add(under);
  const pool = new THREE.Mesh(
    new THREE.CircleGeometry(0.62, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.12, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  pool.position.y = 0.04;
  group.add(pool);

  const aura = new THREE.Mesh(
    new THREE.RingGeometry(0.95, 1.08, 6).rotateX(-Math.PI / 2),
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
    update: (time, dt, speed01) => {
      stride += dt * (4 + speed01 * 9) * Math.min(1, speed01 * 4);
      const swing = Math.sin(stride) * 0.75 * Math.min(1, speed01 * 3);
      legs[0].rotation.x = swing;
      legs[1].rotation.x = -swing;
      arms[0].rotation.x = -swing * 0.8;
      arms[1].rotation.x = swing * 0.8;
      arms[0].rotation.z = -0.1;
      arms[1].rotation.z = 0.1;
      lean += (speed01 * 0.2 - lean) * Math.min(1, dt * 8);
      body.rotation.x = lean;
      body.position.y = Math.abs(Math.sin(stride)) * 0.07 * Math.min(1, speed01 * 3) + (speed01 < 0.05 ? Math.sin(time * 2) * 0.015 : 0);
      // The coat tail trails behind when moving.
      coat.rotation.x = -lean * 1.2 + Math.sin(stride * 2) * 0.04 * speed01;
      coat.scale.set(1 + speed01 * 0.06, 1, 1 + speed01 * 0.16);
      under.scale.setScalar(1 + Math.sin(time * 4) * 0.05);
      aura.rotation.y = time * 1.2;
    },
  };
}
