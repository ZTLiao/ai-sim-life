// 只读拉取线上世界快照，落到本地 data/world.json（部署前保底，避免旧存档覆盖线上世界）
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA_DIR } from '../src/world.js';

const args = process.argv.slice(2);
const get = (k, d) => { const i = args.indexOf(k); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const base = get('--base', 'https://ai-sim-life.app.workbuddy.host');
const share = get('--sharecode', 'ODSUXJQXBP');
const out = path.resolve(get('--out', path.join(DATA_DIR, 'world.json')));

const res = await fetch(`${base}/api/state?sharecode=${encodeURIComponent(share)}`);
if (!res.ok) throw new Error(`拉取线上快照失败: ${res.status} ${await res.text()}`);
const state = await res.json();
const world = {
  version: state.version || 1,
  seed: state.seed || 20261228,
  tick: state.tick,
  day: state.day,
  era: state.era,
  startedAt: state.startedAt,
  agents: state.agents,
  events: state.events,
  proposals: state.proposals,
  mergedPlugins: state.mergedPlugins,
  culture: state.culture,
  metrics: state.metrics,
  widgetValues: state.widgetValues || {},
  round: state.round || 0,
  evolution: state.evolution || { generation: 0, fitness: {}, stagnation: 0, lastMergeTick: 0, tensionEvents: 0 }
};
fs.mkdirSync(path.dirname(out), { recursive: true });
const tmp = `${out}.tmp`;
fs.writeFileSync(tmp, JSON.stringify(world, null, 2), 'utf8');
fs.renameSync(tmp, out);
console.log(`已保存线上快照 → ${out}（tick ${world.tick} / 第 ${world.day} 天 / ${world.agents.length} 居民 / ${world.mergedPlugins.length} 插件）`);
