import * as THREE from "three";
import { jade, porcelain } from "./inlays";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export type Point = [number, number, number];
export type Material = THREE.Material;

export function part(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  material: Material,
) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = !material.transparent;
  mesh.receiveShadow = !material.transparent;
  parent.add(mesh);
  return mesh;
}

// Batch fixed, untextured pieces in the same local space. The housing, each
// movable sleeve and the jack remain separate rigid bodies. Keep transparency
// and object-space shaders out of the batches so their sorting and UVs survive.
export function batchFixed(root: THREE.Group) {
  const batches = new Map<THREE.Material, THREE.Mesh[]>();
  root.updateWorldMatrix(true, true);
  const inverse = root.matrixWorld.clone().invert();
  root.traverse((node) => {
    if (
      !(node instanceof THREE.Mesh) ||
      node.material.transparent ||
      node.material.isMeshPhysicalMaterial
    )
      return;
    const siblings = batches.get(node.material) ?? [];
    siblings.push(node);
    batches.set(node.material, siblings);
  });
  for (const [material, meshes] of batches) {
    if (meshes.length < 2) continue;
    const parts = meshes.map((mesh) => {
      mesh.geometry.deleteAttribute("uv");
      mesh.geometry.applyMatrix4(
        new THREE.Matrix4().multiplyMatrices(inverse, mesh.matrixWorld),
      );
      mesh.removeFromParent();
      return mesh.geometry;
    });
    part(root, mergeGeometries(parts), material);
    parts.forEach((geo) => geo.dispose());
  }
}

// All turned parts have their axis along local +Y. Profiles run from back to front.
export function turned(
  parent: THREE.Object3D,
  material: Material,
  profile: [number, number][],
  steps = 48,
) {
  return part(
    parent,
    new THREE.LatheGeometry(
      profile.map(([r, z]) => new THREE.Vector2(r, z)),
      steps,
    ),
    material,
  );
}

export function axis(parent: THREE.Object3D, at: Point, direction: Point) {
  const group = new THREE.Group();
  group.position.set(...at);
  group.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(...direction).normalize(),
  );
  parent.add(group);
  return group;
}

export function line(
  parent: THREE.Object3D,
  material: Material,
  radius: number,
  points: Point[],
) {
  const path = new THREE.CatmullRomCurve3(
    points.map((p) => new THREE.Vector3(...p)),
  );
  return part(
    parent,
    new THREE.TubeGeometry(path, points.length * 5, radius, 6),
    material,
  );
}

const plan = [
  [0.69, 0.01],
  [0.79, 0.4],
  [0.56, 0.72],
  [0.08, 0.85],
  [-0.5, 0.75],
  [-0.83, 0.43],
  [-0.86, 0.02],
  [-0.68, -0.46],
  [-0.3, -0.76],
  [0.1, -0.84],
  [0.39, -0.69],
  [0.52, -0.35],
];
function outline(points: number[][], segments: number) {
  const curve = new THREE.CatmullRomCurve3(
    points.map(([x, y]) => new THREE.Vector3(x, y, 0)),
    true,
  );
  return Array.from({ length: segments }, (_, i) =>
    curve.getPoint(i / segments),
  );
}
const contours = {
  "nami-reed": outline(plan, 72),
  "nami-tide": outline(plan, plan.length),
  "nami-kiri": outline(
    [
      [0.67, 0.02],
      [0.83, 0.41],
      [0.75, 0.65],
      [0.28, 0.8],
      [-0.34, 0.78],
      [-0.77, 0.59],
      [-0.94, 0.27],
      [-0.85, -0.12],
      [-0.46, -0.68],
      [-0.06, -0.93],
      [0.27, -0.8],
      [0.48, -0.4],
    ],
    72,
  ),
  "nami-yuki": outline(
    [
      [0.71, 0.03],
      [0.52, 0.38],
      [0.27, 0.73],
      [0, 0.84],
      [-0.27, 0.73],
      [-0.53, 0.39],
      [-0.74, 0.01],
      [-0.76, -0.34],
      [-0.58, -0.67],
      [-0.22, -0.86],
      [0.19, -0.86],
      [0.54, -0.7],
      [0.74, -0.35],
    ],
    36,
  ),
};

type Section = [
  depth: number,
  size: number,
  x?: number,
  y?: number,
  fold?: number,
];

// Loft the resin, gasket, bezel and face along the same asymmetric ear-shaped contour.
export function shell(
  parent: THREE.Object3D,
  material: Material,
  sections: Section[],
  contour: THREE.Vector3[],
) {
  const n = contour.length;
  const xyz: number[] = [];
  const triangles: number[] = [];
  sections.forEach(([z, scale, dx = 0, dy = 0, fold = 0], layer) => {
    for (let i = 0; i < n; i++) {
      const p = contour[i];
      // Alternating ridges for the ceramic insert. The rim stays flat so the
      // insert lands on the same perimeter as its bezel.
      const depth = fold * Math.cos(((i + layer) * Math.PI) / 3);
      const size = scale + 0.85 * depth;
      xyz.push(dx + size * p.x, dy + size * p.y, z + depth);
      if (layer === 0) continue;
      const a = (layer - 1) * n + i;
      const b = (layer - 1) * n + ((i + 1) % n);
      triangles.push(a, b, b + n, a, b + n, a + n);
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(xyz, 3));
  geo.setIndex(triangles);
  geo.computeVertexNormals();
  return part(parent, geo, material);
}

function resin(tide: boolean, blue: boolean, kiri: boolean) {
  const mat = new THREE.MeshPhysicalMaterial({
    color: kiri ? 0x02553e : tide ? 0x242b33 : blue ? 0x1548df : 0x8192a8,
    roughness: tide ? 0.19 : 0.072,
    metalness: tide ? 0.26 : 0.04,
    opacity: kiri ? 0.68 : tide ? 0.82 : blue ? 0.5 : 0.24,
    transparent: true,
    clearcoat: 1,
    clearcoatRoughness: 0.035,
    ior: 1.53,
    envMapIntensity: 1.5,
    depthWrite: false,
    flatShading: tide,
    side: THREE.DoubleSide,
  });
  // Alpha rather than screen-space transmission keeps the internals visible even
  // on a transparent WebGL canvas. Bring back Fresnel reflections at grazing angles.
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <opaque_fragment>",
      `
      float grazing = 1. - abs(dot(normal, normalize(vViewPosition)));
      float gleam = min(1., dot(totalSpecular, vec3(.33)));
      diffuseColor.a = mix(diffuseColor.a, .94, clamp(pow(max(grazing,0.),2.) + gleam,0.,1.));
      #include <opaque_fragment>
    `,
    );
  };
  return mat;
}

function dial() {
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0xa5abb4,
    metalness: 0.91,
    roughness: 0.29,
    clearcoat: 0.15,
    envMapIntensity: 1.18,
  });
  // Diamond-turned metal. Evaluate circular grooves in millimetre-like model space
  // and fade finer detail past Nyquist, avoiding moving moiré patterns as we zoom.
  mat.onBeforeCompile = (shader) => {
    const varyings = "varying vec2 vDisk; varying vec2 vSight;\n";
    shader.vertexShader =
      varyings +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `
      #include <begin_vertex>
      vDisk = position.xy + vec2(.11, -.08);
      vSight = vec2(modelViewMatrix[0].z, modelViewMatrix[1].z);
    `,
      );
    shader.fragmentShader =
      varyings +
      shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        `
      float r = length(vDisk);
      float rings = r * 48.;
      float sharpness = 1. - smoothstep(.25, .6, fwidth(rings));
      float cut = cos(rings * 6.283185) * sharpness;
      vec2 radial = vDisk / max(.0001, r);
      vec2 eye = normalize(vSight + vec2(.05, .09));
      float cosine = dot(eye, radial);
      float lobe = abs(2. * cosine * cosine - 1.);
      float reflection = pow(lobe, 6.) + .48 * pow(lobe, 32.);
      outgoingLight *= .39 + .18 * cut;
      outgoingLight += vec3(.95, .97, 1.) * (.04 + .54 * reflection + .066 * cut);
      #include <opaque_fragment>
    `,
      );
  };
  return mat;
}

function metal(color: number, roughness = 0.2) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness: 0.92,
    envMapIntensity: 1.2,
  });
}

export function surfaces(phones: string, blue: boolean) {
  const tide = phones === "nami-tide";
  const kiri = phones === "nami-kiri";
  const yuki = phones === "nami-yuki";
  const titanium = metal(0x434850, 0.27);
  titanium.flatShading = true;
  return {
    contour: contours[phones as keyof typeof contours] ?? contours["nami-reed"],
    mmcx: tide || yuki,
    yuki,
    bezel: metal(kiri ? 0xe9b86a : tide ? 0x66707c : 0xadb4bf, 0.14),
    face: yuki ? porcelain(true) : kiri ? jade() : tide ? titanium : dial(),
    resin: yuki ? porcelain(false) : resin(tide, blue, kiri),
    enamel: yuki
      ? new THREE.MeshPhysicalMaterial({
          color: 0xb71106,
          roughness: 0.27,
          clearcoat: 1,
          clearcoatRoughness: 0.1,
        })
      : null,
    steel: metal(0x919aa8, 0.24),
    dark: metal(0x282e37, 0.31),
    gold: metal(0xe4ac61),
    copper: metal(0xc96335, 0.29),
    rubber: new THREE.MeshStandardMaterial({
      color: 0x161923,
      roughness: 0.56,
    }),
    bore: new THREE.MeshStandardMaterial({ color: 0x090b0f, roughness: 0.72 }),
  };
}

export type Finish = ReturnType<typeof surfaces>;
