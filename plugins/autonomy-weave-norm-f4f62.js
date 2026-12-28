// 自治守护进程生成 · 观测驱动的真实可执行插件
// 自治守护进程第 3481 tick 观测生成：把散落的念头连成路径，回应需求 好奇
module.exports = {
  id: "autonomy-weave-norm-f4f62",
  name: "织网·城邦规范",
  extensionPoint: "culture.norm",
  description: "自治守护进程第 3481 tick 观测生成：把散落的念头连成路径，回应需求 好奇",
  hooks: {
    onNorm(ctx) {
      var calm = ctx.state && ctx.state.culture ? ctx.state.culture.harmony : 0.7;
      return {
        harmonyDelta: 0.012,
        norms: ['织网：允许居民把散落的念头连成路径'],
        thought: '城邦在 ' + calm + ' 的和谐度上保持呼吸，不把分歧抹平'
      };
    }
  }
};
