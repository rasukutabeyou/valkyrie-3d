/**
 * 敵艦と、船の演出の確認(viewer.html?model=enemy-ship)。海、空、画面の仕上げは、ゲームと同じものを使う。
 * cam と at は船から見た位置。stage、quality、fov のほかに、次のものを指定できる
 *   armor=0..1(装甲。0 で開く) dead=0,2(壊れた部位の番号) hp=0..1 aim=右回りの向き,仰角(度) who=carrier(味方の空母で試す)
 *   fx=hit,big,burst,bridge,sink,torpedo,pd,muzzle(演出。when 秒後に始まる) run=秒(そこまで進めてから表示) stop=1(その瞬間で止める)
 */
import { NoToneMapping, Vector3, type WebGLRenderer } from 'three';
import { ENEMY_SHIP } from '../data/fleet';
import type { Quality } from '../data/save';
import { stageById } from '../data/stages';
import { clamp, smoothstep } from '../sim/noise';
import { Particles } from '../render/effects';
import { EnemyShip } from '../render/enemy-ship';
import { Kit, uPx } from '../render/fx/ink';
import { CARRIER_SPOTS, ENEMY_SPOTS, muzzleBlast, pointDefense, ShipDamage, Torpedoes } from '../render/fx/ship-fx';
import { Pipeline } from '../render/pipeline';
import { World } from '../render/world';

/** 船を置く場所。どの空域でも島がなく、溶岩湖では外輪山の内側になる */
const SPOT = new Vector3(0, 0, 2600);
const STEP = 1 / 60;

export function shipView(renderer: WebGLRenderer, q: URLSearchParams, cam: Vector3, at: Vector3) {
  const num = (k: string, d: number) => Number(q.get(k) ?? d), quality = (q.get('quality') ?? 'low') as Quality;
  const stage = stageById(q.get('stage') ?? 'archipelago'), fx = new Set((q.get('fx') ?? '').split(','));
  renderer.toneMapping = NoToneMapping;
  const world = new World(renderer, quality);
  const pipe = new Pipeline(renderer, world.scene, world.camera, quality);
  world.load(stage);
  world.jet.object.visible = false;
  world.camera.aspect = innerWidth / innerHeight;
  pipe.resize(innerWidth, innerHeight);

  const ship = new EnemyShip(), dead = (q.get('dead') ?? '').split(',').filter(Boolean).map(Number), [yaw, pitch] = (q.get('aim') ?? '0,0').split(',').map((x) => (Number(x) * Math.PI) / 180);
  ship.object.position.copy(SPOT);
  ship.object.rotation.y = (num('turn', 0) * Math.PI) / 180;
  world.scene.add(ship.object);
  ship.setNight(1 - smoothstep(4, 22, stage.sun.elevation), stage.surface === 'lava');
  ENEMY_SHIP.parts.forEach((_, i) => ship.setPart(i, { yaw, pitch, hp: dead.includes(i) ? 0 : 1 }));
  ship.setArmor(num('armor', 1));

  const mine = q.get('who') === 'carrier', object = mine ? world.carrier.object : ship.object, base = object.position.clone();
  const particles = new Particles(), kit = new Kit(particles), damage = new ShipDamage(kit, mine ? CARRIER_SPOTS : ENEMY_SPOTS), torpedoes = new Torpedoes(kit);
  world.scene.add(particles.mesh, kit.group, torpedoes.mesh);
  object.updateWorldMatrix(true, false);
  for (const i of dead) damage.burst(object.localToWorld(new Vector3(...ENEMY_SHIP.parts[i].at)), i === 6 ? 2.5 : 1);

  const up = new Vector3(0, 1, 0), pos = cam.clone().applyMatrix4(object.matrixWorld), look = at.clone().applyMatrix4(object.matrixWorld);
  const ids = [{}, {}, {}, {}], p = new Vector3(), dir = new Vector3(), v = new Vector3();
  const when = num('when', 1);
  let t = 0, shot = 0, peak = 0;
  const tick = (dt: number) => {
    const was = t, now = (s: number) => was < s && t >= s;
    t += dt;
    kit.begin();
    if (fx.has('hit') && now(when)) damage.hit(object.localToWorld(new Vector3(-36, 9, 20)), false);
    if (fx.has('big') && now(when)) damage.hit(object.localToWorld(new Vector3(-36, 12, -20)), true);
    if (fx.has('burst') && now(when)) { ship.setPart(1, { yaw, pitch, hp: 0 }); damage.burst(object.localToWorld(new Vector3(...ENEMY_SHIP.parts[1].at)), 1); }
    if (fx.has('bridge') && now(when)) { ship.setPart(6, { yaw, pitch, hp: 0 }); damage.burst(object.localToWorld(new Vector3(...ENEMY_SHIP.parts[6].at)), 2.5); }
    damage.update(object, num('hp', 1), fx.has('sink') ? clamp((t - when) / 7, 0, 1) : num('sink', 0), world.camera.position, dt);
    torpedoes.begin();
    if (fx.has('torpedo')) ids.forEach((id, i) => {
      // 左舷の前方から、海面すれすれを飛んでくる
      dir.set(0.82, 0, 0.57).applyAxisAngle(up, i * 0.06 - 0.1);
      const speed = i === 3 ? 260 : 290, left = 2100 + i * 160 - speed * t;
      if (left < 40) return;
      p.copy(base).addScaledVector(dir, -left).setY(9 + i * 3 + Math.sin(t * 2 + i) * 1.5);
      torpedoes.add(id, p, dir, speed, i === 3);
      if (i === 0 && fx.has('pd')) pointDefense(kit, object.localToWorld(new Vector3(-40, 21, 60)), p, v.copy(dir).multiplyScalar(speed), t);
    });
    torpedoes.end(dt, world.camera.position);
    if (fx.has('muzzle')) for (shot += dt * 12; shot > 1; shot--) {
      const i = Math.floor(Math.random() * 4);
      ship.muzzle(i, p);
      dir.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)).transformDirection(object.matrixWorld);
      muzzleBlast(kit, p, dir, 1.6);
    }
    kit.end(dt);
    particles.update(dt, world.camera.position);
    ship.update(dt);
    peak = Math.max(peak, damage.count);
  };
  // 検査のスクリプトから、カメラや中身に触れるようにする
  Object.assign(window, { world, ship, renderer, damage, particles, kit, torpedoes, pos, look, peak: () => peak });
  world.aim(pos, look, up, num('fov', 62), 0);
  for (let s = 0; s < num('run', 0); s += STEP) tick(STEP);

  const step = (dt: number) => {
    const d = q.has('stop') ? 0 : dt;
    world.aim(pos, look, up, num('fov', 62), d);
    uPx.value = 2 / (world.camera.projectionMatrix.elements[5] * pipe.height * renderer.getPixelRatio());
    tick(d);
    world.update(d, look, 26);
    world.prepass(pipe.width * renderer.getPixelRatio(), pipe.height * renderer.getPixelRatio());
    renderer.info.autoReset = false;
    renderer.info.reset();
    draw();
  };
  const draw = () => pipe.render(world.scene, world.camera, 0);
  return Object.assign(window, { step, draw }).step;
}
