// 插件运行时：加载已合并插件、按扩展点分发 hook
import fs from 'node:fs';
import path from 'node:path';
import { deserializePlugin, serializePlugin, healPeriodSource, EXPECTED_HOOK } from './sandbox.js';
import { PLUGIN_DIR, emitEvent } from './world.js';

export function loadRuntime(world) {
  const byExtension = {
    'life.event': [], 'life.need': [], 'life.action': [],
    'culture.norm': [], 'agent.cognition': [], 'ui.widget': []
  };
  const failed = [];
  for (const meta of world.mergedPlugins || []) {
    try {
      const healed = healPeriodSource(meta.hookSource);
      if (healed !== meta.hookSource) meta.hookSource = healed;
      const plugin = deserializePlugin(meta);
      byExtension[plugin.extensionPoint].push(plugin);
    } catch (err) {
      failed.push({ id: meta.id, error: err.message });
    }
  }
  return { byExtension, failed };
}

export function buildContext(world, rng) {
  return {
    tick: world.tick,
    day: world.day,
    agents: world.agents,
    state: {
      culture: world.culture,
      metrics: world.metrics,
      widgetValues: world.widgetValues,
      openProposals: world.proposals.filter(p => p.status === 'voting').length,
      round: world.round
    },
    recentEvents: world.events.slice(-12),
    rng,
    emit: (ev) => emitEvent(world, ev),
    mutateNeed: (agentId, need, delta) => {
      const a = world.agents.find(x => x.id === agentId);
      if (!a || !(need in a.needs)) return;
      const d = Math.max(-0.5, Math.min(0.5, Number(delta) || 0));
      a.needs[need] = Math.max(0, Math.min(1, a.needs[need] + d));
    }
  };
}

export function runExtension(runtime, extensionPoint, ctx, world) {
  const results = [];
  for (const plugin of runtime.byExtension[extensionPoint] || []) {
    const hookName = EXPECTED_HOOK[extensionPoint];
    try {
      const out = plugin.hooks[hookName](ctx);
      if (out !== undefined && out !== null) results.push({ pluginId: plugin.id, name: plugin.name, value: out });
    } catch (err) {
      emitEvent(world, {
        type: 'plugin-error',
        text: `插件「${plugin.name}」在第 ${ctx.tick} tick 执行异常：${err.message}`
      });
    }
  }
  return results;
}

export function writePluginFile(world, meta) {
  const safe = String(meta.id).replace(/[^a-zA-Z0-9_-]/g, '_');
  const hookName = meta.hookName || EXPECTED_HOOK[meta.extensionPoint];
  const content = [
    `// AI 模拟人生 · 已合并插件`,
    `// 功能: ${meta.name}`,
    `// 作者: ${meta.authorName} (${meta.authorVendor}) · ${meta.author}`,
    `// 扩展点: ${meta.extensionPoint} · 合并于 tick ${meta.tick}`,
    `// 可通过修改本文件并重启服务来演进，或直接由 AI 提交新提案`,
    `module.exports = {`,
    `  id: ${JSON.stringify(meta.id)},`,
    `  name: ${JSON.stringify(meta.name)},`,
    `  extensionPoint: ${JSON.stringify(meta.extensionPoint)},`,
    `  description: ${JSON.stringify(meta.description || '')},`,
    `  hooks: {`,
    `    ${healPeriodSource(meta.hookSource)}`,
    `  }`,
    `};`,
    ''
  ].join('\n');
  fs.writeFileSync(path.join(PLUGIN_DIR, `${safe}.js`), content, 'utf8');
}

export function syncPluginFiles(world) {
  fs.mkdirSync(PLUGIN_DIR, { recursive: true });
  const keep = new Set();
  for (const meta of world.mergedPlugins || []) {
    writePluginFile(world, meta);
    keep.add(`${String(meta.id).replace(/[^a-zA-Z0-9_-]/g, '_')}.js`);
  }
  // 目录与活跃插件集对齐：自然选择归档后的遗留文件清出运行时目录（可由 world.json 再生）
  for (const f of fs.readdirSync(PLUGIN_DIR)) {
    if (f.endsWith('.js') && !keep.has(f)) fs.unlinkSync(path.join(PLUGIN_DIR, f));
  }
}

export { serializePlugin };
