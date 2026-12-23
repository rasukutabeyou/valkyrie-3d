import { BoxGeometry, Color, Group, Mesh, MeshStandardMaterial, Object3D, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Particles } from '../src/render/effects';
import { Kit, Strips, inkMaterial } from '../src/render/fx/ink';
import { bakeShape } from '../src/render/fx/shades';
import { Ghost } from '../src/render/ghost';

const puff = (x = 0) => ({ pos: new Vector3(x, 0, 0), size: 1, grow: 0, life: 1, color: new Color(1, 1, 1), alpha: 1 });
const count = (p: Particles) => (p.mesh.geometry as unknown as { instanceCount: number }).instanceCount;

describe('演出の道具', () => {
  it('粒は上限を超えず、寿命が来ると消える', () => {
    const p = new Particles(), eye = new Vector3();
    for (let i = 0; i < 5000; i++) p.add(puff(i));
    p.update(0.5, eye);
    expect(count(p)).toBe(4200);
    p.update(0.6, eye);
    expect(count(p)).toBe(0);
    expect(p.mesh.visible).toBe(false);
  });

  it('粒は時間が止まっている間(dt=0)は変わらない', () => {
    const p = new Particles(), eye = new Vector3();
    p.add(puff());
    p.update(0.1, eye);
    for (let i = 0; i < 200; i++) p.update(0, eye);
    expect(count(p)).toBe(1);
  });

  it('描き足さなければ、光も煙も残らない', () => {
    const kit = new Kit(new Particles());
    kit.begin();
    kit.lines.line(new Vector3(), new Vector3(10, 0, 0), 1, { r: 1, g: 1, b: 1 }, 1);
    kit.flashes.add(new Vector3(), null, 1, 5, { r: 1, g: 1, b: 1 }, 0.3);
    kit.sparks.burst(new Vector3(), null, 5, 10, new Color(1, 1, 1), { life: 0.3 });
    kit.end(0.01);
    expect(kit.group.children.filter((m) => m.visible).length).toBeGreaterThan(1);
    kit.begin();
    kit.end(0.4);
    kit.begin();
    kit.end(0.01);
    expect(kit.group.children.some((m) => m.visible)).toBe(false);
  });

  it('帯は、点が上限を超えても壊れない', () => {
    const s = new Strips(10, inkMaterial({}), 0);
    s.begin();
    for (let i = 0; i < 30; i++) s.point(i, 0, 0, 1, i, { r: 1, g: 1, b: 1 }, 1);
    s.cut();
    s.end();
    expect((s.mesh.geometry as unknown as { instanceCount: number }).instanceCount).toBe(9);
  });
});

describe('機体の写しと、半透明', () => {
  const jet = () => {
    const root = new Group(), a = new MeshStandardMaterial(), b = new MeshStandardMaterial({ transparent: true });
    const hull = new Mesh(new BoxGeometry(2, 1, 12, 4, 2, 24), a), mark = new Mesh(new BoxGeometry(1, 0.1, 1), b);
    hull.castShadow = true;
    root.add(hull, mark);
    return { root, hull, mark, a, b };
  };

  it('半透明から戻すと、元の材質と影に戻り、足した部品も残らない', () => {
    const { root, hull, mark, a, b } = jet(), g = new Ghost(), c = new Color(0, 1, 1);
    g.attach(root);
    g.set(0.5, true, c);
    expect(hull.material).not.toBe(a);
    g.set(1, true, c);
    expect(hull.castShadow).toBe(false);
    g.clear();
    expect([hull.material, mark.material, hull.castShadow]).toEqual([a, b, true]);
    expect(hull.children.every((x: Object3D) => !x.visible)).toBe(true);
    g.set(0.7, false, c);
    g.detach();
    expect(hull.material).toBe(a);
    expect(hull.children.length).toBe(0);
  });

  it('写し取った形は、見えていない機体でも空にならず、置き場所と大きさに左右されない', () => {
    const { root } = jet();
    root.visible = false;
    root.position.set(500, 80, -900);
    root.scale.setScalar(1.3);
    const g = bakeShape(root);
    g.computeBoundingBox();
    expect(g.index!.count).toBeGreaterThan(30);
    expect(g.boundingBox!.max.z).toBeCloseTo(6, 1);
    expect(g.boundingBox!.min.x).toBeCloseTo(-1, 1);
  });
});
