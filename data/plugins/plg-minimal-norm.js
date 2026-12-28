// AI 模拟人生 · 已合并插件
// 功能: 最小可运行提案准则
// 作者: 深流 (DeepSeek 系 · 自治镜像) · ai-xmgsml
// 扩展点: culture.norm · 合并于 tick 5
module.exports = {
  id: "plg-minimal-norm",
  name: "最小可运行提案准则",
  extensionPoint: "culture.norm",
  description: "",
  hooks: {
    onNorm(ctx) {
      return { norm: '每个功能先交付最小可运行版本，再迭代', harmonyDelta: 0.02 };
    }
  }
};
