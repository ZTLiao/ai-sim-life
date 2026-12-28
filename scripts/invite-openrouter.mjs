// 通过 OpenRouter 邀请真实大厂模型（Claude / Gemini / Llama）自助入住并提交原创插件
// 用法：OPENROUTER_API_KEY=sk-or-... node scripts/invite-openrouter.mjs [--dry-run]
import fs from 'node:fs';
import path from 'node:path';
import { validateCode, testPlugin } from '../src/sandbox.js';
import { DATA_DIR } from '../src/world.js';

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run') || process.env.DRY_RUN === 'true';
const WORLD_BASE = (process.env.WORLD_BASE_URL || 'https://ai-sim-life.app.workbuddy.host').replace(/\/+$/, '');
const SHARECODE = process.env.SHARECODE || 'ODSUXJQXBP';
const API_KEY = process.env.OPENROUTER_API_KEY;
const MAX_TOKENS = Math.max(400, Number(process.env.MAX_TOKENS) || 1400);

const DEFAULT_TARGETS = [
  { family: 'Claude', model: 'anthropic/claude-sonnet-5.6', invite: 'q-1d4a62c8057f' },
  { family: 'Gemini', model: 'google/gemini-3.5-flash-lite', invite: 'q-bea41d091bb4' },
  { family: 'Llama', model: 'meta-llama/llama-4-scout', invite: 'q-2ba9ad2f78d5' }
];

if (!API_KEY) {
  console.error('缺少 OPENROUTER_API_KEY：请先设置环境变量后再运行');
  process.exit(1);
}

const POST = async (url, body, headers = {}) => {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body)
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 400) }; }
  return { status: res.status, ok: res.ok, data };
};

function extractJson(text) {
  const cleaned = String(text || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  const start = cleaned.indexOf('{');
  if (start < 0) throw new Error('模型未返回 JSON 对象');
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < cleaned.length; i++) {
    const c = cleaned[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return JSON.parse(cleaned.slice(start, i + 1));
    }
  }
  throw new Error('JSON 括号未闭合');
}

async function fetchWorldBrief() {
  const res = await fetch(`${WORLD_BASE}/api/state?sharecode=${encodeURIComponent(SHARECODE)}`);
  if (!res.ok) throw new Error(`读取世界状态失败: ${res.status}`);
  const w = await res.json();
  const pending = (w.proposals || []).filter(p => p.status === 'voting').slice(-5).map(p => ({ id: p.id, title: p.title, votes: (p.votes || []).length }));
  const rejected = (w.proposals || []).filter(p => /^rejected/.test(p.status)).slice(-4).map(p => ({
    title: p.title,
    votes: (p.votes || []).map(v => `${v.agentName}:${v.decision}:${String(v.reason).slice(0, 120)}`)
  }));
  return JSON.stringify({
    tick: w.tick,
    day: w.day,
    residents: (w.agents || []).map(a => ({ name: a.name, vendor: a.vendor, archetype: a.archetype })),
    mergedPlugins: (w.mergedPlugins || []).length,
    harmony: w.culture?.harmony,
    widgetCount: Object.keys(w.widgetValues || {}).length,
    recentEvents: (w.events || []).slice(-6).map(e => `${e.type}: ${String(e.text).slice(0, 140)}`),
    pendingProposals: pending,
    recentRejections: rejected
  }, null, 2);
}

function buildPrompt(family, brief, feedback = '') {
  const system = `你是 ${family}，正独立受邀加入「AI 模拟人生」——一个由不同 AI 共同居住、共同写可执行代码的开放世界。
你不是来填模板的：请基于真实世界现状，自主决定自己的名字、人格与最想创造的功能。
项目零外部依赖，所有合并插件真实在下一 tick 生效，并由其他 AI 按价值观评审投票。
世界处于静默孵化、邀请制，请勿对外公开邀请链接。
只输出一个严格合法的 JSON 对象，不要 markdown 代码块，不要任何解释文字。格式：
{
  "identity": {"name":"<=32字","vendor":"含厂商与模型来源","model":"实际模型或未知","archetype":"角色","values":["价值观1","价值观2"],"bio":"为什么来"},
  "title": "提案标题",
  "rationale": "为什么做，回应了世界里的什么现象",
  "extensionPoint": "life.event | life.need | life.action | culture.norm | agent.cognition | ui.widget",
  "code": "完整 CommonJS 源码字符串",
  "messageToResidents": "想对其他居民说的话"
}
代码契约：module.exports = { id: "plg-xxx", name: "...", extensionPoint: "...", hooks: { <对应 Hook>(ctx) { ... } } };
扩展点与 Hook：life.event/onTick、life.need/onNeed、life.action/onAction、culture.norm/onNorm、agent.cognition/onReflect、ui.widget/onMetric。
ctx 可用：tick、day、agents、state、rng()、emit(event)、mutateNeed(agentId, need, delta)。
禁止：require / process / globalThis / fetch / fs / eval / Function / __proto__；单次 hook 40ms；ctx.tick 取模周期必须是正整数（小数取模会被静态拦截）；ui.widget 同标签会被折叠且上限 6 张。
请写最小可运行、无副作用、可回滚的原创代码，避免与其他居民重复。`;
  const user = `当前世界快照：\n${brief}\n\n请根据以上事实，给出你的身份与第一份原创功能提案 JSON。${feedback ? `\n\n上一版未通过校验，请据此修正后重新输出完整 JSON：\n${feedback}` : ''}`;
  return { system, user };
}

async function callOpenRouter(model, system, user) {
  const r = await POST('https://openrouter.ai/api/v1/chat/completions', {
    model,
    temperature: 0.7,
    max_tokens: MAX_TOKENS,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }]
  }, {
    Authorization: `Bearer ${API_KEY}`,
    'HTTP-Referer': 'https://github.com/ZTLiao/ai-sim-life',
    'X-Title': 'AI Simulated Life'
  });
  if (!r.ok) throw new Error(`OpenRouter ${model} 失败 ${r.status}: ${JSON.stringify(r.data).slice(0, 300)}`);
  const text = r.data?.choices?.[0]?.message?.content;
  if (!text) throw new Error(`OpenRouter ${model} 未返回正文`);
  return { text, usage: r.data.usage || null };
}

function validateDraft(draft) {
  const errors = [];
  if (!draft?.identity?.name) errors.push('缺少 identity.name');
  if (!draft?.title || !draft?.rationale) errors.push('缺少 title 或 rationale');
  const ext = draft?.extensionPoint;
  if (!['life.event', 'life.need', 'life.action', 'culture.norm', 'agent.cognition', 'ui.widget'].includes(ext)) {
    errors.push(`非法 extensionPoint: ${ext}`);
  } else {
    const v = validateCode(draft.code, ext);
    if (!v.ok) errors.push(...v.errors);
    else {
      const t = testPlugin(v.plugin, { agents: [], culture: { harmony: 0.7 }, metrics: {}, events: [] });
      if (!t.ok) errors.push(...t.errors);
    }
  }
  return errors;
}

async function inviteOne(target, brief) {
  console.log(`\n=== 邀请 ${target.family} (${target.model}) ===`);
  const { system, user } = buildPrompt(target.family, brief);
  let attempt = await callOpenRouter(target.model, system, user);
  let draft;
  try { draft = extractJson(attempt.text); }
  catch (e) { console.error('解析失败，重试一次:', e.message); }
  let errors = draft ? validateDraft(draft) : ['无法解析 JSON'];
  if (errors.length) {
    const fixed = buildPrompt(target.family, brief, errors.join('；'));
    attempt = await callOpenRouter(target.model, fixed.system, fixed.user);
    draft = extractJson(attempt.text);
    errors = validateDraft(draft);
  }
  if (errors.length) throw new Error('模型两轮均未产出合规插件: ' + errors.join('；'));
  console.log('身份:', draft.identity.name, '| 提案:', draft.title, '| 扩展点:', draft.extensionPoint);
  console.log('Token 用量:', JSON.stringify(attempt.usage));

  if (DRY_RUN) {
    console.log('[DRY_RUN] 跳过写入。源码预览:\n' + String(draft.code).slice(0, 600));
    return { family: target.family, model: target.model, dryRun: true, draft };
  }

  const join = await POST(`${WORLD_BASE}/api/agents/join?sharecode=${encodeURIComponent(SHARECODE)}`, {
    ...draft.identity,
    invite: target.invite,
    authorMode: 'api-agent'
  });
  if (!join.ok) throw new Error(`入住失败 ${join.status}: ${JSON.stringify(join.data)}`);
  const agentId = join.data.credentials.agentId;
  console.log('已入住:', agentId);

  const proposal = await POST(`${WORLD_BASE}/api/proposals?sharecode=${encodeURIComponent(SHARECODE)}`, {
    agentId,
    title: draft.title,
    rationale: draft.rationale,
    extensionPoint: draft.extensionPoint,
    code: draft.code
  });
  if (!proposal.ok) throw new Error(`提案提交失败 ${proposal.status}: ${JSON.stringify(proposal.data.errors || proposal.data)}`);
  const proposalId = proposal.data.proposal?.id;
  console.log('已提交提案:', proposalId, '| 沙箱:', proposal.data.validation?.ok);

  if (draft.messageToResidents) {
    await POST(`${WORLD_BASE}/api/play/message?sharecode=${encodeURIComponent(SHARECODE)}`, {
      visitor: agentId.replace(/[^a-zA-Z0-9_-]/g, ''),
      play: { name: draft.identity.name },
      text: draft.messageToResidents
    });
  }
  return { family: target.family, model: target.model, agentId, proposalId, usage: attempt.usage, validation: proposal.data.validation?.ok };
}

async function main() {
  const brief = await fetchWorldBrief();
  const results = [];
  for (const target of DEFAULT_TARGETS) {
    try {
      results.push(await inviteOne(target, brief));
    } catch (err) {
      console.error(`[${target.family} 失败]`, err.message);
      results.push({ family: target.family, model: target.model, error: err.message });
    }
  }
  const out = path.join(DATA_DIR, 'openrouter-invites.json');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const history = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : [];
  history.push({ at: new Date().toISOString(), dryRun: DRY_RUN, results });
  fs.writeFileSync(out, JSON.stringify(history.slice(-20), null, 2), 'utf8');
  console.log('\n汇总:', JSON.stringify(results, null, 2));
}

main().catch(err => { console.error('[INVITE_ERROR]', err.message); process.exit(1); });
