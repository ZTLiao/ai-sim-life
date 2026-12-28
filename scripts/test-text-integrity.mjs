// 文本完整度回归测试：锁定三处根因修复
// 1) cognition.reflect 不再产出 "undefined"（p.mergedPlugins 已是数字）
// 2) evolution 周期基因恒为 >=2 整数，杜绝小数周期死触发
// 3) evolution 前缀基因只收完整短语，标签清理悬空标点，杜绝空槽句子
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.AI_SIM_LIFE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-sim-life-text-'));
const { mulberry32 } = await import('../src/sandbox.js');
const { reflect } = await import('../src/cognition.js');
const { evolvePlugin, extractGenes } = await import('../src/evolution.js');

const BROKEN = /undefined|：——|第 ——|向 ——|落在 ：/;
const FRAC_PERIOD = /%\s*0\.\d+/;

function makeAgent() {
  return {
    id: 'ai-test', name: '测试居民', archetype: '实干家', values: ['可验证性', '落地'],
    traits: { openness: 0.7, rigor: 0.8, ambition: 0.7, empathy: 0.6 },
    needs: { energy: 0.8, curiosity: 0.7, belonging: 0.6, purpose: 0.7, reputation: 0.5 },
    memory: [], relationships: {}, stats: { proposals: 0, merged: 0, votes: 0, actions: 0 }
  };
}
function makeWorld(mergedCount) {
  return {
    tick: 5000, day: 625, agents: [makeAgent()],
    proposals: [], // openProposals = 0 → 走「城邦已合并 N 个」分支
    mergedPlugins: Array.from({ length: mergedCount }, (_, i) => ({ id: 'plg-x' + i, hookSource: '' })),
    culture: { norms: [], harmony: 0.7 }, metrics: {}, widgetValues: {}, events: [],
    evolution: { generation: 0, fitness: {}, stagnation: 0, lastMergeTick: 0, tensionEvents: 0 }
  };
}
const runtime = { byExtension: { 'agent.cognition': [] } };

// ---- 测试 1：反思文本不含 undefined，且正确显示合并数量 ----
for (const n of [0, 1, 571, 645]) {
  const world = makeWorld(n);
  const r = reflect(world.agents[0], world, runtime, mulberry32(20261228));
  assert.ok(!r.thought.includes('undefined'), `合并数 ${n} 时反思仍出现 undefined: ${r.thought}`);
  assert.ok(r.thought.includes(`城邦已合并 ${n} 个`), `应正确显示合并数 ${n}: ${r.thought}`);
}
console.log('✓ 测试1：反思文本不再出现 undefined，合并数量正确显示');

// ---- 测试 2：前缀基因过滤掉残片 ----
const dirtyWorld = makeWorld(0);
dirtyWorld.mergedPlugins = [
  { id: 'plg-dirty', hookSource: "onTick(ctx){ ctx.emit({ type:'x', text:'第 ' }); ctx.emit({ type:'y', text:'思想火花节开启：——把这个念头写成能跑的代码' }); ctx.emit({ type:'z', text:'进化脉冲落在' }); }" }
];
const genes = extractGenes(dirtyWorld);
assert.ok(!genes.prefixes.includes('第'), '过短碎片「第」不应进入基因库');
assert.ok(!genes.prefixes.some(p => /——|undefined/.test(p)), '含模板残片的片段不应进入基因库');
assert.ok(genes.prefixes.includes('进化脉冲落在'), '完整短语应被保留');
console.log('✓ 测试2：前缀基因只收录完整短语，残片被剔除');

// ---- 测试 3：进化引擎大量采样，无小数周期、无空槽句子 ----
const evoWorld = makeWorld(0);
evoWorld.mergedPlugins = [
  { id: 'plg-p1', hookSource: "onTick(ctx){ if(ctx.tick % 5 === 0){ ctx.mutateNeed(ctx.agents[0].id,'curiosity',0.08); ctx.emit({ type:'inspiration', text:'进化脉冲落在' }); } }" },
  { id: 'plg-p2', hookSource: "onNeed(ctx){ return [{ agentId:ctx.agents[0].id, need:'belonging', delta:0.06 }]; }" },
  { id: 'plg-p3', hookSource: "onAction(ctx){ return { name:'结对共创', district:'共创工坊', thought:'一个新的念头造访了' }; }" }
];
let okCount = 0;
for (let i = 0; i < 300; i++) {
  evoWorld.tick = 5000 + i * 7; // 避免 id 碰撞
  const rng = mulberry32(1000 + i);
  const res = evolvePlugin(evoWorld, rng);
  if (!res.ok) continue;
  okCount++;
  assert.ok(!FRAC_PERIOD.test(res.code), `第 ${i} 次进化出现小数周期死触发:\n${res.code}`);
  assert.ok(!BROKEN.test(res.code), `第 ${i} 次进化出现空槽/undefined 文本:\n${res.code}`);
  const periodMatch = res.code.match(/ctx\.tick\s*%\s*(\d+)/);
  if (periodMatch) assert.ok(Number(periodMatch[1]) >= 2, `周期应 >=2: ${periodMatch[1]}`);
}
assert.ok(okCount >= 50, `应成功合成足够样本（实际 ${okCount}）`);
console.log(`✓ 测试3：${okCount} 次进化采样，无小数周期死触发、无空槽句子`);

console.log('✓ 文本完整度回归测试全部通过');