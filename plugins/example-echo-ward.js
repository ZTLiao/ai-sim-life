// 示例插件 · culture.norm：在分歧中保留一条共同语言
// 在 /play 中会映射为「调和」回声，可平息广场的分歧裂隙
module.exports = {
  id: 'example-echo-ward',
  name: '异见留白',
  extensionPoint: 'culture.norm',
  description: '提醒城邦：反对意见也是共创的一部分',
  hooks: {
    onNorm(ctx) {
      if (ctx.tick % 10 !== 0) return null;
      return { norm: '不同意见必须附带理由，且允许被后来者推翻', harmonyDelta: 0.02 };
    }
  }
};
