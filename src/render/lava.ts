import { ShaderMaterial, type IUniform } from 'three';
import { ATMO_GLSL } from './atmosphere';
import { uPx } from './fx/ink';
import { platesTexture } from './textures';

/** 熱 0..1 を、光る色にする。0 は冷えた殻、中ほどは赤から橙、1 は黄 */
export const HEAT_GLSL = /* glsl */ `
vec3 heatColor(float k) {
  vec3 c = vec3(0.42, 0.028, 0.004) * smoothstep(0.0, 0.42, k);
  c = mix(c, vec3(1.35, 0.27, 0.025), smoothstep(0.3, 0.72, k));
  return mix(c, vec3(2.1, 1.02, 0.2), smoothstep(0.7, 1.0, k));
}`;

/** 溶岩の面。黒い殻が大半で、割れ目だけが光る。海と同じ値(水深の地図、母艦の大きさ)を使う */
export function lavaMaterial(uniforms: Record<string, IUniform>) {
  return new ShaderMaterial({
    uniforms: { ...uniforms, uPx, uPlates: { value: platesTexture() } },
    vertexShader: /* glsl */ `
      varying vec3 vP;
      void main() {
        vP = vec3(position.x + cameraPosition.x, 0.0, position.z + cameraPosition.z);
        gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uPlates, uDepthMap;
      uniform vec4 uMapRect;
      uniform vec3 uLake;
      uniform float uShip, uPx;
      varying vec3 vP;
      ${ATMO_GLSL}
      ${HEAT_GLSL}

      void main() {
        vec3 toEye = cameraPosition - vP;
        float dist = length(toEye);
        vec3 V = toEye / dist;
        float farK = smoothstep(700.0, 5200.0, dist);
        vec2 xz = vP.xz;

        // 殻は、粘りながらゆっくり流れる
        vec4 slow = texture2D(uNoise, xz / 1500.0 + uTime * vec2(0.0011, -0.0007));
        vec2 p = xz + vec2(uTime * 2.2, uTime * -1.3) + (slow.ra - 0.5) * 120.0;
        vec4 a = texture2D(uPlates, p / 640.0);
        vec4 b = texture2D(uPlates, p.yx / 176.0 + slow.g * 0.05);
        vec4 c = texture2D(uPlates, p / 58.0);
        // 下から湧き上がって、殻の薄いところ
        float rise = texture2D(uNoise, p / 5200.0 + 0.62).r * 0.7 + slow.a * 0.3;
        float hot = smoothstep(0.55, 0.74, rise);

        // --- 熱の源: 岸、母艦 ---
        vec2 uv = (xz - uMapRect.xy) / uMapRect.z + 0.5;
        float ground = texture2D(uDepthMap, uv).r * 60.0 - 54.0;
        vec2 e = smoothstep(vec2(0.5), vec2(0.47), abs(uv - 0.5));
        float depth = mix(60.0, -ground, e.x * e.y);
        float shore = exp(-max(depth, 0.0) / 15.0);
        float stir = shore, press = 0.0, streak = 1.0;
        if (uShip > 0.5) {
          vec2 q = xz / uShip;
          float bow = q.y + 152.0, aft = q.y - 150.0, edge = (slow.a + b.a - 1.0) * 16.0;
          float beam = 21.0 * smoothstep(-154.0, -70.0, q.y), off = length(vec2(max(abs(q.x) - beam, 0.0), max(max(-bow, aft), 0.0)));
          // 通ったあとは、しばらく殻のない帯になり、端からまた固まっていく
          float wide = 27.0 + max(aft, 0.0) * 0.05 + edge;
          float trail = smoothstep(wide, wide * 0.2, abs(q.x)) * smoothstep(-8.0, 10.0, aft) * exp(-max(aft, 0.0) / 640.0);
          stir = max(stir, max(smoothstep(46.0 + edge, 6.0, off), trail * 1.2));
          // 船が引いた流れの筋
          streak = mix(1.0, 0.45 + 1.1 * texture2D(uNoise, vec2(q.x / 47.0 + 0.3, (q.y - uTime * 11.0) / 330.0)).g, smoothstep(0.1, 0.5, trail));
          // 押しのけられた殻が、船のわきに寄って重なる
          press = smoothstep(26.0, 40.0, off + edge * 0.5) * smoothstep(92.0, 52.0, off) * step(aft, 40.0);
        }

        // --- 殻の割れ目 ---
        float young = max(hot * 0.85, stir);
        float wa = mix(0.05, 0.26, young) * (0.55 + 0.9 * a.g), wb = mix(0.02, 0.42, young * young) * (0.4 + b.g);
        // 1画素より細い割れ目は、幅を広げたぶん暗くする。そのままだと、点々になってちらつく
        float px = dist * uPx / sqrt(max(V.y, 0.02)), soft = min(px * 0.012, 0.2), fine = min(px * 0.045, 0.28);
        float heat = smoothstep(wa + soft, max(wa * 0.12 - soft, -0.02), a.r) * wa / (wa + soft * 1.1);
        heat = max(heat, smoothstep(wb + fine, max(wb * 0.1 - fine, -0.02), b.r) * wb / (wb + fine * 1.4) * mix(0.42, 0.8, young) * smoothstep(0.15, 0.6, a.g + young));
        // 熱の源のすぐそばは、砕けた殻が浮くだけになる。近いほど、かけらが小さく、まばらになる
        float melt = smoothstep(0.22, 0.95, stir + (b.a - 0.5) * 0.35), chip = mix(-0.05, 1.05, melt) * (0.65 + 0.7 * c.g);
        heat = max(heat, smoothstep(chip, chip - 0.22, c.r) * smoothstep(0.0, 0.25, melt) * (0.5 + 0.3 * melt + 0.4 * (c.a - 0.5)) * streak);
        // 割れ目のまわりは、殻の下から赤く透ける
        float under = exp(-a.r * mix(9.0, 4.0, young)) * mix(0.16, 0.34, young);
        heat = max(heat, under) * mix(0.82 + 0.36 * slow.g, 1.0, stir);
        heat *= 1.0 - press * smoothstep(0.04, 0.2, b.r) * 0.9;
        // 外輪山の外は、冷えきった黒い原
        float cold = smoothstep(uLake.z + 200.0, uLake.z + 1500.0, distance(xz, uLake.xy));
        heat *= 1.0 - cold;

        // --- 殻の色。遠い空と月を、鈍く映す ---
        float h = min(a.r * 3.0, 1.0) * 0.7 + b.a * 0.5 + min(b.r * 3.0, 1.0) * 0.22 + press * b.r * 1.6 + c.a * 0.2;
        vec3 dx = dFdx(vP), dz = dFdy(vP);
        float det = dx.x * dz.z - dx.z * dz.x;
        vec2 slope = vec2(dFdx(h) * dz.z - dFdy(h) * dx.z, dFdy(h) * dx.x - dFdx(h) * dz.x) / (abs(det) + 1e-4) * sign(det);
        vec3 N = normalize(vec3(-clamp(slope * 2.2, -1.4, 1.4) * (1.0 - farK), 1.0).xzy);
        float F = 0.03 + 0.5 * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0);
        vec3 crust = vec3(0.021, 0.0165, 0.0165) * (0.55 + 0.9 * a.g) * (0.3 + 0.8 * b.a + 0.6 * c.a);
        vec3 col = crust * (uSunColor * max(dot(N, uSunDir), 0.0) * 1.3 + uZenith * 2.0 + uUnder * 0.6) + skyColor(reflect(-V, N)) * F * 0.45;

        // 遠くは、割れ目が見分けられないので、平均の明るさにする
        vec3 glow = heatColor(heat);
        glow = mix(glow, vec3(0.30, 0.046, 0.007) * (0.1 + 1.1 * hot + 1.2 * shore) * (1.0 - cold) + glow * 0.4, farK);
        col += glow;
        gl_FragColor = vec4(applyHaze(col, vP, cameraPosition), 1.0);
      }`,
  });
}
