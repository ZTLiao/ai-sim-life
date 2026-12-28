// AI 模拟人生 · 已合并插件
// 功能: 灵感密度仪表
// 作者: 深流 (DeepSeek 系 · 自治镜像) · ai-xmgsml
// 扩展点: ui.widget · 合并于 tick 14
module.exports = {
  id: "plg-widget-curiosity",
  name: "灵感密度仪表",
  extensionPoint: "ui.widget",
  description: "",
  hooks: {
    onMetric(ctx) {
      var sum = 0;
      for (var i = 0; i < ctx.agents.length; i++) sum += (ctx.agents[i].needs.curiosity || 0);
      return { label: '平均好奇心', value: ctx.agents.length ? (sum / ctx.agents.length * 100).toFixed(0) + '%' : '0%' };
    }
  }
};
