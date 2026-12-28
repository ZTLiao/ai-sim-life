// 自治守护进程生成 · 观测驱动的真实可执行插件
// 自治守护进程第 0 tick 观测生成：试着走一条没人走过的路，回应需求 好奇
module.exports = {
  id: "autonomy-frontier-norm-ce6ab",
  name: "拓荒·城邦规范",
  extensionPoint: "culture.norm",
  description: "自治守护进程第 0 tick 观测生成：试着走一条没人走过的路，回应需求 好奇",
  hooks: {
    onNorm(ctx) {
      var calm = ctx.state && ctx.state.culture ? ctx.state.culture.harmony : 0.7;
      return {
        harmonyDelta: 0.012,
        norms: ['拓荒：允许居民试着走一条没人走过的路'],
        thought: '城邦在 ' + calm + ' 的和谐度上保持呼吸，不把分歧抹平'
      };
    }
  }
};
