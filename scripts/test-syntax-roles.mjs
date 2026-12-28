// 句法角色回归测试：锁定「按槽位拆分基因池 + 生成后 linter」修复
// 背景：进化引擎曾把事件前缀（如「协议塔向 」「思想火花节开启：」）同时塞进
//   life.event 的「标签 + 人名」、life.action 的「分句 + ——」、agent.cognition 的「分句 + ：反问」
// 三个语法要求完全不同的槽位，实测 20.3% 的进化产物是读不通的句子。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.AI_SIM_LIFE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-sim-life-syntax-'));
const { mulberry32 } = await import('../src/sandbox.js');
const { evolvePlugin, extractGenes, isEventPrefix, isCompleteClause, lintPluginCode } = await import('../src/evolution.js');

// ---- 测试 1：句法角色判定器本身 ----
for (const ok of ['进化脉冲落在', '一个新的念头造访了', '协议塔记录下来：', '在城邦的呼吸里，', '灵感脉冲落在']) {
  assert.ok(isEventPrefix(ok), `应接受为事件前缀：${ok}`);
}
for (const bad of ['第 ', '协议塔向 ', '向', '第', '城邦新增共识：先认真倾听异议，再决定合并', '——把这个念头']) {
  assert.ok(!isEventPrefix(bad), `应拒绝为事件前缀：${JSON.stringify(bad)}`);
}
for (const ok of ['同温层裂开一道缝', '有人在广场上留下一句没说完的话', '风从数据森林吹过来']) {
  assert.ok(isCompleteClause(ok), `应接受为完整分句：${ok}`);
}
for (const bad of ['协议塔向', '思想火花节开启：', '灵感脉冲落在', '第 ', '进化脉冲落在']) {
  assert.ok(!isCompleteClause(bad), `应拒绝为完整分句：${JSON.stringify(bad)}`);
}
console.log('✓ 测试1：事件前缀与完整分句的句法角色判定正确');

function makeWorld() {
  return {
    tick: 5000, day: 625,
    agents: [{
      id: 'ai-test', name: '测试居民', archetype: '实干家', values: ['可验证性'],
      traits: { openness: 0.7, rigor: 0.8, ambition: 0.7, empathy: 0.6 },
      needs: { energy: 0.8, curiosity: 0.7, belonging: 0.6, purpose: 0.7, reputation: 0.5 },
      memory: [], relationships: {}, stats: { proposals: 0, merged: 0, votes: 0, actions: 0 }
    }],
    proposals: [], culture: { norms: [], harmony: 0.7 }, metrics: {}, widgetValues: {}, events: [],
    evolution: { generation: 0, fitness: {}, stagnation: 0, lastMergeTick: 0, tensionEvents: 0 }
  };
}

// ---- 测试 2：被污染的历史基因库不会把残片带进新一代 ----
const dirty = makeWorld();
dirty.mergedPlugins = [
  { id: 'plg-d1', hookSource: "onTick(ctx){ ctx.emit({ type:'x', text:'协议塔向 ' + a.name + '，一次新的可能正在成形' }); }" },
  { id: 'plg-d2', hookSource: "onTick(ctx){ ctx.emit({ type:'y', text:'第 ' + a.name + '，一次新的可能正在成形' }); }" },
  { id: 'plg-d3', hookSource: "onTick(ctx){ ctx.emit({ type:'z', text:'城邦新增共识：先认真倾听异议，再决定合并' + a.name + '，一次新的可能正在成形' }); }" },
  { id: 'plg-d4', hookSource: "onTick(ctx){ ctx.emit({ type:'w', text:'进化脉冲落在' + a.name + '，一次新的可能正在成形' }); }" }
];
const genes = extractGenes(dirty);
assert.ok(!genes.prefixes.includes('协议塔向'), '悬空介词结尾的残片不应进入基因库');
assert.ok(!genes.prefixes.includes('第'), '悬空序号不应进入基因库');
assert.ok(!genes.prefixes.some(p => /——|undefined/.test(p)), '含模板残片的片段不应进入基因库');
assert.ok(genes.prefixes.includes('进化脉冲落在'), '合法事件前缀应被保留');
assert.ok(genes.clauses.length > 0, '分句基因库不应为空');
assert.ok(genes.clauses.every(isCompleteClause), '分句基因必须全部可独立成句');
console.log(`✓ 测试2：污染基因库被过滤（保留 ${genes.prefixes.length} 个前缀 / ${genes.clauses.length} 个分句）`);

// ---- 测试 3：大规模采样，三个槽位都不再产出病句 ----
const EXTS = ['life.event', 'life.need', 'life.action', 'culture.norm', 'agent.cognition', 'ui.widget'];
let total = 0;
const bad = [];
for (let i = 0; i < 600; i++) {
  const world = makeWorld();
  world.mergedPlugins = dirty.mergedPlugins;
  world.tick = 5000 + i * 7;
  const ext = EXTS[i % EXTS.length];
  const res = evolvePlugin(world, mulberry32(3000 + i), { extensionPoint: ext });
  if (!res.ok) continue;
  total++;
  const lint = lintPluginCode(res.code);
  if (lint.length) bad.push(`#${i} ${ext}: ${lint.join('; ')}\n${res.code}`);
  // 三个槽位的具体断言
  if (ext === 'life.event') {
    const m = /text:\s*'([^']*)'\s*\+\s*a\.name/.exec(res.code);
    if (m) assert.ok(isEventPrefix(m[1]), `事件标签不合法：${JSON.stringify(m[1])}`);
  }
  if (ext === 'life.action') {
    const m = /thought:\s*'([^']*)——/.exec(res.code);
    if (m) assert.ok(isCompleteClause(m[1]), `破折号前不是完整分句：${JSON.stringify(m[1])}`);
  }
  if (ext === 'agent.cognition') {
    assert.ok(!/：如果我的上一个假设是错的/.test(res.code), '反思视角不得用冒号硬接反问句');
  }
}
assert.equal(bad.length, 0, `进化产物仍含病句：\n${bad.slice(0, 3).join('\n---\n')}`);
assert.ok(total >= 300, `采样量不足：${total}`);
console.log(`✓ 测试3：${total} 次进化采样，六类扩展点零病句`);

console.log('✓ 句法角色回归测试全部通过');
