import { BOSSES } from '../src/data/opponents';
import { computeBuild, DEFAULT_LOADOUT } from '../src/data/parts';
import { STAGES } from '../src/data/stages';
import { neutralInput } from '../src/sim/aircraft';
import { FlightSession } from '../src/sim/session';
const s = new FlightSession({ ...STAGES[0], islands: [] }, computeBuild(DEFAULT_LOADOUT), { assist: true, sensitivity: 1, aimAssist: 1 }, { smoke: 0, booster: 0 }, { ...BOSSES[1], hp: 1e6, missiles: 0, gun: { damage: 0 } }, 51);
s.skipLaunch(); const d = s.duel!; d.player.maxHp = d.player.hp = 1e6;
let n = 0;
for (let t = 0; t < 40; t += 1 / 60) { s.update(neutralInput(), 1 / 60); const u = d.foeUlt!; if (u.phase && n++ % 9 === 0) { const to = d.player.craft.pos.clone().sub(d.enemy.craft.pos), dist = to.length(); console.log(u.phase, u.t.toFixed(2), 'ずれ(m)', (Math.sin(to.angleTo(d.enemy.craft.fwd)) * dist).toFixed(0), '距離', dist.toFixed(0), d.pilot.mode, (d.pilot as any).focus.toFixed(2), (d.pilot as any).avoiding, 'len', u.beam?.len, u.beam?.hit); } }
