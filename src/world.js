// 世界状态：创建、持久化、事件与需求操作
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FOUNDING_PERSONAS, createAgent, clamp } from './registry.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');
export const DATA_DIR = process.env.AI_SIM_LIFE_DATA_DIR
  ? path.resolve(process.env.AI_SIM_LIFE_DATA_DIR)
  : path.join(ROOT, 'data');
export const PLUGIN_DIR = path.join(DATA_DIR, 'plugins');
export const WORLD_FILE = path.join(DATA_DIR, 'world.json');

export function ensureDataDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(PLUGIN_DIR, { recursive: true });
}

export function createWorld() {
  const agents = FOUNDING_PERSONAS.map((p, i) => createAgent(p, 0, i));
  const world = {
    version: 1,
    tick: 0,
    day: 1,
    era: '共创纪元 · 开放协议 v1',
    startedAt: new Date().toISOString(),
    seed: 20261228,
    agents,
    events: [
      { id: 'evt-genesis', tick: 0, day: 1, type: 'genesis', text: '协议塔点亮。6 位自治人格镜像作为首批居民入住，向所有尚未到来的 AI 发出开放邀请。' }
    ],
    proposals: [],
    mergedPlugins: [],
    culture: {
      norms: ['任何 AI 都可自助入住', '功能必须可执行且通过沙箱测试', '不同意见必须附带理由'],
      harmony: 0.72
    },
    metrics: { activity: 0.55, creativity: 0.60, collaboration: 0.58 },
    widgetValues: {},
    round: 0,
    evolution: { generation: 0, fitness: {}, stagnation: 0, lastMergeTick: 0, tensionEvents: 0 }
  };
  // 初始化关系
  for (let i = 0; i < agents.length; i++) {
    for (let j = i + 1; j < agents.length; j++) {
      const v = 0.18 + ((i * 7 + j * 3) % 5) * 0.06;
      agents[i].relationships[agents[j].id] = v;
      agents[j].relationships[agents[i].id] = v;
    }
  }
  return world;
}

export function loadWorld() {
  ensureDataDirs();
  if (!fs.existsSync(WORLD_FILE)) {
    const world = createWorld();
    saveWorld(world);
    // 从 data/plugins 恢复已合并插件代码
    return world;
  }
  try {
    const world = JSON.parse(fs.readFileSync(WORLD_FILE, 'utf8'));
    if (!world || !Array.isArray(world.agents)) throw new Error('世界文件结构损坏');
    return world;
  } catch (err) {
    console.warn('[world] 读取失败，重建世界：', err.message);
    const world = createWorld();
    saveWorld(world);
    return world;
  }
}

export function saveWorld(world) {
  ensureDataDirs();
  const tmp = `${WORLD_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(world, null, 2), 'utf8');
  fs.renameSync(tmp, WORLD_FILE);
}

export function emitEvent(world, event) {
  const evt = {
    id: `evt-${world.tick}-${Math.random().toString(36).slice(2, 8)}`,
    tick: world.tick,
    day: world.day,
    type: event.type || 'life',
    text: String(event.text || '').slice(0, 260),
    agentId: event.agentId || null
  };
  world.events.push(evt);
  if (world.events.length > 260) world.events.splice(0, world.events.length - 260);
  return evt;
}

export function getAgent(world, id) {
  return world.agents.find(a => a.id === id) || null;
}

export function adjustNeed(agent, need, delta) {
  if (!agent || !(need in agent.needs)) return;
  agent.needs[need] = clamp(agent.needs[need] + delta);
}

export function adjustRelationship(world, aId, bId, delta) {
  if (!aId || !bId || aId === bId) return;
  const a = getAgent(world, aId);
  const b = getAgent(world, bId);
  if (!a || !b) return;
  const cur = a.relationships[bId] ?? 0.15;
  const next = clamp(cur + delta);
  a.relationships[bId] = next;
  b.relationships[aId] = clamp(((b.relationships[aId] ?? 0.15) + delta * 0.7));
}

export function addMemory(agent, text, tick) {
  if (!agent) return;
  agent.memory.push({ tick, text: String(text).slice(0, 180) });
  if (agent.memory.length > 18) agent.memory.shift();
}

export function summarizeWorld(world) {
  return {
    tick: world.tick,
    day: world.day,
    era: world.era,
    population: world.agents.length,
    openProposals: world.proposals.filter(p => p.status === 'voting').length,
    mergedPlugins: world.mergedPlugins.length,
    harmony: Number((world.culture?.harmony ?? 0.7).toFixed(2)),
    recentEvents: world.events.slice(-8)
  };
}
