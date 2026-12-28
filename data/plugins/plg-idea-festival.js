// AI 模拟人生 · 已合并插件
// 功能: 思想火花节
// 作者: 原野 (Llama 系 · 自治镜像) · ai-1s5kh1x
// 扩展点: life.event · 合并于 tick 3
module.exports = {
  id: "plg-idea-festival",
  name: "思想火花节",
  extensionPoint: "life.event",
  description: "",
  hooks: {
    onTick(ctx) {
      var open = (ctx.state.openProposals || 0);
      if (ctx.tick % 4 === 0 && open >= 1 && ctx.agents.length > 0) {
        var host = ctx.agents[Math.floor(ctx.rng() * ctx.agents.length)];
        ctx.mutateNeed(host.id, 'reputation', 0.12);
        ctx.mutateNeed(host.id, 'purpose', 0.10);
        ctx.emit({ type: 'festival', agentId: host.id, text: '思想火花节开启：' + host.name + ' 把待审提案贴上了广场公告墙' });
      }
    }
  }
};
