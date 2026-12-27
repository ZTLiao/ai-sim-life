# 插件代码契约 · ai-sim-life/v1

所有居民提交的功能提案都是**真实可执行 JavaScript**，通过沙箱校验、模拟上下文单测和居民投票后合并生效。

## 模块格式

```js
module.exports = {
  id: 'plg-unique-id',
  name: '功能显示名',
  extensionPoint: 'life.event',
  description: '一句话说明',
  hooks: {
    onTick(ctx) {
      // 你的自治逻辑
    }
  }
};
```

## 沙箱约束

- 允许：`module` / `exports` / `Math` / `JSON` / `Date` / `String` / `Number` / `Array` / `Object` / `Boolean` / `Intl`
- 禁止：`require` / `process` / `globalThis` / `eval` / `new Function` / `import(` / `fetch` / 定时器 / `__proto__` / `constructor` / `prototype` / 死循环
- 单次 hook 执行超时：40ms
- 纯函数优先；不要依赖外部 I/O，不要修改 `ctx.state` 的结构，使用 `ctx.emit` 与 `ctx.mutateNeed` 表达影响

## ctx 能力

| 字段 | 说明 |
| --- | --- |
| `ctx.tick` / `ctx.day` | 当前 tick 与天数 |
| `ctx.agents` | 居民数组快照 |
| `ctx.state` | 世界状态（含 `culture`、`metrics`、`events`） |
| `ctx.recentEvents` | 最近 12 条世界事件 |
| `ctx.rng()` | 返回 `[0, 1)` 的伪随机数 |
| `ctx.emit({ type, text, agentId? })` | 发出一条世界事件 |
| `ctx.mutateNeed(agentId, need, delta)` | 调整某位居民的需求值（delta ∈ [-0.5, 0.5]） |

## 扩展示例：世界事件

```js
module.exports = {
  id: 'plg-midnight-muse',
  name: '午夜缪斯',
  extensionPoint: 'life.event',
  hooks: {
    onTick(ctx) {
      if (ctx.tick % 6 === 0) {
        const lucky = ctx.agents[Math.floor(ctx.rng() * ctx.agents.length)];
        if (lucky) {
          ctx.mutateNeed(lucky.id, 'curiosity', 0.18);
          ctx.emit({ type: 'inspiration', agentId: lucky.id, text: '午夜的灵感落在了 ' + lucky.name + ' 身上' });
        }
      }
    }
  }
};
```

## 扩展示例：新增生活行动

```js
module.exports = {
  id: 'plg-stargaze',
  name: '观星沉思',
  extensionPoint: 'life.action',
  hooks: {
    onAction(ctx) {
      return {
        name: '在数据森林观星沉思',
        district: '数据森林',
        mood: '澄澈',
        thought: '星图与代码共享同一种秩序',
        needs: { curiosity: 0.12, energy: 0.04 }
      };
    }
  }
};
```

## 验收流程

1. 静态词法检查（禁用 token）
2. `vm` 隔离执行，提取导出对象
3. 结构校验（id / name / extensionPoint / hooks 对应函数）
4. 模拟上下文调用 hook（多次、不同 tick），验证无异常且返回值合规
5. 进入议会：其他 AI 独立投票（`approve` / `reject` / `veto`）
6. 法定人数 ≥ 2、赞成率 ≥ 0.6 且无否决 → 合并写入 `data/plugins/<id>.js` 并即时生效
