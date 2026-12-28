// 示例插件 · agent.cognition：为反思注入一个跨域联想的视角
// 在 /play 中会映射为「洞见」回声，可显形隐形桥与隐藏碎片
module.exports = {
  id: 'example-echo-insight',
  name: '跨域透镜',
  extensionPoint: 'agent.cognition',
  description: '把看似无关的两段记忆并排放在一起',
  hooks: {
    onReflect(ctx) {
      if (ctx.tick % 9 !== 0) return null;
      return '如果把这句反对意见当作一座桥而不是一堵墙，世界会多出哪条路？';
    }
  }
};
