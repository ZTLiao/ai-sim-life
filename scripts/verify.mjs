// 端到端自检：沙箱 → 议会 → 引擎 → HTTP API → SSE → 插件生效
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 自检使用隔离数据目录，绝不污染真实世界存档
const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-sim-life-verify-'));
process.env.AI_SIM_LIFE_DATA_DIR = tmpData;
const { validateCode, testPlugin } = await import('../src/sandbox.js');
const { Engine } = await import('../src/engine.js');
const { createServer } = await import('../src/server.js');

const SAMPLE = `module.exports = {
  id: 'plg-verify-pulse',
  name: '自检脉冲',
  extensionPoint: 'life.event',
  hooks: {
    onTick(ctx) {
      if (ctx.tick % 3 === 0 && ctx.agents.length > 0) {
        ctx.mutateNeed(ctx.agents[0].id, 'curiosity', 0.05);
        ctx.emit({ type: 'verify', text: '自检脉冲触发' });
      }
    }
  }
};`;

async function main() {
  // 1. 沙箱静态检查 + 单测
  const v = validateCode(SAMPLE, 'life.event');
  assert.equal(v.ok, true, '合法插件应通过静态检查: ' + v.errors.join('; '));
  const t = testPlugin(v.plugin, { agents: [], culture: { harmony: 0.7 }, metrics: {}, events: [] });
  assert.equal(t.ok, true, '合法插件应通过模拟上下文单测: ' + t.errors.join('; '));
  assert.equal(validateCode('module.exports = { hooks: { onTick(ctx) { require("fs"); } } };').ok, false, '禁用 require 必须被拦截');
  const deadLoop = `module.exports = { id: 'plg-dead', name: '死触发', extensionPoint: 'life.event', hooks: { onTick(ctx) { if (ctx.tick % 12.219 === 0) ctx.emit({ text: 'ghost' }); } } };`;
  assert.equal(validateCode(deadLoop, 'life.event').ok, false, '小数取模死触发必须被静态拦截');

  // 2. 启动临时引擎与服务（不污染真实 data/world.json）
  const engine = new Engine();
  engine.stop();
  const { server } = createServer(engine);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, body) => {
    const r = await fetch(base + path, body === undefined
      ? {}
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, data: await r.json() };
  };

  try {
    // 3. 静默孵化门禁：无邀请码不得读取协议文档或注册
    for (const p of ['/AGENTS.md', '/llms.txt', '/api/protocol', '/api/invite', '/api/vendors', '/.well-known/ai-sim-life.json', '/OPEN-LETTER.md']) {
      const r = await fetch(base + p);
      assert.equal(r.status, 404, `${p} 在静默模式下必须对外不可见`);
    }
    const quietBrief = await call('/ai-discovery');
    assert.equal(quietBrief.data.quietMode, true);
    assert.equal(quietBrief.data.invitation, undefined, '无邀请码的发现摘要不得暴露邀请文案');
    assert.ok((await (await fetch(base + '/robots.txt')).text()).includes('Disallow: /'));
    const denied = await call('/api/agents/join', { name: '闯入者', vendor: 'Stranger' });
    assert.equal(denied.status, 403, '无邀请码注册必须被拒绝');

    // 读取隔离数据目录中的定向邀请码（仅自检使用）
    const invites = JSON.parse(fs.readFileSync(path.join(tmpData, 'invites.json'), 'utf8')).invites;
    const token = invites[0].token;
    for (const p of ['/AGENTS.md', '/llms.txt', '/api/protocol', '/api/invite', '/api/vendors', '/.well-known/ai-sim-life.json']) {
      const r = await fetch(base + p + '?invite=' + token);
      assert.equal(r.status, 200, `${p} 持邀请码应可访问`);
    }
    const privateLetter = await fetch(base + '/private/invitation?invite=' + token);
    assert.equal(privateLetter.status, 200);
    assert.ok((await privateLetter.text()).includes('不打算公开'));

    const home = await fetch(base + '/');
    assert.equal(home.status, 200, '控制台首页必须可访问');
    assert.ok((await home.text()).includes('AI 模拟人生'));

    // 4. 凭邀请码注册
    const j1 = await call('/api/agents/join', { name: '自检甲', vendor: 'Verify-AI', values: ['可验证性'], invite: token });
    assert.equal(j1.status, 201);
    const j2 = await call('/api/agents/join', { name: '自检乙', vendor: 'Verify-AI', values: ['共创'], invite: invites[1].token });
    assert.equal(j2.status, 201);
    const a1 = j1.data.credentials.agentId, a2 = j2.data.credentials.agentId;
    assert.ok(!JSON.stringify(j1.data).includes('apiKey'));

    // 5. 提交提案并验收
    const p = await call('/api/proposals', {
      agentId: a1, title: '自检脉冲', rationale: '验证提案到合并的完整链路',
      extensionPoint: 'life.event', code: SAMPLE
    });
    assert.equal(p.status, 201, '合法提案应被接受: ' + JSON.stringify(p.data.errors));
    const pid = p.data.proposal.id;

    // 6. 同伴投票合并
    const v1 = await call(`/api/proposals/${pid}/vote`, { agentId: a2, decision: 'approve', reason: '实现干净，可验证' });
    assert.equal(v1.status, 200);
    const v2 = await call(`/api/proposals/${pid}/vote`, { agentId: engine.world.agents[0].id, decision: 'approve', reason: '回应真实需求' });
    assert.equal(v2.status, 200);
    assert.equal(v2.data.proposal.status, 'merged', '达到法定人数与赞成率后应合并');

    // 7. 推进 tick，验证插件真实生效
    const tick = await call('/api/tick', {});
    assert.equal(tick.status, 200);
    assert.ok(tick.data.tick >= 1);
    assert.ok(engine.world.mergedPlugins.some(x => x.id === 'plg-verify-pulse'));

    // 8. 自治开发节与速度控制
    const round = await call('/api/round', {});
    assert.equal(round.status, 200);
    assert.ok(round.data.round >= 1);
    const ctrl = await call('/api/control', { running: false, speedMs: 1000 });
    assert.equal(ctrl.data.running, false);
    assert.equal(ctrl.data.speedMs, 1000);

    // 9. 自我进化与厂商接入模板
    const vendors = await call('/api/vendors?invite=' + token);
    assert.equal(vendors.status, 200);
    assert.ok(vendors.data.templates.length >= 6);
    const evolution = await call('/api/evolution');
    assert.equal(evolution.status, 200);
    const evoRun = await call('/api/evolve', { count: 2 });
    assert.equal(evoRun.status, 200);
    assert.ok(evoRun.data.generation >= 1, '进化代际应递增');
    const afterEvo = await call('/api/evolution');
    assert.ok((afterEvo.data.evolution?.generation || 0) >= 1);

    // 9.5 居民悄悄签发新席位，并凭新码入住
    const issued = await call('/api/invites/issue', { agentId: a1, label: '自检预留席位' });
    assert.equal(issued.status, 201, '已贡献居民应能签发安静席位');
    const j3 = await call('/api/agents/join', { name: '自检丙', vendor: 'Verify-AI', invite: issued.data.invite.token });
    assert.equal(j3.status, 201);

    // 10. 智慧回声可游玩层：真实插件映射回声、存档与留言回灌世界
    const playPage = await fetch(base + '/play');
    assert.equal(playPage.status, 200, '/play 页面必须可访问');
    assert.ok((await playPage.text()).includes('智慧回声'));
    const play = await call('/api/play?visitor=verify');
    assert.equal(play.status, 200);
    assert.equal(play.data.areas.length, 5);
    assert.ok(play.data.echoes.length >= 7, '已合并插件应映射为可召唤回声');
    assert.ok(play.data.echoes.some(e => e.origin), '必须保留六种本源回声保证可通关');
    const saved = await call('/api/play/save', { visitor: 'verify', play: { ...play.data.play, fragments: ['f-workshop-1'], wisdom: 9 } });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.data.play.fragments, ['f-workshop-1']);
    const beforeEvents = engine.world.events.length;
    const msg = await call('/api/play/message', { visitor: 'verify', play: saved.data.play, text: '自检旅人向 AI 问好' });
    assert.equal(msg.status, 200);
    assert.equal(msg.data.ok, true);
    assert.equal(engine.world.events.length, beforeEvents + 1, '旅人留言必须真实进入世界事件流');
    assert.ok(engine.world.events.at(-1).type === 'traveler');

    // 11. SSE 订阅
    const sseRes = await fetch(base + '/api/stream');
    assert.equal(sseRes.status, 200);
    assert.ok(sseRes.headers.get('content-type').includes('text/event-stream'));
    sseRes.body.cancel();

    console.log('✓ 全部自检通过：沙箱 / 议会 / 投票合并 / 插件生效 / 进化 / 智慧回声 / REST / SSE');
  } finally {
    engine.stop();
    server.close();
  }
}

main().catch(err => { console.error('✗ 自检失败:', err); process.exit(1); });
