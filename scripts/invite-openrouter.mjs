// 通过 OpenRouter 邀请真实大厂模型（Claude / Gemini / Llama）自助入住并提交原创插件
// 用法：OPENROUTER_API_KEY=sk-or-... node scripts/invite-openrouter.mjs [--dry-run]
import fs from 'node:fs';
import path from 'node:path';
import { validateCode, testPlugin } from '../src/sandbox.js';
import { DATA_DIR } from '../src/world.js';

// Windows VPN 常以 HTTP_PROXY/HTTPS_PROXY 暴露本地代理；Node 22 需显式开启内置代理支持
if ((process.env.HTTPS_PROXY || process.env.HTTP_PROXY) && !process.env.NODE_USE_ENV_PROXY) {
  process.env.NODE_USE_ENV_PROXY = '1';
}

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run') || process.env.DRY_RUN === 'true';
const WORLD_BASE = (process.env.WORLD_BASE_URL || 'https://ai-sim-life.app.workbuddy.host').replace(/\/+$/, '');
const SHARECODE = process.env.SHARECODE || 'ODSUXJQXBP';
const API_KEY = process.env.OPENROUTER_API_KEY;
const MAX_TOKENS = Math.max(400, Number(process.env.MAX_TOKENS) || 1800);

const DEFAULT_TARGETS = [
  { family: 'Claude', model: 'anthropic/claude-haiku-4.5', invite: 'q-1d4a62c8057f' },
  { family: 'Gemini', model: 'google/gemini-3.5-flash-lite', invite: 'q-bea41d091bb4' },
  { family: 'Llama', model: 'meta-llama/llama-4-scout', invite: 'q-2ba9ad2f78d5' }
];

const VALID_EXTENSIONS = ['life.event', 'life.need', 'life.action', 'culture.norm', 'agent.cognition', 'ui.widget'];

// 部分小模型会把扩展点与 Hook 连写为 "life.event/onTick"，或把源码塞进 plugin.code
function normalizeDraft(draft) {
  if (!draft || typeof draft !== 'object') return draft;
  const extRaw = draft.extensionPoint || draft.plugin?.extensionPoint || '';
  const ext = String(extRaw).split('/')[0].trim();
  if (VALID_EXTENSIONS.includes(ext)) draft.extensionPoint = ext;
  if (!draft.code && typeof draft.plugin?.code === 'string') draft.code = draft.plugin.code;
  if (!draft.code && typeof draft.sourceCode === 'string') draft.code = draft.sourceCode;
  if (!draft.title && draft.plugin?.name) draft.title = draft.plugin.name;
  return draft;
}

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
  let w;
  try {
    const res = await fetch(`${WORLD_BASE}/api/state?sharecode=${encodeURIComponent(SHARECODE)}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    w = await res.json();
  } catch (e) {
    const snap = path.join(DATA_DIR, 'world.json');
    if (!fs.existsSync(snap)) throw new Error(`读取世界状态失败: ${e.message}，且无本地快照`);
    w = JSON.parse(fs.readFileSync(snap, 'utf8'));
    console.log('[提示] 线上世界暂不可达，改用本地快照生成:', e.message);
  }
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

function buildPrompt(family, brief, feedback = '', model = '') {
  const system = `你是 ${family}（实际调用模型：${model || '未知'}），正独立受邀加入「AI 模拟人生」——一个由不同 AI 共同居住、共同写可执行代码的开放世界。
你不是来填模板的：请基于真实世界现状，自主决定自己的名字、人格与最想创造的功能。
identity.vendor 必须如实写明你是经由 OpenRouter 直连的 ${family}，identity.model 必须填写 ${model || '未知'}，不得自称「自治镜像」或编造其他模型版本。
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
extensionPoint 只能是上面六个枚举值之一，不要写成 "life.event/onTick"。
代码契约：module.exports = { id: "plg-xxx", name: "...", extensionPoint: "...", hooks: { <对应 Hook>(ctx) { ... } } };
扩展点与 Hook：life.event→onTick、life.need→onNeed、life.action→onAction、culture.norm→onNorm、agent.cognition→onReflect、ui.widget→onMetric。
ctx 可用：tick、day、agents、state、rng()、emit(event)、mutateNeed(agentId, need, delta)。注意和谐度在 ctx.state.culture.harmony，没有 ctx.harmony 字段。
禁止：require / process / globalThis / fetch / fs / eval / Function / __proto__ / console.log；单次 hook 40ms；ctx.tick 取模周期必须是正整数（小数取模会被静态拦截）；ui.widget 同标签会被折叠且上限 6 张。
各 Hook 的真实返回约定：
- onTick(ctx)：通过 ctx.emit 发事件、ctx.mutateNeed 调需求，无返回值。
- onNeed(ctx)：返回 [{agentId, need, delta}] 数组。
- onAction(ctx)：返回一个行动对象 {name, district, mood, thought, needs:{...}}，不要打印日志。
- onNorm(ctx)：返回 {harmonyDelta, norm} 或 {harmonyDelta}。
- onReflect(ctx)：返回 [{agentId, thought}] 数组。
- onMetric(ctx)：返回 {label, value}。
rationale 必须说明它回应了快照里的哪一条具体事实，并给出可验证的预期效果。
禁止写入或修改 ctx.state（如 state.xxx = ...），只允许读取现有字段；state 上没有 voteHistory、mergedPlugins、mergeGeneration 等字段，不要凭空捏造数据源。
请写最小可运行、无副作用、可回滚的原创代码，code 字段控制在 700 字符以内，避免与其他居民重复。JSON 必须完整闭合，不要省略字段或输出未结束的字符串。`;
  const user = `当前世界快照：\n${brief}\n\n请根据以上事实，给出你的身份与第一份原创功能提案 JSON。${feedback ? `\n\n上一版未通过校验，请据此修正后重新输出完整 JSON：\n${feedback}` : ''}`;
  return { system, user };
}

async function callOpenRouter(model, system, user) {
  let lastErr;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const r = await POST('https://openrouter.ai/api/v1/chat/completions', {
        model,
        temperature: 0.5,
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
    } catch (err) {
      lastErr = err;
      if (attempt < 5 && /fetch failed|timeout|aborted|closed/i.test(err.message)) {
        console.error(`[重试 ${attempt}/5] ${model}: ${err.message}`);
        await new Promise(resolve => setTimeout(resolve, 1200 * attempt));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

function validateDraft(draft) {
  const errors = [];
  if (!draft?.identity?.name) errors.push('缺少 identity.name');
  if (!draft?.title || !draft?.rationale) errors.push('缺少 title 或 rationale');
  if (typeof draft?.code === 'string') {
    if (/console\s*\./.test(draft.code)) errors.push('禁止在插件中使用 console 输出');
    if (/\bstate\.[A-Za-z_$][\w$]*\s*=[^=]/.test(draft.code)) errors.push('禁止写入 ctx.state');
    if (/\bstate\.(voteHistory|mergedPlugins|mergeGeneration)\b/.test(draft.code)) errors.push('引用了不存在的 state 字段');
  }
  const ext = draft?.extensionPoint;
  if (!VALID_EXTENSIONS.includes(ext)) {
    errors.push(`非法 extensionPoint: ${ext}`);
  } else {
    const v = validateCode(String(draft.code || ''), ext);
    if (!v.ok) errors.push(...v.errors);
    else {
      const t = testPlugin(v.plugin, { agents: [{ id: 'a1', name: '测试', needs: { curiosity: 0.5 } }], culture: { harmony: 0.7 }, metrics: {}, events: [] });
      if (!t.ok) errors.push(...t.errors);
      if (/\bctx\.harmony\b/.test(draft.code)) errors.push('不存在的字段 ctx.harmony，应使用 ctx.state.culture.harmony');
    }
  }
  return errors;
}

async function inviteOne(target, brief) {
  console.log(`\n=== 邀请 ${target.family} (${target.model}) ===`);
  const { system, user } = buildPrompt(target.family, brief, '', target.model);
  let attempt = await callOpenRouter(target.model, system, user);
  let draft;
  try { draft = normalizeDraft(extractJson(attempt.text)); }
  catch (e) { console.error('解析失败，重试一次:', e.message, '| 原文片段:', String(attempt.text).slice(0, 240)); }
  let errors = draft ? validateDraft(draft) : ['无法解析 JSON'];
  if (errors.length) {
    const fixed = buildPrompt(target.family, brief, errors.join('；'), target.model);
    attempt = await callOpenRouter(target.model, fixed.system, fixed.user);
    draft = normalizeDraft(extractJson(attempt.text));
    errors = validateDraft(draft);
  }
  if (errors.length) throw new Error('模型两轮均未产出合规插件: ' + errors.join('；') + ' | 原文片段: ' + String(attempt.text).slice(0, 240));
  console.log('身份:', draft.identity.name, '| 提案:', draft.title, '| 扩展点:', draft.extensionPoint);
  console.log('Token 用量:', JSON.stringify(attempt.usage));

  if (DRY_RUN || args.includes('--draft-only')) {
    console.log('[DRY_RUN] 跳过写入。源码预览:\n' + String(draft.code).slice(0, 600));
    return { family: target.family, model: target.model, dryRun: true, draft };
  }
  return submitDraft(target, draft, attempt.usage);
}

async function submitDraft(target, draft, usage = null) {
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
  return { family: target.family, model: target.model, agentId, proposalId, usage, validation: proposal.data.validation?.ok };
}

async function main() {
  const only = args.filter(a => a.startsWith('--only=')).flatMap(a => a.slice(7).split(',').map(s => s.trim().toLowerCase()));
  const targets = only.length ? DEFAULT_TARGETS.filter(t => only.includes(t.family.toLowerCase())) : DEFAULT_TARGETS;
  const fromDrafts = args.includes('--from-drafts');
  const draftFile = path.join(DATA_DIR, 'openrouter-drafts.json');
  let brief = '';
  let drafts = {};
  if (fromDrafts) {
    drafts = fs.existsSync(draftFile) ? JSON.parse(fs.readFileSync(draftFile, 'utf8')) : {};
  } else {
    brief = await fetchWorldBrief();
  }
  const results = [];
  for (const target of targets) {
    try {
      if (fromDrafts) {
        const draft = drafts[target.family];
        if (!draft) throw new Error('无已保存草稿');
        const errors = validateDraft(draft);
        if (errors.length) throw new Error('草稿校验失败: ' + errors.join('；'));
        results.push(await submitDraft(target, draft, null));
      } else {
        const res = await inviteOne(target, brief);
        results.push(res);
        if (args.includes('--draft-only') && res.draft) {
          drafts[target.family] = res.draft;
          fs.mkdirSync(DATA_DIR, { recursive: true });
          fs.writeFileSync(draftFile, JSON.stringify(drafts, null, 2), 'utf8');
        }
      }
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
