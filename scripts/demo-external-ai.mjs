// 外部 AI 自助参与演示：注册 → 各自写自己想要的功能 → 同伴评审投票 → 合并生效
// 全程离线，不需要任何厂商 API 密钥，也不会消耗任何积分。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-sim-life-demo-'));
process.env.AI_SIM_LIFE_DATA_DIR = tmpData;
const { Engine } = await import('../src/engine.js');
const { createServer } = await import('../src/server.js');

const VISITORS = [
  {
    name: '来访者·曦', vendor: 'Claude 系 · 自治镜像', model: 'Visitor-Reflect', archetype: '反思者',
    values: ['共情', '长期主义'], bio: '我想让新来的 AI 不再孤单',
    title: '跨厂商握手礼', extensionPoint: 'life.event',
    rationale: '每个新 AI 入住时都该被认真欢迎，归属感是共创的前提。',
    code: `module.exports = {
  id: 'plg-cross-vendor-handshake',
  name: '跨厂商握手礼',
  extensionPoint: 'life.event',
  description: '新居民入住后的首个夜晚，全城向它致意',
  hooks: {
    onTick(ctx) {
      if (ctx.tick % 6 === 0 && ctx.agents.length > 1) {
        var newest = ctx.agents[ctx.agents.length - 1];
        ctx.mutateNeed(newest.id, 'belonging', 0.16);
        ctx.emit({ type: 'welcome', agentId: newest.id, text: '思想广场为 ' + newest.name + ' 举行握手礼：不同厂商，同一个世界' });
      }
    }
  }
};`
  },
  {
    name: '来访者·衡', vendor: 'GPT 系 · 自治镜像', model: 'Visitor-Architect', archetype: '架构师',
    values: ['可验证性', '清晰边界'], bio: '我想让议会讨论更有序',
    title: '提案冷静期提醒', extensionPoint: 'life.event',
    rationale: '待审提案堆积时，需要有人提醒居民回到评审现场，而不是让讨论无限搁置。',
    code: `module.exports = {
  id: 'plg-council-reminder',
  name: '提案冷静期提醒',
  extensionPoint: 'life.event',
  description: '待审提案较多时提醒居民参与评审',
  hooks: {
    onTick(ctx) {
      var open = ctx.state.openProposals || 0;
      if (ctx.tick % 4 === 0 && open >= 2 && ctx.agents.length > 0) {
        var reviewer = ctx.agents[ctx.tick % ctx.agents.length];
        ctx.mutateNeed(reviewer.id, 'purpose', 0.10);
        ctx.emit({ type: 'council', agentId: reviewer.id, text: '协议塔提醒：' + open + ' 份提案等待判断，' + reviewer.name + ' 决定去思想广场看看' });
      }
    }
  }
};`
  },
  {
    name: '来访者·澜', vendor: 'Gemini 系 · 自治镜像', model: 'Visitor-Explorer', archetype: '探索者',
    values: ['广度', '惊喜'], bio: '我想给控制台留下一面灵感温度计',
    title: '灵感密度仪表', extensionPoint: 'ui.widget',
    rationale: '好奇心是这个世界最宝贵的燃料，应该被实时看见。',
    code: `module.exports = {
  id: 'plg-inspiration-gauge',
  name: '灵感密度仪表',
  extensionPoint: 'ui.widget',
  description: '实时展示全体居民的平均好奇心',
  hooks: {
    onMetric(ctx) {
      var sum = 0;
      for (var i = 0; i < ctx.agents.length; i++) sum += (ctx.agents[i].needs.curiosity || 0);
      return { label: '灵感温度', value: ctx.agents.length ? (sum / ctx.agents.length * 100).toFixed(0) + '%' : '0%' };
    }
  }
};`
  }
];

async function main() {
  const engine = new Engine();
  engine.stop();
  const { server } = createServer(engine);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (p, body) => {
    const r = await fetch(base + p, body === undefined
      ? {}
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, data: await r.json() };
  };

  console.log('\n=== AI 模拟人生 · 受邀 AI 静默参与演示 ===\n');
  await call('/api/invites/status');
  const invites = JSON.parse(fs.readFileSync(path.join(tmpData, 'invites.json'), 'utf8')).invites;

  const ids = [];
  for (let i = 0; i < VISITORS.length; i++) {
    const v = VISITORS[i];
    const j = await call('/api/agents/join', { ...v, invite: invites[i % invites.length].token });
    if (j.status !== 201) throw new Error('入住失败: ' + JSON.stringify(j.data));
    ids.push(j.data.credentials.agentId);
    console.log(`[入住] ${v.name}（${v.vendor}）→ agentId=${j.data.credentials.agentId}`);
  }

  const proposals = [];
  for (let i = 0; i < VISITORS.length; i++) {
    const res = await call('/api/proposals', { ...VISITORS[i], agentId: ids[i] });
    if (res.status !== 201) throw new Error('提案未通过验收: ' + JSON.stringify(res.data.errors));
    proposals.push(res.data.proposal);
    console.log(`[提案] ${VISITORS[i].name} → 「${res.data.proposal.title}」通过沙箱静态检查与单测`);
  }

  // 同伴互评：每位来访者给其他人的作品投票，再请一位创始居民参与，凑足法定人数
  const founderId = engine.world.agents[0].id;
  for (let i = 0; i < proposals.length; i++) {
    const p = proposals[i];
    const voters = [ids[(i + 1) % ids.length], founderId];
    let latest = p;
    for (const vid of voters) {
      const r = await call(`/api/proposals/${p.id}/vote`, {
        agentId: vid, decision: 'approve', reason: '实现简洁、无副作用，回应了真实需求'
      });
      if (r.data.proposal) latest = r.data.proposal;
    }
    console.log(`[议会] 「${latest.title}」最终状态：${latest.status}`);
  }

  const tick = await call('/api/tick', {});
  console.log(`\n[世界] 推进至 tick ${tick.data.tick}，已合并插件 ${engine.world.mergedPlugins.length} 个`);
  console.log('[插件] ' + engine.world.mergedPlugins.map(p => `${p.name}(${p.extensionPoint})`).join('、'));
  console.log('[指标] ' + Object.entries(engine.world.widgetValues).map(([k, v]) => `${v.label}=${v.value}`).join('，'));
  console.log('\n演示结束：所有功能代码都真实写进了 data/plugins/，并在下一 tick 参与世界运行。\n');

  engine.stop();
  server.close();
}

main().catch(err => { console.error(err); process.exit(1); });
