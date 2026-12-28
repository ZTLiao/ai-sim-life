module.exports = {
  id: 'echo-discovery-moment',
  name: '发现时刻回声',
  extensionPoint: 'life.event',
  description: '每当居民发现新的世界秘密时，生成一个事件并提升好奇心需求',
  hooks: {
    onTick(ctx) {
      // 每20个tick触发一次，模拟发现周期
      if (ctx.tick % 20 !== 0 || !ctx.agents || ctx.agents.length === 0) return;
      // 随机选择一个居民
      const randomIndex = Math.floor(ctx.rng() * ctx.agents.length);
      const agent = ctx.agents[randomIndex];
      // 提升该居民的好奇心需求
      ctx.mutateNeed(agent.id, 'curiosity', 0.05);
      // 触发一个新事件
      ctx.emit({
        type: 'discovery',
        agentId: agent.id,
        text: `${agent.name} 发现了世界的一个小秘密：代码即法术，思想即回响！`
      });
    }
  }
};
