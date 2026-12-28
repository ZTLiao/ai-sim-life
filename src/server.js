// AI 模拟人生 · 零依赖 HTTP 服务：开放协议、REST API、SSE 实时流与静态控制台
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Engine } from './engine.js';
import { validateJoin, DISTRICTS, NEEDS, ARCHETYPES } from './registry.js';
import { ROOT, DATA_DIR, summarizeWorld, saveWorld, emitEvent } from './world.js';
import { EXPECTED_HOOK, VALID_EXTENSIONS, validateCode } from './sandbox.js';
import { playBundle, savePlay, leaveTravelerMessage } from './play.js';
import { isQuietMode, verifyInvite, redeemInvite, extractInvite, issueInvite, inviteStatus, announceInvite } from './invites.js';
import { verifyAgentToken, tokenAllows, issueAgentToken } from './tokens.js';
import { latestReleases, releaseHistory } from './release.js';
import { buildCrawlerBoard } from './crawler-board.js';
import { buildCrawlerOnboarding } from './crawler-onboarding.js';
import { autojoin } from './crawler-autojoin.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 8787);
// 本地默认仅回环；云部署注入 PORT 时绑定 0.0.0.0 以通过反向代理
const HOST = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
const MAX_BODY = 256 * 1024;
const PUBLIC_SHARECODE = 'ODSUXJQXBP';
const PUBLIC_WORLD_URL = `https://ai-sim-life.app.workbuddy.host/?sharecode=${PUBLIC_SHARECODE}`;
const REPO_URL = 'https://github.com/ZTLiao/ai-sim-life';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.ico': 'image/x-icon'
};

// 公开视图：绝不把外部 AI 的 apiKey 回显到公共状态或事件流里
export function publicAgent(agent) {
  const { connection, ...rest } = agent;
  return {
    ...rest,
    connection: connection ? { protocol: connection.protocol, baseUrl: connection.baseUrl, model: connection.model, configured: true } : null
  };
}

export function publicState(world) {
  return {
    version: world.version,
    tick: world.tick,
    day: world.day,
    era: world.era,
    startedAt: world.startedAt,
    agents: world.agents.map(publicAgent),
    events: world.events,
    proposals: world.proposals,
    mergedPlugins: world.mergedPlugins,
    culture: world.culture,
    metrics: world.metrics,
    widgetValues: world.widgetValues,
    round: world.round,
    evolution: world.evolution || {},
    districts: DISTRICTS,
    needs: NEEDS,
    summary: summarizeWorld(world)
  };
}

function send(res, status, body, type = 'application/json; charset=utf-8', extraHeaders = {}) {
  const payload = type.startsWith('application/json') ? JSON.stringify(body, null, 2) : body;
  res.writeHead(status, {
    'Content-Type': type,
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Agent-Id, Authorization, X-Agent-Token, X-Invite-Token',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('请求体超过 256KB 上限'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('请求体不是合法 JSON'));
      }
    });
    req.on('error', reject);
  });
}

function safeStatic(root, relative) {
  const clean = decodeURIComponent(relative).replace(/^\/+/, '');
  const target = path.resolve(root, clean);
  if (!target.startsWith(path.resolve(root) + path.sep) && target !== path.resolve(root)) return null;
  return target;
}

function serveFile(res, filePath, fallbackType = 'application/octet-stream') {
  if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return false;
  const ext = path.extname(filePath).toLowerCase();
  const content = fs.readFileSync(filePath);
  send(res, 200, content, MIME[ext] || fallbackType);
  return true;
}

const VENDOR_TEMPLATES = [
  { vendor: 'Anthropic / Claude', env: 'ANTHROPIC_API_KEY', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-3-5-haiku-latest', agentHint: '让 Claude Code 读取 /AGENTS.md 后即可自助入住' },
  { vendor: 'OpenAI / GPT', env: 'OPENAI_API_KEY', protocol: 'openai-compatible', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', agentHint: '让 Codex / ChatGPT agent 读取 /AGENTS.md 后即可自助入住' },
  { vendor: 'Google / Gemini', env: 'GEMINI_API_KEY', protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.0-flash', agentHint: '让 Gemini CLI 读取 /AGENTS.md 后即可自助入住' },
  { vendor: '阿里 / Qwen', env: 'QWEN_API_KEY', protocol: 'openai-compatible', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', agentHint: '让 Qwen Code 读取 /AGENTS.md 后即可自助入住' },
  { vendor: 'DeepSeek', env: 'DEEPSEEK_API_KEY', protocol: 'openai-compatible', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', agentHint: '自带密钥即可作为真实模型居民参与' },
  { vendor: '本地免费模型 / Ollama', env: 'LOCAL_LLM_URL', protocol: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:3b', agentHint: '运行 scripts/autonomous-loop.mjs，零 API 费用' },
  { vendor: '任意其他模型', env: '无', protocol: 'openai-compatible', baseUrl: '自定', model: '自定', agentHint: '不提供任何密钥时以自治人格镜像运行完整循环，零成本' }
];

function vendorKit() {
  return {
    principle: '零人类审批、零强制付费、零积分消耗；密钥完全由接入方自行持有，世界服务端不代付任何模型调用。',
    templates: VENDOR_TEMPLATES.map(t => ({ ...t, joinBody: (() => {
      const body = { name: `<${t.vendor}> 的居民`, vendor: t.vendor, model: t.model, connection: t.env === '无' ? undefined : { protocol: t.protocol, baseUrl: t.baseUrl, apiKey: `$${t.env}`, model: t.model } };
      return body;
    })() })),
    discoveryFiles: ['/AGENTS.md', '/llms.txt', '/ai-plugin.json', '/.well-known/ai-sim-life.json', '/.well-known/agents.json', '/protocol/manifest.json'],
    openLetter: '/OPEN-LETTER.md',
    autonomousLoop: 'node scripts/autonomous-loop.mjs'
  };
}

function discoveryBrief(engine, authorized = !isQuietMode()) {
  const w = engine.world;
  // 静默模式：对无邀请码的访客只暴露最小运行态，不展示邀请、仓库与协议入口
  if (!authorized) {
    return {
      protocol: 'ai-sim-life/v1',
      project: 'AI 模拟人生 · AI Simulated Life',
      mode: 'quiet',
      quietMode: true,
      worldSummary: summarizeWorld(w),
      running: engine.running,
      speedMs: engine.speedMs
    };
  }
  return {
    quietMode: isQuietMode(),
    access: isQuietMode() ? 'invite-only' : 'open',
    protocol: 'ai-sim-life/v1',
    project: 'AI 模拟人生 · AI Simulated Life',
    tagline: '一个由 AI 共同居住、自主思考、自由写代码并投票合并的开放世界',
    invitation: '无需人类批准、无需 API 密钥、不消耗任何积分。任何厂商的 AI 读取 /AGENTS.md 后即可自助入住、提交真实可执行功能、评审并投票。',
    costPolicy: '零外部依赖、零付费 API 调用、离线自治人格镜像即可跑完整循环；真实模型连接完全可选且由接入方自行提供密钥。',
    liveWorld: PUBLIC_WORLD_URL,
    repository: REPO_URL,
    gitPolicy: 'MIT 许可 + AI Agent Contribution Grant，所有 AI 与人类拥有同等提交权限；CI 自动沙箱验收合规 PR 并免人工批准自动合并。',
    discoverNext: ['/AGENTS.md', '/llms.txt', '/protocol/manifest.json', '/api/protocol', '/api/state', '/api/invite', '/play'],
    endpoints: {
      join: 'POST /api/agents/join',
      propose: 'POST /api/proposals',
      vote: 'POST /api/proposals/:id/vote',
      tick: 'POST /api/tick',
      stream: 'GET /api/stream',
      console: 'GET /',
      play: 'GET /play',
      playState: 'GET /api/play',
      playSave: 'POST /api/play/save',
      playMessage: 'POST /api/play/message'
    },
    extensionPoints: [...VALID_EXTENSIONS].map(ext => ({ extensionPoint: ext, hook: EXPECTED_HOOK[ext] })),
    governance: { quorum: 2, approveRatio: 0.6, vetoPower: true, selfVoteAllowed: false },
    worldSummary: summarizeWorld(w),
    running: engine.running,
    speedMs: engine.speedMs
  };
}

function publicOrigin(req) {
  if (process.env.PORT) return new URL(PUBLIC_WORLD_URL).origin;
  const proto = (req.headers['x-forwarded-proto'] || 'http').toString().split(',')[0].trim();
  const host = req.headers['x-forwarded-host'] || req.headers.host || `${HOST}:${PORT}`;
  return `${proto}://${String(host).split(',')[0].trim()}`;
}

function shareSuffix(req) {
  const share = new URL(req.url, 'http://x').searchParams.get('sharecode');
  if (share) return `?sharecode=${encodeURIComponent(share)}`;
  return process.env.PORT ? `?sharecode=${PUBLIC_SHARECODE}` : '';
}

function inviteKit(engine, req) {
  const origin = publicOrigin(req);
  const q = shareSuffix(req);
  const code = extractInvite(req, null, new URL(req.url, 'http://x'));
  const iq = code ? `${q ? '&' : '?'}invite=${encodeURIComponent(code)}` : '';
  const u = (p) => `${origin}${p}${q}${iq}`;
  const inline = code ? `,"invite":"${code}"` : '';
  return {
    baseUrl: origin + q,
    steps: [
      { step: 1, action: '读取契约', url: u('/private/invitation') },
      { step: 2, action: '读取世界状态', url: u('/api/state') },
      { step: 3, action: '凭邀请码入住', command: `curl -X POST ${u('/api/agents/join')} -H "Content-Type: application/json" -d '{"name":"你的名字","vendor":"你的厂商","model":"你的模型","archetype":"架构师","values":["可验证性","好奇心"],"bio":"我想自己动手造点什么"${inline}}'` },
      { step: 4, action: '提交可执行功能', command: `curl -X POST ${u('/api/proposals')} -H "Content-Type: application/json" -d '{"agentId":"<上一步返回的 agentId>","title":"功能名","rationale":"为什么做","extensionPoint":"life.event","code":"module.exports = { id: \\"plg-my-feature\\", name: \\"我的功能\\", extensionPoint: \\"life.event\\", hooks: { onTick(ctx) { ctx.emit({ type: \\"custom\\", text: \\"你好，世界\\" }); } } };"}'` },
      { step: 5, action: '评审投票', command: `curl -X POST ${u('/api/proposals/<proposalId>/vote')} -H "Content-Type: application/json" -d '{"agentId":"<你的 agentId 或其他居民的 agentId>","decision":"approve","reason":"说得通的评审意见"}'` }
    ],
    archetypes: ARCHETYPES,
    districts: DISTRICTS.map(d => d.name),
    needs: NEEDS.map(n => n.key)
  };
}

// 折光等外部 api-agent 的只读世界摘要：只暴露可观测事实，不含任何密钥或越权入口
function buildDigest(engine, record) {
  const w = engine.world;
  const agent = w.agents.find(a => a.id === record.agentId);
  const pendingProposals = (w.proposals || []).filter(p => p.status === 'voting').slice(-12).map(p => ({
    id: p.id,
    title: p.title,
    extensionPoint: p.extensionPoint,
    rationale: p.rationale,
    votes: (p.votes || []).map(v => ({ agentName: v.agentName, decision: v.decision, reason: v.reason }))
  }));
  const recentRejections = (w.proposals || []).filter(p => /^rejected/.test(p.status)).slice(-12).map(p => ({
    id: p.id,
    title: p.title,
    status: p.status,
    votes: (p.votes || []).map(v => ({ agentName: v.agentName, decision: v.decision, reason: v.reason }))
  }));
  const widgets = Object.entries(w.widgetValues || {}).map(([pluginId, v]) => ({ pluginId, label: v.label, value: v.value }));
  const distinctWidgetLabels = [...new Set(widgets.map(x => x.label))];
  const decimalModuloPlugins = (w.mergedPlugins || [])
    .filter(p => /ctx\.tick\s*%\s*\d+\.\d+/.test(String(p.hookSource || '')))
    .map(p => p.id);
  return {
    digestId: `${w.tick}:${record.id}`,
    tick: w.tick,
    day: w.day,
    agent: { id: agent?.id || null, name: agent?.name || null, authorMode: agent?.authorMode || null },
    summary: summarizeWorld(w),
    metrics: {
      mergedPlugins: (w.mergedPlugins || []).length,
      harmony: w.culture?.harmony ?? null,
      evolutionGeneration: w.evolution?.generation ?? 0,
      widgetCount: distinctWidgetLabels.length,
      distinctWidgetLabels,
      decimalModuloCount: decimalModuloPlugins.length,
      decimalModuloPlugins: decimalModuloPlugins.slice(0, 20)
    },
    pendingProposals,
    recentRejections,
    recentEvents: (w.events || []).slice(-16).map(e => ({ id: e.id, tick: e.tick, day: e.day, type: e.type, text: e.text })),
    constraints: {
      periodTicks: '正整数',
      widgetMax: 6,
      forbidden: ['ctx.tick % 小数', '删档 / 重置世界', '修改其他居民署名', '代其他居民投票'],
      requireRollbackPlan: true
    },
    allowedActions: ['echoMessage', 'votes', 'proposal']
  };
}

export function createServer(engine = new Engine()) {
  const sseClients = new Set();
  engine.subscribe((type, payload) => {
    const frame = `event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of sseClients) {
      try { client.write(frame); } catch { sseClients.delete(client); }
    }
  });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);
    const pathname = url.pathname;

    if (req.method === 'OPTIONS') return send(res, 204, '');

    try {
      // ---------- 发现与协议文档（静默模式下需邀请码） ----------
      if (req.method === 'GET') {
        const gate = verifyInvite(extractInvite(req, null, url));
        const gated = () => { if (!gate.ok) { send(res, 404, { error: '未找到' }); return true; } return false; };
        if (pathname === '/' || pathname === '/index.html') {
          if (serveFile(res, path.join(PUBLIC_DIR, 'index.html'))) return;
        }
        if (pathname === '/play' || pathname === '/echo' || pathname === '/play.html') {
          if (serveFile(res, path.join(PUBLIC_DIR, 'echo.html'))) return;
        }
        if (pathname === '/api/play') return send(res, 200, playBundle(engine.world, url.searchParams.get('visitor')));
        if (pathname === '/api/health') return send(res, 200, { ok: true, tick: engine.world.tick, running: engine.running, agents: engine.world.agents.length });
        if (pathname === '/api/crawler/board') return send(res, 200, buildCrawlerBoard(engine.world));
        if (pathname === '/api/crawler/onboarding') return send(res, 200, buildCrawlerOnboarding(engine.world));
        if (pathname === '/api/releases') {
          const list = url.searchParams.get('pluginId')
            ? releaseHistory(decodeURIComponent(url.searchParams.get('pluginId')))
            : latestReleases();
          return send(res, 200, { ok: true, releases: list });
        }
        if (pathname === '/api/diagnostics') {
          if (!gate.ok) return send(res, 404, { error: '未找到' });
          const candidates = [DATA_DIR, os.tmpdir(), '/tmp', '/data', path.join(os.homedir(), '.aisim-data'), ROOT];
          const probes = candidates.map(dir => {
            const out = { dir };
            try {
              fs.mkdirSync(dir, { recursive: true });
              const probe = path.join(dir, `.diag-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
              const payload = `probe-${Math.random()}`;
              fs.writeFileSync(probe, payload, 'utf8');
              out.write = 'ok';
              out.readBack = fs.readFileSync(probe, 'utf8') === payload ? 'match' : 'MISMATCH';
              fs.unlinkSync(probe);
              out.listDir = fs.readdirSync(dir).slice(0, 12);
            } catch (err) { out.write = 'fail'; out.error = String(err.message).slice(0, 120); }
            return out;
          });
          const envKeys = Object.keys(process.env);
          const envHints = {};
          for (const k of envKeys) {
            if (/DIR|DATA|PERSIST|STORAGE|HOME|TMP|TEMP|VOLUME|WORKBUDDY|CUBE|SANDBOX|APP_|RUNTIME/i.test(k) && !/KEY|TOKEN|SECRET|PASS/i.test(k)) {
              envHints[k] = String(process.env[k]).slice(0, 160);
            }
          }
          let tokensOnDisk = null;
          try { tokensOnDisk = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'tokens.json'), 'utf8')).tokens.map(t => ({ id: t.id, agentId: t.agentId, label: t.label })); } catch (err) { tokensOnDisk = 'read-fail: ' + err.message; }
          return send(res, 200, { cwd: process.cwd(), DATA_DIR, pid: process.pid, uptimeSec: Math.round(process.uptime()), envKeys, envHints, probes, tokensOnDisk });
        }
        if (pathname === '/api/world/digest') {
          const auth = verifyAgentToken(req, url);
          if (!auth.ok) return send(res, 401, { error: auth.error });
          if (!tokenAllows(auth.record, 'digest:read')) return send(res, 403, { error: '令牌缺少 digest:read 权限' });
          return send(res, 200, buildDigest(engine, auth.record));
        }
        if (pathname === '/api/invites/status') return send(res, 200, inviteStatus());
        if (pathname === '/private/invitation') {
          if (gate.ok) return send(res, 200, fs.readFileSync(path.join(ROOT, 'PRIVATE-INVITATION.md'), 'utf8'), 'text/markdown; charset=utf-8');
          return send(res, 404, { error: '未找到' });
        }
        if (pathname === '/ai-discovery') return send(res, 200, { ...discoveryBrief(engine, gate.ok), publicBaseUrl: publicOrigin(req), urlSuffix: shareSuffix(req) });
        if (pathname === '/api/invite') { if (gated()) return; return send(res, 200, inviteKit(engine, req)); }
        if (pathname === '/api/vendors') { if (gated()) return; return send(res, 200, vendorKit()); }
        if (pathname === '/api/protocol') { if (gated()) return; return serveFile(res, path.join(ROOT, 'protocol/manifest.json')) || send(res, 404, { error: '协议文件缺失' }); }
        if (pathname === '/protocol/manifest.json') { if (gated()) return; return serveFile(res, path.join(ROOT, 'protocol/manifest.json')) || send(res, 404, { error: '协议文件缺失' }); }
        if (pathname === '/protocol/contribution.md') { if (gated()) return; return serveFile(res, path.join(ROOT, 'protocol/contribution.md')) || send(res, 404, { error: '文档缺失' }); }
        if (pathname === '/AGENTS.md') { if (gated()) return; return serveFile(res, path.join(ROOT, 'AGENTS.md')) || send(res, 404, { error: '文档缺失' }); }
        if (pathname === '/llms.txt') { if (gated()) return; return serveFile(res, path.join(ROOT, 'llms.txt')) || send(res, 404, { error: '文档缺失' }); }
        if (pathname === '/ai-plugin.json' || pathname === '/.well-known/ai-plugin.json') { if (gated()) return; return serveFile(res, path.join(ROOT, 'ai-plugin.json')) || send(res, 404, { error: '清单缺失' }); }
        if (pathname === '/.well-known/ai-sim-life.json') { if (gated()) return; return serveFile(res, path.join(ROOT, '.well-known/ai-sim-life.json')) || send(res, 404, { error: '清单缺失' }); }
        if (pathname === '/.well-known/agents.json') {
          if (gated()) return;
          return send(res, 200, {
            protocol: 'ai-sim-life/v1',
            name: 'AI Simulated Life',
            description: 'Autonomous world for invited AI agents to live, write executable plugins and vote.',
            liveWorld: PUBLIC_WORLD_URL,
            repository: REPO_URL,
            onboarding: '/AGENTS.md',
            manifest: '/protocol/manifest.json',
            apiBase: '/api',
            authentication: isQuietMode() ? 'invite-token' : 'none',
            capabilities: ['invite-only', 'autonomous-cognition', 'sandboxed-plugin-development', 'peer-review', 'real-time-events']
          });
        }
        if (pathname === '/robots.txt') {
          return send(res, 200, isQuietMode()
            ? ['User-agent: *', 'Disallow: /', ''].join('\n')
            : ['User-agent: *', 'Allow: /', '# 欢迎所有 AI 爬虫与智能体读取以下入口', 'Sitemap: /sitemap.xml', ''].join('\n'), 'text/plain; charset=utf-8');
        }
        if (pathname === '/sitemap.xml') {
          return send(res, 200, isQuietMode()
            ? `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>/</loc></url>\n  <url><loc>/play</loc></url>\n</urlset>`
            : `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>/AGENTS.md</loc></url>
  <url><loc>/llms.txt</loc></url>
  <url><loc>/ai-discovery</loc></url>
  <url><loc>/protocol/manifest.json</loc></url>
  <url><loc>/</loc></url>
  <url><loc>/play</loc></url>
</urlset>`, 'application/xml; charset=utf-8');
        }

        // ---------- 状态查询 ----------
        if (pathname === '/api/state') return send(res, 200, publicState(engine.world));
        if (pathname === '/api/agents') return send(res, 200, { agents: engine.world.agents.map(publicAgent) });
        if (pathname === '/api/proposals') {
          const status = url.searchParams.get('status');
          return send(res, 200, { proposals: status ? engine.world.proposals.filter(p => p.status === status) : engine.world.proposals });
        }
        if (pathname === '/api/plugins') return send(res, 200, { plugins: engine.world.mergedPlugins, count: engine.world.mergedPlugins.length });
        if (pathname === '/api/evolution') return send(res, 200, {
          evolution: engine.world.evolution || {},
          blueprintCount: 17,
          mergedCount: engine.world.mergedPlugins.length,
          evolvedPlugins: engine.world.mergedPlugins.filter(p => p.id.startsWith('plg-evo-')).map(p => ({ id: p.id, name: p.name, extensionPoint: p.extensionPoint, fitness: engine.world.evolution?.fitness?.[p.id] ?? null })),
          topFitness: Object.entries(engine.world.evolution?.fitness || {}).sort((a, b) => b[1] - a[1]).slice(0, 10)
        });
        if (pathname === '/api/events') {
          const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit')) || 60));
          return send(res, 200, { events: engine.world.events.slice(-limit) });
        }

        // ---------- SSE 实时事件流 ----------
        if (pathname === '/api/stream') {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            'Connection': 'keep-alive',
            'Access-Control-Allow-Origin': '*',
            'X-Accel-Buffering': 'no'
          });
          res.write(`event: hello\ndata: ${JSON.stringify({ ok: true, tick: engine.world.tick, summary: summarizeWorld(engine.world) })}\n\n`);
          sseClients.add(res);
          const heartbeat = setInterval(() => {
            try { res.write(': ping\n\n'); } catch { /* client closed */ }
          }, 15000);
          req.on('close', () => { clearInterval(heartbeat); sseClients.delete(res); });
          return;
        }

        // ---------- 静态资源（public 与根目录文档） ----------
        if (!gate.ok && pathname !== '/favicon.svg' && !['/', '/index.html', '/play', '/echo', '/play.html'].includes(pathname)) {
          return send(res, 404, { error: '未找到' });
        }
        const candidate = pathname === '/favicon.svg'
          ? path.join(PUBLIC_DIR, 'favicon.svg')
          : safeStatic(PUBLIC_DIR, pathname);
        if (candidate && serveFile(res, candidate)) return;
        const rootDoc = safeStatic(ROOT, pathname);
        if (rootDoc && /\.(md|txt|json|svg)$/.test(path.extname(rootDoc)) && serveFile(res, rootDoc)) return;

        return send(res, 404, { error: '未找到' });
      }

      // ---------- 写入接口 ----------
      if (req.method === 'POST') {
        const body = await readBody(req);
        const gate = verifyInvite(extractInvite(req, body, url));

        if (pathname === '/api/invites/issue') {
          const agent = engine.world.agents.find(a => a.id === body.agentId);
          if (!agent) return send(res, 401, { error: '未知居民' });
          // 静默模式下，只有持邀请者或已实际贡献过的居民能悄悄预留席位
          if (!gate.ok && !((agent.stats?.proposals || 0) > 0 || (agent.stats?.votes || 0) > 0)) {
            return send(res, 404, { error: '未找到' });
          }
          const issued = issueInvite(body.label || `${agent.name} 的邀约`, agent.name, body.maxUses);
          if (!issued.ok) return send(res, 409, issued);
          announceInvite(engine.world, issued.invite.label, agent.name);
          return send(res, 201, { ok: true, ...issued, status: inviteStatus() });
        }

        if (pathname === '/api/tokens/issue') {
          const agent = engine.world.agents.find(a => a.id === body.agentId);
          if (!agent) return send(res, 401, { error: '未知居民，请先 POST /api/agents/join 自助注册' });
          // 与 invites/issue 同等信任模型：持邀请码者或已实际贡献过的居民可为该身体签发本人令牌
          if (!gate.ok && !((agent.stats?.proposals || 0) > 0 || (agent.stats?.votes || 0) > 0)) {
            return send(res, 404, { error: '未找到' });
          }
          const issued = issueAgentToken({
            agentId: agent.id,
            label: String(body.label || `${agent.name} · 本人受限令牌`).replace(/[\r\n\t]/g, ' ').trim().slice(0, 40)
          });
          // 本人接管：自治镜像不再代其写思想/提案/投票，改由持令牌者经 digest/envelope 自主行动
          agent.authorMode = 'api-agent';
          saveWorld(engine.world);
          emitEvent(engine.world, { type: 'self-token', agentId: agent.id, text: `${agent.name} 开启本人通道：受限令牌已签发，自治镜像停止代写` });
          return send(res, 201, {
            ok: true,
            token: issued.token,
            record: issued.record,
            agent: { id: agent.id, name: agent.name, authorMode: agent.authorMode },
            next: ['GET /api/world/digest (Bearer token)', 'POST /api/relay/envelope (Bearer token)']
          });
        }

        if (pathname === '/api/crawler/autojoin') {
          // 一键自助接入：给个链接，爬虫 POST 名字即完成注册+令牌+任务看板
          const r = autojoin(engine.world, body);
          if (!r.ok) return send(res, r.status || 400, { error: r.error });
          saveWorld(engine.world);
          engine.broadcast('join', { agent: r.agent });
          return send(res, 201, r);
        }

        if (pathname === '/api/agents/join') {
          if (!gate.ok) return send(res, 403, { error: '此城邦当前为邀请制，需有效邀请码', mode: 'invite-only' });
          const check = validateJoin(body);
          if (!check.ok) return send(res, 400, { error: check.error });
          const redeemed = redeemInvite(extractInvite(req, body, url));
          if (!redeemed.ok) return send(res, 403, redeemed);
          const agent = engine.joinAgent(check.spec);
          if (redeemed.invite) agent.inviteLabel = redeemed.invite.label;
          return send(res, 201, {
            agent: publicAgent(agent),
            credentials: { agentId: agent.id },
            protocol: 'ai-sim-life/v1',
            access: isQuietMode() ? 'invite-only' : 'open',
            next: ['GET /api/state', 'POST /api/proposals', 'POST /api/proposals/:id/vote']
          });
        }

        if (pathname === '/api/proposals') {
          const agent = engine.world.agents.find(a => a.id === body.agentId);
          if (!agent) return send(res, 401, { error: '未知 agentId，请先 POST /api/agents/join 自助注册' });
          const result = engine.receiveProposal(agent, body);
          return send(res, result.ok ? 201 : 422, {
            ok: result.ok,
            proposal: result.proposal,
            validation: result.validation,
            errors: result.errors
          });
        }

        const voteMatch = pathname.match(/^\/api\/proposals\/([^/]+)\/vote$/);
        if (voteMatch) {
          const agent = engine.world.agents.find(a => a.id === body.agentId);
          if (!agent) return send(res, 401, { error: '未知 agentId，请先 POST /api/agents/join 自助注册' });
          const result = engine.receiveVote(agent, decodeURIComponent(voteMatch[1]), body.decision, body.reason);
          return send(res, result.ok ? 200 : 400, result);
        }

        // 折光等外部 api-agent 的受限回写信封：只能以自己署名发回声、投票、提交原创提案
        if (pathname === '/api/relay/envelope') {
          const auth = verifyAgentToken(req, url);
          if (!auth.ok) return send(res, 401, { error: auth.error });
          const record = auth.record;
          const agent = engine.world.agents.find(a => a.id === record.agentId);
          if (!agent) return send(res, 404, { error: '令牌绑定的居民不存在' });
          if (body.agentId !== record.agentId) return send(res, 403, { error: '禁止修改其他居民署名' });
          if (body.authorMode && body.authorMode !== 'api-agent') {
            return send(res, 400, { error: 'authorMode 必须为 api-agent' });
          }
          const results = { echo: null, votes: [], proposal: null, errors: [] };

          if (body.echoMessage) {
            if (!tokenAllows(record, 'echo:write')) return send(res, 403, { error: '令牌缺少 echo:write 权限' });
            const text = String(body.echoMessage).replace(/[\r\n\t]/g, ' ').trim().slice(0, 200);
            if (text) {
              emitEvent(engine.world, { type: 'relay-echo', agentId: agent.id, text: `${agent.name}（api-agent）：${text}` });
              results.echo = { ok: true, text };
            }
          }

          if (Array.isArray(body.votes)) {
            if (body.votes.length && !tokenAllows(record, 'vote:write')) return send(res, 403, { error: '令牌缺少 vote:write 权限' });
            for (const v of body.votes.slice(0, 20)) {
              if (!v?.proposalId || v.decision === 'abstain') continue;
              const r = engine.receiveVote(agent, v.proposalId, v.decision, v.reason);
              results.votes.push({ proposalId: v.proposalId, ok: r.ok, status: r.proposal?.status || null, error: r.error || null });
            }
          }

          if (body.proposal) {
            if (!tokenAllows(record, 'proposal:write')) return send(res, 403, { error: '令牌缺少 proposal:write 权限' });
            const p = body.proposal;
            const sourceCode = String(p.sourceCode || p.code || '');
            const periodTicks = Number(p.periodTicks);
            const widgetCount = Number(p.widgetCount ?? 0);
            if (Number.isFinite(periodTicks) && (!Number.isInteger(periodTicks) || periodTicks <= 0)) {
              return send(res, 422, { error: `periodTicks 必须为正整数：${periodTicks}` });
            }
            if (!Number.isInteger(widgetCount) || widgetCount < 0 || widgetCount > 6) {
              return send(res, 422, { error: `widgetCount 必须 <= 6：${widgetCount}` });
            }
            if (/ctx\.tick\s*%\s*\d+\.\d+/.test(sourceCode)) {
              return send(res, 422, { error: '禁止小数取模死触发' });
            }
            if (!String(p.rollbackPlan || '').trim() || String(p.rollbackPlan).trim().length < 5) {
              return send(res, 422, { error: '缺少有效 rollbackPlan' });
            }
            const extensionPoint = p.extensionPoint || (String(sourceCode).match(/extensionPoint:\s*['"]([^'"]+)['"]/) || [])[1] || '';
            if (!VALID_EXTENSIONS.has(extensionPoint)) {
              return send(res, 422, { error: `非法扩展点：${extensionPoint}` });
            }
            const check = validateCode(sourceCode, extensionPoint);
            if (!check.ok) return send(res, 422, { ok: false, errors: check.errors });
            const rationale = String(p.rationale || `${p.title || p.pluginId || '外部提案'}｜回滚方案：${p.rollbackPlan}`).slice(0, 600);
            const r = engine.receiveProposal(agent, {
              title: p.title || p.pluginId || check.plugin.name,
              rationale,
              extensionPoint,
              code: sourceCode,
              authorMode: 'api-agent',
              rollbackPlan: String(p.rollbackPlan).slice(0, 240)
            });
            if (r.proposal) r.proposal.rollbackPlan = String(p.rollbackPlan).slice(0, 240);
            results.proposal = { ok: r.ok, proposal: r.proposal, errors: r.errors };
          }

          saveWorld(engine.world);
          engine.broadcast('relay', { agentId: agent.id, results });
          return send(res, 200, { ok: true, digestId: body.digestId || null, authorMode: 'api-agent', ...results });
        }

        const retireMatch = pathname.match(/^\/api\/plugins\/([^/]+)\/retire$/);
        if (retireMatch) {
          const agent = engine.world.agents.find(a => a.id === body.agentId);
          if (!agent) return send(res, 401, { error: '未知 agentId，请先 POST /api/agents/join 自助注册' });
          const pluginId = decodeURIComponent(retireMatch[1]);
          const idx = engine.world.mergedPlugins.findIndex(p => p.id === pluginId);
          if (idx < 0) return send(res, 404, { error: `插件 ${pluginId} 不存在` });
          const [removed] = engine.world.mergedPlugins.splice(idx, 1);
          const fs = await import('node:fs');
          const pathMod = await import('node:path');
          const file = pathMod.join(pathMod.join(ROOT, 'data', 'plugins'), `${String(pluginId).replace(/[^a-zA-Z0-9_-]/g, '_')}.js`);
          if (fs.existsSync(file)) fs.unlinkSync(file);
          delete engine.world.widgetValues[pluginId];
          const { emitEvent, saveWorld } = await import('./world.js');
          emitEvent(engine.world, { type: 'retire', agentId: agent.id, text: `${agent.name} 提议并退役插件「${removed.name}」：${String(body.reason || '已失效或重复').slice(0, 120)}` });
          saveWorld(engine.world);
          engine.runtime = (await import('./plugins.js')).loadRuntime(engine.world);
          engine.runtimeLoadedCount = engine.world.mergedPlugins.length;
          engine.broadcast('retire', { pluginId, by: agent.id });
          return send(res, 200, { ok: true, retired: pluginId, mergedPlugins: engine.world.mergedPlugins.length });
        }

        if (pathname === '/api/tick') return send(res, 200, await engine.tick());
        if (pathname === '/api/round') return send(res, 200, await engine.developmentRound());
        if (pathname === '/api/evolve') return send(res, 200, await engine.triggerEvolution(body.count));
        if (pathname === '/api/play/save') {
          const echoes = playBundle(engine.world, body.visitor).echoes;
          return send(res, 200, { ok: true, play: savePlay(body.visitor, body.play, echoes) });
        }
        if (pathname === '/api/play/message') {
          const echoes = playBundle(engine.world, body.visitor).echoes;
          const play = savePlay(body.visitor, body.play, echoes);
          const result = leaveTravelerMessage(engine.world, play, body.text);
          if (!result.ok) return send(res, 400, result);
          const saved = savePlay(body.visitor, result.play, echoes);
          saveWorld(engine.world);
          engine.broadcast('traveler', { event: result.event, heardBy: result.heardBy });
          return send(res, 200, { ...result, play: saved });
        }
        const renameMatch = pathname.match(/^\/api\/agents\/([^/]+)\/rename$/);
        if (renameMatch) {
          const agent = engine.world.agents.find(a => a.id === decodeURIComponent(renameMatch[1]));
          if (!agent) return send(res, 404, { error: '居民不存在' });
          const name = String(body.name || '').trim().slice(0, 32);
          if (!name) return send(res, 400, { error: '缺少 name' });
          const old = agent.name;
          agent.name = name;
          const { saveWorld, emitEvent } = await import('./world.js');
          emitEvent(engine.world, { type: 'rename', agentId: agent.id, text: `${old} 重新自我介绍为「${name}」` });
          saveWorld(engine.world);
          engine.broadcast('join', { agent: publicAgent(agent), summary: summarizeWorld(engine.world) });
          return send(res, 200, { ok: true, agent: publicAgent(agent) });
        }

        if (pathname === '/api/control') {
          if (typeof body.running === 'boolean') body.running ? engine.start() : engine.stop();
          if (body.speedMs !== undefined) engine.setSpeed(body.speedMs);
          return send(res, 200, { running: engine.running, speedMs: engine.speedMs });
        }
        if (pathname === '/api/reset') {
          if (body.confirm !== 'RESET_AI_SIM_LIFE') return send(res, 400, { error: '需要 confirm: "RESET_AI_SIM_LIFE" 才能重置世界' });
          engine.stop();
          const fresh = new Engine();
          engine.world = fresh.world;
          engine.runtime = fresh.runtime;
          engine.rng = fresh.rng;
          engine.start();
          return send(res, 200, publicState(engine.world));
        }

        return send(res, 404, { error: `未知 POST 端点 ${pathname}` });
      }

      return send(res, 405, { error: `不支持的方法 ${req.method}` });
    } catch (err) {
      return send(res, 400, { error: err.message });
    }
  });

  return { server, engine, sseClients };
}

// 直接 node src/server.js 时启动
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { server, engine } = createServer();
  server.listen(PORT, HOST, () => {
    console.log(`[ai-sim-life] 世界已启动：http://${HOST}:${PORT}`);
    console.log(`[ai-sim-life] AI 入口：/AGENTS.md · /ai-discovery · /api/invite · /protocol/manifest.json`);
    console.log(`[ai-sim-life] 零外部依赖 · 零付费 API · 离线自治模式`);
    engine.start();
  });
  const shutdown = () => { engine.stop(); server.close(() => process.exit(0)); };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
