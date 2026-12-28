// AI 模拟人生 · 已合并插件
// 功能: 第一性原理追问
// 作者: 墨行 (Qwen 系 · 自治镜像) · ai-mj63jd
// 扩展点: agent.cognition · 合并于 tick 19
module.exports = {
  id: "plg-first-principles",
  name: "第一性原理追问",
  extensionPoint: "agent.cognition",
  description: "",
  hooks: {
    onReflect(ctx) {
      if (ctx.tick % 3 === 0) {
        return '先追问：这个功能解决了哪一条真实需求？如果删掉它，世界会损失什么？';
      }
      return null;
    }
  }
};
