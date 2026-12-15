import * as THREE from "three";

// Evaluate the veins in object space so the lacquer stays fixed during rotation.
// The material responds to the same studio environment as the polished rim.
export function jade() {
  const stone = new THREE.MeshPhysicalMaterial({
    color: 0x075542,
    clearcoat: 1,
    clearcoatRoughness: 0.095,
    roughness: 0.28,
    metalness: 0.19,
    ior: 1.53,
  });
  stone.onBeforeCompile = (shader) => {
    const varying = "varying vec2 vJade;\n";
    shader.vertexShader =
      varying +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\n vJade = position.xy;",
      );
    shader.fragmentShader =
      varying +
      shader.fragmentShader
        .replace(
          "#include <common>",
          /* glsl */ `
      #include <common>
      float stoneGrain(vec2 p) {
        vec3 q = fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
        q += dot(q,q.yzx+33.33);
        return fract((q.x + q.y)*q.z);
      }
      float stoneNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 t = smoothstep(vec2(0.), vec2(1.), fract(p));
        return mix(
          mix(stoneGrain(i),stoneGrain(i+vec2(1.,0.)),t.x),
          mix(stoneGrain(i+vec2(0.,1.)),stoneGrain(i+vec2(1.)),t.x),
          t.y);
      }
      `,
        )
        .replace(
          "#include <metalnessmap_fragment>",
          /* glsl */ `
      #include <metalnessmap_fragment>
      vec2 p = mat2(.8,.6,-.6,.8) * vJade;
      float cloud = stoneNoise(5.2 * p);
      float fibre = stoneNoise(17. * p);
      float flake = stoneNoise(51. * p);
      float bend = .24 * (cloud-.5) + .09 * (fibre-.5) + .025 * (flake-.5);
      float stream = p.y + .5 * bend;
      float ribbon = .5 + .5 * sin(27. * (stream + bend) + 3. * fibre);
      float tint = .47 * cloud + .31 * fibre + .14 * ribbon + .08 * flake;
      vec3 green = mix(vec3(.001,.009,.006), vec3(.003,.101,.046), smoothstep(.26,.64,tint));
      green = mix(green, vec3(.036,.42,.202), smoothstep(.645,.84,tint));
      float crack = stream + .045 + .13 * p.x;
      float branch = p.x + .21 - .47 * p.y + bend * .41;
      float d = min(abs(crack), abs(stream - .56 + .30*p.x));
      d = min(d, max(-crack, abs(branch) * 1.45));
      float width = .004 + .01 * flake;
      float aa = max(.001, .6 * fwidth(d));
      float gold = 1. - smoothstep(width-aa, width+aa, d);
      float flecks = smoothstep(.67,.79,.60*flake + .24*fibre + .16*cloud);
      gold = max(gold,flecks);
      diffuseColor.rgb = mix(green, vec3(1.,.53,.115), gold);
      roughnessFactor = mix(roughnessFactor, .235, gold);
      metalnessFactor = mix(metalnessFactor, .87, gold);
      `,
        );
  };
  stone.customProgramCacheKey = () => "kiri-jade";
  return stone;
}

export function porcelain(pleated: boolean) {
  return new THREE.MeshPhysicalMaterial({
    color: pleated ? 0xf3ebdf : 0xe9e6de,
    roughness: pleated ? 0.29 : 0.17,
    metalness: pleated ? 0.31 : 0.12,
    clearcoat: 0.69,
    clearcoatRoughness: 0.12,
    iridescence: 0.22,
    iridescenceIOR: 1.33,
    iridescenceThicknessMinimum: 280,
    iridescenceThicknessMaximum: 380,
    flatShading: pleated,
  });
}
