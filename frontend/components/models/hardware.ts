import * as THREE from "three";
import { axis, turned, part, batchFixed, type Finish } from "./surfaces";

// The first three conductors set the main hue, the fourth is a tracer.
const profiles = {
  "ito-line": {
    strands: [0xd7d9de, 0x9ca5b3, 0xf0f0ef, 0x626e80],
    pitch: 0.44,
    gauge: 1,
  },
  "ito-loop": {
    strands: [0xd5884c, 0xa45931, 0xf2bd8c, 0x844022],
    pitch: 0.44,
    gauge: 1.04,
  },
  "ito-sumi": {
    strands: [0x111217, 0x35373f, 0x22242a, 0x0c0d0f],
    pitch: 0.35,
    gauge: 0.94,
  },
  "ito-aka": {
    strands: [0x951128, 0x640617, 0xc41c31, 0xf0bc56],
    pitch: 0.52,
    gauge: 1.12,
  },
  "ito-aoi": {
    strands: [0x123798, 0xe6eaf5, 0x09256c, 0xa2b4cb],
    pitch: 0.48,
    gauge: 1.06,
  },
};

export function hardware(cable: string, m: Finish) {
  const profile =
    profiles[cable as keyof typeof profiles] ?? profiles["ito-line"];
  const matte = cable === "ito-sumi";
  const wires = profile.strands.map(
    (color, i) =>
      new THREE.MeshStandardMaterial({
        color,
        roughness: matte ? 0.46 : 0.225,
        metalness: matte
          ? 0.28
          : (i === 3 && cable === "ito-aka") ||
              cable === "ito-loop" ||
              cable === "ito-line"
            ? 0.92
            : 0.62,
        envMapIntensity: 1.12,
      }),
  );
  const trim =
    cable === "ito-aka"
      ? m.gold
      : cable === "ito-aoi" || matte
        ? m.steel
        : cable === "ito-loop"
          ? m.copper
          : m.dark;
  const shell =
    cable === "ito-line" ? m.steel : cable === "ito-aoi" ? wires[0] : m.dark;
  return {
    ...profile,
    shell,
    trim,
    wires,
    matte,
    knurled: matte || cable === "ito-aoi",
  };
}
type Hardware = ReturnType<typeof hardware>;

// Connector is parented to its socket, so the two pins line up even under the
// mirrored left housing. A separate sleeve slides along the socket's local Y.
export function sleeve(socket: THREE.Group, m: Finish, h: Hardware) {
  const sleeve = new THREE.Group();
  socket.add(sleeve);
  if (m.mmcx) {
    turned(
      sleeve,
      m.gold,
      [
        [0.036, 0.208],
        [0.036, 0.092],
        [0.047, 0.083],
        [0.064, 0.083],
        [0.07, 0.099],
        [0.07, 0.114],
        [0.061, 0.122],
        [0.061, 0.201],
        [0.104, 0.208],
      ],
      28,
    );
  } else {
    for (const x of [-0.058, 0.058]) {
      const pin = axis(sleeve, [x, 0, 0], [0, 1, 0]);
      turned(
        pin,
        m.gold,
        [
          [0, 0.054],
          [0.012, 0.055],
          [0.017, 0.06],
          [0.017, 0.216],
          [0, 0.216],
        ],
        16,
      );
    }
  }
  turned(
    sleeve,
    h.trim,
    [
      [0, 0.205],
      [0.146, 0.205],
      [0.163, 0.217],
      [0.163, 0.254],
      [0.135, 0.268],
    ],
    32,
  );
  turned(
    sleeve,
    h.shell,
    [
      [0.144, 0.237],
      [0.165, 0.255],
      [0.17, 0.29],
      [0.17, 0.533],
      [0.148, 0.55],
      [0.15, 0.595],
      [0.166, 0.602],
      [0.166, 0.639],
      [0.15, 0.648],
      [0.15, 0.677],
      [0.167, 0.687],
      [0.167, 0.749],
      [0.157, 0.779],
      [0.129, 0.794],
      [0.085, 0.794],
    ],
    h.matte ? 12 : 36,
  );
  for (const [a, b] of [
    [0.545, 0.597],
    [0.645, 0.68],
  ]) {
    turned(
      sleeve,
      h.trim,
      [
        [0.15, a],
        [0.164, a + 0.003],
        [0.164, b - 0.004],
        [0.149, b],
      ],
      32,
    );
  }
  turned(
    sleeve,
    m.rubber,
    [
      [0.123, 0.786],
      [0.105, 0.838],
      [0.096, 0.865],
      [0.046, 0.865],
    ],
    32,
  );
  batchFixed(sleeve);
  return sleeve;
}

// The unbalanced tip has three contacts. The wider balanced tip has five.
// Generate a single continuous profile for the plated areas, recess each
// separator and seat a black insulating ring over the recess.
function contacts(jack: THREE.Group, m: Finish, balanced: boolean) {
  const radius = balanced ? 0.096 : 0.076;
  const end = balanced ? 1.937 : 1.7;
  const rings = balanced ? [1.119, 1.306, 1.493, 1.68] : [1.283, 1.475];
  const profile: [number, number][] = [[radius, 0.937]];
  for (const a of rings) {
    const b = a + (balanced ? 0.035 : 0.028);
    profile.push(
      [radius, a],
      [radius - 0.015, a + 0.002],
      [radius - 0.015, b - 0.002],
      [radius, b],
    );
    turned(
      jack,
      m.bore,
      [
        [radius - 0.014, a],
        [radius - 0.001, a],
        [radius - 0.001, b],
        [radius - 0.014, b],
      ],
      28,
    );
  }
  profile.push(
    [radius * 0.745, end - 0.151],
    [radius, end - 0.08],
    [radius * 0.91, end - 0.049],
    [radius * 0.58, end - 0.011],
    [radius * 0.32, end],
    [0, end],
  );
  turned(jack, m.gold, profile, 32);
}

// A band of diamond-cut teeth catches light when turning the jack. Teeth
// interleave half a pitch apart, keeping the tips aligned across the seam.
function grip(
  parent: THREE.Object3D,
  finish: THREE.MeshStandardMaterial,
  matte: boolean,
) {
  const xyz: number[] = [],
    indices: number[] = [];
  const columns = 30,
    pitch = (Math.PI * 2) / columns;
  for (let row = 0; row < 10; row++)
    for (let col = 0; col < columns; col++) {
      const theta = (col + 0.5 * (row % 2)) * pitch;
      const y = (matte ? 0.378 : 0.546) + 0.02 * row;
      const offset = xyz.length / 3;
      for (let i = 0; i < 4; i++) {
        const a = theta + 0.5 * pitch * Math.cos((i * Math.PI) / 2);
        xyz.push(
          0.179 * Math.sin(a),
          y + 0.02 * Math.sin((i * Math.PI) / 2),
          0.179 * Math.cos(a),
        );
        indices.push(offset + i, offset + ((i + 1) % 4), offset + 4);
      }
      xyz.push(0.192 * Math.sin(theta), y, 0.192 * Math.cos(theta));
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(xyz, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const metal = finish.clone();
  metal.flatShading = true;
  part(parent, geometry, metal);
}

export function termination(
  group: THREE.Group,
  m: Finish,
  h: Hardware,
  balanced: boolean,
) {
  const jack = axis(group, [0.04, -2.28, 0.27], [-1, 0.022, 0.125]);
  const barrel = new THREE.Group();
  barrel.scale.set(balanced ? 1.14 : 1, 1, balanced ? 1.14 : 1);
  jack.add(barrel);
  turned(
    barrel,
    m.rubber,
    [
      [0.11, -0.032],
      [0.122, 0.08],
      [0.125, 0.186],
      [0.12, 0.218],
    ],
    32,
  );
  turned(
    barrel,
    h.shell,
    [
      [0.106, 0.165],
      [0.16, 0.19],
      [0.179, 0.219],
      [0.179, 0.287],
      [0.166, 0.292],
      [0.166, 0.317],
      [0.18, 0.323],
      [0.18, 0.87],
      [0.166, 0.897],
      [0.146, 0.904],
      [0.097, 0.904],
    ],
    h.matte ? 12 : 40,
  );
  turned(
    barrel,
    h.trim,
    [
      [0.16, 0.288],
      [0.179, 0.292],
      [0.179, 0.318],
      [0.16, 0.321],
    ],
    40,
  );
  turned(
    barrel,
    h.trim,
    [
      [0.18, 0.839],
      [0.181, 0.863],
      [0.163, 0.887],
    ],
    40,
  );
  if (h.knurled) grip(barrel, h.shell, h.matte);
  turned(
    barrel,
    m.bore,
    [
      [0.129, 0.904],
      [0.129, 0.944],
      [0, 0.944],
    ],
    32,
  );
  contacts(jack, m, balanced);
  batchFixed(jack);
}
