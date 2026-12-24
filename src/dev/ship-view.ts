/**
 * 敵艦と、船の演出の確認(viewer.html?model=enemy-ship)。海、空、画面の仕上げは、ゲームと同じものを使う。
 * cam と at は船から見た位置。stage、quality、fov のほかに、次のものを指定できる
 *   armor=0..1(装甲。0 で開く) dead=0,2(壊れた部位の番号) hp=0..1 aim=右回りの向き,仰角(度) who=carrier(味方の空母で試す)
 */
import { NoToneMapping, Vector3, type WebGLRenderer } from 'three';
import { ENEMY_SHIP } from '../data/fleet';
import type { Quality } from '../data/save';
import { stageById } from '../data/stages';
import { smoothstep } from '../sim/noise';
import { EnemyShip } from '../render/enemy-ship';
import { Pipeline } from '../render/pipeline';
import { World } from '../render/world';

/** 船を置く場所。どの空域でも、島のない海 */
const SPOT = new Vector3(0, 0, 5500);

export function shipView(renderer: WebGLRenderer, q: URLSearchParams, cam: Vector3, at: Vector3) {
  const num = (k: string, d: number) => Number(q.get(k) ?? d), quality = (q.get('quality') ?? 'low') as Quality;
  const stage = stageById(q.get('stage') ?? 'archipelago');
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
  ship.setNight(1 - smoothstep(4, 22, stage.sun.elevation));
  ENEMY_SHIP.parts.forEach((_, i) => ship.setPart(i, { yaw, pitch, hp: dead.includes(i) ? 0 : num('hp', 1) }));
  ship.setArmor(num('armor', 1));

  Object.assign(window, { world, ship, renderer });

  const up = new Vector3(0, 1, 0), pos = cam.clone().add(SPOT), look = at.clone().add(SPOT);
  return (dt: number) => {
    ship.update(dt);
    world.aim(pos, look, up, num('fov', 62), dt);
    world.update(dt, look, 26);
    world.prepass(pipe.width * renderer.getPixelRatio(), pipe.height * renderer.getPixelRatio());
    renderer.info.autoReset = false;
    renderer.info.reset();
    pipe.render(world.scene, world.camera, dt);
  };
}
