import { Mesh, PlaneGeometry } from 'three';
import { ATMO_GLSL, atmo } from './atmosphere';
import { SHADE, type ShipUniforms } from './enemy-ship-paint';
import { inkMaterial } from './fx/ink';
import { HEAT_GLSL } from './lava';

/** 船の座標で、絵を重ねる海の広さ(m) */
const X = 190, Z0 = -250, Z1 = 430;

/**
 * 船のまわりの海に重ねる、航跡の泡、船の映り込み、影。海のシェーダーは味方の空母だけを知っているので、敵艦のぶんはここで描く。
 * 船が傾いて沈むときも海面に残り、沈みきると消える。溶岩の上では、泡の代わりに、溶けて光る輪と帯になる
 */
export function seaMesh(u: ShipUniforms) {
  const g = new PlaneGeometry(X * 2, Z1 - Z0, 8, 14).rotateX(-Math.PI / 2).translate(0, 0, (Z0 + Z1) / 2);
  const m = new Mesh(g, inkMaterial({
    uniforms: { ...atmo, uOpen: u.uOpen, uNight: u.uNight, uBeat: u.uBeat, uTall: u.uTall, uLava: u.uLava },
    vertexShader: /* glsl */ `
      uniform vec3 uSunDir; varying vec3 vShip, vSunS, vP, vEyeS; varying float vK, vBoil;
      void main() {
        vec4 w = modelMatrix * vec4(position.x, 0.0, position.z, 1.0);
        // 船が傾いても、海面は水平のまま
        w.y = 0.2;
        vK = smoothstep(-88.0, -58.0, modelMatrix[3].y);
        vBoil = smoothstep(-2.0, -24.0, modelMatrix[3].y);
        vP = w.xyz; vShip = vec3(position.x, 0.0, position.z);
        vSunS = uSunDir * mat3(modelMatrix); vEyeS = (cameraPosition - w.xyz) * mat3(modelMatrix);
        gl_Position = projectionMatrix * viewMatrix * w;
        // 海面は波で上下する。奥行きだけを手前へ寄せて、波に隠れないようにする
        float d = distance(w.xyz, cameraPosition);
        vec4 near = projectionMatrix * viewMatrix * vec4(w.xyz + (cameraPosition - w.xyz) / d * (4.0 + d * 0.003), 1.0);
        if (near.w > 0.1) gl_Position.z = near.z / near.w * gl_Position.w;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vP, vEyeS; varying float vK, vBoil; uniform float uLava;
      ${ATMO_GLSL} ${SHADE} ${HEAT_GLSL}
      float hit(vec3 p, vec3 d, vec3 lo, vec3 hi) {
        vec3 inv = 1.0 / (d + 1e-5), a = (lo - p) * inv, b = (hi - p) * inv, n = min(a, b), f = max(a, b);
        float t = max(max(max(n.x, n.y), n.z), 0.0);
        return smoothstep(0.0, 9.0, min(min(f.x, f.y), f.z) - t);
      }
      void main() {
        vec2 q = vShip.xz;
        float edge = smoothstep(${X.toFixed(1)}, ${(X - 60).toFixed(1)}, abs(q.x)) * smoothstep(${Z0.toFixed(1)}, ${(Z0 + 60).toFixed(1)}, q.y) * smoothstep(${Z1.toFixed(1)}, ${(Z1 - 120).toFixed(1)}, q.y) * vK;
        if (edge < 0.004) discard;
        vec2 flow = vec2(0.0, -uTime * 11.0);
        float w1 = texture2D(uNoise, (q + flow) / vec2(38.0, 74.0)).g, w2 = texture2D(uNoise, (q + flow) / 13.0).g;
        // --- 泡: 航跡、舷側、艦首から開く波 ---
        float aft = q.y - 150.0, bow = q.y + 156.0;
        float half_ = 21.5 * smoothstep(-6.0, 92.0, bow) * mix(1.0, 0.75, smoothstep(110.0, 156.0, q.y));
        float width = 23.0 + max(aft, 0.0) * 0.05;
        float wake = smoothstep(width, width * 0.5, abs(q.x)) * smoothstep(-8.0, 12.0, aft) * exp(-max(aft, 0.0) / 210.0);
        float off = length(vec2(max(abs(q.x) - half_, 0.0), max(-157.0 - q.y, 0.0)));
        // 沈み始めると、進む波は消え、まわりの海が広く泡立つ
        float skirt = max(smoothstep(9.0 + max(bow, 0.0) * 0.02, 0.5, off) * step(q.y, 158.0), vBoil * smoothstep(64.0, 8.0, off + max(q.y - 150.0, 0.0)) * 0.8);
        float kelvin = smoothstep(0.0, 26.0, bow) * smoothstep(6.0 + bow * 0.035, 0.0, abs(abs(q.x) - (3.0 + bow * 0.3))) * exp(-max(bow, 0.0) / 260.0);
        wake *= 1.0 - vBoil; kelvin *= 1.0 - vBoil;
        float wf = max(max(wake * 1.2, skirt), kelvin * 0.85);
        float foam = clamp(wf * smoothstep(0.26, 0.62, w1 * 0.55 + w2 * 0.45 + wf * 0.16), 0.0, 1.0) * 0.88;
        // --- 船の映り込み。斜めから見るほど濃い ---
        vec3 V = normalize(vEyeS), N = normalize(vec3((w1 - 0.45) * 0.5, 1.0, (w2 - 0.45) * 0.34)), R = reflect(-V, N);
        R.y = abs(R.y) + 0.03;
        float F = 0.04 + 0.8 * pow(1.0 - clamp(V.y, 0.0, 1.0), 4.0);
        float mirror = max(hit(vShip, R, vec3(-33.0, 1.0, -148.0), vec3(35.0, 20.0, 156.0)), hit(vShip, R, vec3(13.0, 20.0, 4.0), vec3(31.0, uTall, 24.0))) * F * 0.92 * (1.0 - vBoil);
        // --- 影 ---
        vec3 S = normalize(vSunS);
        float sun = (1.0 - hit(vShip, S, vec3(-33.0, 0.0, -140.0), vec3(35.0, 20.0, 154.0)) * 0.9) * shipSun(vShip, S), shade = (1.0 - sun) * 0.42 * (1.0 - vBoil);
        vec3 light = uHorizon * 0.42 + uSunColor * 0.2 * (0.35 + max(uSunDir.y, 0.0)) * cloudShadow(vP) * mix(0.35, 1.0, sun);
        // 濃さを掛けた色を、泡、映り込み、影の順に重ねる
        vec3 c = vec3(0.012, 0.013, 0.015) * mirror; float a = 1.0 - (1.0 - mirror) * (1.0 - shade);
        float churn = clamp(max(wake, skirt * 0.6) * 0.55, 0.0, 1.0);
        c = mix(c, vec3(0.1, 0.4, 0.42) * light * 0.55, churn * 0.7); a = mix(a, 1.0, churn * 0.7);
        c = mix(c, light, foam); a = mix(a, 1.0, foam);
        if (uLava > 0.5) {
          // 船に押されて殻が砕け、下の溶岩が見える。黒いかけらが浮き、船尾からは、固まりかけの帯が伸びる
          float chip = texture2D(uNoise, (q + flow * 0.5) / 31.0).g * 0.6 + w2 * 0.4, ring = smoothstep(46.0, 4.0, off + max(q.y - 156.0, 0.0) + (w1 - 0.45) * 26.0);
          float melt = clamp(max(max(ring, wake * 1.15), vBoil * smoothstep(90.0, 10.0, off + max(q.y - 150.0, 0.0))), 0.0, 1.0);
          float heat = melt * (0.38 + 0.52 * smoothstep(0.62, 0.34, chip)) * smoothstep(0.0, 0.35, melt);
          c = heatColor(heat); a = smoothstep(0.06, 0.42, melt);
          c *= a;
        }
        float hz = hazeAmount(vP, cameraPosition);
        vec3 sky = skyColor(normalize(vec3(vP.x - cameraPosition.x, 0.015 * distance(vP, cameraPosition), vP.z - cameraPosition.z)));
        gl_FragColor = vec4(mix(c, sky * a, hz), a) * edge;
      }`,
  }));
  m.renderOrder = 2;
  return m;
}
