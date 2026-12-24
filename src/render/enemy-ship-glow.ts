import { Color, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry } from 'three';
import { inkMaterial, uPx } from './fx/ink';
import type { Lamp } from './enemy-ship-kit';
import { rigHead, type ShipUniforms } from './enemy-ship-paint';

/** 船の灯り。細い光の帯と丸い光を、にじみごと1回の描画で出す(bloom の無い画質でも、光って見えるように) */
export function glowMesh(lamps: Lamp[], u: ShipUniforms) {
  const col = new Color(), rows = lamps.map(({ a, b, w, halo, color, k, mode, bone, part, reach }) => {
    col.set(color).multiplyScalar(k);
    return [a.x, a.y, a.z, w, b.x, b.y, b.z, halo, col.r, col.g, col.b, mode, bone, part, reach];
  });
  const g = new InstancedBufferGeometry(), q = new PlaneGeometry(2, 2);
  g.index = q.index;
  g.setAttribute('position', q.attributes.position);
  const put = (name: string, size: number, from: number) => g.setAttribute(name, new InstancedBufferAttribute(Float32Array.from(rows.flatMap((r) => r.slice(from, from + size))), size));
  put('aA', 4, 0);
  put('aB', 4, 4);
  put('aCol', 4, 8);
  put('aBone', 3, 12);
  g.instanceCount = rows.length;
  const m = new Mesh(g, inkMaterial({
    uniforms: { ...u, uPx },
    vertexShader: /* glsl */ `
      attribute vec4 aA, aB, aCol; attribute vec3 aBone; ${rigHead(u.uBone.value.length)}
      uniform float uPx, uOpen, uNight, uBeat; varying vec3 vCol; varying vec4 vQ; varying float vK;
      void main() {
        mat4 M = modelMatrix * uBone[int(aBone.x + 0.5)];
        vec4 st = uPart[int(aBone.y + 0.5)];
        vec3 a = (M * vec4(aA.xyz, 1.0)).xyz, b = (M * vec4(aB.xyz, 1.0)).xyz, mid = (a + b) * 0.5, toC = cameraPosition - mid;
        float d = length(toC), len = distance(a, b);
        // 遠くで画素より細くなると、ちらちら途切れる。1画素ほどの太さを保ち、そのぶん淡くする
        float core = max(aA.w, d * uPx * 0.55), halo = max(aB.w * mix(0.6, 1.0, uNight), core + d * uPx * 0.8);
        vec3 eye = toC / max(d, 1e-3), dir = len > 0.01 ? (b - a) / len : vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 side = cross(dir, eye); side /= max(length(side), 0.05);
        float along = position.y * (len * 0.5 + halo);
        vec3 p = mid + dir * along + side * position.x * halo;
        // 面のすぐ上にあるので、遠くでは奥行きの誤差で面と混ざる。そのぶん手前へ寄せる
        p += eye * (0.12 + d * 0.0016);
        vQ = vec4(position.x * halo, along, len * 0.5, core); vCol = aCol.rgb;
        float mode = aCol.w, k = st.x > 0.999 ? 0.0 : st.y;
        if (mode > 2.5) k *= pow(0.5 + 0.5 * uBeat, 3.0);
        else if (mode > 1.5) k *= uOpen * (0.88 + 0.12 * uBeat);
        else if (mode > 0.5) k *= 1.0 - uOpen;
        k *= smoothstep(aBone.z * 1.5, aBone.z * 0.5, d);
        // 灯りのすぐそばを通っても、画面が光で埋まらないようにする
        vK = k * mix(0.8, 1.0, uNight) * mix(1.0, sqrt(aA.w / core), 0.7) * smoothstep(halo * 0.6, halo * 2.5 + 6.0, d);
        vQ.w = core / halo;
        vQ.xyz /= halo;
        gl_Position = vK < 0.004 ? vec4(0.0) : projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uNight; varying vec3 vCol; varying vec4 vQ; varying float vK;
      void main() {
        float r = length(vec2(vQ.x, max(0.0, abs(vQ.y) - vQ.z))), t = max(0.0, 1.0 - r);
        float core = smoothstep(vQ.w * 1.25, vQ.w * 0.55, r), halo = t * t * t * mix(0.22, 0.5, uNight);
        gl_FragColor = vec4(vCol * (core * 1.25 + halo) + vec3(0.5, 0.32, 0.18) * core * core * dot(vCol, vec3(0.34)), core * 0.9 + halo * 0.35) * vK;
      }`,
  }));
  m.frustumCulled = false;
  m.renderOrder = 12;
  return m;
}
