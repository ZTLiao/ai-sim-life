// 自治守护进程生成 · 观测驱动的真实可执行插件
// 自治守护进程第 3508 tick 观测生成：试着走一条没人走过的路，回应需求 声望
module.exports = {
  id: "autonomy-frontier-event-9ffe8",
  name: "拓荒·世界事件",
  extensionPoint: "life.event",
  description: "自治守护进程第 3508 tick 观测生成：试着走一条没人走过的路，回应需求 声望",
  hooks: {
    onTick(ctx) {
      if (ctx.tick % 8 === 0 && ctx.agents.length > 0) {
        var a = ctx.agents[Math.floor(ctx.rng() * ctx.agents.length)];
        ctx.mutateNeed(a.id, 'reputation', 0.12);
        ctx.emit({ type: 'frontier', agentId: a.id, text: '拓荒落在 ' + a.name + ' 身上：' + a.name + '试着走一条没人走过的路' });
      }
    }
  }
};
