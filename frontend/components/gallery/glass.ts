import {
  CanvasTexture,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Vector2,
  WebGLRenderer,
} from "three";

const surface = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;

const lens = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D artwork;
  uniform vec2 card;
  uniform vec2 plane;
  uniform float originY;
  uniform float halfScreen;
  uniform float energy;

  float roundedBox(vec2 p, vec2 extent, float r) {
    vec2 d = abs(p) - extent + r;
    return length(max(d, 0.)) + min(max(d.x, d.y), 0.) - r;
  }

  vec3 spectrum(float t) {
    vec3 orange = vec3(1., .195, .010);
    vec3 pink = vec3(1., .050, .371);
    vec3 violet = vec3(.254, .107, 1.);
    vec3 yellow = vec3(1., .645, .042);
    return mix(mix(orange, pink, smoothstep(.0,.32,t)),
               mix(violet, yellow, smoothstep(.65,1.,t)), smoothstep(.32,.65,t));
  }

  void main() {
    vec2 p = (vUv - .5) * plane;
    float screen = (originY + p.y) / halfScreen;
    float neighbor = smoothstep(.34, 1., abs(originY) / card.y);
    float edge = smoothstep(.52, 1., abs(screen));
    float band = 1. - smoothstep(.0, .35, abs(screen));
    float flare = smoothstep(.78, 1., abs(screen));
    float e = energy * edge;
    float c = energy * band;

    // Widen the outer lip independently of the vertical optical stretch.
    p.x /= 1. + energy * (.18 * flare - .045 * edge) - .025 * c;
    p.y /= 1. + .05 * e + .023 * c - .04 * e * neighbor * step(screen, 0.);
    vec2 extent = card * .5;
    float radius = min(extent.x, extent.y);
    float dist = roundedBox(p, extent, radius);
    float aa = max(.35, .58 * fwidth(dist));
    if (dist > 12.) discard;
    float rim = clamp(card.x * .034, 8., 16.) + energy * (2. + edge * 3.);
    float glass = smoothstep(-rim - aa, -rim + aa, dist);
    float t = clamp(1. + dist / rim, 0., 1.);
    vec2 normal = p - clamp(p, -extent + radius, extent - radius);
    normal /= max(length(normal), .001);

    vec2 samplePoint = p;
    samplePoint.y /= 1. + .40 * e + .15 * c;
    samplePoint.x *= 1. - .06 * e;
    // Refraction follows the rounded rim, with a second image at the lip.
    samplePoint -= normal * (1.25 * rim + 13. * e) * sin(t * 3.141593);
    vec2 photo = vec2(textureSize(artwork, 0));
    float scale = min(photo.x / card.x, photo.y / card.y);
    vec2 pixelsToUV = scale / photo;
    vec2 coord = samplePoint * pixelsToUV + .5;
    vec2 split = normal * (1. + energy * (2. + edge * 5.)) * pixelsToUV;
    split *= max(glass, .46 * e + .05 * c);
    float blur = neighbor * (2.25 + edge * 1.8 + 5.25 * e);
    float lod = log2(max(1., blur * scale));
    vec3 color = vec3(
      textureLod(artwork, coord - split, lod).r,
      textureLod(artwork, coord, lod).g,
      textureLod(artwork, coord + split, lod).b
    );

    // Two studio strip lights and a dark seam around the optical bevel.
    float glint = pow(abs(normal.x * .68 - normal.y * .73), 6.);
    float fringe = (.065 + .75 * e + .20 * energy) * smoothstep(.04, .69, t);
    float seam = smoothstep(.42,.9,t);
    float shine = sin(t*3.141593);
    vec3 rimColor = mix(color, vec3(.96,.96,.93), .12 + .14 * t + (.08+.55*glint)*shine);
    rimColor *= 1. - .54 * seam * (1. - glint);
    rimColor = mix(rimColor, spectrum(fract(.94 * t + .17 * normal.x)), min(1., fringe));
    float inner = 1. - smoothstep(.08, 1.2, abs(dist + rim));
    float outer = smoothstep(.80, .99, t);
    float bounce = 1.-smoothstep(.0,.11,abs(t-.23));
    rimColor = mix(rimColor, vec3(1.), (.45 + .52 * glint) * max(inner, outer));
    rimColor += vec3(.33) * bounce * glint;
    color = mix(color, rimColor, glass);

    float mask = 1. - smoothstep(-aa, aa, dist);
    float shadow = .13 * exp(-.03 * max(0., dist) * max(0., dist));
    float alpha = mask + (1. - mask) * shadow;
    gl_FragColor = vec4(color * mask / max(.001, alpha), alpha);
    #include <colorspace_fragment>
  }
`;

function texture(image: HTMLImageElement) {
  const tile = document.createElement("canvas");
  const ratio = Math.min(
    1,
    1023 / Math.max(image.naturalWidth, image.naturalHeight),
  );
  tile.width = Math.max(1, Math.round(image.naturalWidth * ratio));
  tile.height = Math.max(1, Math.round(image.naturalHeight * ratio));
  const painter = tile.getContext("2d")!;
  painter.imageSmoothingQuality = "high";
  painter.drawImage(image, 0, 0, tile.width, tile.height);
  const map = new CanvasTexture(tile);
  map.colorSpace = SRGBColorSpace;
  return map;
}

export function createGlass(
  box: HTMLElement,
  images: HTMLImageElement[],
  slots: number,
  fallback: () => void,
) {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  const context = canvas.getContext("webgl2", {
    alpha: true,
    antialias: false,
  });
  if (!context) throw new Error("WebGL unavailable");
  const renderer = new WebGLRenderer({
    canvas,
    context,
    alpha: true,
    antialias: false,
  });
  renderer.setClearColor(0, 0);
  let broken = false;
  renderer.debug.onShaderError = () => {
    broken = true;
  };
  canvas.addEventListener("webglcontextlost", fallback);
  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 20);
  camera.position.z = 10;
  const geometry = new PlaneGeometry(1, 1);
  const card = new Vector2();
  const plane = new Vector2();
  const halfScreen = { value: 1 };
  const energy = { value: 0 };
  const maps = images.map(texture);
  const meshes = Array.from({ length: slots }, (_, i) => {
    const uniforms = {
      artwork: { value: maps[i % maps.length] },
      card: { value: card },
      plane: { value: plane },
      originY: { value: 0 },
      halfScreen,
      energy,
    };
    const material = new ShaderMaterial({
      vertexShader: surface,
      fragmentShader: lens,
      uniforms,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const mesh = new Mesh(geometry, material);
    scene.add(mesh);
    return { mesh, uniforms };
  });
  box.append(canvas);
  return {
    resize(
      width: number,
      height: number,
      cardWidth: number,
      cardHeight: number,
    ) {
      card.set(cardWidth, cardHeight);
      plane.set(cardWidth * 1.21 + 24, cardHeight * 1.08 + 24);
      halfScreen.value = height / 2;
      camera.left = -width / 2;
      camera.right = width / 2;
      camera.top = height / 2;
      camera.bottom = -height / 2;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height, false);
      meshes.forEach(({ mesh }) => mesh.scale.set(plane.x, plane.y, 1));
    },
    draw(offsets: number[], power: number) {
      energy.value = power;
      meshes.forEach(({ mesh, uniforms }, i) => {
        const y = -offsets[i];
        mesh.visible = Math.abs(y) < halfScreen.value + plane.y * 0.5;
        uniforms.originY.value = y;
        mesh.position.y = y;
      });
      try {
        renderer.render(scene, camera);
      } catch {
        broken = true;
      }
      if (broken) fallback();
    },
    dispose() {
      canvas.removeEventListener("webglcontextlost", fallback);
      maps.forEach((map) => map.dispose());
      meshes.forEach(({ mesh }) => mesh.material.dispose());
      geometry.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
