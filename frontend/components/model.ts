import * as THREE from "three";
import {
  axis,
  batchFixed,
  line,
  part,
  shell,
  surfaces,
  turned,
  type Finish,
} from "./models/surfaces";
import { cableSet } from "./models/wire";

type Choice = { phones: string; cable: string; blue: boolean; plug?: string };
const connectors = new WeakMap<THREE.Group, (detachment: number) => void>();

/** 0 withdraws both plugs, 1 seats them. An unplugged pair needs no animation. */
export function setAttachment(model: THREE.Group, progress: number) {
  connectors.get(model)?.(1 - THREE.MathUtils.clamp(progress, 0, 1));
}

// Silicone umbrella, return lip and hollow sound bore, all physically modelled.
function eartip(tube: THREE.Group, m: Finish) {
  turned(tube, m.resin, [
    [0.5, 0.08],
    [0.48, 0.29],
    [0.43, 0.44],
    [0.33, 0.58],
    [0.28, 0.65],
    [0.28, 0.73],
    [0.25, 0.78],
    [0.22, 0.78],
  ]);
  turned(tube, m.steel, [
    [0.22, 0.5],
    [0.24, 0.55],
    [0.24, 0.63],
    [0.21, 0.66],
    [0.205, 0.83],
    [0.225, 0.85],
    [0.225, 0.91],
    [0.2, 0.94],
    [0.125, 0.94],
    [0.125, 0.85],
  ]);
  turned(tube, m.bore, [
    [0.219, 0.68],
    [0.219, 0.72],
    [0.2, 0.72],
  ]);
  turned(
    tube,
    m.rubber,
    [
      [0.405, 0.78],
      [0.422, 0.773],
      [0.438, 0.784],
      [0.453, 0.815],
      [0.466, 0.89],
      [0.465, 1.01],
      [0.447, 1.115],
      [0.41, 1.215],
      [0.356, 1.29],
      [0.29, 1.345],
      [0.22, 1.372],
      [0.158, 1.373],
      [0.137, 1.36],
      [0.131, 1.323],
      [0.132, 1.27],
      [0.19, 1.25],
      [0.226, 1.19],
      [0.24, 1.02],
      [0.237, 0.9],
      [0.223, 0.84],
      [0.198, 0.82],
      [0.198, 0.96],
      [0.199, 1.17],
      [0.24, 1.265],
      [0.285, 1.271],
      [0.335, 1.225],
      [0.379, 1.135],
      [0.408, 0.99],
      [0.413, 0.86],
      [0.405, 0.78],
    ],
    64,
  );
  turned(tube, m.bore, [
    [0.0, 1.0],
    [0.12, 1.0],
    [0.135, 1.31],
    [0.129, 1.337],
    [0.124, 1.316],
    [0.118, 1.04],
    [0, 1.04],
  ]);
}

// Slotted driver can, voice coil and feed wires sit inside the moulding.
function driver(body: THREE.Group, tube: THREE.Group, m: Finish) {
  turned(tube, m.steel, [
    [0, -0.38],
    [0.28, -0.38],
    [0.35, -0.35],
    [0.37, -0.31],
    [0.37, -0.26],
    [0.339, -0.25],
    [0.339, -0.205],
    [0.363, -0.195],
    [0.363, 0.144],
    [0.339, 0.15],
    [0.339, 0.176],
    [0.367, 0.184],
    [0.367, 0.246],
    [0.36, 0.264],
    [0.274, 0.293],
    [0.235, 0.32],
    [0.175, 0.32],
    [0.174, 0.59],
    [0, 0.59],
  ]);
  turned(tube, m.dark, [
    [0.342, -0.26],
    [0.342, -0.206],
  ]);
  turned(tube, m.gold, [
    [0.19, 0.345],
    [0.19, 0.399],
    [0.17, 0.407],
  ]);
  for (let i = 0; i < 9; i++) {
    const theta = (i * Math.PI * 2) / 9;
    const vent = part(
      tube,
      new THREE.CapsuleGeometry(0.034, 0.12, 3, 8),
      m.bore,
    );
    vent.position.set(0.338 * Math.sin(theta), -0.018, 0.338 * Math.cos(theta));
  }
  for (let n = 0; n < 4; n++) {
    const winding = part(
      tube,
      new THREE.TorusGeometry(0.317, 0.012, 6, 36),
      m.copper,
    );
    winding.rotation.x = Math.PI / 2;
    winding.position.y = -0.362 - n * 0.023;
  }
  const damper = axis(body, [-0.39, 0.14, -0.27], [0.15, 0.1, 1]);
  turned(damper, m.steel, [
    [0, -0.124],
    [0.191, -0.12],
    [0.2, -0.08],
    [0.2, 0.23],
    [0.18, 0.25],
    [0, 0.25],
  ]);
  turned(damper, m.dark, [
    [0.161, 0.25],
    [0.161, 0.26],
    [0, 0.26],
  ]);
  turned(damper, m.gold, [
    [0.078, 0.26],
    [0.078, 0.269],
    [0, 0.269],
  ]);
  line(body, m.copper, 0.016, [
    [-0.13, 0.68, -0.08],
    [-0.48, 0.48, -0.17],
    [-0.62, 0.21, -0.19],
    [-0.56, -0.11, -0.24],
    [-0.28, -0.36, -0.28],
    [-0.12, -0.36, -0.12],
    [0.05, -0.28, 0.09],
    [0.27, -0.28, 0.128],
  ]);
  line(body, m.gold, 0.012, [
    [0.1, 0.69, -0.09],
    [0.21, 0.5, -0.13],
    [0.43, 0.34, -0.16],
    [0.55, 0.2, -0.07],
    [0.63, -0.09, 0.042],
    [0.45, -0.4, 0.11],
  ]);
  line(body, m.steel, 0.021, [
    [-0.3, 0.2, -0.1],
    [0.03, 0.39, -0.07],
    [0.38, 0.29, -0.075],
    [0.66, -0.05, -0.16],
  ]);
}

function housing(body: THREE.Group, m: Finish) {
  shell(
    body,
    m.resin,
    [
      [-0.675, 0.001, 0.12, -0.11],
      [-0.67, 0.315, 0.12, -0.11],
      [-0.61, 0.64, 0.105, -0.095],
      [-0.51, 0.828, 0.075, -0.08],
      [-0.39, 0.927, 0.055, -0.057],
      [-0.24, 0.99, 0.035, -0.035],
      [-0.06, 1.02, 0.022, -0.018],
      [0.15, 1],
      [0.26, 0.975],
      [0.32, 0.949],
      [0.345, 0.907],
      [0.345, 0],
    ],
    m.contour,
  );
  shell(
    body,
    m.dark,
    [
      [0.322, 0],
      [0.324, 0.933],
      [0.347, 0.935],
      [0.353, 0.928],
      [0.353, 0],
    ],
    m.contour,
  );
  shell(
    body,
    m.bezel,
    [
      [0.348, 0.908],
      [0.354, 0.931],
      [0.374, 0.946],
      [0.409, 0.947],
      [0.433, 0.93],
      [0.454, 0.897],
      [0.466, 0.851],
      [0.455, 0.829],
      [0.432, 0.823],
    ],
    m.contour,
  );
  shell(
    body,
    m.bore,
    [
      [0.444, 0.855],
      [0.459, 0.846],
      [0.459, 0.8],
    ],
    m.contour,
  );
  if (m.enamel) {
    shell(
      body,
      m.face,
      [
        [0.45, 0.833],
        [0.47, 0.823],
        [0.486, 0.788],
        [0.514, 0.607, 0, -0.013, 0.044],
        [0.531, 0.394, 0, -0.035, 0.059],
        [0.554, 0.192, 0, -0.056, 0.034],
        [0.553, 0.074, 0, -0.069],
        [0.553, 0, 0, -0.071],
      ],
      m.contour,
    );
    const seal = part(body, new THREE.SphereGeometry(0.081, 28, 18), m.enamel);
    seal.position.set(0, -0.071, 0.553);
    seal.scale.z = 0.72;
    return;
  }
  shell(
    body,
    m.face,
    [
      [0.45, 0.833],
      [0.464, 0.831],
      [0.473, 0.809],
      [0.487, 0.73],
      [0.505, 0.37, -0.06, 0.04],
      [0.51, 0, -0.11, 0.08],
    ],
    m.contour,
  );
}

// The plug can be removed, exposing the two-pin or concentric socket.
function socket(parent: THREE.Group, side: number, m: Finish) {
  const plug = axis(
    parent,
    [-side * 0.14, 0.7, -0.04],
    [-side * 0.43, 0.9, 0.06],
  );
  turned(plug, m.bezel, [
    [0.16, -0.09],
    [0.188, -0.055],
    [0.188, 0.141],
    [0.18, 0.175],
    [0.153, 0.184],
    [0, 0.184],
  ]);
  turned(plug, m.dark, [
    [0.157, 0.183],
    [0.157, 0.188],
    [0, 0.188],
  ]);
  if (m.mmcx) {
    turned(plug, m.gold, [
      [0.114, 0.188],
      [0.114, 0.205],
      [0.07, 0.205],
      [0.07, 0.188],
    ]);
    turned(plug, m.gold, [
      [0.027, 0.188],
      [0.027, 0.209],
      [0, 0.209],
    ]);
  } else {
    for (const x of [-0.058, 0.058]) {
      const pin = axis(plug, [x, 0.187, 0], [0, 1, 0]);
      turned(
        pin,
        m.gold,
        [
          [0.037, 0],
          [0.036, 0.01],
          [0.018, 0.01],
          [0.018, 0],
        ],
        20,
      );
    }
  }
  return plug;
}

export function createSet(choice: Choice): THREE.Group {
  const finish = surfaces(choice.phones, choice.blue);
  const pivot = new THREE.Group();
  const assembly = new THREE.Group();
  const sockets = [-1, 1].map((side) => {
    const left = side < 0;
    const mirror = new THREE.Group();
    mirror.scale.x = side;
    if (left) mirror.position.set(-0.84, -0.61, 0.3);
    else mirror.position.set(0.96, 0.68, -0.08);
    assembly.add(mirror);
    const body = new THREE.Group();
    body.rotation.set(
      left ? -0.19 : -0.44,
      left ? -0.69 : -0.55,
      left ? -0.22 : 0.2,
      "ZYX",
    );
    mirror.add(body);
    const tube = axis(body, [0.375, -0.15, -0.18], [0.94, -0.212, -0.17]);
    if (!finish.yuki) driver(body, tube, finish);
    housing(body, finish);
    eartip(tube, finish);
    const base = socket(body, side, finish);
    batchFixed(body);
    return base;
  });

  if (choice.cable) {
    const animate = cableSet(
      assembly,
      sockets,
      finish,
      choice.cable,
      choice.plug === "4.4mm",
    );
    connectors.set(pivot, animate);
  }

  // Centre on the complete set, including the wire, for a stable orbit pivot.
  const box = new THREE.Box3().setFromObject(assembly, true);
  const size = box.getSize(new THREE.Vector3());
  const scale = Math.min(6 / size.x, 4.8 / size.y);
  assembly.position
    .copy(box.getCenter(new THREE.Vector3()))
    .multiplyScalar(-scale);
  assembly.scale.setScalar(scale);
  pivot.add(assembly);
  pivot.updateMatrixWorld(true);
  return pivot;
}
