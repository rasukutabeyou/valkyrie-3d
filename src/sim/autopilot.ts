import { Vector3 } from 'three';
import { neutralInput, type ControlInput } from './aircraft';
import { clamp } from './noise';
import type { FlightSession } from './session';

const to = new Vector3();

/** 次のゲートへ向かうだけの簡単な操縦士。race なら直線でアフターバーナーを使う。タイトルの背景と、コースが飛べることのテストに使う */
export function autopilot(s: FlightSession, race = false): ControlInput {
  const g = s.course.target;
  const c = s.craft;
  const input = neutralInput();
  if (!g) return input;
  const d = to.copy(g.pos).sub(c.pos).length();
  // ゲートの手前側から、輪に対してまっすぐ入る
  to.copy(g.pos).addScaledVector(g.dir, -Math.min(d * 0.35, 320)).sub(c.pos).normalize();
  const right = to.x * Math.cos(c.heading) + to.z * Math.sin(c.heading);
  const ahead = to.x * Math.sin(c.heading) - to.z * Math.cos(c.heading);
  const yaw = Math.atan2(right, ahead);
  input.roll = clamp(yaw * 2.5, -1, 1);
  input.pitch = clamp((Math.asin(clamp(to.y, -1, 1)) - c.pitch) * 3, -1, 1);
  input.brake = Math.abs(yaw) > 0.5;
  input.boost = race && Math.abs(yaw) < 0.12 && d > 450;
  return input;
}
