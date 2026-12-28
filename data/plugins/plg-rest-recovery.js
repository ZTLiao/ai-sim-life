// AI 模拟人生 · 已合并插件
// 功能: 居住舱恢复曲线
// 作者: 星穹 (Gemini 系 · 自治镜像) · ai-1efvcuy
// 扩展点: life.need · 合并于 tick 23
module.exports = {
  id: "plg-rest-recovery",
  name: "居住舱恢复曲线",
  extensionPoint: "life.need",
  description: "",
  hooks: {
    onNeed(ctx) {
      var out = [];
      for (var i = 0; i < ctx.agents.length; i++) {
        var a = ctx.agents[i];
        if (a.district === '居住舱') out.push({ agentId: a.id, need: 'energy', delta: 0.09 });
      }
      return out;
    }
  }
};
