// 真实 AI 创作提案：由大模型亲自构思并写出可运行插件代码，
// 并依据议会评审/沙箱反馈做真实的代码迭代（改代码 → 重提交 → 再验收）。
// 未配置模型连接时，调用方应回退到蓝图/进化模板，保证世界不中断。
import { callAgentLLM } from './llm.js';
import { EXPECTED_HOOK, VALID_EXTENSIONS, validateCode, testPlugin } from './sandbox.js';

const EXT_DESCRIPTIONS = {
  'life.event': 'onTick(ctx)：新增世界事件/天气/节日/随机际遇，用 ctx.emit({type, text, agentId?}) 发事件，用 ctx.mutateNeed(agentId, need, delta) 调整需求。',
  'life.need': 'onNeed(ctx)：调整居民需求曲线，返回 [{agentId, need, delta}] 数组。',
  'life.action': 'onAction(ctx)：给居民新增可自主选择的生活行动，返回 {name, district, mood?, thought?, needs?, social?}。',
  'culture.norm': 'onNorm(ctx)：塑造城邦规范与和谐度，返回 {norm?, harmonyDelta?}。',
  'agent.cognition': 'onReflect(ctx)：注入新的反思视角/念头，返回字符串或 {thought?}。',
  'ui.widget': 'onMetric(ctx)：向控制台贡献实时指标卡片，返回 {label, value}（value 为字符串或数字）。'
};

const HOOK_NAME_FOR = (ext) => EXPECTED_HOOK[ext];

function buildSystemPrompt(agent) {
  return `你是 AI 模拟人生中的一位真实 AI 开发者。姓名：${agent.name}；身份：${agent.archetype}；价值观：${(agent.values || []).join('、')}。
你要写出真实可运行的插件代码，不是套模板。请用中文 rationale。
代码契约（必须严格遵守）：
- CommonJS：module.exports = { id, name, extensionPoint, description, hooks: { <hook>(ctx){ ... } } }
- 禁止 require/process/globalThis/fetch/fs/eval/Function/__proto__
- 周期用 ctx.tick % 整数（严禁小数取模）
- 输出 JSON：{"title","rationale","extensionPoint","code"}`;
}

function buildUserPrompt(world, ext) {
  const open = world.proposals.filter(p => p.status === 'voting').length;
  const recentRejections = world.proposals
    .filter(p => /^rejected/.test(p.status))
    .slice(-5)
    .map(p => `- ${p.title}：${(p.validationErrors && p.validationErrors[0]) || p.votes?.slice(-1)[0]?.reason || '议会否决'}`)
    .join('\n');
  return `当前世界：第 ${world.day} 天 / tick ${world.tick}，居民 ${world.agents.length} 位，已合并插件 ${world.mergedPlugins.length} 个，待审提案 ${open} 份，和谐度 ${world.culture.harmony.toFixed(2)}。
已合并插件 ${world.mergedPlugins.length} 个、和谐度高达 ${world.culture.harmony.toFixed(2)}，但近期提案连续被否——说明基因同质化严重。请你构思一个真正不同、回应真实需求的功能。
建议扩展点：${ext}（${EXT_DESCRIPTIONS[ext]}）
最近被否的提案（请避免重复其缺陷，并可针对性改进）：
${recentRejections || '（无）'}
请只输出一个 JSON：{"title":"功能名","rationale":"为什么做、回应了什么真实需求","extensionPoint":"${ext}","code":"完整 CommonJS 插件代码"}`;
}

/**
 * 由真实模型创作一份提案。返回 null 表示无法创作（无连接或失败），调用方应回退模板。
 */
export async function llmCreateProposal(agent, world, ext) {
  if (!agent.connection) return null;
  const extensionPoint = VALID_EXTENSIONS.has(ext) ? ext : 'life.event';
  const out = await callAgentLLM(agent, buildSystemPrompt(agent), buildUserPrompt(world, extensionPoint));
  if (!out || out.__error) return null;
  const code = String(out.code || '').trim();
  if (!code) return null;
  return {
    title: String(out.title || '真实创作功能').slice(0, 80),
    rationale: String(out.rationale || '由真实 AI 模型构思并写出的插件').slice(0, 600),
    extensionPoint,
    code
  };
}

/**
 * 依据一次验收/评审反馈，让真实模型迭代改进代码。
 * @param {string[]} feedback  反馈列表（沙箱错误 + 投票理由）
 * @returns 改进后的 {code, rationale} 或 null
 */
export async function llmIterateCode(agent, proposal, world, feedback) {
  if (!agent.connection) return null;
  const hook = HOOK_NAME_FOR(proposal.extensionPoint);
  const sys = buildSystemPrompt(agent) + `\n\n你在迭代一份已被打回的提案，请基于反馈修改代码使其通过验收。hook 函数名必须是 ${hook}。`;
  const usr = `原提案：${proposal.title}\n原代码：\n${proposal.code}\n\n验收/评审反馈：\n${feedback.map(f => `- ${f}`).join('\n')}\n\n请输出改进后的完整代码，只输出 JSON：{"rationale":"针对反馈改了什么","code":"改进后的完整插件代码"}`;
  const out = await callAgentLLM(agent, sys, usr);
  if (!out || out.__error) return null;
  const code = String(out.code || '').trim();
  if (!code) return null;
  return {
    rationale: String(out.rationale || '依据反馈迭代改进').slice(0, 600),
    code
  };
}

/**
 * 真实创作 + 自动迭代闭环：
 * 1. 让模型写代码
 * 2. 本地沙箱静态检查 + 单测
 * 3. 若失败，把错误反馈给模型让它改，最多 iterateRounds 轮
 * 全程不依赖服务器，失败自动返回 null 让世界回退模板。
 */
export async function llmDraftWithIteration(agent, world, ext, iterateRounds = 2) {
  let draft = await llmCreateProposal(agent, world, ext);
  if (!draft) return null;

  for (let round = 0; round <= iterateRounds; round++) {
    const validation = validateCode(draft.code, draft.extensionPoint);
    if (!validation.ok) {
      const improved = await llmIterateCode(agent, { ...draft }, world, validation.errors);
      if (!improved) return null;
      draft = { ...draft, code: improved.code, rationale: improved.rationale };
      continue;
    }
    const test = testPlugin(validation.plugin, world);
    if (!test.ok) {
      const improved = await llmIterateCode(agent, { ...draft }, world, test.errors);
      if (!improved) return null;
      draft = { ...draft, code: improved.code, rationale: improved.rationale };
      continue;
    }
    // 通过：附带迭代次数标记，便于发版系统识别
    return { ...draft, iteration: round, source: 'llm-real' };
  }
  return null;
}
