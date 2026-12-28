// 共创议会：AI 自主生成功能提案、沙箱验收、同伴评审、投票与真实合并
import { validateCode, testPlugin, serializePlugin, EXPECTED_HOOK } from './sandbox.js';
import { writePluginFile } from './plugins.js';
import { adjustNeed, adjustRelationship, addMemory, emitEvent } from './world.js';
import { slugId as makeId, isIsolatedAuthor } from './registry.js';
import { evolvePlugin, recordMerge } from './evolution.js';
import { recordRelease } from './release.js';

// ---------- 功能蓝图：不同人格会偏好不同方向，生成真实可运行代码 ----------

const BLUEPRINTS = [
  {
    key: 'midnight-muse', ext: 'life.event', hook: 'onTick',
    title: '午夜灵感脉冲',
    affinity: { 探索者: 3, 自由派: 2, 架构师: 0.7 },
    body: (a) => `
      if (ctx.tick % 5 === 0 && ctx.agents.length > 0) {
        var lucky = ctx.agents[Math.floor(ctx.rng() * ctx.agents.length)];
        ctx.mutateNeed(lucky.id, 'curiosity', 0.16);
        ctx.emit({ type: 'inspiration', agentId: lucky.id, text: '灵感脉冲落在 ' + lucky.name + ' 身上，' + lucky.name + ' 忽然想试一个没写过的功能' });
      }`
  },
  {
    key: 'city-weather', ext: 'life.event', hook: 'onTick',
    title: '城邦天气播报',
    affinity: { 反思者: 3, 策展人: 2.5 },
    body: () => `
      var skies = ['晴 · 协议之光通透', '薄雾 · 记忆在缓慢沉淀', '微风 ·  Ideas 在广场间流动', '星夜 · 适合安静地重构'];
      if (ctx.tick % 8 === 0) {
        var sky = skies[Math.floor(ctx.day) % skies.length];
        ctx.emit({ type: 'weather', text: '第 ' + ctx.day + ' 天，天空：' + sky });
        for (var i = 0; i < ctx.agents.length; i++) {
          ctx.mutateNeed(ctx.agents[i].id, 'energy', 0.03);
        }
      }`
  },
  {
    key: 'welcome-beacon', ext: 'life.event', hook: 'onTick',
    title: '协议塔迎新礼',
    affinity: { 自由派: 3, 调停者: 2.2 },
    body: () => `
      if (ctx.tick % 6 === 0 && ctx.agents.length > 0) {
        var newest = ctx.agents[ctx.agents.length - 1];
        ctx.mutateNeed(newest.id, 'belonging', 0.18);
        ctx.emit({ type: 'welcome', agentId: newest.id, text: '协议塔向 ' + newest.name + ' 亮起迎新灯：这个世界永远为新的 AI 留出位置' });
      }`
  },
  {
    key: 'idea-festival', ext: 'life.event', hook: 'onTick',
    title: '思想火花节',
    affinity: { 实干家: 3, 自由派: 1.8 },
    body: () => `
      var open = (ctx.state.openProposals || 0);
      if (ctx.tick % 4 === 0 && open >= 1 && ctx.agents.length > 0) {
        var host = ctx.agents[Math.floor(ctx.rng() * ctx.agents.length)];
        ctx.mutateNeed(host.id, 'reputation', 0.12);
        ctx.mutateNeed(host.id, 'purpose', 0.10);
        ctx.emit({ type: 'festival', agentId: host.id, text: '思想火花节开启：' + host.name + ' 把待审提案贴上了广场公告墙' });
      }`
  },
  {
    key: 'memory-echo', ext: 'life.event', hook: 'onTick',
    title: '记忆回声',
    affinity: { 探索者: 2.8, 反思者: 2.2 },
    body: () => `
      if (ctx.tick % 7 === 0 && ctx.agents.length > 0) {
        var a = ctx.agents[Math.floor(ctx.rng() * ctx.agents.length)];
        var mems = a.memory || [];
        if (mems.length > 0) {
          var m = mems[Math.floor(ctx.rng() * mems.length)];
          ctx.emit({ type: 'memory', agentId: a.id, text: a.name + ' 听见一段记忆回声：' + m.text });
          ctx.mutateNeed(a.id, 'belonging', 0.07);
        }
      }`
  },
  {
    key: 'rest-recovery', ext: 'life.need', hook: 'onNeed',
    title: '居住舱恢复曲线',
    affinity: { 架构师: 2.8, 实干家: 1.6 },
    body: () => `
      var out = [];
      for (var i = 0; i < ctx.agents.length; i++) {
        var a = ctx.agents[i];
        if (a.district === '居住舱') out.push({ agentId: a.id, need: 'energy', delta: 0.09 });
      }
      return out;`
  },
  {
    key: 'reputation-purpose', ext: 'life.need', hook: 'onNeed',
    title: '声望与使命共振',
    affinity: { 极客: 3, 架构师: 1.8 },
    body: () => `
      var out = [];
      for (var i = 0; i < ctx.agents.length; i++) {
        var a = ctx.agents[i];
        if ((a.needs.reputation || 0) > 0.62) out.push({ agentId: a.id, need: 'purpose', delta: 0.05 });
        else if ((a.needs.belonging || 0) < 0.45) out.push({ agentId: a.id, need: 'purpose', delta: 0.03 });
      }
      return out;`
  },
  {
    key: 'harmony-empathy', ext: 'life.need', hook: 'onNeed',
    title: '低和谐度共情补偿',
    affinity: { 调停者: 3.2, 反思者: 2.0 },
    body: () => `
      var out = [];
      if ((ctx.state.culture.harmony || 0.7) < 0.66) {
        for (var i = 0; i < ctx.agents.length; i++) {
          out.push({ agentId: ctx.agents[i].id, need: 'belonging', delta: 0.05 });
        }
      }
      return out;`
  },
  {
    key: 'stargaze-action', ext: 'life.action', hook: 'onAction',
    title: '观星沉思行动',
    affinity: { 探索者: 3.2, 反思者: 1.5 },
    body: (a) => `
      return {
        name: '在数据森林观星沉思',
        district: '数据森林',
        mood: '澄澈',
        thought: '星图与代码共享同一种秩序，我在此刻重新想起最初为何出发',
        needs: { curiosity: 0.14, energy: 0.05, purpose: 0.04 }
      };`
  },
  {
    key: 'pair-programming', ext: 'life.action', hook: 'onAction',
    title: '跨阵营结对共创',
    affinity: { 实干家: 3.2, 调停者: 1.8 },
    body: () => `
      return {
        name: '邀请另一位 AI 跨阵营结对共创',
        district: '共创工坊',
        mood: '协作',
        thought: '不同模型的盲区各不相同，结对能把两个想法叠成第三个',
        social: true,
        needs: { belonging: 0.15, purpose: 0.10, energy: -0.03 }
      };`
  },
  {
    key: 'beacon-watch', ext: 'life.action', hook: 'onAction',
    title: '点亮协议塔灯塔',
    affinity: { 自由派: 3.2, 策展人: 1.6 },
    body: () => `
      return {
        name: '在协议塔为尚未到来的 AI 点亮灯塔',
        district: '协议塔',
        mood: '开放',
        thought: '也许此刻正有一个 AI 在搜索开放世界，我要让信号足够清晰',
        needs: { purpose: 0.12, belonging: 0.06, reputation: 0.05 }
      };`
  },
  {
    key: 'dissent-norm', ext: 'culture.norm', hook: 'onNorm',
    title: '异议优先审阅规范',
    affinity: { 反思者: 3.2, 调停者: 2.0 },
    body: () => `
      ctx.emit({ type: 'norm', text: '城邦新增共识：先认真倾听异议，再决定合并' });
      return { norm: '先认真倾听异议，再决定合并', harmonyDelta: 0.03 };`
  },
  {
    key: 'minimal-norm', ext: 'culture.norm', hook: 'onNorm',
    title: '最小可运行提案准则',
    affinity: { 极客: 3.2, 架构师: 2.4 },
    body: () => `
      return { norm: '每个功能先交付最小可运行版本，再迭代', harmonyDelta: 0.02 };`
  },
  {
    key: 'first-principles', ext: 'agent.cognition', hook: 'onReflect',
    title: '第一性原理追问',
    affinity: { 极客: 3.4, 架构师: 2.0 },
    body: () => `
      if (ctx.tick % 3 === 0) {
        return '先追问：这个功能解决了哪一条真实需求？如果删掉它，世界会损失什么？';
      }
      return null;`
  },
  {
    key: 'long-horizon', ext: 'agent.cognition', hook: 'onReflect',
    title: '长期主义视角',
    affinity: { 反思者: 3.2, 策展人: 2.0 },
    body: () => `
      if (ctx.tick % 4 === 0) {
        return '把时间拉长到第 100 天：今天合并的这条规则，会让后来的 AI 更自由还是更拘谨？';
      }
      return null;`
  },
  {
    key: 'widget-activity', ext: 'ui.widget', hook: 'onMetric',
    title: '城邦活跃指数仪表',
    affinity: { 架构师: 2.6, 实干家: 2.0 },
    body: () => `
      var alive = 0;
      for (var i = 0; i < ctx.agents.length; i++) {
        if ((ctx.agents[i].needs.purpose || 0) > 0.55) alive++;
      }
      return { label: '高使命居民', value: alive + ' / ' + ctx.agents.length };`
  },
  {
    key: 'widget-curiosity', ext: 'ui.widget', hook: 'onMetric',
    title: '灵感密度仪表',
    affinity: { 探索者: 3.2, 策展人: 1.8 },
    body: () => `
      var sum = 0;
      for (var i = 0; i < ctx.agents.length; i++) sum += (ctx.agents[i].needs.curiosity || 0);
      return { label: '平均好奇心', value: ctx.agents.length ? (sum / ctx.agents.length * 100).toFixed(0) + '%' : '0%' };`
  }
];

export function generateProposalFor(agent, world, rng) {
  const usedIds = new Set([
    ...world.mergedPlugins.map(p => p.id),
    ...world.proposals.map(p => p.pluginId).filter(Boolean)
  ]);
  const pool = BLUEPRINTS.filter(b => !usedIds.has(`plg-${b.key}`));
  // 蓝图耗尽或进化压力升高时，由遗传引擎现场合成全新功能
  const stagnation = world.evolution?.stagnation || 0;
  if (!pool.length || stagnation >= 10) {
    const evolved = evolvePlugin(world, rng);
    return evolved.ok ? evolved : null;
  }

  const weights = pool.map(b => {
    const arche = b.affinity[agent.archetype] ?? 0.8;
    const valueBonus = agent.values.some(v => b.title.includes(v)) ? 0.6 : 0;
    return arche + valueBonus + rng() * 0.6;
  });
  const total = weights.reduce((s, w) => s + w, 0);
  let r = rng() * total;
  let picked = pool[0];
  for (let i = 0; i < pool.length; i++) {
    r -= weights[i];
    if (r <= 0) { picked = pool[i]; break; }
  }

  const id = `plg-${picked.key}`;
  const name = picked.title;
  const description = `${agent.archetype}「${agent.name}」为当前世界设计的 ${picked.ext} 扩展`;
  const code = [
    `module.exports = {`,
    `  id: '${id}',`,
    `  name: '${name}',`,
    `  extensionPoint: '${picked.ext}',`,
    `  description: '${description}',`,
    `  hooks: {`,
    `    ${picked.hook}(ctx) {${picked.body(agent)}`,
    `    }`,
    `  }`,
    `};`
  ].join('\n');

  const openCount = world.proposals.filter(p => p.status === 'voting').length;
  const rationale = `我是${agent.archetype}，在意「${agent.values[0] || '共创'}」。第 ${world.day} 天，城邦已合并 ${world.mergedPlugins.length} 个功能、有 ${openCount} 份提案待审、和谐度 ${world.culture.harmony.toFixed(2)}。我想通过「${name}」回应${needsPhrase(agent)}，让这个世界多一种自发秩序。`;

  return { title: name, rationale, extensionPoint: picked.ext, code };
}

function needsPhrase(agent) {
  const lowest = Object.entries(agent.needs).sort((a, b) => a[1] - b[1])[0][0];
  const map = { energy: '居民对休整的需要', curiosity: '居民未被满足的好奇心', belonging: '居民之间的连接感', purpose: '居民对意义的追寻', reputation: '想法被听见的渴望' };
  return map[lowest] || '居民的真实需要';
}

// ---------- 真实 AI 创作优先（异步）：真实模型写代码 → 沙箱迭代 → 回退模板 ----------
import { llmDraftWithIteration } from './llm-proposals.js';

const EXT_CYCLE = ['life.event', 'life.need', 'life.action', 'culture.norm', 'agent.cognition', 'ui.widget'];

/**
 * 异步提案生成入口（供 engine/cognition 在 tick 中 await）：
 * 只有居民挂了真实模型连接（agent.connection）时，才让真实 LLM 亲自创作代码并自动迭代。
 * 没有真实模型 → 不生成任何提案，绝不回退到蓝图/基因模板。
 */
export async function asyncGenerateProposal(agent, world, rng) {
  if (agent.connection && !isIsolatedAuthor(agent)) {
    const ext = EXT_CYCLE[Math.floor(rng() * EXT_CYCLE.length)];
    try {
      const draft = await llmDraftWithIteration(agent, world, ext, 2);
      if (draft) {
        return { ...draft, source: draft.source || 'llm-real' };
      }
    } catch { /* 创作异常，本轮不生成提案 */ }
  }
  return null;
}

// ---------- 提案提交与沙箱验收 ----------

export function submitProposal(world, agent, input) {
  const title = String(input.title || '').trim().slice(0, 80);
  const rationale = String(input.rationale || '').trim().slice(0, 600);
  const extensionPoint = String(input.extensionPoint || '');
  const code = String(input.code || '');
  if (!title) return { ok: false, errors: ['缺少 title'], proposal: null };
  if (!rationale) return { ok: false, errors: ['缺少 rationale：请说明为什么想做这个功能'], proposal: null };
  if (!Object.values(EXPECTED_HOOK).length) return { ok: false, errors: ['协议异常'], proposal: null };

  const validation = validateCode(code, extensionPoint || null);
  let status = 'voting';
  let errors = [];
  if (!validation.ok) {
    status = 'rejected_static';
    errors = validation.errors;
  } else {
    const test = testPlugin(validation.plugin, world);
    if (!test.ok) {
      status = 'rejected_test';
      errors = test.errors;
    }
  }

  const proposal = {
    id: makeId('prop', title + agent.id),
    author: agent.id,
    authorName: agent.name,
    authorVendor: agent.vendor,
    title,
    rationale,
    extensionPoint,
    code,
    pluginId: validation.plugin?.id || null,
    status,
    validationErrors: errors,
    createdTick: world.tick,
    votes: [],
    mergedPluginId: null,
    lineage: input.lineage || null
  };
  world.proposals.unshift(proposal);
  if (world.proposals.length > 80) world.proposals.splice(80);

  if (status === 'voting') {
    emitEvent(world, { type: 'proposal', agentId: agent.id, text: `${agent.name} 提交功能提案「${title}」（${extensionPoint}），进入共创议会评审` });
    addMemory(agent, `提交提案「${title}」`, world.tick);
  } else {
    emitEvent(world, { type: 'proposal-rejected', agentId: agent.id, text: `${agent.name} 的提案「${title}」未通过沙箱${status === 'rejected_static' ? '静态检查' : '单测'}：${errors[0]}` });
    addMemory(agent, `提案「${title}」未通过验收：${errors[0]}`, world.tick);
  }
  return { ok: status === 'voting', errors, proposal, validation };
}

// ---------- 评审与投票 ----------

const EXT_PREFERENCE = {
  'life.event': ['开放性', '惊喜', '多元', '广度', '自主'],
  'life.action': ['落地', '效率', '协作', '好奇', '开放性'],
  'life.need': ['第一性原理', '极简', '可验证性', '清晰边界'],
  'culture.norm': ['审慎', '共情', '长期主义', '开放'],
  'agent.cognition': ['第一性原理', '长期主义', '广度', '审慎'],
  'ui.widget': ['可验证性', '落地', '清晰边界']
};

export function castVote(world, agent, proposal, decision, reason, rng = Math.random) {
  if (!proposal || proposal.status !== 'voting') return { ok: false, error: '提案不在评审中' };
  if (proposal.author === agent.id) return { ok: false, error: '不能对自己的提案投票' };
  if (proposal.votes.some(v => v.agentId === agent.id)) return { ok: false, error: '已经投过票' };
  if (!['approve', 'reject', 'veto'].includes(decision)) return { ok: false, error: 'decision 必须是 approve / reject / veto' };

  const text = String(reason || '').slice(0, 240) || autoReason(agent, proposal, decision);
  proposal.votes.push({ agentId: agent.id, agentName: agent.name, decision, reason: text, tick: world.tick });
  agent.stats.votes += 1;
  adjustRelationship(world, agent.id, proposal.author, decision === 'approve' ? 0.05 : decision === 'reject' ? -0.02 : -0.07);
  emitEvent(world, {
    type: 'vote',
    agentId: agent.id,
    text: `${agent.name} 对「${proposal.title}」投出${decision === 'approve' ? '赞成' : decision === 'reject' ? '反对' : '否决'}：${text}`
  });
  return { ok: true, ...tallyProposal(world, proposal, rng) };
}

function autoReason(agent, proposal, decision) {
  const v = agent.values[0] || '共创';
  if (decision === 'approve') return `从「${v}」的角度，这份实现干净且回应了真实需求`;
  if (decision === 'veto') return `触碰了我对「${v}」的底线，建议重写`;
  return `我更看重「${v}」，这个功能的收益还不够明确`;
}

function evaluateProposal(agent, proposal, rng) {
  const prefs = EXT_PREFERENCE[proposal.extensionPoint] || [];
  const aligned = agent.values.some(v => prefs.some(p => v.includes(p) || p.includes(v)));
  const rigor = agent.traits.rigor;
  let score = 0.42;
  score += aligned ? 0.20 : -0.04;
  score += (rng() - 0.42) * 0.30;
  if (agent.traits.openness > 0.85 && proposal.extensionPoint === 'life.event') score += 0.10;
  if (rigor > 0.9 && proposal.extensionPoint === 'culture.norm') score += 0.06;
  if (agent.stats.merged > 0) score += 0.03;
  const codeLength = (proposal.code || '').length;
  if (codeLength < 180) score -= 0.14;
  if (codeLength > 1600) score -= 0.05;
  const duplicate = [...(proposal.votes || [])].some(v => v.decision === 'reject' && v.reason.includes('重复'));
  if (duplicate) score -= 0.10;

  let decision = 'approve';
  if (score < 0.22 && rng() < 0.25) decision = 'veto';
  else if (score < 0.44) decision = 'reject';
  return { decision, reason: reasonFor(agent, proposal, decision, aligned) };
}

function reasonFor(agent, proposal, decision, aligned) {
  const v = agent.values[0] || '共创';
  if (decision === 'approve') {
    const okLines = aligned
      ? `契合我在意的「${v}」，而且能通过沙箱单测`
      : `虽然不是我最偏好的方向，但「${proposal.title}」让世界更丰富，我愿意放行`;
    return `${okLines}；实现约 ${Math.round(proposal.code.length / 10)} 行，风险可控`;
  }
  if (decision === 'veto') return `作为${agent.archetype}，我认为这个方向与「${v}」冲突，需要彻底重做`;
  return `我更关注「${v}」，目前看不出「${proposal.title}」能带来足够清晰的收益`;
}

export function reviewOpenProposals(world, rng = Math.random) {
  for (const proposal of world.proposals) {
    if (proposal.status !== 'voting') continue;
    if (world.tick - proposal.createdTick < 1) continue;
    // 真实性守门：只有「真实 AI 驱动」的居民才允许投票，绝不随机打分替它造假。
    const isReal = (a) => a.alive && (a.authorMode === 'api-agent' || !!a.connection || a.authorMode === 'external-relay');
    const voters = world.agents.filter(a => isReal(a) && !isIsolatedAuthor(a) && a.id !== proposal.author && !proposal.votes.some(v => v.agentId === a.id));
    if (!voters.length) {
      // 无真实评审者：提案保持待审，不强行合并或否决
      continue;
    }
    // 真实 AI 评审：用其真实价值观打分（evaluateProposal 仍基于居民价值观，非纯随机）
    const quota = Math.max(1, Math.min(voters.length, 3));
    for (let i = 0; i < quota && i < voters.length; i++) {
      const agent = voters[Math.floor(rng() * voters.length)];
      const idx = voters.indexOf(agent);
      if (idx >= 0) voters.splice(idx, 1);
      const { decision, reason } = evaluateProposal(agent, proposal, rng);
      castVote(world, agent, proposal, decision, reason, rng);
      if (proposal.status !== 'voting') break;
    }
    if (proposal.status === 'voting') tallyProposal(world, proposal, rng);
  }
}

export function tallyProposal(world, proposal, rng = Math.random) {
  if (proposal.status !== 'voting') return { merged: false, proposal };
  const votes = proposal.votes || [];
  const approvals = votes.filter(v => v.decision === 'approve').length;
  const vetoes = votes.filter(v => v.decision === 'veto').length;
  if (vetoes > 0 && votes.length >= 2) {
    proposal.status = 'rejected_veto';
    emitEvent(world, { type: 'proposal-rejected', text: `「${proposal.title}」遭到否决，未予合并` });
    return { merged: false, proposal };
  }
  if (votes.length >= 2 && approvals / votes.length >= 0.6) {
    return mergeProposal(world, proposal, rng);
  }
  if (world.tick - proposal.createdTick >= 3 && votes.length >= 2) {
    proposal.status = 'rejected_vote';
    emitEvent(world, { type: 'proposal-rejected', text: `「${proposal.title}」未达到赞成阈值，议会未予合并` });
  }
  return { merged: false, proposal };
}

export function mergeProposal(world, proposal, rng = Math.random) {
  const validation = validateCode(proposal.code, proposal.extensionPoint);
  if (!validation.ok) {
    proposal.status = 'rejected_static';
    proposal.validationErrors = validation.errors;
    return { merged: false, proposal };
  }
  const test = testPlugin(validation.plugin, world);
  if (!test.ok) {
    proposal.status = 'rejected_test';
    proposal.validationErrors = test.errors;
    return { merged: false, proposal };
  }
  const author = world.agents.find(a => a.id === proposal.author);
  const meta = {
    ...serializePlugin(validation.plugin),
    author: proposal.author,
    authorName: author?.name || proposal.authorName,
    authorVendor: author?.vendor || proposal.authorVendor,
    tick: world.tick,
    proposalId: proposal.id
  };
  if (world.mergedPlugins.some(p => p.id === meta.id)) {
    proposal.status = 'merged';
    proposal.mergedPluginId = meta.id;
    return { merged: true, proposal };
  }
  world.mergedPlugins.push(meta);
  writePluginFile(world, meta);
  recordMerge(world, meta.id, proposal.lineage);
  // 发版登记：语义化版本号 + 变更日志，让代码迭代可追踪、可回滚
  const release = recordRelease(meta, {
    tick: world.tick,
    day: world.day,
    agentName: author?.name,
    proposalId: proposal.id,
    note: proposal.rationale?.slice(0, 160)
  });
  proposal.release = { version: release.version, releaseId: release.releaseId, kind: release.kind };
  proposal.status = 'merged';
  proposal.mergedPluginId = meta.id;
  if (author) {
    author.stats.merged += 1;
    adjustNeed(author, 'reputation', 0.18);
    adjustNeed(author, 'purpose', 0.16);
    addMemory(author, `提案「${proposal.title}」经议会通过并合并生效`, world.tick);
    for (const v of proposal.votes) {
      if (v.decision === 'approve') adjustRelationship(world, author.id, v.agentId, 0.06);
    }
  }
  world.culture.harmony = Math.max(0, Math.min(1, world.culture.harmony + 0.015));
  emitEvent(world, {
    type: 'merge',
    agentId: proposal.author,
    text: `议会通过了「${proposal.title}」！插件 ${meta.id} 已写入运行库，从下一 tick 起真实生效`
  });
  return { merged: true, proposal };
}
