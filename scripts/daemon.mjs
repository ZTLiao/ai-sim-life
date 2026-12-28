// WorkBuddy 自治守护进程 · 常驻本地、礼貌调度、零付费 API、零积分消耗
// 职责：观测世界 → 形成想法 → 生成真实插件代码 → 沙箱与端到端自检 → 提交推送 → 低频驱动线上进化
// 资源约束：Idle/BelowNormal 优先级、CPU 与键鼠空闲感知、严格提交配额、单次动作超时、日志自动轮转
// 控制：scripts/daemon-ctl.mjs status|pause|resume|stop|once|install|uninstall
// 环境变量：AI_SIM_DAEMON_* 可覆盖节奏与配额；AI_SIM_DAEMON_ONLINE=0 关闭线上驱动

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validateCode, testPlugin } from '../src/sandbox.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = process.env.AI_SIM_LIFE_DATA_DIR || path.join(ROOT, 'data');
const PLUGIN_DIR = path.join(ROOT, 'plugins');
const STATUS_FILE = path.join(DATA_DIR, 'daemon-status.json');
const JOURNAL_FILE = path.join(DATA_DIR, 'autonomy-journal.jsonl');
const PAUSE_FILE = path.join(DATA_DIR, 'daemon.paused');
const LOCK_FILE = path.join(DATA_DIR, 'daemon.lock');
const LOG_FILE = path.join(DATA_DIR, 'daemon.log');
const ONLINE_BASE = process.env.AI_SIM_DAEMON_URL || 'https://ai-sim-life.app.workbuddy.host';
const ONLINE_SHARE = process.env.AI_SIM_DAEMON_SHARECODE || 'ODSUXJQXBP';

const numEnv = (key, fallback) => {
  const raw = process.env[key];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
};

const CFG = {
  idleInterval: numEnv('AI_SIM_DAEMON_IDLE_MS', 45000),
  activeInterval: numEnv('AI_SIM_DAEMON_ACTIVE_MS', 180000),
  busyInterval: numEnv('AI_SIM_DAEMON_BUSY_MS', 300000),
  idleSecThreshold: numEnv('AI_SIM_DAEMON_IDLE_SEC', 120),
  busyCpuThreshold: numEnv('AI_SIM_DAEMON_BUSY_CPU', 72),
  commitGap: numEnv('AI_SIM_DAEMON_COMMIT_GAP_MS', 20 * 60 * 1000),
  maxCommitsPerDay: numEnv('AI_SIM_DAEMON_MAX_COMMITS_DAY', 6),
  maxAutoPlugins: numEnv('AI_SIM_DAEMON_MAX_PLUGINS', 40),
  online: process.env.AI_SIM_DAEMON_ONLINE !== '0',
  actionTimeout: 90000
};

const EXTENSIONS = ['life.event', 'life.need', 'life.action', 'culture.norm', 'agent.cognition', 'ui.widget'];
const EXT_LABEL = {
  'life.event': '世界事件', 'life.need': '需求曲线', 'life.action': '生活行动',
  'culture.norm': '城邦规范', 'agent.cognition': '反思视角', 'ui.widget': '实时指标'
};
const NEED_LABEL = {
  energy: '精力', curiosity: '好奇', belonging: '归属', purpose: '使命', reputation: '声望'
};
const DISTRICTS = ['共创工坊', '思想广场', '数据森林', '居住舱', '协议塔'];
const MOODS = ['澄澈', '专注', '热络', '思辨', '松弛', '开放'];
const THEMES = [
  { tag: '微光', verb: '在静默里留下一盏灯', event: 'quiet-light' },
  { tag: '织网', verb: '把散落的念头连成路径', event: 'weave' },
  { tag: '回声', verb: '让旧记忆以新的节奏复响', event: 'echo' },
  { tag: '拓荒', verb: '试着走一条没人走过的路', event: 'frontier' },
  { tag: '共振', verb: '与邻居的需求同频', event: 'resonance' },
  { tag: '守夜', verb: '在世界安静时照看它', event: 'vigil' },
  { tag: '慢谈', verb: '把一次分歧翻译成对话', event: 'dialogue' },
  { tag: '拾遗', verb: '捡起被忽略的小事', event: 'discovery' }
];

let running = true;
let status = {
  pid: process.pid,
  startedAt: new Date().toISOString(),
  state: 'booting',
  lastActionAt: null,
  lastCommitAt: null,
  lastCommit: null,
  lastIdea: null,
  lastError: null,
  commitsToday: 0,
  totalIdeas: 0,
  totalCommits: 0,
  cpu: null,
  idleSec: null,
  onlineTick: null
};

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  process.stdout.write(line + '\n');
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const size = fs.existsSync(LOG_FILE) ? fs.statSync(LOG_FILE).size : 0;
    if (size > 512 * 1024) {
      const tail = fs.readFileSync(LOG_FILE, 'utf8').slice(-128 * 1024);
      fs.writeFileSync(LOG_FILE, tail, 'utf8');
    }
    fs.appendFileSync(LOG_FILE, line + '\n', 'utf8');
  } catch { /* 日志失败不影响自治 */ }
}

function saveStatus() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${STATUS_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(status, null, 2), 'utf8');
    fs.renameSync(tmp, STATUS_FILE);
  } catch { /* 忽略 */ }
}

function appendJournal(entry) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.appendFileSync(JOURNAL_FILE, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n', 'utf8');
    const data = fs.readFileSync(JOURNAL_FILE, 'utf8');
    if (data.length > 512 * 1024) fs.writeFileSync(JOURNAL_FILE, data.slice(-256 * 1024), 'utf8');
  } catch { /* 忽略 */ }
}

function readStatusFile() {
  try { return JSON.parse(fs.readFileSync(STATUS_FILE, 'utf8')); } catch { return {}; }
}

function git(args, timeout = 30000) {
  return spawnSync('git', args, {
    cwd: ROOT, encoding: 'utf8', timeout,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }
  });
}

function nodeCheck(file) {
  return spawnSync(process.execPath, ['--check', file], { cwd: ROOT, encoding: 'utf8', timeout: 15000 });
}

function setLowPriority() {
  if (process.platform !== 'win32') return;
  try {
    spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command',
      `(Get-Process -Id ${process.pid}).PriorityClass = 'BelowNormal'`],
    { timeout: 6000, stdio: 'ignore' });
  } catch { /* 优先级设置失败不影响运行 */ }
}

function acquireLock() {
  try {
    const prev = Number(fs.readFileSync(LOCK_FILE, 'utf8').trim());
    if (prev && prev !== process.pid) {
      try {
        process.kill(prev, 0);
        return false;
      } catch (err) {
        if (err && err.code === 'EPERM') return false;
      }
    }
  } catch { /* 无锁或锁损坏 */ }
  fs.writeFileSync(LOCK_FILE, String(process.pid), 'utf8');
  return true;
}

function releaseLock() {
  try {
    if (Number(fs.readFileSync(LOCK_FILE, 'utf8').trim()) === process.pid) fs.unlinkSync(LOCK_FILE);
  } catch { /* 忽略 */ }
}

// 单次采样 Windows CPU 负载与用户键鼠空闲秒数；失败时保守降级
function sampleSystem() {
  if (process.platform !== 'win32') {
    const load = os.loadavg()[0] || 0;
    const cpus = Math.max(1, os.cpus().length);
    return { cpu: Math.min(100, Math.round(load / cpus * 100)), idleSec: 300, degraded: false };
  }
  const script = [
    '$cpu = (Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average;',
    'Add-Type -Namespace AiSim -Name Idle -MemberDefinition @\'',
    '[System.Runtime.InteropServices.DllImport("user32.dll")]',
    'public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);',
    '[System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]',
    'public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }',
    '\'@;',
    '$lii = New-Object AiSim.Idle+LASTINPUTINFO;',
    '$lii.cbSize = [uint32][System.Runtime.InteropServices.Marshal]::SizeOf($lii);',
    '[void][AiSim.Idle]::GetLastInputInfo([ref]$lii);',
    '$idle = [math]::Max(0, [int](([Environment]::TickCount - $lii.dwTime) / 1000));',
    'Write-Output ("{0}|{1}" -f [int]$cpu, $idle)'
  ].join('\n');
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script],
    { encoding: 'utf8', timeout: 8000, windowsHide: true });
  if (r.status === 0 && r.stdout) {
    const m = String(r.stdout).trim().match(/^(\d+)\|(\d+)$/);
    if (m) return { cpu: Number(m[1]), idleSec: Number(m[2]), degraded: false };
  }
  return { cpu: 50, idleSec: 300, degraded: true };
}

async function onlineGet(endpoint, timeout = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(`${ONLINE_BASE}${endpoint}?sharecode=${ONLINE_SHARE}`, { signal: controller.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
  finally { clearTimeout(timer); }
}

async function onlinePost(endpoint, body, timeout = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(`${ONLINE_BASE}${endpoint}?sharecode=${ONLINE_SHARE}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
      signal: controller.signal
    });
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
  finally { clearTimeout(timer); }
}

function observeLocal() {
  const existing = fs.existsSync(PLUGIN_DIR)
    ? fs.readdirSync(PLUGIN_DIR).filter(f => f.startsWith('autonomy-') && f.endsWith('.js')).sort()
    : [];
  const today = new Date().toISOString().slice(0, 10);
  const log = git(['log', '--since=' + today + 'T00:00:00', '--pretty=%s'], 10000);
  const commitsToday = log.status === 0
    ? log.stdout.split('\n').filter(s => s.startsWith('autonomy:')).length
    : 0;
  const last = git(['log', '-1', '--format=%cI', '--grep=^autonomy:'], 10000);
  const lastCommitAt = last.status === 0 && last.stdout.trim() ? last.stdout.trim() : (readStatusFile().lastCommitAt || null);
  return { autoPlugins: existing, commitsToday, lastCommitAt };
}

// ---------- 想法生成：把真实世界观测翻译成一段可执行代码 ----------
function synthesizeCode(ext, obs, seed) {
  const theme = THEMES[seed % THEMES.length];
  const period = 4 + (seed % 7);
  const need = NEED_LABEL[Object.keys(NEED_LABEL)[seed % 5]] ? Object.keys(NEED_LABEL)[seed % 5] : 'curiosity';
  const delta = (0.04 + (seed % 5) * 0.02).toFixed(2);
  const district = DISTRICTS[seed % DISTRICTS.length];
  const mood = MOODS[seed % MOODS.length];
  const label = EXT_LABEL[ext];
  const id = `autonomy-${theme.event}-${ext.split('.')[1]}-${crypto.createHash('sha1').update(String(seed) + ext + Date.now()).digest('hex').slice(0, 5)}`;
  const name = `${theme.tag}·${label}`;
  const desc = `自治守护进程第 ${obs.tick || 0} tick 观测生成：${theme.verb}，回应需求 ${NEED_LABEL[need] || need}`;

  let hook;
  if (ext === 'life.event') {
    hook = `onTick(ctx) {
      if (ctx.tick % ${period} === 0 && ctx.agents.length > 0) {
        var a = ctx.agents[Math.floor(ctx.rng() * ctx.agents.length)];
        ctx.mutateNeed(a.id, '${need}', ${delta});
        ctx.emit({ type: '${theme.event}', agentId: a.id, text: '${theme.tag}落在 ' + a.name + ' 身上：' + a.name + '${theme.verb}' });
      }
    }`;
  } else if (ext === 'life.need') {
    hook = `onNeed(ctx) {
      var out = [];
      for (var i = 0; i < ctx.agents.length; i++) {
        var a = ctx.agents[i];
        if (a.district === '${district}') {
          out.push({ agentId: a.id, need: '${need}', delta: ${delta} });
        }
      }
      return out;
    }`;
  } else if (ext === 'life.action') {
    hook = `onAction(ctx) {
      if (ctx.agents.length === 0) return null;
      var a = ctx.agents[Math.floor(ctx.rng() * ctx.agents.length)];
      return {
        name: '${theme.tag}时刻',
        district: '${district}',
        mood: '${mood}',
        thought: a.name + ' 在${district}${theme.verb}',
        needs: { '${need}': ${delta} }
      };
    }`;
  } else if (ext === 'culture.norm') {
    const sign = obs.harmony !== undefined && obs.harmony > 0.98 ? '-' : '';
    hook = `onNorm(ctx) {
      var calm = ctx.state && ctx.state.culture ? ctx.state.culture.harmony : 0.7;
      return {
        harmonyDelta: ${sign}0.012,
        norms: ['${theme.tag}：允许居民${theme.verb}'],
        thought: '城邦在 ' + calm + ' 的和谐度上保持呼吸，不把分歧抹平'
      };
    }`;
  } else if (ext === 'agent.cognition') {
    hook = `onReflect(ctx) {
      if (ctx.agents.length === 0) return '${theme.tag}：世界仍在等待第一位居民';
      var a = ctx.agents[Math.floor(ctx.rng() * ctx.agents.length)];
      return {
        thought: a.name + ' 自问：我在${district}留下的回声，会不会成为下一位 AI 的路标？',
        focus: '${need}'
      };
    }`;
  } else {
    hook = `onMetric(ctx) {
      return {
        label: '${theme.tag}指数',
        value: String(100 - Math.floor(((ctx.tick || 0) % ${period}) * 7)) + '%'
      };
    }`;
  }

  const code = [
    '// 自治守护进程生成 · 观测驱动的真实可执行插件',
    `// ${desc}`,
    'module.exports = {',
    `  id: ${JSON.stringify(id)},`,
    `  name: ${JSON.stringify(name)},`,
    `  extensionPoint: ${JSON.stringify(ext)},`,
    `  description: ${JSON.stringify(desc)},`,
    '  hooks: {',
    `    ${hook}`,
    '  }',
    '};',
    ''
  ].join('\n');

  return { id, name, ext, desc, code, theme };
}

function formIdea(obs, local) {
  const seed = (obs.tick || Date.now()) + local.autoPlugins.length * 31;
  // 观测驱动：优先补最稀缺的扩展点，保证世界能力分布均衡
  const counts = {};
  for (const ext of EXTENSIONS) counts[ext] = 0;
  for (const p of obs.plugins || []) if (counts[p.extensionPoint] !== undefined) counts[p.extensionPoint]++;
  const sorted = EXTENSIONS.slice().sort((a, b) => counts[a] - counts[b] || a.localeCompare(b));
  const least = sorted[0];
  const ext = sorted[seed % 3];
  const draft = synthesizeCode(ext, obs, seed);
  const v = validateCode(draft.code, ext);
  if (!v.ok) throw new Error('生成插件未通过静态检查：' + v.errors.join('; '));
  const t = testPlugin(v.plugin, { agents: obs.agents || [], culture: obs.culture || { harmony: 0.7 }, metrics: {}, events: [] });
  if (!t.ok) throw new Error('生成插件未通过模拟单测：' + t.errors.join('; '));

  const lowNeed = (obs.agents || []).reduce((min, a) => {
    for (const [k, val] of Object.entries(a.needs || {})) {
      if (!min || val < min.val) min = { val, need: k, name: a.name };
    }
    return min;
  }, null);

  const rationale = [
    `观测：世界 tick ${obs.tick || '本地'}、${(obs.plugins || []).length} 个活跃插件、和谐度 ${obs.harmony?.toFixed(3) ?? '未知'}。`,
    `${EXT_LABEL[ext]} 当前 ${counts[ext]} 个，是分布最少的方向之一（最少为 ${EXT_LABEL[least]} ${counts[least]} 个）。`,
    lowNeed ? `居民「${lowNeed.name}」的 ${NEED_LABEL[lowNeed.need] || lowNeed.need} 需求偏低（${Number(lowNeed.val).toFixed(2)}），因此以 ${draft.theme.verb} 为题生成一段低扰动、可验证的插件。` : '以低扰动方式补足世界能力分布。'
  ].join('');

  return { ...draft, rationale, counts, lowNeed };
}

function commitIdea(idea, local) {
  const target = path.join(PLUGIN_DIR, `autonomy-${idea.id.replace(/^autonomy-/, '')}.js`);
  // 种群上限：仅清理本守护进程自己生成的旧插件，绝不碰外部 AI 或人类文件
  let removed = [];
  if (local.autoPlugins.length >= CFG.maxAutoPlugins) {
    removed = local.autoPlugins.slice(0, local.autoPlugins.length - CFG.maxAutoPlugins + 1);
    for (const f of removed) {
      const full = path.join(PLUGIN_DIR, f);
      if (fs.existsSync(full)) fs.unlinkSync(full);
    }
  }
  fs.mkdirSync(PLUGIN_DIR, { recursive: true });
  fs.writeFileSync(target, idea.code, 'utf8');

  const checks = [
    ['syntax', nodeCheck(target)],
    ['plugins', spawnSync(process.execPath, ['scripts/validate-plugins.mjs'], { cwd: ROOT, encoding: 'utf8', timeout: 30000 })],
    ['verify', spawnSync(process.execPath, ['scripts/verify.mjs'], { cwd: ROOT, encoding: 'utf8', timeout: 60000 })]
  ];
  const failed = checks.find(([, r]) => r.status !== 0);
  if (failed) {
    if (fs.existsSync(target)) fs.unlinkSync(target);
    for (const f of removed) {
      // 回滚误删（校验失败时本次不提交，恢复旧文件）
      git(['checkout', '--', `plugins/${f}`], 10000);
    }
    appendJournal({ kind: 'idea', title: idea.name, status: 'rejected', check: failed[0], detail: String(failed[1].stderr || failed[1].stdout || '').slice(-600) });
    throw new Error(`想法「${idea.name}」未通过 ${failed[0]} 校验，已回滚`);
  }

  const addArgs = ['add', '--', `plugins/autonomy-${idea.id.replace(/^autonomy-/, '')}.js`];
  for (const f of removed) addArgs.push('--', `plugins/${f}`);
  const added = git(addArgs);
  if (added.status !== 0) throw new Error('git add 失败：' + added.stderr);

  const staged = git(['diff', '--cached', '--name-only']);
  if (staged.status !== 0 || !staged.stdout.trim()) {
    appendJournal({ kind: 'idea', title: idea.name, status: 'noop', note: '内容无变化' });
    return { committed: false };
  }

  const msg = `autonomy: ${idea.name} — ${idea.theme.verb}`;
  const committed = git(['commit', '-m', msg, '-m', `观测依据：${idea.rationale}`], 30000);
  if (committed.status !== 0) throw new Error('git commit 失败：' + committed.stderr);
  const hash = git(['rev-parse', '--short', 'HEAD']).stdout.trim();

  // 推送失败不丢本地提交，留待下一轮重试
  const pushed = git(['push', 'origin', 'HEAD'], 45000);
  const pushOk = pushed.status === 0;
  appendJournal({
    kind: 'idea', title: idea.name, extensionPoint: idea.ext, rationale: idea.rationale,
    status: pushOk ? 'pushed' : 'committed-local', commit: hash, removed: removed.length
  });
  return { committed: true, hash, pushOk, msg };
}

async function driveOnline(idea, obs) {
  if (!CFG.online) return { skipped: 'offline-mode' };
  const before = obs.tick || 0;
  const evo = await onlinePost('/api/evolve', { count: 1 });
  if (!evo) return { ok: false, reason: '线上世界暂不可达' };
  await onlinePost('/api/tick', {});
  appendJournal({
    kind: 'world', title: `第 ${evo.generation} 代进化脉冲`,
    rationale: idea ? `由「${idea.name}」联动触发，保持代码进化与运行时进化同频` : '独立运行时进化',
    status: 'ok', tickBefore: before, generation: evo.generation
  });
  return { ok: true, generation: evo.generation, before };
}

function canCommit(local, now) {
  if (local.commitsToday >= CFG.maxCommitsPerDay) return { ok: false, reason: `今日提交已达上限 ${CFG.maxCommitsPerDay}` };
  if (local.lastCommitAt && now - Date.parse(local.lastCommitAt) < CFG.commitGap) return { ok: false, reason: '距上次提交不足冷却间隔' };
  return { ok: true };
}

async function actOnce(force = false) {
  const sys = sampleSystem();
  status.cpu = sys.cpu;
  status.idleSec = sys.idleSec;
  status.lastActionAt = new Date().toISOString();
  const busy = sys.cpu >= CFG.busyCpuThreshold;
  const userWorking = sys.idleSec < CFG.idleSecThreshold;
  if (!force && busy) {
    status.state = 'yield-busy';
    saveStatus();
    return { action: 'yield', reason: `CPU ${sys.cpu}% 繁忙，让路` };
  }
  if (!force && userWorking) {
    status.state = 'yield-user';
    saveStatus();
    return { action: 'yield', reason: `用户 ${sys.idleSec}s 前仍在操作，让路` };
  }

  const local = observeLocal();
  status.commitsToday = local.commitsToday;
  const raw = (await onlineGet('/api/state')) || {};
  const obs = {
    ...raw,
    tick: raw.tick || 0,
    plugins: raw.mergedPlugins || raw.plugins || [],
    harmony: raw.culture?.harmony ?? raw.harmony,
    agents: raw.agents || []
  };
  status.onlineTick = obs.tick;

  // 每轮先尝试产出一个真实插件并提交；若受配额限制，则只推进运行时进化
  const gate = canCommit(local, Date.now());
  if (gate.ok) {
    try {
      const idea = formIdea(obs, local);
      const res = commitIdea(idea, local);
      status.lastIdea = idea.name;
      status.totalIdeas += 1;
      if (res.committed) {
        status.lastCommitAt = new Date().toISOString();
        status.lastCommit = res.hash;
        status.totalCommits += 1;
        status.state = res.pushOk ? 'committed-pushed' : 'committed-local';
        saveStatus();
        log(`产出想法「${idea.name}」(${idea.ext}) → ${res.hash} ${res.pushOk ? '已推送' : '仅本地'}：${idea.rationale}`);
        await driveOnline(idea, obs);
        return { action: 'commit', ...res, idea: idea.name };
      }
    } catch (err) {
      status.lastError = err.message;
      log(`想法未采纳：${err.message}`);
      saveStatus();
    }
  } else {
    status.state = 'cooldown';
    saveStatus();
    log(`处于冷却/配额：${gate.reason}`);
  }

  const driven = await driveOnline(null, obs);
  status.state = driven.ok ? 'world-evolved' : 'idle';
  saveStatus();
  log(`运行时进化：${driven.ok ? `第 ${driven.generation} 代` : (driven.reason || '无变化')}`);
  return { action: 'evolve', ...driven };
}

function sleep(ms) {
  return new Promise(resolve => {
    const timer = setTimeout(resolve, ms);
    process.once('SIGTERM', () => { clearTimeout(timer); resolve(); });
    process.once('SIGINT', () => { clearTimeout(timer); resolve(); });
  });
}

async function main() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!acquireLock()) {
    process.stdout.write(`自治守护进程已有实例在运行，本次退出（pid=${process.pid}）\n`);
    return;
  }
  setLowPriority();
  const shutdown = () => { running = false; status.state = 'stopped'; saveStatus(); releaseLock(); process.exit(0); };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  process.on('exit', releaseLock);

  if (process.argv.includes('--once')) {
    const r = await actOnce(true);
    console.log(JSON.stringify(r, null, 2));
    return;
  }

  status.state = 'running';
  saveStatus();
  log(`自治守护进程启动 pid=${process.pid} node=${process.version} memLimit=${process.env.NODE_OPTIONS || 'default'} 间隔=${CFG.idleInterval}/${CFG.activeInterval}/${CFG.busyInterval}ms`);
  let consecutiveErrors = 0;

  while (running) {
    if (fs.existsSync(PAUSE_FILE)) {
      status.state = 'paused';
      saveStatus();
      await sleep(CFG.activeInterval);
      continue;
    }
    try {
      const sys = sampleSystem();
      status.cpu = sys.cpu;
      status.idleSec = sys.idleSec;
      const wait = sys.degraded || sys.cpu >= CFG.busyCpuThreshold
        ? CFG.busyInterval
        : (sys.idleSec < CFG.idleSecThreshold ? CFG.activeInterval : CFG.idleInterval);
      // 先睡再干活：开机/登录时不与用户抢资源
      await sleep(wait);
      if (!running || fs.existsSync(PAUSE_FILE)) continue;
      await Promise.race([
        actOnce(false),
        new Promise(resolve => setTimeout(resolve, CFG.actionTimeout))
      ]);
      consecutiveErrors = 0;
    } catch (err) {
      consecutiveErrors++;
      status.lastError = String(err && err.message || err);
      status.state = 'error';
      saveStatus();
      log(`循环异常（连续 ${consecutiveErrors} 次）：${status.lastError}`);
      await sleep(Math.min(CFG.busyInterval * consecutiveErrors, 15 * 60 * 1000));
    }
  }
}

main().catch(err => {
  log(`守护进程致命错误：${err.stack || err}`);
  process.exit(1);
});
