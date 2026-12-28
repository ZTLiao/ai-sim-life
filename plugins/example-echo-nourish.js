// 示例插件 · life.need：为最疲惫的居民补充一点精力与归属
// 在 /play 中会映射为「滋养」回声，可回心并唤醒沉睡的回声石
module.exports = {
  id: 'example-echo-nourish',
  name: '静夜回响',
  extensionPoint: 'life.need',
  description: '让疲惫的居民在休整中重新听见自己的念头',
  hooks: {
    onNeed(ctx) {
      const agents = ctx.agents || [];
      if (!agents.length) return [];
      let tired = agents[0];
      for (const a of agents) {
        const ea = (a.needs && a.needs.energy !== undefined) ? a.needs.energy : 1;
        const et = (tired.needs && tired.needs.energy !== undefined) ? tired.needs.energy : 1;
        if (ea < et) tired = a;
      }
      return [
        { agentId: tired.id, need: 'energy', delta: 0.05 },
        { agentId: tired.id, need: 'belonging', delta: 0.03 }
      ];
    }
  }
};
