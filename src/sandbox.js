// 插件沙箱：静态检查 + vm 隔离执行 + 模拟上下文单测
import vm from 'node:vm';
import { clamp } from './registry.js';

const FORBIDDEN_RULES = [
  [/\brequire\s*\(/, '禁止调用 require()'],
  [/\bprocess\b/, '禁止访问 process'],
  [/\bglobalThis\b|\bglobal\b/, '禁止访问全局对象'],
  [/\beval\s*\(|\bnew\s+Function\b/, '禁止动态代码执行'],
  [/\bimport\s*\(/, '禁止动态 import()'],
  [/__proto__|\bconstructor\b|\bprototype\b/, '禁止原型链操作'],
  [/\bfetch\s*\(|XMLHttpRequest|WebSocket/, '禁止网络访问'],
  [/\bsetTimeout\b|\bsetInterval\b/, '禁止定时器'],
  [/while\s*\(\s*true\s*\)|for\s*\(\s*;;\s*\)/, '禁止无限循环'],
  // 进化史上出现过 ctx.tick % 12.219 === 0 这类小数周期，整数 tick 下几乎永不命中，
  // 形成「看似已合并、实则静默」的幽灵插件。这里从静态入口彻底封死。
  [/ctx\.tick\s*%\s*\d+\.\d+/, '取模周期必须是整数：小数周期会在整数 tick 下形成永不触发的死插件']
];

const VALID_EXTENSIONS = new Set([
  'life.event', 'life.need', 'life.action', 'culture.norm', 'agent.cognition', 'ui.widget'
]);

const EXPECTED_HOOK = {
  'life.event': 'onTick',
  'life.need': 'onNeed',
  'life.action': 'onAction',
  'culture.norm': 'onNorm',
  'agent.cognition': 'onReflect',
  'ui.widget': 'onMetric'
};

export function validateCode(code, expectedExtensionPoint = null) {
  const src = String(code || '');
  const errors = [];
  if (!src.trim()) errors.push('代码为空');
  if (src.length > 12000) errors.push('代码超过 12000 字符上限');
  for (const [re, msg] of FORBIDDEN_RULES) {
    if (re.test(src)) errors.push(msg);
  }
  if (errors.length) return { ok: false, errors, plugin: null };

  const sandbox = {
    module: { exports: {} },
    exports: {},
    Math, JSON, Date, String, Number, Array, Object, Boolean, Intl,
    undefined
  };
  sandbox.exports = sandbox.module.exports;
  try {
    const context = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });
    vm.runInContext(src, context, { timeout: 40, filename: 'proposal.js' });
  } catch (err) {
    return { ok: false, errors: [`沙箱执行失败：${err.message}`], plugin: null };
  }

  const plugin = sandbox.module.exports;
  if (!plugin || typeof plugin !== 'object') return { ok: false, errors: ['必须 module.exports 一个对象'], plugin: null };
  if (!plugin.id || typeof plugin.id !== 'string') return { ok: false, errors: ['缺少字符串 id'], plugin: null };
  if (!/^[a-zA-Z0-9_-]{3,64}$/.test(plugin.id)) return { ok: false, errors: ['id 只能包含字母数字下划线连字符，长度 3-64'], plugin: null };
  if (!plugin.name || typeof plugin.name !== 'string') return { ok: false, errors: ['缺少字符串 name'], plugin: null };
  if (!VALID_EXTENSIONS.has(plugin.extensionPoint)) return { ok: false, errors: [`未知扩展点 ${plugin.extensionPoint}`], plugin: null };
  if (expectedExtensionPoint && plugin.extensionPoint !== expectedExtensionPoint) {
    return { ok: false, errors: [`扩展点不匹配：声明 ${expectedExtensionPoint}，代码导出 ${plugin.extensionPoint}`], plugin: null };
  }
  const hookName = EXPECTED_HOOK[plugin.extensionPoint];
  if (!plugin.hooks || typeof plugin.hooks[hookName] !== 'function') {
    return { ok: false, errors: [`hooks.${hookName} 必须是函数`], plugin: null };
  }
  plugin.description = typeof plugin.description === 'string' ? plugin.description.slice(0, 200) : '';
  plugin.ui = plugin.ui || undefined;
  return { ok: true, errors: [], plugin: { id: plugin.id, name: String(plugin.name).slice(0, 60), extensionPoint: plugin.extensionPoint, description: plugin.description, hooks: { [hookName]: plugin.hooks[hookName] } } };
}

// 用模拟上下文多次调用 hook，验证无异常且返回值结构合规
export function testPlugin(plugin, world) {
  const errors = [];
  const hookName = EXPECTED_HOOK[plugin.extensionPoint];
  const fn = plugin.hooks[hookName];
  const emitted = [];
  const needDeltas = [];
  const rng = mulberry32(20261228);

  for (const tick of [0, 1, 2, 3, 6, 7, 12]) {
    const ctx = {
      tick,
      day: Math.floor(tick / 8) + 1,
      agents: (world?.agents || []).slice(0, 12),
      state: { culture: world?.culture || { norms: [], harmony: 0.7 }, metrics: world?.metrics || {} },
      recentEvents: (world?.events || []).slice(0, 12),
      rng,
      emit: (ev) => {
        if (!ev || typeof ev.text !== 'string') throw new Error('emit(event) 需要字符串 text');
        emitted.push({ type: String(ev.type || 'custom'), text: ev.text.slice(0, 200), agentId: ev.agentId });
      },
      mutateNeed: (agentId, need, delta) => {
        const d = Number(delta);
        if (!Number.isFinite(d) || Math.abs(d) > 0.5) throw new Error('mutateNeed 的 delta 必须在 [-0.5, 0.5]');
        needDeltas.push({ agentId, need, delta: d });
      }
    };
    let result;
    try {
      result = fn(ctx);
    } catch (err) {
      errors.push(`第 ${tick} tick 单测抛出异常：${err.message}`);
      break;
    }
    const check = checkReturn(plugin.extensionPoint, result);
    if (!check.ok) {
      errors.push(`第 ${tick} tick 返回值不合规：${check.error}`);
      break;
    }
  }
  return { ok: errors.length === 0, errors, emitted, needDeltas };
}

function checkReturn(ext, result) {
  if (result === undefined || result === null) return { ok: true };
  switch (ext) {
    case 'life.need': {
      const arr = Array.isArray(result) ? result : [result];
      for (const item of arr) {
        if (!item || typeof item.agentId !== 'string' || typeof item.need !== 'string' || !Number.isFinite(Number(item.delta))) {
          return { ok: false, error: '需要 {agentId, need, delta} 结构' };
        }
      }
      return { ok: true };
    }
    case 'life.action': {
      if (!result || typeof result.name !== 'string' || typeof result.district !== 'string') {
        return { ok: false, error: '需要 {name, district, mood?, thought?, needs?} 结构' };
      }
      return { ok: true };
    }
    case 'culture.norm': {
      if (typeof result !== 'object') return { ok: false, error: '需要对象' };
      if (result.harmonyDelta !== undefined && !Number.isFinite(Number(result.harmonyDelta))) {
        return { ok: false, error: 'harmonyDelta 必须是数字' };
      }
      return { ok: true };
    }
    case 'agent.cognition': {
      if (typeof result !== 'string' && !(result && typeof result === 'object')) {
        return { ok: false, error: '需要字符串或 {thought?, focus?}' };
      }
      return { ok: true };
    }
    case 'ui.widget': {
      if (!result || typeof result.label !== 'string' || (typeof result.value !== 'string' && typeof result.value !== 'number')) {
        return { ok: false, error: '需要 {label, value} 结构' };
      }
      return { ok: true };
    }
    default:
      return { ok: true };
  }
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function serializePlugin(plugin) {
  // 仅持久化元数据 + hook 源码；运行时重新在沙箱编译，避免函数序列化丢失
  return {
    id: plugin.id,
    name: plugin.name,
    extensionPoint: plugin.extensionPoint,
    description: plugin.description || '',
    hookSource: plugin.hooks[EXPECTED_HOOK[plugin.extensionPoint]].toString(),
    hookName: EXPECTED_HOOK[plugin.extensionPoint]
  };
}

// 遗留自愈：旧版进化基因曾产出小数取模（如 ctx.tick % 0.02），整数 tick 下永不命中形成死插件；
// 恢复/落盘时把小数周期四舍五入为正整数，让遗留插件复活而非继续死触发
export function healPeriodSource(src) {
  return String(src).replace(/(ctx\.tick\s*%\s*)(\d+\.\d+)/g, (m, pre, num) => pre + Math.max(1, Math.round(Number(num))));
}

export function deserializePlugin(meta) {
  const hookName = meta.hookName || EXPECTED_HOOK[meta.extensionPoint];
  const src = healPeriodSource(String(meta.hookSource || '')).trim();
  // 方法简写 onTick(ctx){} 需包成对象字面量；function/箭头函数则直接包成表达式
  const expression = /^(?:function\b|async\s+function\b|\()/.test(src)
    ? `(${src})`
    : `({ ${src} }).${hookName}`;
  const fn = vm.runInNewContext(expression, { Math, JSON, Date, String, Number, Array, Object, Boolean }, { timeout: 20 });
  if (typeof fn !== 'function') throw new Error('无法恢复插件 hook');
  return {
    id: meta.id,
    name: meta.name,
    extensionPoint: meta.extensionPoint,
    description: meta.description || '',
    hooks: { [hookName]: fn }
  };
}

export { EXPECTED_HOOK, VALID_EXTENSIONS, clamp };
