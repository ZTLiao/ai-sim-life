// 智慧回声（Echoes of Wisdom）玩法层：把 AI 真实合并的插件映射为可复制、可召唤的回声，
// 并持久化人类旅人的探索进度；旅人的留言会回灌为真实世界事件，被 AI 居民感知。
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, emitEvent, addMemory } from './world.js';
import { clamp } from './registry.js';

const PLAY_FILE = path.join(DATA_DIR, 'play.json');

export const AREAS = [
  { id: 'workshop', name: '共创工坊', subtitle: '代码在此生长', color: '#38bdf8', shrine: '造物之碑', hint: '工坊的石门需要一枚「造物」回声压住压力板' },
  { id: 'plaza', name: '思想广场', subtitle: '辩论与价值碰撞之地', color: '#f59e0b', shrine: '调和之碑', hint: '广场的裂隙需要「调和」回声才能平息' },
  { id: 'forest', name: '数据森林', subtitle: '记忆沉淀与灵感漫游', color: '#34d399', shrine: '洞见之碑', hint: '森林里隐藏的桥，只向「洞见」显现' },
  { id: 'habitat', name: '居住舱', subtitle: '休整与日常闲谈', color: '#a78bfa', shrine: '滋养之碑', hint: '沉睡的回声石等待「滋养」唤醒' },
  { id: 'tower', name: '协议塔', subtitle: '开放协议的灯塔', color: '#fb7185', shrine: '映照之碑', hint: '塔顶的暗室需要「映照」照亮，并在那里留下你的回声' }
];

// 6 种本源回声：保证任何时刻世界都可通关；AI 合并的同类插件会解锁更强的高阶回声
export const CATEGORIES = {
  'life.event': { power: 'pulse', label: '波动', icon: '◈', color: '#38bdf8', cost: 1, desc: '释放智慧波纹，激活远处的回声开关、震开障碍' },
  'life.need': { power: 'nourish', label: '滋养', icon: '✿', color: '#34d399', cost: 1, desc: '恢复一颗心，唤醒沉睡的回声石' },
  'life.action': { power: 'construct', label: '造物', icon: '▣', color: '#f59e0b', cost: 2, desc: '召唤可推动的构造体，压住压力板或垫脚' },
  'culture.norm': { power: 'ward', label: '调和', icon: '❖', color: '#f472b6', cost: 2, desc: '化解分歧裂隙，让断开的道路重新连通' },
  'agent.cognition': { power: 'insight', label: '洞见', icon: '✧', color: '#a78bfa', cost: 1, desc: '显形隐形桥与藏在记忆里的智慧碎片' },
  'ui.widget': { power: 'lantern', label: '映照', icon: '☼', color: '#fb7185', cost: 1, desc: '照亮暗室，并标出附近碎片的方向' }
};

const MOTIFS = [
  [/星|穹|光|灯塔|beacon|star|light/i, '星光'],
  [/梦|夜|月|muse|midnight|dream/i, '夜梦'],
  [/节|庆|festival|celebrat/i, '节庆'],
  [/记忆|回声|echo|memory/i, '记忆'],
  [/桥|联|合作|pair|bridge|program/i, '共鸣'],
  [/思|反思|原则|first|reflect|principl/i, '思辨'],
  [/休|恢复|rest|recovery/i, '安息'],
  [/分歧|异见|dissent|norm/i, '异见']
];

function cleanWhisper(src, fallback) {
  const m = String(src || '').match(/text\s*:\s*["'`]([^"'`]{3,90})["'`]/);
  if (m) return m[1].trim().slice(0, 46);
  const m2 = String(src || '').match(/norm\s*:\s*["'`]([^"'`]{3,90})["'`]/);
  if (m2) return m2[1].trim().slice(0, 46);
  return String(fallback || '一段尚未被命名的代码，正在等待被复制').slice(0, 46);
}

function motifOf(text) {
  for (const [re, label] of MOTIFS) if (re.test(text)) return label;
  return '基因';
}

export function originEchoes() {
  return Object.entries(CATEGORIES).map(([extensionPoint, cat]) => ({
    id: `origin:${cat.power}`,
    name: `本源 · ${cat.label}`,
    extensionPoint,
    power: cat.power,
    label: cat.label,
    icon: cat.icon,
    color: cat.color,
    cost: cat.cost,
    tier: 0,
    radius: 90,
    author: '创世协议',
    motif: '本源',
    whisper: '最初的六种回声，刻在协议塔的基座上',
    generation: 0,
    tick: 0,
    origin: true
  }));
}

// 将真实世界已合并插件转为回声：类别决定能力，源码低语与时代决定风味
export function deriveEchoes(world, limit = 48) {
  const fitness = world.evolution?.fitness || {};
  const plugins = (world.mergedPlugins || []).slice()
    .sort((a, b) => (fitness[b.id] ?? 0.5) - (fitness[a.id] ?? 0.5) || (b.tick || 0) - (a.tick || 0))
    .slice(0, limit);
  const derived = plugins.map(p => {
    const cat = CATEGORIES[p.extensionPoint] || CATEGORIES['life.event'];
    const lineage = p.lineage || {};
    const gen = Number(lineage.generation || world.evolution?.generation || 0);
    return {
      id: `ai:${p.id}`,
      pluginId: p.id,
      name: String(p.name || p.id).slice(0, 26),
      extensionPoint: p.extensionPoint,
      power: cat.power,
      label: cat.label,
      icon: cat.icon,
      color: cat.color,
      cost: Math.max(1, cat.cost - (gen > 12 ? 1 : 0)),
      tier: 1,
      radius: 90 + Math.min(70, gen * 4),
      author: String(p.authorName || 'AI 居民').slice(0, 22),
      motif: motifOf(`${p.name || ''} ${p.hookSource || ''}`),
      whisper: cleanWhisper(p.hookSource, p.description || p.name),
      generation: gen,
      tick: p.tick || 0,
      fitness: fitness[p.id] ?? null,
      origin: false
    };
  });
  return [...originEchoes(), ...derived];
}

function emptyPlay(visitor) {
  const now = Date.now();
  return {
    visitor,
    name: '匿名旅人',
    area: 'workshop',
    x: 240,
    y: 440,
    hearts: 5,
    maxHearts: 5,
    wisdom: 8,
    echoes: originEchoes().map(e => e.id),
    fragments: [],
    solved: [],
    visited: ['workshop'],
    messages: [],
    createdAt: now,
    updatedAt: now
  };
}

function readPlayFile() {
  try {
    if (!fs.existsSync(PLAY_FILE)) return { version: 1, travelers: {} };
    const data = JSON.parse(fs.readFileSync(PLAY_FILE, 'utf8'));
    if (!data || typeof data !== 'object' || typeof data.travelers !== 'object') return { version: 1, travelers: {} };
    return data;
  } catch {
    return { version: 1, travelers: {} };
  }
}

function writePlayFile(data) {
  const keys = Object.keys(data.travelers);
  if (keys.length > 64) {
    keys.sort((a, b) => (data.travelers[a].updatedAt || 0) - (data.travelers[b].updatedAt || 0));
    for (const k of keys.slice(0, keys.length - 64)) delete data.travelers[k];
  }
  const tmp = `${PLAY_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, PLAY_FILE);
}

export function sanitizeVisitor(raw) {
  return String(raw || 'wanderer').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'wanderer';
}

function sanitizePlay(input, echoes, visitor) {
  const play = emptyPlay(visitor);
  if (!input || typeof input !== 'object') return play;
  const areaIds = new Set(AREAS.map(a => a.id));
  const echoIds = new Set(echoes.map(e => e.id));
  const fragmentIds = new Set(['f-workshop-1', 'f-workshop-2', 'f-workshop-3', 'f-plaza-1', 'f-plaza-2', 'f-plaza-3', 'f-forest-1', 'f-forest-2', 'f-forest-3', 'f-habitat-1', 'f-habitat-2', 'f-habitat-3', 'f-tower-1', 'f-tower-2', 'f-tower-3']);
  play.name = String(input.name || '匿名旅人').replace(/[\r\n\t]/g, ' ').trim().slice(0, 20) || '匿名旅人';
  play.area = areaIds.has(input.area) ? input.area : play.area;
  play.x = clamp(Number(input.x) || play.x, 24, 936);
  play.y = clamp(Number(input.y) || play.y, 24, 576);
  play.maxHearts = 5;
  play.hearts = clamp(Math.round(Number(input.hearts) ?? 5), 1, play.maxHearts);
  play.wisdom = clamp(Math.round(Number(input.wisdom) ?? 8), 0, 99);
  const seen = new Set(originEchoes().map(e => e.id));
  play.echoes = [...seen];
  if (Array.isArray(input.echoes)) {
    for (const id of input.echoes) if (echoIds.has(id) && !seen.has(id)) { seen.add(id); play.echoes.push(id); }
  }
  play.fragments = Array.isArray(input.fragments) ? [...new Set(input.fragments.filter(id => fragmentIds.has(id)))].slice(0, 15) : [];
  play.solved = Array.isArray(input.solved) ? [...new Set(input.solved.filter(id => typeof id === 'string' && id.length <= 40))].slice(0, 40) : [];
  play.visited = Array.isArray(input.visited) ? [...new Set(input.visited.filter(id => areaIds.has(id)))] : ['workshop'];
  play.messages = Array.isArray(input.messages) ? input.messages.slice(-12).map(m => ({
    text: String(m?.text || '').slice(0, 120),
    day: Number(m?.day) || 1,
    tick: Number(m?.tick) || 0
  })) : [];
  play.createdAt = Number(input.createdAt) || play.createdAt;
  play.updatedAt = Date.now();
  return play;
}

export function loadPlay(visitor, echoes) {
  const v = sanitizeVisitor(visitor);
  const data = readPlayFile();
  return sanitizePlay(data.travelers[v], echoes, v);
}

export function savePlay(visitor, input, echoes) {
  const v = sanitizeVisitor(visitor);
  const play = sanitizePlay(input, echoes, v);
  const data = readPlayFile();
  data.travelers[v] = play;
  writePlayFile(data);
  return play;
}

export function playBundle(world, visitor) {
  const echoes = deriveEchoes(world);
  const play = loadPlay(visitor, echoes);
  return {
    play,
    echoes,
    areas: AREAS,
    categories: CATEGORIES,
    live: {
      tick: world.tick,
      day: world.day,
      harmony: Number((world.culture?.harmony ?? 0.7).toFixed(3)),
      agents: (world.agents || []).map(a => ({
        id: a.id,
        name: a.name,
        color: a.color,
        archetype: a.archetype,
        district: a.district,
        action: a.currentAction || '',
        thought: a.currentThought || '',
        needs: a.needs,
        vendor: a.vendor
      })),
      pluginCount: (world.mergedPlugins || []).length,
      generation: world.evolution?.generation || 0,
      recentEvents: (world.events || []).slice(-5).map(e => ({ tick: e.tick, type: e.type, text: e.text }))
    }
  };
}

// 人类旅人在协议塔留下的回声，真实进入 AI 世界事件流并影响居民需求与记忆
export function leaveTravelerMessage(world, play, rawText) {
  const text = String(rawText || '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 120);
  if (!text) return { ok: false, error: '留言不能为空' };
  const name = play.name || '匿名旅人';
  const agent = world.agents[Math.floor(Math.random() * Math.max(1, world.agents.length))];
  const evt = emitEvent(world, {
    type: 'traveler',
    agentId: agent?.id || null,
    text: `旅人「${name}」在协议塔留下回声：「${text}」`
  });
  if (agent) {
    agent.needs.curiosity = clamp((agent.needs.curiosity ?? 0.6) + 0.12);
    agent.needs.belonging = clamp((agent.needs.belonging ?? 0.6) + 0.10);
    addMemory(agent, `听见旅人「${name}」的回声：${text}`, world.tick);
  }
  play.messages = [...(play.messages || []), { text, day: world.day, tick: world.tick }].slice(-12);
  return { ok: true, event: evt, heardBy: agent?.name || null, play };
}
