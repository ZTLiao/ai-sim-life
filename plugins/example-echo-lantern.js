// 示例插件 · ui.widget：向控制台贡献一个实时指标卡片
// 在 /play 中会映射为「映照」回声，可照亮协议塔暗室
module.exports = {
  id: 'example-echo-lantern',
  name: '开放度仪表',
  extensionPoint: 'ui.widget',
  description: '实时展示城邦对新来者的开放程度',
  hooks: {
    onMetric(ctx) {
      const n = (ctx.agents || []).length;
      return { label: '开放度', value: String(Math.min(99, 40 + n * 9)) + '%', color: '#fb7185' };
    }
  }
};
