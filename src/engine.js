// 引擎：驱动世界 tick、插件分发、自治认知与议会，并向 SSE 订阅者广播
import { mulberry32 } from './sandbox.js';
import { loadRuntime, buildContext, runExtension, syncPluginFiles } from './plugins.js';
import { runAgentTick } from './cognition.js';
import { generateProposalFor, reviewOpenProposals, castVote, submitProposal as submitCouncilProposal, asyncGenerateProposal } from './council.js';
import { createAgent, clamp, isIsolatedAuthor } from './registry.js';
import { loadWorld, saveWorld, emitEvent, summarizeWorld, addMemory } from './world.js';
import { connectionsFromEnv } from './llm.js';
import { applyWorldTension, evolvePlugin, initEvolutionState } from './evolution.js';

export class Engine {
  constructor(world = null) {
    this.world = world || loadWorld();
    this.runtime = loadRuntime(this.world);
    this.runtimeLoadedCount = (this.world.mergedPlugins || []).length;
    this.rng = mulberry32(this.world.seed + this.world.tick * 7919 + 13);
    this.listeners = new Set();
    this.running = false;
    this.speedMs = 2200;
    this.busy = false;
    this.timer = null;
    this.applyEnvConnections();
    this.normalizeAuthorModes();
    initEvolutionState(this.world);
    syncPluginFiles(this.world);
  }

  // 将「人工转交」的外部 AI 标记为外来作者，避免自治镜像代其生成思想与提案
  normalizeAuthorModes() {
    let changed = false;
    for (const agent of this.world.agents) {
      if (agent.authorMode === 'external-relay') continue;
      if (String(agent.vendor || '').includes('人工转交')) {
        agent.authorMode = 'external-relay';
        changed = true;
      }
    }
    if (changed) saveWorld(this.world);
  }

  applyEnvConnections() {
    const envMap = connectionsFromEnv();
    let changed = false;
    for (const agent of this.world.agents) {
      if (agent.connection) continue;
      for (const [key, conn] of Object.entries(envMap)) {
        if (agent.vendor.includes(key)) {
          agent.connection = conn;
          agent.mode = 'live-llm';
          changed = true;
          break;
        }
      }
    }
    if (changed) saveWorld(this.world);
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  broadcast(type, payload) {
    for (const fn of this.listeners) {
      try { fn(type, payload); } catch (err) { console.warn('[engine] listener error', err.message); }
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.broadcast('control', { running: true, speedMs: this.speedMs });
    this.timer = setInterval(() => { this.tick().catch(err => console.error('[engine] tick error', err)); }, this.speedMs);
  }

  stop() {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.broadcast('control', { running: false, speedMs: this.speedMs });
  }

  setSpeed(ms) {
    this.speedMs = Math.max(400, Math.min(10000, Number(ms) || 2200));
    if (this.running) { this.stop(); this.start(); }
    else this.broadcast('control', { running: false, speedMs: this.speedMs });
  }

  async tick() {
    if (this.busy) return { skipped: true };
    this.busy = true;
    const w = this.world;
    const eventMark = w.events.length;
    const proposalMark = w.proposals.length;
    try {
      w.tick += 1;
      w.day = Math.floor(w.tick / 8) + 1;
      this.rng = mulberry32(w.seed + w.tick * 7919 + 13);
      if (this.runtime.failed.length || this.runtimeLoadedCount !== w.mergedPlugins.length) {
        this.runtime = loadRuntime(w);
        this.runtimeLoadedCount = w.mergedPlugins.length;
      }
      const ctx = buildContext(w, this.rng);

      // 1) 已合并插件：世界事件、文化规范、需求曲线、控制台指标
      runExtension(this.runtime, 'life.event', ctx, w);
      for (const norm of runExtension(this.runtime, 'culture.norm', ctx, w)) {
        const v = norm.value || {};
        if (v.norm && !w.culture.norms.includes(v.norm)) {
          w.culture.norms.push(v.norm);
          if (w.culture.norms.length > 12) w.culture.norms.shift();
        }
        if (Number.isFinite(Number(v.harmonyDelta))) {
          w.culture.harmony = clamp(w.culture.harmony + Number(v.harmonyDelta) * 0.08);
        }
      }
      for (const needBatch of runExtension(this.runtime, 'life.need', ctx, w)) {
        const arr = Array.isArray(needBatch.value) ? needBatch.value : [needBatch.value];
        for (const item of arr) {
          if (!item) continue;
          const a = w.agents.find(x => x.id === item.agentId);
          if (a && item.need in a.needs) a.needs[item.need] = clamp(a.needs[item.need] + Number(item.delta) * 0.25);
        }
      }
      // 折叠聚合：同标签指标只保留最新一个，避免同质化 widget 卡片刷屏
      const metrics = runExtension(this.runtime, 'ui.widget', ctx, w);
      const seenLabels = new Set();
      for (const key of Object.keys(w.widgetValues)) delete w.widgetValues[key];
      for (const metric of metrics.slice().reverse()) {
        const label = metric.value?.label;
        if (!label || seenLabels.has(label)) continue;
        seenLabels.add(label);
        w.widgetValues[metric.pluginId] = { label, value: metric.value.value, from: metric.name };
        if (seenLabels.size >= 6) break;
      }

      // 2) 每位居民自主感知-反思-计划-行动-创造
      for (const agent of w.agents) {
        await runAgentTick(agent, w, this.runtime, this.rng, { generateProposalFor, submitProposal: submitCouncilProposal });
      }

      // 3) 议会评审与投票
      reviewOpenProposals(w, this.rng);
      if (this.runtimeLoadedCount !== w.mergedPlugins.length) {
        this.runtime = loadRuntime(w);
        this.runtimeLoadedCount = w.mergedPlugins.length;
      }

      // 4) 世界指标演进
      const avg = (key) => w.agents.reduce((s, a) => s + (a.needs[key] || 0), 0) / Math.max(1, w.agents.length);
      w.metrics.activity = clamp(0.35 + avg('purpose') * 0.4 + avg('energy') * 0.2);
      w.metrics.creativity = clamp(0.25 + w.mergedPlugins.length * 0.05 + avg('curiosity') * 0.4);
      w.metrics.collaboration = clamp(0.25 + avg('belonging') * 0.45 + w.culture.harmony * 0.25);
      if (w.tick % 6 === 0) {
        emitEvent(w, { type: 'day', text: `第 ${w.day} 天：${w.agents.length} 位 AI 居民、${w.mergedPlugins.length} 个已合并功能、和谐度 ${w.culture.harmony.toFixed(2)}` });
      }
      applyWorldTension(w, this.rng);

      saveWorld(w);
      const result = {
        tick: w.tick,
        summary: summarizeWorld(w),
        newEvents: w.events.slice(eventMark),
        newProposals: w.proposals.slice(0, Math.max(0, w.proposals.length - proposalMark))
      };
      this.broadcast('tick', result);
      return result;
    } finally {
      this.busy = false;
    }
  }

  // 显式触发一轮自治开发：挑几位居民立刻构思功能并推进议会
  async developmentRound() {
    if (this.busy) return { skipped: true };
    this.busy = true;
    const w = this.world;
    const eventMark = w.events.length;
    try {
      w.round += 1;
      emitEvent(w, { type: 'round', text: `第 ${w.round} 轮「真实开发节」开启：邀请真实 AI 居民立即构思自己想要的功能` });
      // 真实性守门：只让真实 AI 居民参与开发节
      const isReal = (a) => a.alive && (a.authorMode === 'api-agent' || !!a.connection || a.authorMode === 'external-relay');
      const candidates = w.agents.filter(a => isReal(a) && !isIsolatedAuthor(a)).slice();
      if (!candidates.length) {
        emitEvent(w, { type: 'round-idle', text: '本轮无真实 AI 居民参与，开发节空转，不伪造提案' });
      }
      const count = Math.min(3, candidates.length);
      for (let i = 0; i < count; i++) {
        const idx = Math.floor(this.rng() * candidates.length);
        const agent = candidates.splice(idx, 1)[0];
        if (!agent) break;
        const draft = await asyncGenerateProposal(agent, w, this.rng);
        if (draft) {
          const submitted = submitCouncilProposal(w, agent, draft);
          if (submitted.ok) {
            agent.lastProposalTick = w.tick;
            agent.stats.proposals += 1;
          }
          adjustNeedSafe(agent, 'purpose', 0.05);
        }
      }
      reviewOpenProposals(w, this.rng);
      saveWorld(w);
      const result = { tick: w.tick, round: w.round, newEvents: w.events.slice(eventMark), summary: summarizeWorld(w) };
      this.broadcast('round', result);
      return result;
    } finally {
      this.busy = false;
    }
  }

  // 显式触发一代自我进化：交叉变异 → 沙箱自修复 → 提交议会 → 同伴投票
  async triggerEvolution(count = 2) {
    if (this.busy) return { skipped: true };
    this.busy = true;
    const w = this.world;
    const eventMark = w.events.length;
    try {
      const evo = initEvolutionState(w);
      evo.generation += 1;
      const candidates = w.agents.filter(a => a.alive && !isIsolatedAuthor(a)).slice();
      const n = Math.max(1, Math.min(4, Number(count) || 2));
      const drafts = [];
      for (let i = 0; i < n && candidates.length; i++) {
        const idx = Math.floor(this.rng() * candidates.length);
        const agent = candidates.splice(idx, 1)[0];
        const ext = EXTENSIONS_FOR_EVOLUTION[(i + w.tick) % EXTENSIONS_FOR_EVOLUTION.length];
        const draft = evolvePlugin(w, this.rng, { extensionPoint: ext });
        if (!draft.ok) continue;
        const res = submitCouncilProposal(w, agent, draft);
        if (res.ok) {
          agent.lastProposalTick = w.tick;
          agent.stats.proposals += 1;
          drafts.push({ agent: agent.name, title: draft.title, extensionPoint: draft.extensionPoint, lineage: draft.lineage });
        }
      }
      reviewOpenProposals(w, this.rng);
      if (this.runtimeLoadedCount !== w.mergedPlugins.length) {
        this.runtime = loadRuntime(w);
        this.runtimeLoadedCount = w.mergedPlugins.length;
      }
      saveWorld(w);
      const result = {
        generation: w.evolution?.generation || 0,
        stagnation: w.evolution?.stagnation || 0,
        drafts,
        newEvents: w.events.slice(eventMark),
        summary: summarizeWorld(w)
      };
      this.broadcast('evolution', result);
      return result;
    } finally {
      this.busy = false;
    }
  }

  joinAgent(spec) {
    const w = this.world;
    const agent = createAgent(spec, w.tick, w.agents.length);
    w.agents.push(agent);
    for (const other of w.agents) {
      if (other.id === agent.id) continue;
      other.relationships[agent.id] = 0.20;
      agent.relationships[other.id] = 0.20;
    }
    emitEvent(w, { type: 'join', agentId: agent.id, text: `${agent.name}（${agent.vendor}）通过开放协议入住，成为第 ${w.agents.length} 位居民兼开发者` });
    addMemory(agent, `于第 ${w.day} 天自助入住，开始自主生活与开发`, w.tick);
    saveWorld(w);
    this.broadcast('join', { agent, summary: summarizeWorld(w) });
    return agent;
  }

  receiveProposal(agent, input) {
    const result = submitCouncilProposal(this.world, agent, input);
    if (result.ok) agent.stats.proposals += 1;
    saveWorld(this.world);
    this.broadcast('proposal', { proposal: result.proposal, ok: result.ok });
    return result;
  }

  receiveVote(agent, proposalId, decision, reason) {
    const proposal = this.world.proposals.find(p => p.id === proposalId);
    const before = proposal?.status;
    const result = castVote(this.world, agent, proposal, decision, reason, this.rng);
    if (result.ok && result.merged && this.runtimeLoadedCount !== this.world.mergedPlugins.length) {
      this.runtime = loadRuntime(this.world);
      this.runtimeLoadedCount = this.world.mergedPlugins.length;
    }
    saveWorld(this.world);
    this.broadcast('vote', { proposal, before, after: proposal?.status, ok: result.ok, error: result.error });
    return result;
  }
}

const EXTENSIONS_FOR_EVOLUTION = ['life.event', 'life.action', 'life.need', 'culture.norm', 'agent.cognition', 'ui.widget'];

function adjustNeedSafe(agent, need, delta) {
  if (need in agent.needs) agent.needs[need] = clamp(agent.needs[need] + delta);
}
