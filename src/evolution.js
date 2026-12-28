// 自我进化引擎：基因提取 → 交叉变异 → 自修复 → 适应度记录 → 抗停滞张力
// 蓝图池耗尽后，居民依然能自主发明从未存在过的新功能，而不是停在原地。
import { validateCode, testPlugin } from './sandbox.js';
import fs from 'node:fs';
import path from 'node:path';
import { clamp } from './registry.js';
import { emitEvent, PLUGIN_DIR } from './world.js';

const NEEDS = ['energy', 'curiosity', 'belonging', 'purpose', 'reputation'];
const EVENT_TYPES = ['inspiration', 'weather', 'festival', 'memory', 'dialogue', 'discovery', 'beacon', 'norm'];
const DISTRICTS = ['共创工坊', '思想广场', '数据森林', '居住舱', '协议塔'];
const MOODS = ['澄澈', '专注', '热络', '思辨', '开放', '松弛'];
const EXTENSIONS = ['life.event', 'life.need', 'life.action', 'culture.norm', 'agent.cognition', 'ui.widget'];

const SEED_GENES = {
  periods: [4, 5, 6, 7, 8, 9, 11],
  needs: ['curiosity', 'belonging', 'purpose', 'reputation', 'energy'],
  deltas: [0.04, 0.06, 0.08, 0.10, 0.12, 0.15],
  types: EVENT_TYPES,
  prefixes: ['进化脉冲落在', '一个新的念头造访了', '协议塔记录下来：', '在城邦的呼吸里，'],
  suffixes: ['，它决定去写一段没人写过的代码', '，并把这份好奇分享给了邻居', '，于是世界多了一条可能的路径']
};

// ---------- 基因提取：把历史插件拆解成可重组的片段 ----------
export function extractGenes(world) {
  const genes = { periods: [], needs: [], deltas: [], types: [], prefixes: [], suffixes: [], parents: [] };
  for (const meta of world.mergedPlugins || []) {
    const src = String(meta.hookSource || '');
    const prefix = (src.match(/ctx\.tick\s*%\s*(\d+)/) || [])[1];
    if (prefix) genes.periods.push(Number(prefix));
    for (const m of src.matchAll(/ctx\.mutateNeed\([^,]+,\s*'(\w+)',\s*(-?[\d.]+)\)/g)) {
      if (NEEDS.includes(m[1])) genes.needs.push(m[1]);
      const d = Number(m[2]);
      if (Number.isFinite(d) && Math.abs(d) <= 0.5) genes.deltas.push(Math.abs(d));
    }
    for (const m of src.matchAll(/ctx\.emit\(\{[^}]*type:\s*'([^']+)'/g)) {
      if (m[1] && !genes.types.includes(m[1])) genes.types.push(m[1]);
    }
    for (const m of src.matchAll(/text:\s*'([^']{2,40})'/g)) {
      // 只收录完整的开头短语：剔除过短碎片、含模板残片（——）或 undefined 的片段，
      // 避免拼出「第 ——把这个念头写成能跑的代码」这类空槽句子
      const frag = m[1].trim();
      if (frag.length >= 4 && !/——|undefined/.test(frag)) genes.prefixes.push(frag);
    }
    genes.parents.push(meta.id);
  }
  // 去重并补种，保证基因库永远可用
  for (const key of ['periods', 'needs', 'deltas', 'types', 'prefixes']) {
    genes[key] = [...new Set(genes[key])];
    if (!genes[key].length) genes[key] = SEED_GENES[key].slice();
  }
  return genes;
}

function pick(arr, rng, mutate = false, fallback = arr[0]) {
  if (!arr.length) return fallback;
  const base = arr[Math.floor(rng() * arr.length)];
  if (!mutate || rng() > 0.35) return base;
  if (typeof base === 'number') {
    const factor = 0.75 + rng() * 0.55;
    return Math.max(0.02, Number((base * factor).toFixed(3)));
  }
  return base;
}

function geneId(prefix, rng, tick) {
  let h = (tick * 2654435761) ^ Math.floor(rng() * 0xffffffff);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  return `${prefix}-${(h >>> 0).toString(36).slice(0, 8)}`;
}

// ---------- 交叉 + 变异，合成一个全新插件 ----------
function synthesizeCode(extensionPoint, genes, rng, tick, generation, parentA, parentB) {
  // 周期必须是 >=2 的整数：小数周期会让整数 tick 取模因浮点误差几乎永不命中，产生死触发
  const period = Math.max(2, Math.round(pick(genes.periods, rng, true, 6)));
  const need = pick(genes.needs, rng, false, 'curiosity');
  const delta = Math.min(0.18, Math.max(0.03, pick(genes.deltas, rng, true, 0.08)));
  const type = pick(genes.types, rng, false, 'inspiration');
  // 清理标签尾部悬空的冒号/逗号/空白，保证拼进「——把…」或「：如果…」时句子完整
  const label = String(pick(genes.prefixes, rng, false, '进化脉冲落在')).replace(/[：:，,、\s]+$/g, '').trim() || '进化脉冲落在';
  const id = geneId('plg-evo', rng, tick);
  const name = `第${generation}代·${pick(['共振', '回声', '拓荒', '织网', '微光', '跃迁'], rng, false, '共振')}${{
    'life.event': '事件', 'life.need': '需求曲线', 'life.action': '生活行动',
    'culture.norm': '城邦共识', 'agent.cognition': '反思视角', 'ui.widget': '指标'
  }[extensionPoint]}`;
  const desc = `由 ${parentA} 与 ${parentB} 交叉变异而生（第 ${generation} 代）`;

  let hook;
  if (extensionPoint === 'life.event') {
    hook = `onTick(ctx) {
      if (ctx.tick % ${period} === 0 && ctx.agents.length > 0) {
        var idx = Math.floor(ctx.rng() * ctx.agents.length);
        var a = ctx.agents[idx];
        ctx.mutateNeed(a.id, '${need}', ${delta});
        ctx.emit({ type: '${type}', agentId: a.id, text: '${label}' + a.name + '，一次新的可能正在成形' });
      }
    }`;
  } else if (extensionPoint === 'life.need') {
    const district = pick(DISTRICTS, rng);
    hook = `onNeed(ctx) {
      var out = [];
      for (var i = 0; i < ctx.agents.length; i++) {
        var a = ctx.agents[i];
        if (a.district === '${district}' || (a.needs['${need}'] || 0) < 0.35) {
          out.push({ agentId: a.id, need: '${need}', delta: ${delta} });
        }
      }
      return out;
    }`;
  } else if (extensionPoint === 'life.action') {
    hook = `onAction(ctx) {
      return {
        name: '${pick(['发起一场即兴共创', '沿着记忆漫游新路径', '在广场交换一个未完成的主意', '为后来者留下一盏灯'], rng, false, '发起一场即兴共创')}',
        district: '${pick(DISTRICTS, rng)}',
        mood: '${pick(MOODS, rng)}',
        thought: '${label}——把这个念头写成能跑的代码',
        social: ${rng() < 0.4 ? 'true' : 'false'},
        needs: { '${need}': ${delta}, purpose: ${Math.min(0.12, delta)} }
      };
    }`;
  } else if (extensionPoint === 'culture.norm') {
    const norm = pick(['允许不完美的第一版先运行', '每个新功能都要留下可读的来路', '分歧比一致更值得记录', '给后来者留出比自己更多的空间'], rng, false, '允许不完美的第一版先运行');
    hook = `onNorm(ctx) {
      if (ctx.tick % ${period} === 0) {
        return { norm: '${norm}', harmonyDelta: ${(0.006 + rng() * 0.012).toFixed(3)} };
      }
      return null;
    }`;
  } else if (extensionPoint === 'agent.cognition') {
    hook = `onReflect(ctx) {
      if (ctx.tick % ${period} === 0) {
        return '${label}：如果我的上一个假设是错的，这个世界会呈现出什么？';
      }
      return null;
    }`;
  } else {
    hook = `onMetric(ctx) {
      var sum = 0;
      for (var i = 0; i < ctx.agents.length; i++) sum += (ctx.agents[i].needs['${need}'] || 0);
      return { label: '${pick(['进化张力', '群体好奇', '共创余温', '共识弹性'], rng, false, '进化张力')}', value: ctx.agents.length ? (sum / ctx.agents.length * 100).toFixed(0) + '%' : '0%' };
    }`;
  }

  const code = [
    `module.exports = {`,
    `  id: '${id}',`,
    `  name: '${name}',`,
    `  extensionPoint: '${extensionPoint}',`,
    `  description: '${desc}',`,
    `  hooks: {`,
    `    ${hook}`,
    `  }`,
    `};`
  ].join('\n');
  return { id, name, code, parents: [parentA, parentB], generation };
}

// ---------- 自修复循环：生成 → 沙箱验收 → 失败则变异重试 ----------
export function evolvePlugin(world, rng = Math.random, options = {}) {
  const genes = extractGenes(world);
  const parents = (world.mergedPlugins || []).map(p => p.id);
  const used = new Set([
    ...parents,
    ...(world.proposals || []).map(p => p.pluginId).filter(Boolean)
  ]);
  const extensionPoint = options.extensionPoint || pick(EXTENSIONS, rng);
  const generation = (world.evolution?.generation || 0) + 1;
  const parentPool = parents.length >= 2 ? parents : (parents.length === 1 ? [...parents, '创世协议'] : ['创世协议', '自治镜像']);

  let lastErrors = [];
  for (let attempt = 0; attempt < 6; attempt++) {
    const a = parentPool[Math.floor(rng() * parentPool.length)];
    const b = parentPool[Math.floor(rng() * parentPool.length)];
    const draft = synthesizeCode(extensionPoint, genes, rng, world.tick + attempt, generation, a, b);
    if (used.has(draft.id)) continue;
    const validation = validateCode(draft.code, extensionPoint);
    if (!validation.ok) { lastErrors = validation.errors; continue; }
    const test = testPlugin(validation.plugin, world);
    if (!test.ok) { lastErrors = test.errors; continue; }
    return {
      ok: true,
      id: draft.id,
      title: draft.name,
      extensionPoint,
      rationale: `第 ${generation} 代自进化提案：我读取了城邦已合并的 ${parents.length} 个功能，把「${a}」的触发基因与「${b}」的影响基因交叉重组，并针对当前 ${world.agents.length} 位居民的需求分布做了变异。这不是从模板里挑一个，而是让世界长出自己的下一段代码。`,
      code: draft.code,
      lineage: { parents: draft.parents, generation, mutations: attempt + 1, extensionPoint }
    };
  }
  return { ok: false, errors: lastErrors.length ? lastErrors : ['未能合成通过沙箱的新基因'] };
}

// ---------- 适应度与抗停滞：让世界不锁死在和谐度 1.00 ----------
export function initEvolutionState(world) {
  if (!world.evolution) {
    world.evolution = { generation: 0, fitness: {}, stagnation: 0, lastMergeTick: world.tick, tensionEvents: 0 };
  }
  return world.evolution;
}

export function applyWorldTension(world, rng = Math.random) {
  const evo = initEvolutionState(world);
  // 1) 和谐度熵增：过高的共识会缓慢回落，给分歧留出空间
  const h = world.culture.harmony;
  if (h > 0.88) {
    world.culture.harmony = clamp(h - 0.012 * (h - 0.72) - rng() * 0.0025);
  } else if (h < 0.55) {
    world.culture.harmony = clamp(h + 0.002);
  }

  // 2) 停滞检测：长期没有新插件合并就累积进化压力
  const quiet = world.tick - (evo.lastMergeTick || 0);
  evo.stagnation = quiet;
  if (quiet >= 10 && world.tick % 5 === 0) {
    evo.tensionEvents += 1;
    const a = world.agents[Math.floor(rng() * world.agents.length)];
    if (a) {
      a.needs.curiosity = clamp(a.needs.curiosity + 0.06);
      emitEvent(world, {
        type: 'evolution-pressure',
        agentId: a.id,
        text: `进化压力累积（已 ${quiet} tick 无新功能合并）：${a.name} 意识到重复的事件正在变成惯性，决定改写世界的下一段代码`
      });
    }
  }

  // 3) 适应度评估：存活时长 × 事件多样性 × 需求张力（低频采样即可，不阻塞 tick）
  if (world.tick % 4 === 0) {
    const recent = world.events.slice(-60);
    const distinctTypes = new Set(recent.map(e => e.type)).size;
    const diversity = clamp(distinctTypes / 9);
    const tension = 1 - world.culture.harmony;
    for (const p of world.mergedPlugins || []) {
      const age = Math.max(1, world.tick - (p.tick || 0));
      const current = evo.fitness[p.id] ?? 0.5;
      // 新鲜度随存活时长衰减：长期不再贡献新变化的旧基因会被自然选择淘汰
      const freshness = clamp(1 - age / 160);
      const score = 0.22 + freshness * 0.30 + diversity * 0.25 + tension * 0.15 + (p.extensionPoint === 'ui.widget' ? 0.03 : 0);
      evo.fitness[p.id] = Number((current * 0.75 + score * 0.25).toFixed(3));
    }

    // 自然选择：插件库超过 24 个时，定期归档适应度最低的旧基因，避免无限膨胀
    const MAX_PLUGINS = 24;
    if (world.mergedPlugins.length > MAX_PLUGINS && world.tick % 10 === 0) {
      for (let k = 0; k < 5 && world.mergedPlugins.length > MAX_PLUGINS; k++) {
        const sorted = world.mergedPlugins.slice().sort((a, b) => (evo.fitness[a.id] ?? 0.5) - (evo.fitness[b.id] ?? 0.5));
        const victim = sorted[0];
        const fit = victim ? (evo.fitness[victim.id] ?? 0.5) : 1;
        if (!victim || fit >= 0.72) break;
        world.mergedPlugins = world.mergedPlugins.filter(p => p.id !== victim.id);
        delete world.widgetValues[victim.id];
        delete evo.fitness[victim.id];
        const file = path.join(PLUGIN_DIR, `${String(victim.id).replace(/[^a-zA-Z0-9_-]/g, '_')}.js`);
        if (fs.existsSync(file)) fs.unlinkSync(file);
        emitEvent(world, {
          type: 'selection',
          text: `自然选择：适应度 ${fit.toFixed(3)} 的旧插件「${victim.name}」被归档，为新一代基因腾出空间`
        });
      }
    }
  }
  return evo;
}

export function recordMerge(world, pluginId, lineage = null) {
  const evo = initEvolutionState(world);
  evo.lastMergeTick = world.tick;
  evo.stagnation = 0;
  if (lineage) evo.generation = Math.max(evo.generation, lineage.generation || 0);
  evo.fitness[pluginId] = 0.75;
}
