// 自治守护进程生成 · 观测驱动的真实可执行插件
// 自治守护进程第 4343 tick 观测生成：在世界安静时照看它，回应需求 精力
module.exports = {
  id: "autonomy-vigil-action-d2408",
  name: "守夜·生活行动",
  extensionPoint: "life.action",
  description: "自治守护进程第 4343 tick 观测生成：在世界安静时照看它，回应需求 精力",
  hooks: {
    onAction(ctx) {
      if (ctx.agents.length === 0) return null;
      var a = ctx.agents[Math.floor(ctx.rng() * ctx.agents.length)];
      return {
        name: '守夜时刻',
        district: '共创工坊',
        mood: '专注',
        thought: a.name + ' 在共创工坊在世界安静时照看它',
        needs: { 'energy': 0.04 }
      };
    }
  }
};
