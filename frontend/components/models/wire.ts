import { hardware, sleeve, termination } from "./hardware";
import * as THREE from "three";
import { axis, part, turned, type Finish, type Point } from "./surfaces";

function braid(
  group: THREE.Group,
  route: THREE.Vector3[],
  wires: THREE.Material[],
  gauge: number,
  pitch: number,
  flex?: { parts: THREE.Mesh[]; travel: THREE.Vector3 },
) {
  const centre = new THREE.CatmullRomCurve3(route);
  const length = centre.getLength();
  const turns = length / (pitch * gauge);
  const divisions = Math.ceil(12 * turns);
  const { normals, binormals } = centre.computeFrenetFrames(divisions, false);
  const core = centre.getSpacedPoints(divisions);
  // The sleeve and the first few millimetres of every conductor move as
  // one. Blend that displacement down to zero before the earhook ends.
  function strand(geo: THREE.TubeGeometry, material: THREE.Material) {
    if (flex) {
      const offset = new THREE.BufferAttribute(
        new Float32Array(geo.attributes.position.count * 3),
        3,
      );
      const { x, y, z } = flex.travel;
      for (let i = 0; i < offset.count; i++) {
        const distance = geo.attributes.uv.getX(i) * length;
        const weight = 1 - THREE.MathUtils.smoothstep(distance, 0.18, 2.1);
        offset.setXYZ(i, x * weight, y * weight, z * weight);
      }
      geo.morphTargetsRelative = true;
      geo.morphAttributes.position = [offset];
    }
    const mesh = part(group, geo, material);
    flex?.parts.push(mesh);
  }
  strand(
    new THREE.TubeGeometry(centre, Math.ceil(length * 12), 0.028 * gauge, 6),
    wires[3],
  );
  // Counter-rotating pairs pass over and under each other. Parallel-transported
  // curve frames keep each strand continuous around the ear and through bends.
  wires.forEach((material, index) => {
    const points = core.map((p, i) => {
      const phase = (turns * Math.PI * 2 * i) / divisions;
      const direction = index % 2 === 0 ? 1 : -1;
      const angle = direction * phase + (index * Math.PI) / 2;
      const radius = gauge * (0.044 + direction * 0.021 * Math.sin(2 * phase));
      return p
        .clone()
        .addScaledVector(normals[i], radius * Math.cos(angle))
        .addScaledVector(binormals[i], radius * Math.sin(angle));
    });
    const path = new THREE.CatmullRomCurve3(points);
    strand(new THREE.TubeGeometry(path, divisions, 0.028 * gauge, 7), material);
  });
}

export function cableSet(
  group: THREE.Group,
  sockets: THREE.Group[],
  m: Finish,
  cable: string,
  balanced: boolean,
) {
  const h = hardware(cable, m);
  const { wires, pitch, gauge } = h;
  const flex: THREE.Mesh[] = [];
  const earhooks: Point[][] = [
    [
      [-2.3, 1.12, 0.49],
      [-2.81, 0.98, 0.3],
      [-3.05, 0.44, -0.06],
      [-2.93, -0.03, -0.39],
      [-2.26, -0.47, -0.74],
      [-1.24, -0.58, -0.87],
      [-0.23, -0.76, -0.88],
      [0.48, -0.77, -0.94],
    ],
    [
      [0.08, 2.38, -1.16],
      [-0.79, 2.35, -1.26],
      [-1.69, 1.93, -1.4],
      [-2.27, 1.32, -1.45],
      [-2.33, 0.75, -1.44],
      [-1.86, 0.24, -1.38],
      [-0.97, -0.12, -1.19],
      [0.05, -0.56, -0.99],
      [0.48, -0.62, -0.94],
    ],
  ];
  const travel = 0.46;
  const sleeves = sockets.map((socket, index) => {
    const anchor = (y: number) =>
      socket.localToWorld(new THREE.Vector3(0, y, 0));
    const points = earhooks[index].map((p) => new THREE.Vector3(...p));
    braid(group, [anchor(0.8), anchor(1.09), ...points], wires, gauge, pitch, {
      parts: flex,
      travel: anchor(travel).sub(anchor(0)),
    });
    return sleeve(socket, m, h);
  });

  const splitter = axis(group, [0.425, -0.695, -0.94], [1, 0, 0]);
  turned(splitter, h.shell, [
    [0, 0],
    [0.154, 0],
    [0.172, 0.023],
    [0.172, 0.081],
    [0.159, 0.088],
    [0.159, 0.105],
    [0.165, 0.113],
    [0.135, 0.45],
    [0.127, 0.473],
    [0.087, 0.483],
    [0, 0.483],
  ]);
  turned(splitter, h.trim, [
    [0.165, 0.085],
    [0.165, 0.109],
  ]);
  const lead: Point[] = [
    [0.84, -0.695, -0.94],
    [1.23, -0.695, -0.94],
    [2.12, -0.62, -0.84],
    [2.76, -0.84, -0.57],
    [3.02, -1.39, -0.27],
    [2.78, -1.98, -0.05],
    [2.07, -2.27, 0.05],
    [1.12, -2.31, 0.15],
    [0.37, -2.29, 0.23],
    [0.01, -2.28, 0.274],
  ];
  braid(
    group,
    lead.map((p) => new THREE.Vector3(...p)),
    wires,
    1.22 * gauge,
    pitch,
  );
  termination(group, m, h, balanced);
  return (amount: number) => {
    for (const barrel of sleeves) barrel.position.y = amount * travel;
    for (const strand of flex) strand.morphTargetInfluences![0] = amount;
  };
}
