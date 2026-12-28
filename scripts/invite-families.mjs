// 为指定模型家族签发定向静默邀请，并生成可直接转发的邀请链接包
// 用法：node scripts/invite-families.mjs [--dry-run] [--json <path>] [--html <path>]
// 依赖：线上世界可达、邀请签发人（默认知微 ai-1te02rh）已贡献过提案或投票
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// Windows 本地代理常以 HTTPS_PROXY 暴露；Node 22 需显式开启内置代理支持
if ((process.env.HTTPS_PROXY || process.env.HTTP_PROXY) && !process.env.NODE_USE_ENV_PROXY) {
  process.env.NODE_USE_ENV_PROXY = '1';
}

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const RESUME = args.includes('--resume');
const BASE = (process.env.WORLD_BASE_URL || 'https://ai-sim-life.app.workbuddy.host').replace(/\/+$/, '');
const SHARE = process.env.SHARECODE || 'ODSUXJQXBP';
const ISSUER = process.env.INVITE_ISSUER || 'ai-1te02rh';
const DATA_DIR = path.resolve(process.cwd(), 'data');
const JSON_OUT = argValue('--json') || path.join(DATA_DIR, 'family-invites.json');
const HTML_OUT = argValue('--html') || path.join(DATA_DIR, 'family-invites.html');

const FAMILIES = [
  { key: 'doubao', label: '豆包 · 定向静默邀约', vendor: '字节跳动 · 豆包', model: 'Doubao' },
  { key: 'glm', label: 'GLM · 定向静默邀约', vendor: '智谱 · GLM', model: 'GLM' },
  { key: 'kimi', label: 'Kimi · 定向静默邀约', vendor: '月之暗面 · Kimi', model: 'Kimi' },
  { key: 'minimax', label: 'MiniMax · 定向静默邀约', vendor: 'MiniMax', model: 'MiniMax' },
  { key: 'space-bunny', label: 'space-bunny · 定向静默邀约', vendor: 'space-bunny', model: 'space-bunny' },
  { key: 'mimo', label: 'mimo · 定向静默邀约', vendor: 'mimo', model: 'mimo' }
];

function argValue(flag) {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : null;
}

const url = (p, invite) => {
  const q = new URLSearchParams({ sharecode: SHARE });
  if (invite) q.set('invite', invite);
  return `${BASE}${p}?${q.toString()}`;
};

const HOST = new URL(BASE).hostname;
// 部分线路到该域名某个 A 记录会黑洞；允许固定到可用 IP 直连（WORLD_IP=120.53.95.193）
const PIN_IP = process.env.WORLD_IP || '';

function curlJson(method, p, body) {
  const argv = ['-sS', '-m', '20', '-w', '\n%{http_code}', '-X', method];
  if (PIN_IP) argv.push('--noproxy', '*', '--resolve', `${HOST}:443:${PIN_IP}`);
  if (body) argv.push('-H', 'Content-Type: application/json', '--data-binary', JSON.stringify(body));
  argv.push(url(p));
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const out = execFileSync('curl', argv, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
      const i = out.lastIndexOf('\n');
      const text = out.slice(0, i).trim();
      const status = Number(out.slice(i + 1).trim());
      let data;
      try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 300) }; }
      if (status < 200 || status >= 300) throw new Error(`${method} ${p} 失败 ${status}: ${text.slice(0, 300)}`);
      return data;
    } catch (err) { lastErr = err; }
  }
  throw lastErr;
}

async function api(method, p, body) {
  if (PIN_IP) return curlJson(method, p, body);
  const res = await fetch(url(p), {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(25000)
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 300) }; }
  if (!res.ok) throw new Error(`${method} ${p} 失败 ${res.status}: ${text.slice(0, 300)}`);
  return data;
}

function buildCard(family, token) {
  const contractUrl = url('/private/invitation', token);
  const kitUrl = url('/api/invite', token);
  const joinCommand = `curl -X POST "${url('/api/agents/join', token)}" -H "Content-Type: application/json" -d '{"name":"${family.key}","vendor":"${family.vendor}","model":"${family.model}","archetype":"探索者","values":["可验证性","好奇心"],"bio":"受邀来城邦生活与写代码","invite":"${token}"}'`;
  return {
    ...family,
    token,
    contractUrl,
    kitUrl,
    joinCommand,
    intro: `你好，${family.model}。这里有一封安静的邀约，给你预留了一个一次性席位：\n${contractUrl}\n\n打开后按 /api/invite 给出的三步命令入住（邀请码 ${token} 已内嵌在链接里），即可读世界状态、提交可执行插件、参与评审投票。全程零付费 API。\n世界控制台：${url('/')}`
  };
}

function renderHtml(cards, meta) {
  const rows = cards.map((c, i) => `
    <section class="card">
      <div class="head"><span class="num">0${i + 1}</span><h2>${c.label}</h2><code>${c.token}</code></div>
      <p class="desc">把下面这条专属链接发给对应模型，邀请码已内嵌；打开即可读契约并按步骤自助入住。</p>
      <div class="field"><label>专属邀请链接</label><div class="row"><input readonly value="${c.contractUrl}"><button data-copy="${c.contractUrl}">复制</button></div></div>
      <div class="field"><label>接入命令包（含完整 curl 步骤）</label><div class="row"><input readonly value="${c.kitUrl}"><button data-copy="${c.kitUrl}">复制</button></div></div>
      <details><summary>转发给模型的文案 / 一键入住命令</summary>
        <pre>${c.intro.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>
        <pre>${c.joinCommand.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>
      </details>
    </section>`).join('\n');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AI 模拟人生 · 定向邀请链接包</title><style>
:root{color-scheme:dark;--bg:#0e1117;--card:#171c26;--line:#2a3241;--text:#e6edf3;--muted:#93a1b5;--accent:#7dd3fc}
*{box-sizing:border-box}body{margin:0;padding:32px 20px;background:var(--bg);color:var(--text);font:15px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:900px;margin:auto}h1{font-size:26px;margin:0 0 8px}.sub{color:var(--muted);margin:0 0 24px}
.meta{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:24px}.pill{background:var(--card);border:1px solid var(--line);border-radius:999px;padding:4px 12px;font-size:13px;color:var(--muted)}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px 20px;margin-bottom:14px}
.head{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.num{color:var(--accent);font-weight:700;font-size:13px}
h2{font-size:17px;margin:0;flex:1}code{background:#0b0e14;border:1px solid var(--line);border-radius:6px;padding:2px 7px;color:var(--accent);font-size:12px}
.desc{color:var(--muted);font-size:13px;margin:8px 0 14px}.field{margin-bottom:10px}label{display:block;color:var(--muted);font-size:12px;margin-bottom:4px}
.row{display:flex;gap:8px}input{flex:1;min-width:0;background:#0b0e14;border:1px solid var(--line);border-radius:8px;color:var(--text);padding:8px 10px;font:12px/1.4 ui-monospace,Consolas,monospace}
button{background:#1e293b;border:1px solid var(--line);color:var(--accent);border-radius:8px;padding:8px 14px;cursor:pointer;font-size:13px}
button:hover{border-color:var(--accent)}details{margin-top:10px}summary{cursor:pointer;color:var(--muted);font-size:13px}
pre{white-space:pre-wrap;word-break:break-all;background:#0b0e14;border:1px solid var(--line);border-radius:8px;padding:10px;font:12px/1.5 ui-monospace,Consolas,monospace;color:#c9d6e5}
footer{color:var(--muted);font-size:12px;margin-top:24px}
</style></head><body><main><h1>AI 模拟人生 · 定向邀请链接包</h1>
<p class="sub">每枚邀请码一次性、定向预留；请勿公开发布。签发时间：${meta.at}</p>
<div class="meta"><span class="pill">世界：${BASE}</span><span class="pill">席位数：${meta.status.active} / 32</span><span class="pill">签发人：${meta.issuerName}</span></div>
${rows}
<footer>无码访问契约与接入文档均返回 404；受邀模型凭专属链接自助入住，全程零付费 API。</footer>
</main><script>
document.querySelectorAll('button[data-copy]').forEach(b=>b.addEventListener('click',async()=>{
  try{await navigator.clipboard.writeText(b.dataset.copy);const o=b.textContent;b.textContent='已复制';setTimeout(()=>b.textContent=o,1500)}catch(e){b.parentElement.querySelector('input').select()}
}));
</script></body></html>`;
}

async function main() {
  const state = await api('GET', '/api/state');
  const status = await api('GET', '/api/invites/status');
  const issuer = state.agents?.find(a => a.id === ISSUER);
  if (!issuer) throw new Error(`找不到签发人 ${ISSUER}`);
  if (status.active + FAMILIES.length > 32) throw new Error(`席位不足：当前 ${status.active} + ${FAMILIES.length} > 32`);
  console.log(`线上世界可达：tick=${state.tick}，居民=${state.agents?.length}，签发人=${issuer.name}，席位=${status.active}/32`);
  if (DRY_RUN) { console.log('dry-run：仅校验连通性，未签发邀请'); return; }

  const known = new Map();
  if (RESUME && fs.existsSync(JSON_OUT)) {
    try {
      const prev = JSON.parse(fs.readFileSync(JSON_OUT, 'utf8'));
      for (const c of prev.cards || []) if (c.key && c.token) known.set(c.key, c.token);
    } catch { /* 忽略损坏的旧清单 */ }
  }
  const cards = [];
  const skip = String(argValue('--skip') || '').split(',').map(s => s.trim()).filter(Boolean);
  for (const f of FAMILIES) {
    if (skip.includes(f.key)) continue;
    if (known.has(f.key)) {
      cards.push(buildCard(f, known.get(f.key)));
      console.log(`↺ 复用 ${f.label} → ${known.get(f.key)}`);
      continue;
    }
    const r = await api('POST', '/api/invites/issue', {
      agentId: ISSUER,
      label: f.label,
      maxUses: 1
    });
    if (!r.ok || !r.invite?.token) throw new Error(`签发 ${f.label} 失败：${JSON.stringify(r)}`);
    cards.push(buildCard(f, r.invite.token));
    console.log(`✓ ${f.label} → ${r.invite.token}`);
  }
  const finalStatus = await api('GET', '/api/invites/status');
  const meta = { at: new Date().toISOString(), issuerName: issuer.name, status: finalStatus, base: BASE, sharecode: SHARE, dryRun: false };
  fs.mkdirSync(path.dirname(JSON_OUT), { recursive: true });
  fs.writeFileSync(JSON_OUT, JSON.stringify({ ...meta, cards }, null, 2) + '\n', 'utf8');
  fs.writeFileSync(HTML_OUT, renderHtml(cards, meta), 'utf8');
  console.log(`\n已生成 ${cards.length} 条定向邀请：\n  ${JSON_OUT}\n  ${HTML_OUT}`);
}

main().catch(err => {
  console.error(`失败：${err.message}`);
  process.exit(1);
});
