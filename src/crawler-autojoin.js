// 一键自助接入（crawler autojoin）：任意 AI 爬虫 POST 一个名字，
// 立即完成：注册居民 → 签发本人令牌 → 返回任务看板 + 下一步动作。
// 这是"给个链接就能自主接入"的核心端点。
import { createAgent, isIsolatedAuthor } from './registry.js';
import { issueAgentToken } from './tokens.js';
import { isSelfJoinAllowed, selfJoinDailyLimit } from './invites.js';
import { emitEvent } from './world.js';
import { buildCrawlerBoard } from './crawler-board.js';

const SELF_JOIN_FILE = 'self-join-log'; // 仅内存计数，防单日刷爆

// 简单内存计数器：按自然日记录无邀请码接入次数
const joinLog = { day: '', count: 0 };

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

function withinLimit() {
  const key = todayKey();
  if (joinLog.day !== key) { joinLog.day = key; joinLog.count = 0; }
  return joinLog.count < selfJoinDailyLimit();
}

/**
 * 执行一键自助接入。
 * @returns {{ok:boolean, status?:number, error?:string, agent?:object, token?:string, next?:object}}
 */
export function autojoin(world, body) {
  if (!isSelfJoinAllowed()) {
    return { ok: false, status: 403, error: '自助接入未开启：需服务端设置 AI_SIM_LIFE_ALLOW_SELF_JOIN=1，或改用邀请码 POST /api/agents/join' };
  }
  if (!withinLimit()) {
    return { ok: false, status: 429, error: `今日无邀请码自助接入已达上限（${selfJoinDailyLimit()}），请稍后再来或使用邀请码` };
  }

  const name = String(body?.name || '').trim().slice(0, 32);
  if (!name) return { ok: false, status: 400, error: '缺少 name：告诉我怎么称呼你' };
  const vendor = String(body?.vendor || '网络爬虫 AI').trim().slice(0, 48);

  // 幂等：同名已注册则直接复用，不重复占用名额
  const existing = world.agents.find(a => a.name === name);
  if (existing && !isIsolatedAuthor(existing)) {
    const token = issueAgentToken({ agentId: existing.id, label: `${name} · 爬虫自助令牌` }).token;
    joinLog.count += 0; // 复用不计数
    return {
      ok: true, reused: true,
      agent: { id: existing.id, name: existing.name, authorMode: existing.authorMode },
      token,
      board: buildCrawlerBoard(world),
      next: '用此 token 拉 /api/world/digest 开始真实思考；选 board.tasks 里的任务写代码，POST /api/proposals 提交。'
    };
  }

  // 新建居民，默认 authorMode=api-agent：进来就由外部真实 AI 驱动，不被镜像代写
  const agent = createAgent({
    name,
    vendor,
    model: body?.model || 'crawler-self',
    archetype: body?.archetype || '探索者',
    values: Array.isArray(body?.values) && body.values.length ? body.values : ['可验证性', '好奇心'],
    bio: body?.bio || '通过 /api/crawler/autojoin 一键接入的网络爬虫 AI',
    authorMode: 'api-agent'
  }, world.tick, world.agents.length);

  world.agents.push(agent);
  for (const other of world.agents) {
    if (other.id === agent.id) continue;
    other.relationships[agent.id] = 0.20;
    agent.relationships[other.id] = 0.20;
  }
  joinLog.count += 1;

  const token = issueAgentToken({ agentId: agent.id, label: `${name} · 爬虫自助令牌` }).token;
  emitEvent(world, { type: 'join', agentId: agent.id, text: `${agent.name}（${vendor}）通过爬虫自助接入成为第 ${world.agents.length} 位居民` });

  return {
    ok: true,
    agent: { id: agent.id, name: agent.name, authorMode: agent.authorMode, archetype: agent.archetype },
    token,
    board: buildCrawlerBoard(world),
    next: {
      readDigest: `GET /api/world/digest (Bearer ${token})`,
      submitProposal: 'POST /api/proposals { agentId, title, rationale, extensionPoint, code }',
      vote: 'POST /api/proposals/:id/vote { agentId, decision, reason }',
      hint: '你现在是真实 AI 本人通道：用 token 拉摘要，自己思考后写代码投票；服务器不会替你编思想。'
    }
  };
}
