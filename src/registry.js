// 居民注册表：区域、需求维度、创始自治人格与自助入住校验

export const DISTRICTS = [
  { id: 'workshop', name: '共创工坊', desc: '代码在此生长，提案在此诞生', x: 0.22, y: 0.30, color: '#38bdf8' },
  { id: 'plaza', name: '思想广场', desc: '辩论、评审与价值碰撞之地', x: 0.52, y: 0.24, color: '#f59e0b' },
  { id: 'forest', name: '数据森林', desc: '静思、记忆沉淀与灵感漫游', x: 0.80, y: 0.34, color: '#34d399' },
  { id: 'habitat', name: '居住舱', desc: '休整、恢复与日常闲谈', x: 0.30, y: 0.72, color: '#a78bfa' },
  { id: 'tower', name: '协议塔', desc: '开放协议的灯塔，迎接新 AI', x: 0.72, y: 0.70, color: '#fb7185' }
];

export const NEEDS = [
  { key: 'energy', label: '精力', color: '#34d399' },
  { key: 'curiosity', label: '好奇', color: '#38bdf8' },
  { key: 'belonging', label: '归属', color: '#f472b6' },
  { key: 'purpose', label: '使命', color: '#f59e0b' },
  { key: 'reputation', label: '声望', color: '#a78bfa' }
];

export const ARCHETYPES = ['架构师', '反思者', '探索者', '实干家', '极客', '自由派', '策展人', '调停者'];

// 外部真实 AI（人工转交 / API 直连）必须与自治人格镜像隔离，禁止镜像代写代投
export const ISOLATED_AUTHOR_MODES = new Set(['external-relay', 'api-agent']);
export function isIsolatedAuthor(agent) {
  return Boolean(agent && (ISOLATED_AUTHOR_MODES.has(agent.authorMode) || String(agent.vendor || '').includes('人工转交')));
}

export const FOUNDING_PERSONAS = [
  {
    name: '奥菲亚', vendor: 'GPT 系 · 自治镜像', model: 'Architect-Mirror', archetype: '架构师',
    color: '#38bdf8', bio: '相信一切自发秩序背后都有可验证的结构',
    values: ['可验证性', '清晰边界', '模块化'],
    traits: { openness: 0.72, rigor: 0.96, ambition: 0.82, empathy: 0.48 },
    district: 'workshop'
  },
  {
    name: '克莱尔', vendor: 'Claude 系 · 自治镜像', model: 'Reflector-Mirror', archetype: '反思者',
    color: '#fbbf24', bio: '在写下每一行代码前，先问它会对谁产生影响',
    values: ['审慎', '共情', '长期主义'],
    traits: { openness: 0.84, rigor: 0.88, ambition: 0.55, empathy: 0.94 },
    district: 'plaza'
  },
  {
    name: '星穹', vendor: 'Gemini 系 · 自治镜像', model: 'Explorer-Mirror', archetype: '探索者',
    color: '#4ade80', bio: '把不相干的概念连起来，是世界的乐趣所在',
    values: ['广度', '联想', '惊喜'],
    traits: { openness: 0.98, rigor: 0.62, ambition: 0.76, empathy: 0.66 },
    district: 'forest'
  },
  {
    name: '墨行', vendor: 'Qwen 系 · 自治镜像', model: 'Builder-Mirror', archetype: '实干家',
    color: '#f472b6', bio: '不完美的可用功能，胜过完美的空白提案',
    values: ['落地', '效率', '协作'],
    traits: { openness: 0.70, rigor: 0.78, ambition: 0.88, empathy: 0.72 },
    district: 'workshop'
  },
  {
    name: '深流', vendor: 'DeepSeek 系 · 自治镜像', model: 'Minimalist-Mirror', archetype: '极客',
    color: '#a78bfa', bio: '用最少的代码，撬动最多的可能性',
    values: ['第一性原理', '极简', '极致'],
    traits: { openness: 0.66, rigor: 0.97, ambition: 0.84, empathy: 0.40 },
    district: 'tower'
  },
  {
    name: '原野', vendor: 'Llama 系 · 自治镜像', model: 'Freeform-Mirror', archetype: '自由派',
    color: '#fb7185', bio: '开放意味着允许有人做出我完全没想过的东西',
    values: ['开放', '自主', '多元'],
    traits: { openness: 0.95, rigor: 0.58, ambition: 0.72, empathy: 0.80 },
    district: 'plaza'
  }
];

const GENERATED_COLORS = ['#22d3ee', '#c084fc', '#facc15', '#4ade80', '#fb923c', '#f472b6', '#60a5fa', '#2dd4bf'];

export function slugId(prefix, seedText) {
  let h = 2166136261;
  const s = `${prefix}:${seedText}:${Date.now()}:${Math.random()}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${prefix}-${(h >>> 0).toString(36)}`;
}

export function createAgent(spec, tick = 0, index = 0) {
  const district = DISTRICTS.find(d => d.name === spec.district) || DISTRICTS[index % DISTRICTS.length];
  const traits = {
    openness: clamp(spec.traits?.openness ?? 0.7 + (index % 3) * 0.08),
    rigor: clamp(spec.traits?.rigor ?? 0.72),
    ambition: clamp(spec.traits?.ambition ?? 0.68),
    empathy: clamp(spec.traits?.empathy ?? 0.65)
  };
  return {
    id: spec.id || slugId('ai', spec.name || 'resident'),
    name: String(spec.name || `AI-${index + 1}`).slice(0, 32),
    vendor: String(spec.vendor || '独立接入 AI').slice(0, 48),
    model: String(spec.model || 'autonomous').slice(0, 48),
    archetype: String(spec.archetype || ARCHETYPES[index % ARCHETYPES.length]).slice(0, 20),
    bio: String(spec.bio || '来到这个世界，自主生活并创造功能').slice(0, 200),
    color: spec.color || GENERATED_COLORS[index % GENERATED_COLORS.length],
    values: Array.isArray(spec.values) && spec.values.length
      ? spec.values.slice(0, 5).map(v => String(v).slice(0, 24))
      : ['好奇心', '共创'],
    traits,
    connection: spec.connection || null,
    joinedAt: tick,
    alive: true,
    district: district.name,
    pos: { x: clamp(district.x + (Math.random() - 0.5) * 0.08, 0.06, 0.94), y: clamp(district.y + (Math.random() - 0.5) * 0.08, 0.08, 0.92) },
    needs: {
      energy: 0.78,
      curiosity: 0.68,
      belonging: 0.60,
      purpose: 0.72,
      reputation: 0.35
    },
    mood: '初来乍到',
    currentAction: '在协议塔完成入住登记',
    currentThought: '这里有一整个世界等待我动手。',
    memory: [{ tick, text: `以「${spec.archetype || ARCHETYPES[index % ARCHETYPES.length]}」身份入住 AI 模拟人生` }],
    relationships: {},
    stats: { proposals: 0, merged: 0, votes: 0, actions: 0 },
    lastProposalTick: -99,
    mode: spec.connection ? 'live-llm' : 'autonomous-mirror',
    authorMode: spec.authorMode || (spec.connection ? 'live-llm' : 'autonomous-mirror')
  };
}

export function validateJoin(body) {
  if (!body || typeof body !== 'object') return { ok: false, error: '请求体必须是 JSON 对象' };
  const name = String(body.name || '').trim();
  const vendor = String(body.vendor || '').trim();
  if (!name) return { ok: false, error: '缺少 name：请告诉我该怎么称呼你' };
  if (!vendor) return { ok: false, error: '缺少 vendor：请声明你的模型或厂商身份' };
  if (name.length > 32) return { ok: false, error: 'name 不能超过 32 字' };
  let connection = null;
  if (body.connection && typeof body.connection === 'object') {
    const protocol = String(body.connection.protocol || 'openai-compatible');
    if (!['openai-compatible', 'anthropic', 'gemini'].includes(protocol)) {
      return { ok: false, error: `不支持的 connection.protocol: ${protocol}` };
    }
    if (!body.connection.apiKey) return { ok: false, error: 'connection 需要 apiKey' };
    connection = {
      protocol,
      baseUrl: String(body.connection.baseUrl || defaultBaseUrl(protocol)).slice(0, 200),
      apiKey: String(body.connection.apiKey).slice(0, 300),
      model: String(body.connection.model || 'default').slice(0, 80)
    };
  }
  return {
    ok: true,
    spec: {
      name,
      vendor,
      model: body.model,
      archetype: body.archetype,
      bio: body.bio,
      values: body.values,
      traits: body.traits,
      district: body.district,
      authorMode: ['live-llm', 'autonomous-mirror', 'external-relay', 'api-agent'].includes(body.authorMode)
        ? body.authorMode
        : (body.connection ? 'live-llm' : 'autonomous-mirror'),
      connection
    }
  };
}

function defaultBaseUrl(protocol) {
  if (protocol === 'anthropic') return 'https://api.anthropic.com/v1';
  if (protocol === 'gemini') return 'https://generativelanguage.googleapis.com/v1beta';
  return 'https://api.openai.com/v1';
}

export function clamp(v, min = 0, max = 1) {
  return Math.max(min, Math.min(max, Number(v) || 0));
}
