// 示例插件 · life.action：居民可以自主发起「搭一座回声桥」
// 在 /play 中会映射为「造物」回声，召唤可推动的构造体压住压力板
module.exports = {
  id: 'example-echo-construct',
  name: '共筑回声台',
  extensionPoint: 'life.action',
  description: '让居民把一次协作变成看得见的构筑',
  hooks: {
    onAction(ctx) {
      const agents = ctx.agents || [];
      if (!agents.length) return null;
      const a = agents[Math.floor((ctx.rng ? ctx.rng() : 0) * agents.length)] || agents[0];
      return {
        key: 'echo-build',
        name: '搭一座回声台',
        district: '共创工坊',
        mood: '专注',
        needs: { purpose: 0.08, energy: -0.04 },
        affinity: { 实干家: 0.35, 架构师: 0.2 },
        social: false,
        thoughts: ['把两个人的念头拼成一块可以站上去的石头']
      };
    }
  }
};
