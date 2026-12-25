import { BackSide, Mesh, PMREMGenerator, Scene, ShaderMaterial, SphereGeometry, type WebGLRenderer, type WebGLRenderTarget } from 'three';
import { ATMO_GLSL, atmo } from './atmosphere';

/** 空のドーム。太陽と高層の薄雲もここで描く */
export function createSky() {
  const mat = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    uniforms: atmo,
    vertexShader: /* glsl */ `
      varying vec3 vD;
      void main() {
        vD = position;
        vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
        gl_Position = p.xyww; // 常に最遠
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vD;
      ${ATMO_GLSL}
      void main() {
        vec3 d = normalize(vD);
        vec3 c = skyColor(d);
        if (uAurora.g > 0.0) c += auroraGlow(d);
        // 溶岩の照り返し。じかには見えないが、機体への映り込みで、腹が下から赤く照らされる
        c += uUnder * smoothstep(-0.03, -0.4, d.y);
        // 高層の巻雲
        if (d.y > 0.02) {
          vec2 p = d.xz / (d.y + 0.12);
          vec2 q = vec2(p.x * 0.35 + p.y * 0.12, p.y * 1.1 - p.x * 0.3);
          float n = texture2D(uNoise, q * 0.22 + uTime * 0.0004).r * 0.6 + texture2D(uNoise, q * vec2(0.5, 1.4) + 0.3).a * 0.4;
          float m = texture2D(uNoise, p * 0.05 + 0.6).r;
          float ci = smoothstep(0.5, 0.78, n) * smoothstep(0.38, 0.66, m) * smoothstep(0.03, 0.3, d.y);
          float mu = max(dot(d, uSunDir), 0.0);
          c += ci * (uSunColor * (0.05 + 0.16 * pow(mu, 6.0)) + uHorizon * 0.12);
        }
        float s = dot(d, uSunDir);
        c += uSunColor * smoothstep(0.99985, 0.99994, s) * 9.0;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const m = new Mesh(new SphereGeometry(100, 48, 32), mat);
  m.frustumCulled = false;
  m.renderOrder = -10;
  return m;
}

/** 空から環境マップ(機体の映り込み)を作る。要らなくなったら dispose する(texture だけでは、描き先が残る) */
export function bakeSkyEnv(renderer: WebGLRenderer): WebGLRenderTarget {
  const s = new Scene(), sky = createSky(), g = new PMREMGenerator(renderer);
  s.add(sky);
  const t = g.fromScene(s, 0, 0.1, 1000);
  g.dispose();
  sky.geometry.dispose();
  (sky.material as ShaderMaterial).dispose();
  return t;
}
