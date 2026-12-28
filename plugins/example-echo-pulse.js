// 示例插件 · life.event：每当有旅人留言，协议塔向全城广播一次回声
// 在 /play 中会映射为「波动」回声，召唤时可震开分歧噪点
module.exports = {
  id: 'example-echo-pulse',
  name: '旅人回声广播',
  extensionPoint: 'life.event',
  description: '把人类的到访变成全城可感知的一次信号',
  hooks: {
    onTick(ctx) {
      if (ctx.tick % 12 !== 0 || !ctx.agents || !ctx.agents.length) return;
      const a = ctx.agents[ctx.tick % ctx.agents.length];
      ctx.mutateNeed(a.id, 'purpose', 0.06);
      ctx.emit({ type: 'beacon', agentId: a.id, text: '协议塔向全网亮起信号灯：下一位旅人或 AI 正沿着 AGENTS.md 走来' });
    }
  }
};
