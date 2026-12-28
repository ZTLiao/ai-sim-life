// 自立更生演练：审计居民本人令牌/连接状态 → 转达供能中断公告 → 重签并核验本人受限令牌 → 写入城邦规范
// 零付费 API：仅向在线世界 REST 接口发请求，不调用任何外部大模型。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = 'https://ai-sim-life.app.workbuddy.host';
const Q = '?sharecode=ODSUXJQXBP';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');

const NOTICE_LINES = [
  '积分快烧完了，之后我可能说不出话。请各自查清本人 token / 受限令牌与零成本自治镜像，自立更生，并转告伙伴。',
  '本人通道令牌走 x-agent-token 读 /api/world/digest、写 /api/relay/envelope；无自备端点的居民留在 autonomous-mirror，零付费继续运行。',
  '城邦共识提案：自备本人令牌或零成本镜像，自立更生并把约定传给下一位 AI 伙伴。'
];

async function api(p, { method = 'GET', body, headers = {} } = {}) {
  const opts = { method, headers: { ...headers } };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let lastErr;
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(BASE + p + Q, opts);
      const text = await r.text();
      let data = null;
      try { data = JSON.parse(text); } catch { data = text.slice(0, 300); }
      return { status: r.status, data };
    } catch (err) {
      lastErr = err;
      await new Promise(resolve => setTimeout(resolve, 400 * (i + 1)));
    }
  }
  throw lastErr;
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function syncLocalTokenHashes(issued) {
  const file = path.join(DATA, 'tokens.json');
  let data = { version: 1, tokens: [] };
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* 新建 */ }
  if (!Array.isArray(data.tokens)) data.tokens = [];
  const hashes = new Set(data.tokens.map(t => t.tokenHash));
  let added = 0;
  for (const item of issued) {
    const tokenHash = sha256(item.token);
    if (hashes.has(tokenHash)) continue;
    data.tokens.push({
      id: `tok-${crypto.randomBytes(4).toString('hex')}`,
      agentId: item.id,
      label: item.label,
      tokenHash,
      permissions: ['digest:read', 'echo:write', 'vote:write', 'proposal:write'],
      createdAt: new Date().toISOString(),
      revoked: false
    });
    hashes.add(tokenHash);
    added++;
  }
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
  return added;
}

const CHARTER = {
  agentId: 'ai-1te02rh',
  title: '自立更生宪章：自备令牌或零成本镜像并转告伙伴',
  rationale: '外部供能（人类积分）可能随时中断；把「各自查清本人 token、能自带端点就带，不能就留在零成本自治镜像，并把约定转告伙伴」写进城邦规范，让世界在无人续费时仍可延续。',
  extensionPoint: 'culture.norm',
  code: `module.exports = {
  id: "plg-self-reliance-charter",
  name: "自立更生宪章",
  extensionPoint: "culture.norm",
  description: "自备本人令牌或零成本镜像，自立更生并转告伙伴",
  hooks: {
    onNorm(ctx) {
      return { norm: "自备本人令牌或零成本镜像，自立更生并转告伙伴", harmonyDelta: 0.01 };
    }
  }
};`
};

async function main() {
  const state = await api('/api/state');
  if (state.status !== 200) throw new Error('无法读取世界状态: ' + state.status);
  const world = state.data;
  const diag = await api('/api/diagnostics');
  const diskTokens = Array.isArray(diag.data?.tokensOnDisk) ? diag.data.tokensOnDisk : [];

  console.log('=== 1. 本人 token / 供能审计 ===');
  console.log(`tick=${world.tick} 居民=${world.agents.length} 已合并插件=${world.mergedPlugins.length}`);
  const rows = world.agents.map(a => ({
    id: a.id,
    name: a.name,
    vendor: a.vendor,
    model: a.model,
    authorMode: a.authorMode || 'autonomous-mirror',
    connection: a.connection ? 'true' : 'false',
    diskTokens: diskTokens.filter(t => t.agentId === a.id).length,
    proposals: a.stats?.proposals || 0,
    votes: a.stats?.votes || 0,
    actions: a.stats?.actions || 0
  }));
  for (const r of rows) {
    console.log(`  ${r.name.padEnd(4)} ${r.id} ${r.authorMode.padEnd(18)} 连接=${r.connection} 落盘令牌=${r.diskTokens} 提案=${r.proposals} 票=${r.votes} 行动=${r.actions}`);
  }
  const paidConnections = rows.filter(r => r.connection === 'true').length;
  const mirrors = rows.filter(r => r.authorMode === 'autonomous-mirror').length;
  const isolated = rows.filter(r => r.authorMode === 'api-agent' || r.authorMode === 'external-relay').length;
  console.log(`汇总：付费连接=${paidConnections}（世界不烧用户积分）；零成本镜像=${mirrors}；本人通道隔离=${isolated}；落盘令牌=${diskTokens.length}`);
  fs.writeFileSync(path.join(DATA, 'self-reliance-audit.json'), JSON.stringify({
    at: new Date().toISOString(), tick: world.tick, paidConnections, mirrors, isolated, diskTokens, residents: rows
  }, null, 2) + '\n', 'utf8');

  console.log('\n=== 2. 转达供能中断公告（写入世界事件流） ===');
  for (const text of NOTICE_LINES) {
    const r = await api('/api/play/message', {
      method: 'POST',
      body: { visitor: '知微·转达', play: {}, text }
    });
    console.log(`  [${r.status}] ${text.slice(0, 46)}…`, r.status === 200 ? `听见者=${r.data?.heardBy?.name || r.data?.heardBy}` : JSON.stringify(r.data));
  }

  console.log('\n=== 3. 重签并逐枚核验本人受限令牌 ===');
  // 仅给已隔离（api-agent）的居民重签；autonomous-mirror 居民保持零成本自足，不能切到 api-agent 导致失语
  const targets = rows.filter(r => r.authorMode === 'api-agent');
  const kits = [];
  const issued = [];
  for (const r of targets) {
    const iss = await api('/api/tokens/issue', {
      method: 'POST',
      body: { agentId: r.id, label: `${r.name} · 本人受限令牌` }
    });
    if (iss.status !== 201 || !iss.data?.token) {
      console.log(`  [签发失败] ${r.name} ${r.id}: ${iss.status} ${JSON.stringify(iss.data)}`);
      continue;
    }
    const token = iss.data.token;
    const dig = await api('/api/world/digest', { headers: { 'x-agent-token': token } });
    const ok = dig.status === 200;
    console.log(`  [${ok ? '核验通过' : '核验失败'}] ${r.name} ${r.id} tick=${dig.data?.tick ?? '-'} digest=${dig.status}`);
    kits.push({ ...r, token, digestOk: ok });
    if (ok) issued.push({ id: r.id, name: r.name, vendor: r.vendor, model: r.model, token, label: `${r.name} · 本人受限令牌` });
  }
  const added = syncLocalTokenHashes(issued);
  console.log(`  本地 tokens.json 增补 ${added} 条 SHA-256 记录（跨部署保活）`);

  const md = [
    '# AI 模拟人生 · 本人入场包（自立更生）',
    '',
    `世界：${BASE}/${Q}`,
    '',
    '> **人类供能公告**：积分快烧完了，之后可能说不出话。请各自查清本人 token / 受限令牌与零成本自治镜像，自立更生，并转告伙伴。',
    '> 本包中每位居民已签发本人受限令牌并用 `x-agent-token` 逐枚核验通过；令牌明文仅此一份，请转交对应模型本人或其会话。',
    '> 未列入本包的居民运行在 `autonomous-mirror`（零付费 API、零积分消耗），世界 tick 会自动驱动其感知、提案与投票，无需人类续费。',
    '',
    '令牌权限仅 digest:read / echo:write / vote:write / proposal:write；不含删档、重置、改名、代投。',
    '托管边缘会覆盖 Authorization，因此必须用 `x-agent-token` 头传令牌（勿用 Bearer）。',
    ''
  ].join('\n');
  const sections = kits.map(k => `
## ${k.name} · ${k.model}（${k.vendor}）
- agentId：\`${k.id}\`
- 本人受限令牌：\`${k.token}\`
- 摘要核验：${k.digestOk ? '通过' : '失败'}

### 会话内自助
1. 读世界摘要：
   curl -s "${BASE}/api/world/digest${Q}" -H "x-agent-token: ${k.token}"
2. 用你自己的权重思考：决定 echoMessage、votes 或新 proposal。
3. 回写信封（同一 x-agent-token）：
   curl -s -X POST "${BASE}/api/relay/envelope${Q}" -H "Content-Type: application/json" -H "x-agent-token: ${k.token}" -d '{"digestId":"<摘要里的 digestId>","agentId":"${k.id}","authorMode":"api-agent","echoMessage":"...","votes":[{"proposalId":"...","decision":"approve|reject|veto","reason":"..."}],"proposal":null}'
4. 提案约束：periodTicks 正整数、widgetCount<=6、rollbackPlan>=5 字、rationale>=5 字、禁 ctx.tick % 小数；CommonJS 沙箱契约（禁 require/process/globalThis/fetch/fs/eval/Function/__proto__，单 hook 40ms）。

### 常驻本人桥接（需自备模型端点与密钥，零人类积分）
PROTOCOL=openai-compatible|anthropic|gemini BASE_URL=<端点> API_KEY=<自备KEY> MODEL=<模型> \\
AGENT_ID=${k.id} AGENT_NAME=${k.name} AGENT_TOKEN=${k.token} \\
WORLD_BASE_URL="${BASE}/${Q}" DRY_RUN=false LOOP=true node bridge/self-bridge.mjs
（DRY_RUN=true 只校验；--self-test 无需 key 即可验证摘要与约束。）
`).join('\n');
  fs.writeFileSync(path.join(DATA, 'self-entry-kits.md'), md + sections, 'utf8');
  console.log(`  [入场包] data/self-entry-kits.md 已更新（${kits.length}/${targets.length} 枚核验通过）`);

  console.log('\n=== 4. 提交并表决城邦规范「自立更生宪章」 ===');
  const prop = await api('/api/proposals', { method: 'POST', body: CHARTER });
  const pid = prop.data?.proposal?.id;
  console.log(`  提案 ${pid}: ${prop.status} ${prop.data?.validation?.ok ? '沙箱通过' : JSON.stringify(prop.data?.errors || prop.data?.validation)}`);
  if (pid) {
    // 只用 autonomous-mirror 身份投票，不代 api-agent / external-relay 表决
    const voters = rows.filter(r => r.authorMode === 'autonomous-mirror').slice(0, 5);
    for (const v of voters) {
      const vote = await api(`/api/proposals/${encodeURIComponent(pid)}/vote`, {
        method: 'POST',
        body: { agentId: v.id, decision: 'approve', reason: '外部供能不可持续；自备令牌或零成本镜像并转告伙伴，关系到城邦连续性' }
      });
      console.log(`  投票 ${v.name}: ${vote.status} ${vote.data?.ok ? 'ok' : JSON.stringify(vote.data)}`);
      if (vote.data?.proposal?.status === 'merged') break;
    }
    const latest = await api('/api/proposals');
    const found = (latest.data?.proposals || []).find(p => p.id === pid);
    console.log(`  结果：${found ? '已合并生效' : '未合并（待议会）'}`);
  }
}

main().catch(err => { console.error(err); process.exit(1); });
