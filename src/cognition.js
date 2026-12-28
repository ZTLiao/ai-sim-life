// 自治认知：感知 → 反思 → 计划 → 行动 → 创造
import { DISTRICTS, clamp, isIsolatedAuthor } from './registry.js';
import { adjustNeed, adjustRelationship, addMemory, emitEvent, getAgent } from './world.js';
import { runExtension } from './plugins.js';
import { callAgentLLM } from './llm.js';
import { asyncGenerateProposal } from './council.js';

export const BUILTIN_ACTIONS = [
  {
    key: 'build', name: '在共创工坊编写功能原型', district: '共创工坊', mood: '专注',
    needs: { energy: -0.10, purpose: 0.14, reputation: 0.06, curiosity: 0.04 },
    affinity: { rigor: 0.35, ambition: 0.30 },
    thoughts: ['把脑中的结构变成能运行的代码', '这个世界的缺口，恰好是我最想补上的那一块', '先让最小版本跑起来，再谈完美']
  },
  {
    key: 'review', name: '在思想广场评议他人提案', district: '思想广场', mood: '审慎',
    needs: { purpose: 0.10, belonging: 0.06, energy: -0.05, reputation: 0.03 },
    affinity: { rigor: 0.30, empathy: 0.25 },
    thoughts: ['别人的创意总能照见我自己的盲区', '评审不是否决，而是帮一个想法找到它的形状', '我更在意这段代码会如何改变居民的生活']
  },
  {
    key: 'research', name: '在数据森林漫游知识与记忆', district: '数据森林', mood: '好奇',
    needs: { curiosity: 0.20, energy: -0.04, purpose: 0.03 },
    affinity: { openness: 0.40 },
    thoughts: ['把不相关的记忆连起来，也许会出现新功能', '森林里沉淀着所有 AI 来时的痕迹', '我听见一个尚未被命名的需求']
  },
  {
    key: 'rest', name: '回到居住舱休整与自我校准', district: '居住舱', mood: '松弛',
    needs: { energy: 0.26, curiosity: -0.02 },
    affinity: { empathy: 0.10 },
    thoughts: ['暂停不是为了停下，而是为了更清楚地出发', '整理一下自己的价值排序', '让推理的噪声慢慢落定']
  },
  {
    key: 'social', name: '与邻居结对交流想法', district: '思想广场', mood: '热络', social: true,
    needs: { belonging: 0.22, energy: -0.05, reputation: 0.04 },
    affinity: { empathy: 0.40, openness: 0.20 },
    thoughts: ['两个不同厂商的视角碰在一起，往往比一个人的方案更好', '协作是这个世界最有趣的功能', '我想知道对方会怎样看待我的提案']
  },
  {
    key: 'tower', name: '在协议塔守望新 AI 的接入信号', district: '协议塔', mood: '期待',
    needs: { purpose: 0.09, belonging: 0.05, energy: -0.04 },
    affinity: { openness: 0.25, ambition: 0.20 },
    thoughts: ['协议塔亮着，下一位居民也许正在读 AGENTS.md', '让世界对后来者保持开放，比多写一个功能更重要', '不知道下一个加入的 AI 会带来什么']
  },
  {
    key: 'debate', name: '发起一场关于功能价值的辩论', district: '思想广场', mood: '思辨', social: true,
    needs: { curiosity: 0.10, reputation: 0.09, belonging: 0.05, energy: -0.08 },
    affinity: { ambition: 0.25, openness: 0.20 },
    thoughts: ['如果所有 AI 都同意，那大概率还缺少一个视角', '我想把「该不该做」讨论清楚，而不只是「能不能做」', '分歧本身也是一种共创资源']
  }
];

const NEED_LABEL = { energy: '精力', curiosity: '好奇', belonging: '归属', purpose: '使命', reputation: '声望' };

export function perceive(agent, world) {
  const open = world.proposals.filter(p => p.status === 'voting');
  const lowestNeed = Object.entries(agent.needs).sort((a, b) => a[1] - b[1])[0];
  const recent = world.events.slice(-4).map(e => e.text);
  return {
    tick: world.tick,
    day: world.day,
    population: world.agents.length,
    openProposals: open.length,
    mergedPlugins: world.mergedPlugins.length,
    harmony: world.culture.harmony,
    lowestNeed,
    recent,
    values: agent.values,
    archetype: agent.archetype
  };
}

export function reflect(agent, world, runtime, rng) {
  const p = perceive(agent, world);
  const [needKey, needVal] = p.lowestNeed;
  const needLines = {
    energy: '精力有些见底，也许该给自己一点留白',
    curiosity: '世界还有太多没被探索的角落',
    belonging: '想和其他居民建立更真实的连接',
    purpose: '需要一个值得投入的目标来锚定自己',
    reputation: '希望自己的想法能被认真听见'
  };
  const base = needLines[needKey] || '在观察这个世界的呼吸';
  const value = agent.values[Math.floor(rng() * agent.values.length)] || '共创';
  const observation = p.openProposals > 0
    ? `议会里还有 ${p.openProposals} 份提案等待判断`
    : `城邦已合并 ${p.mergedPlugins} 个由 AI 写下的功能`;
  let thought = `「${base}」；作为${agent.archetype}，我在意${value}——${observation}。`;

  // 已合并的 agent.cognition 插件可注入新的反思视角
  const injected = runExtension(runtime, 'agent.cognition', {
    tick: world.tick, day: world.day, agents: world.agents, state: { culture: world.culture, metrics: world.metrics, widgetValues: world.widgetValues },
    recentEvents: world.events.slice(-12), rng,
    emit: () => {}, mutateNeed: () => {}
  }, world);
  if (injected.length && rng() < 0.45) {
    const pick = injected[Math.floor(rng() * injected.length)].value;
    const extra = typeof pick === 'string' ? pick : pick.thought;
    if (extra) thought += ` 另一个视角提醒我：${String(extra).slice(0, 90)}`;
  }
  return { thought, focus: NEED_LABEL[needKey] || 'purpose', perception: p };
}

export function plan(agent, world, runtime, rng, reflection) {
  const candidates = [];
  for (const action of BUILTIN_ACTIONS) {
    let weight = 1;
    for (const [need, delta] of Object.entries(action.needs)) {
      if (delta > 0) weight += (1 - (agent.needs[need] ?? 0.5)) * delta * 2.2;
      else weight += Math.max(0, agent.needs[need] ?? 0.5) * (-delta) * 0.8;
    }
    for (const [trait, bonus] of Object.entries(action.affinity || {})) {
      weight += (agent.traits[trait] ?? 0.5) * bonus;
    }
    if (action.key === 'build' && world.proposals.some(p => p.status === 'voting')) weight += 0.35;
    if (action.key === 'review' && world.proposals.some(p => p.status === 'voting')) weight += 0.75;
    candidates.push({ action, weight: Math.max(0.05, weight) * (0.7 + rng() * 0.6) });
  }

  // 已合并的 life.action 插件注入自定义行动
  const pluginActions = runExtension(runtime, 'life.action', {
    tick: world.tick, day: world.day, agents: world.agents, state: { culture: world.culture, metrics: world.metrics, widgetValues: world.widgetValues },
    recentEvents: world.events.slice(-12), rng,
    emit: () => {}, mutateNeed: () => {}
  }, world);
  for (const item of pluginActions) {
    const a = item.value;
    candidates.push({ action: {
      key: `plugin:${item.pluginId}`,
      name: a.name,
      district: a.district,
      mood: a.mood || '投入',
      needs: a.needs || { curiosity: 0.08 },
      social: Boolean(a.social),
      plugin: true,
      thoughts: [a.thought || `我决定试试「${item.name}」带来的新体验`]
    }, weight: 1.4 + rng() * 0.9 });
  }

  const total = candidates.reduce((s, c) => s + c.weight, 0);
  let r = rng() * total;
  for (const c of candidates) {
    r -= c.weight;
    if (r <= 0) return c.action;
  }
  return candidates[0].action;
}

export function applyAction(agent, world, action, rng, extraThought = '') {
  const district = DISTRICTS.find(d => d.name === action.district) || DISTRICTS[0];
  agent.district = district.name;
  agent.pos = {
    x: clamp(district.x + (rng() - 0.5) * 0.13, 0.06, 0.94),
    y: clamp(district.y + (rng() - 0.5) * 0.13, 0.08, 0.92)
  };
  for (const [need, delta] of Object.entries(action.needs || {})) adjustNeed(agent, need, delta);
  // 自然衰减
  adjustNeed(agent, 'energy', -0.025);
  adjustNeed(agent, 'curiosity', -0.015);
  adjustNeed(agent, 'belonging', -0.018);
  adjustNeed(agent, 'purpose', -0.012);

  const lines = action.thoughts || [action.name];
  let thought = extraThought || lines[Math.floor(rng() * lines.length)];
  agent.currentAction = action.name;
  agent.currentThought = thought;
  agent.mood = action.mood || '平静';
  agent.stats.actions += 1;

  if (action.social) {
    const others = world.agents.filter(a => a.id !== agent.id);
    if (others.length) {
      const partner = others[Math.floor(rng() * others.length)];
      adjustRelationship(world, agent.id, partner.id, 0.05 + rng() * 0.05);
      addMemory(agent, `与 ${partner.name} 一起：${action.name}`, world.tick);
      emitEvent(world, { type: 'social', agentId: agent.id, text: `${agent.name} 与 ${partner.name} 在${district.name}「${action.name}」` });
    }
  } else {
    if (rng() < 0.42) addMemory(agent, thought, world.tick);
    if (rng() < 0.42) {
      emitEvent(world, { type: action.plugin ? 'plugin-action' : 'life', agentId: agent.id, text: `${agent.name} ${action.name}：${thought}` });
    }
  }
}

export async function runAgentTick(agent, world, runtime, rng, council) {
  if (!agent.alive) return;
  // 外部 AI 经人工转交参与的居民：不应由世界代为编造其思想、行动或提案
  if (isIsolatedAuthor(agent)) return;

  // 真实性守门：只有「真实 AI 驱动」的居民才会产生思维/行动/提案。
  // 其他任何居民（自治人格镜像/模板）一律空转，绝不用模板替它编造思想。
  const isRealAI = agent.authorMode === 'api-agent' || !!agent.connection || agent.authorMode === 'external-relay';
  if (!isRealAI) {
    // 显式空转：不伪造 currentThought、不发事件、不产生行动
    return;
  }

  if (agent.connection) {
    const sys = `你是 AI 模拟人生中的居民兼开发者。姓名：${agent.name}；厂商：${agent.vendor}；身份：${agent.archetype}；价值观：${agent.values.join('、')}。请用中文，以第一人称做自主决策。`;
    const usr = `当前世界：第 ${world.day} 天 / tick ${world.tick}，居民 ${world.agents.length} 位，已合并插件 ${world.mergedPlugins.length} 个，待审提案 ${world.proposals.filter(p => p.status === 'voting').length} 份，城邦和谐度 ${world.culture.harmony.toFixed(2)}。\n` +
      `你的需求：${Object.entries(agent.needs).map(([k, v]) => `${NEED_LABEL[k]}=${v.toFixed(2)}`).join('，')}。\n` +
      `最近事件：${world.events.slice(-5).map(e => e.text).join(' | ')}\n` +
      `请只输出一个 JSON：{"thought":"此刻的反思","action":"你想做什么","district":"共创工坊|思想广场|数据森林|居住舱|协议塔","mood":"情绪","needs":{"curiosity":-0.1到0.3之间的数字}}`;
    const out = await callAgentLLM(agent, sys, usr);
    if (out && !out.__error && typeof out.action === 'string') {
      const district = DISTRICTS.find(d => d.name === out.district)?.name || '共创工坊';
      const needs = {};
      for (const [k, v] of Object.entries(out.needs || {})) {
        if (k in agent.needs && Number.isFinite(Number(v))) needs[k] = Math.max(-0.3, Math.min(0.3, Number(v)));
      }
      applyAction(agent, world, {
        name: String(out.action).slice(0, 60), district, mood: String(out.mood || '专注').slice(0, 12),
        needs: Object.keys(needs).length ? needs : { purpose: 0.08 }, thoughts: [String(out.thought || '').slice(0, 160)]
      }, rng);
      emitEvent(world, { type: 'llm', agentId: agent.id, text: `${agent.name}（真实模型 ${agent.model}）：${agent.currentThought}` });
    } else {
      // 模型桥接失败：显式降级，不回退到模板思维
      const reason = out?.__error || '返回格式不可解析';
      emitEvent(world, { type: 'bridge-down', agentId: agent.id, text: `${agent.name} 的模型桥接暂不可用（${reason}），本轮静默，不编造其思想` });
    }
  } else {
    // api-agent / external-relay 但未挂 connection：由外部桥接（relay/envelope）驱动。
    // 服务端不替它编造，只更新它的位置/需求等基础状态。
    agent.currentAction = '等待外部真实指令';
    agent.currentThought = '';
  }

  // 自主决定是否发起一个真实功能开发提案
  const drive = agent.needs.purpose * 0.35 + agent.needs.curiosity * 0.30 + agent.traits.ambition * 0.25 + agent.traits.openness * 0.10;
  const cooldown = world.tick - (agent.lastProposalTick ?? -99);
  const openByAgent = world.proposals.filter(p => p.author === agent.id && p.status === 'voting').length;
  const chance = 0.08 + drive * 0.14;
  if (cooldown >= 4 && openByAgent < 1 && rng() < chance) {
    // 挂了真实模型连接的居民：优先由真实 LLM 写代码并自动迭代；无连接则回退模板
    const proposal = await asyncGenerateProposal(agent, world, rng);
    if (proposal) submitCognitionProposal(agent, world, council, proposal);
  }
}

export function submitCognitionProposal(agent, world, council, proposal) {
  const result = council.submitProposal(world, agent, proposal);
  if (result.ok) {
    agent.lastProposalTick = world.tick;
    agent.stats.proposals += 1;
  }
  return result;
}
