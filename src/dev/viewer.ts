/**
 * モデル単体の確認用ページ(開発時のみ)。
 * viewer.html?model=jet&cam=x,y,z&at=x,y,z&fov=35&stage=archipelago&gear=1&burner=1&loadout=body-swallow,eng-vec,wing-canard
 * 舵は pitch、roll、brake。speed(m/s)で可変翼、missiles で残りの弾数、heat で砲身の熱を指定する
 * back=1 で、面の裏を赤紫に塗る。外から赤紫が見えたら、面が裏返っているか、穴があいている
 */
import {
  ACESFilmicToneMapping, BackSide, DirectionalLight, HemisphereLight, Mesh, MeshBasicMaterial, MeshStandardMaterial, PCFShadowMap, PMREMGenerator,
  PerspectiveCamera, PlaneGeometry, Scene, ShaderMaterial, SphereGeometry, Vector3, WebGLRenderer, type Camera, type Object3D,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { DEFAULT_LOADOUT, partById, type Loadout } from '../data/parts';
import { stageById } from '../data/stages';
import type { HangarFocus } from '../render/hangar';
import { ATMO_GLSL, atmo, patchMaterial, setAtmosphere } from '../render/atmosphere';

const q = new URLSearchParams(location.search);
const vec = (k: string, d: string) => new Vector3(...(q.get(k) ?? d).split(',').map(Number) as [number, number, number]);
const num = (k: string, d: number) => Number(q.get(k) ?? d);

const renderer = new WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(devicePixelRatio);
renderer.toneMapping = ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFShadowMap;
document.body.append(renderer.domElement);

const stage = stageById(q.get('stage') ?? 'archipelago');
setAtmosphere(stage);
renderer.toneMappingExposure = stage.exposure;

let scene = new Scene();
let camera: Camera = new PerspectiveCamera(num('fov', 35), innerWidth / innerHeight, 0.1, 5000);
const sky = new Mesh(new SphereGeometry(2000, 32, 16), new ShaderMaterial({
  side: BackSide, depthWrite: false, uniforms: atmo,
  vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
  fragmentShader: `varying vec3 vD; ${ATMO_GLSL} void main(){ gl_FragColor = vec4(skyColor(normalize(vD)),1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  }`,
}));
const envScene = new Scene();
envScene.add(sky);
scene.environment = new PMREMGenerator(renderer).fromScene(envScene, 0, 0.1, 5000).texture;
scene.add(sky);
const sun = new DirectionalLight(atmo.uSunColor.value.clone().multiplyScalar(1 / stage.sun.intensity), stage.sun.intensity);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.normalBias = 0.05;
scene.add(sun, sun.target, new HemisphereLight(stage.sky.ambient, 0x20303a, 0.35));

let tick = (_dt: number, _t: number) => {};
let draw = (_dt: number) => renderer.render(scene, camera);
const cam = vec('cam', '16,6,-18');
const at = vec('at', '0,0,0');

async function build(): Promise<Object3D | null> {
  const loadout: Loadout = { ...DEFAULT_LOADOUT };
  for (const id of (q.get('loadout') ?? '').split(',').filter(Boolean)) loadout[partById(id).slot] = id;
  const kind = q.get('model') ?? 'jet';
  if (kind === 'jet') {
    const { JetModel } = await import('../render/jet');
    const j = new JetModel(q.get('detail') === 'parked' ? 'parked' : 'full');
    j.setLoadout(loadout);
    j.setGear(num('gear', 1));
    j.setControls(num('pitch', 0), num('roll', 0), num('brake', 0));
    j.setBurner(num('burner', 0));
    j.setState({ speed: num('speed', 0), heat: num('heat', 0), missiles: q.has('missiles') ? num('missiles', 0) : null });
    if (q.has('cockpit')) j.setCockpitView(true);
    if (q.has('back')) {
      const mark = new MeshBasicMaterial({ color: 0xff00ff, side: BackSide });
      const list: Mesh[] = [];
      j.object.traverse((o) => { if (o instanceof Mesh && o.geometry.hasAttribute('aKind') && !o.material.transparent) list.push(o); });
      for (const m of list) m.add(new Mesh(m.geometry, mark));
    }
    tick = (dt) => j.update(dt);
    if (num('ground', 1)) {
      const g = new Mesh(new PlaneGeometry(400, 400).rotateX(-Math.PI / 2), patchMaterial(new MeshStandardMaterial({ color: 0x3d4247, roughness: 0.9 })));
      g.position.y = -2.35;
      g.receiveShadow = true;
      scene.add(g);
    }
    return j.object;
  }
  if (kind === 'carrier') {
    const { CarrierModel } = await import('../render/carrier');
    const c = new CarrierModel();
    tick = (dt) => c.update(dt);
    const sea = new Mesh(new PlaneGeometry(4000, 4000).rotateX(-Math.PI / 2), patchMaterial(new MeshStandardMaterial({ color: 0x0a3048, roughness: 0.35 })));
    scene.add(sea);
    return c.object;
  }
  if (kind === 'enemy-ship') {
    const { shipView } = await import('./ship-view');
    draw = shipView(renderer, q, cam, at);
    return null;
  }
  if (kind === 'hangar') {
    const { HangarScene } = await import('../render/hangar');
    const h = new HangarScene(renderer);
    h.setLoadout(loadout);
    h.setFocus((q.get('focus') ?? 'overview') as HangarFocus, true);
    scene = h.scene;
    if (!q.has('cam')) camera = h.camera;
    tick = (dt) => h.update(dt);
    if (h.camera.isPerspectiveCamera) { h.camera.aspect = innerWidth / innerHeight; h.camera.updateProjectionMatrix(); }
  }
  return null;
}

const obj = await build();
if (obj) {
  scene.add(obj);
  const r = q.get('model') === 'carrier' ? 200 : 14;
  sun.target.position.copy(at);
  sun.position.copy(at).addScaledVector(atmo.uSunDir.value, r * 3);
  Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: r * 8 });
}
if (!(q.get('model') === 'hangar' && !q.has('cam'))) {
  camera.position.copy(cam);
  const oc = new OrbitControls(camera, renderer.domElement);
  oc.target.copy(at);
  oc.update();
}
let last = performance.now();
let frames = 0;
renderer.setAnimationLoop((now) => {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  atmo.uTime.value += dt;
  tick(dt, now / 1000);
  draw(dt);
  if (++frames === 20) {
    console.log(`tris=${renderer.info.render.triangles} calls=${renderer.info.render.calls}`);
    document.title = 'ready';
  }
});
