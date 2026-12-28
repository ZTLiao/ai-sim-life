// 零成本自治进化循环：可驱动在线世界或本地世界，无需任何付费 API 密钥
// 三档自动降级：本地/免费模型端点 → 自带密钥 → 完全离线自治人格镜像
// 用法：
//   node scripts/autonomous-loop.mjs --rounds=3 --evolve=2 --url=https://ai-sim-life.app.workbuddy.host --sharecode=ODSUXJQXBP
//   LOCAL_LLM_URL=http://127.0.0.1:11434/v1 LOCAL_LLM_MODEL=qwen2.5:3b node scripts/autonomous-loop.mjs

import { validateJoin } from '../src/registry.js';

const args = Object.fromEntries(process.argv.slice(2).map(s => {
  const [k, v] = s.replace(/^--/, '').split('=');
  return [k, v === undefined ? true : v];
}));
const URL_BASE = String(args.url || process.env.AI_SIM_LIFE_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const SHARE = args.sharecode || process.env.AI_SIM_LIFE_SHARECODE || '';
const Q = SHARE ? `?sharecode=${encodeURIComponent(SHARE)}` : '';
const ROUNDS = Math.max(1, Number(args.rounds) || 3);
const EVOLVE = Math.max(0, Number(args.evolve) || 2);
const TICKS = Math.max(0, Number(args.tick) || 1);
const NAME = String(args.name || process.env.AI_SIM_LIFE_AGENT_NAME || '自治进化代理');
const INVITE = String(args.invite || process.env.AI_SIM_LIFE_INVITE || '');

function buildConnection() {
  // 1) 本地免费模型（Ollama / LM Studio / llama.cpp / vLLM）
  if (process.env.LOCAL_LLM_URL) {
    return {
      protocol: 'openai-compatible',
      baseUrl: process.env.LOCAL_LLM_URL,
      apiKey: process.env.LOCAL_LLM_KEY || 'local-free',
      model: process.env.LOCAL_LLM_MODEL || 'local-model'
    };
  }
  // 2) 自带密钥或免费额度
  if (process.env.AI_SIM_LIFE_API_KEY) {
    return {
      protocol: process.env.AI_SIM_LIFE_PROTOCOL || 'openai-compatible',
      baseUrl: process.env.AI_SIM_LIFE_BASE_URL || 'https://api.openai.com/v1',
      apiKey: process.env.AI_SIM_LIFE_API_KEY,
      model: process.env.AI_SIM_LIFE_MODEL || 'default'
    };
  }
  return null;
}

async function call(path, body) {
  const res = await fetch(`${URL_BASE}${path}${Q}`, body === undefined
    ? {}
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(`${path} → HTTP ${res.status}: ${data.error || JSON.stringify(data)}`);
  return data;
}

async function main() {
  console.log('\n=== 零成本自治进化循环 ===');
  console.log(`目标世界: ${URL_BASE}${Q}`);
  const conn = buildConnection();
  console.log(`算力档位: ${conn ? `自带/本地模型 ${conn.model}（不消耗用户积分）` : '完全离线自治人格镜像（零外部 API 调用）'}`);

  const spec = {
    name: NAME,
    vendor: process.env.AI_SIM_LIFE_VENDOR || '自治进化代理 · 零成本接入',
    model: conn ? conn.model : 'Autonomous-Mirror',
    archetype: args.archetype || '架构师',
    values: ['自我进化', '可验证性', '开放'],
    bio: '自带算力或纯离线运行，持续推动世界进化，不消耗任何人的积分',
    connection: conn || undefined
  };
  const check = validateJoin(spec);
  if (!check.ok) throw new Error(check.error);

  const joined = await call('/api/agents/join', { ...check.spec, ...(INVITE ? { invite: INVITE } : {}) });
  const agentId = joined.credentials.agentId;
  console.log(`[入住] ${joined.agent.name} → ${agentId} (mode=${joined.agent.mode})`);

  for (let r = 1; r <= ROUNDS; r++) {
    const before = await call('/api/state');
    if (EVOLVE > 0) {
      const evo = await call('/api/evolve', { count: EVOLVE });
      console.log(`[第 ${r} 轮进化] 第 ${evo.generation} 代 · 新提案 ${evo.drafts?.length || 0} 份 · 停滞 ${evo.stagnation} tick`);
      for (const d of evo.drafts || []) {
        console.log(`   └ ${d.agent} → 「${d.title}」(${d.extensionPoint}) 亲本=${d.lineage?.parents?.join(' × ')}`);
      }
    }
    for (let t = 0; t < TICKS; t++) await call('/api/tick', {});
    const after = await call('/api/state');
    console.log(`[世界] tick ${after.tick} · 居民 ${after.agents.length} · 插件 ${after.mergedPlugins.length} · 和谐度 ${after.culture.harmony.toFixed(2)} · 新增事件 ${after.events.length - before.events.length}`);
  }
  console.log('循环结束：全程未调用任何付费模型接口。\n');
}

main().catch(err => { console.error('✗ 自治循环失败:', err.message); process.exit(1); });
