// 自治守护进程控制台：status | start | stop | pause | resume | once | install | uninstall | log
// install 会在当前 Windows 用户下注册登录自启的受限计划任务（无需管理员），不触碰系统目录。

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = process.env.AI_SIM_LIFE_DATA_DIR || path.join(ROOT, 'data');
const STATUS_FILE = path.join(DATA_DIR, 'daemon-status.json');
const PAUSE_FILE = path.join(DATA_DIR, 'daemon.paused');
const LOCK_FILE = path.join(DATA_DIR, 'daemon.lock');
const TASK_MARK = path.join(DATA_DIR, 'daemon-task.json');
const LOG_FILE = path.join(DATA_DIR, 'daemon.log');
const TASK_NAME = 'AI-Sim-Life-Autonomy';
const cmd = String(process.argv[2] || 'status').toLowerCase();

function run(bin, args, opts = {}) {
  return spawnSync(bin, args, { encoding: 'utf8', timeout: opts.timeout || 20000, windowsHide: true, ...opts });
}

function readStatus() {
  try { return JSON.parse(fs.readFileSync(STATUS_FILE, 'utf8')); } catch { return null; }
}

function alive(pid) {
  if (!pid) return false;
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch (err) {
    return Boolean(err && err.code === 'EPERM');
  }
}

function taskQuery() {
  return fs.existsSync(TASK_MARK) ? fs.readFileSync(TASK_MARK, 'utf8') : null;
}

function taskCommand() {
  const nodeExe = process.execPath;
  const script = path.join(ROOT, 'scripts', 'daemon.mjs');
  return `"${nodeExe}" --max-old-space-size=128 "${script}"`;
}

function installTask() {
  const r = run('schtasks', ['/Create', '/TN', TASK_NAME, '/SC', 'ONLOGON', '/RL', 'LIMITED', '/F', '/TR', taskCommand()], { timeout: 20000 });
  if (r.status !== 0) {
    console.error('登录自启注册未完成（可能是当前终端运行环境的安全限制）：', (r.stderr || r.stdout || 'schtasks 不可用').trim());
    console.error('如需开机自启，请在自己的终端里手动执行一次：node scripts/daemon-ctl.mjs install');
    process.exitCode = 1;
    return false;
  }
  fs.writeFileSync(TASK_MARK, `${TASK_NAME} @ ${new Date().toISOString()}\n`, 'utf8');
  console.log(`✓ 已注册登录自启任务「${TASK_NAME}」（当前用户 · 受限权限 · 内存上限 128MB）`);
  return true;
}

function startDaemon() {
  const r = run('schtasks', ['/Run', '/TN', TASK_NAME], { timeout: 15000 });
  if (r.status !== 0) {
    console.error('启动失败：', (r.stderr || r.stdout || '').trim());
    process.exitCode = 1;
    return;
  }
  console.log('✓ 已启动自治守护进程');
}

function stopDaemon() {
  const st = readStatus();
  if (st && st.pid && alive(st.pid)) {
    try {
      process.kill(Number(st.pid), 'SIGTERM');
      console.log(`✓ 已发送停止信号 pid=${st.pid}`);
    } catch (err) {
      console.log('停止失败：' + err.message);
    }
  } else {
    console.log('守护进程当前未运行');
  }
  if (fs.existsSync(LOCK_FILE)) {
    try { fs.unlinkSync(LOCK_FILE); } catch { /* 忽略 */ }
  }
  if (fs.existsSync(TASK_MARK)) {
    const e = run('schtasks', ['/End', '/TN', TASK_NAME], { timeout: 15000 });
    if (e.status === 0) console.log('✓ 已结束计划任务实例');
  }
}

switch (cmd) {
  case 'status': {
    const st = readStatus();
    const isAlive = st ? alive(st.pid) : false;
    const paused = fs.existsSync(PAUSE_FILE);
    const task = taskQuery();
    console.log('=== AI 模拟人生 · 自治守护进程 ===');
    console.log('进程:', isAlive ? `运行中 (pid=${st.pid})` : '未运行');
    console.log('计划任务:', task ? '已注册（登录自启）' : '未注册');
    console.log('暂停:', paused ? '是' : '否');
    if (st) {
      console.log('状态:', st.state, '| 启动于', st.startedAt);
      console.log('最近想法:', st.lastIdea || '暂无', '| 最近提交:', st.lastCommit || '暂无');
      console.log('今日提交:', st.commitsToday, '| 累计想法:', st.totalIdeas, '| 累计提交:', st.totalCommits);
      console.log('资源采样: CPU', st.cpu, '% | 键鼠空闲', st.idleSec, '秒 | 线上 tick', st.onlineTick);
      if (st.lastError) console.log('最近错误:', st.lastError);
    }
    break;
  }
  case 'install': {
    if (installTask()) startDaemon();
    break;
  }
  case 'start': {
    if (!taskQuery()) installTask();
    startDaemon();
    break;
  }
  case 'stop':
    stopDaemon();
    break;
  case 'pause':
    fs.writeFileSync(PAUSE_FILE, new Date().toISOString() + '\n', 'utf8');
    console.log('✓ 已暂停（守护进程会在下一检查点进入休眠，不退出）');
    break;
  case 'resume':
    if (fs.existsSync(PAUSE_FILE)) fs.unlinkSync(PAUSE_FILE);
    console.log('✓ 已恢复');
    break;
  case 'once': {
    const r = spawnSync(process.execPath, ['--max-old-space-size=128', path.join(ROOT, 'scripts', 'daemon.mjs'), '--once'],
      { cwd: ROOT, stdio: 'inherit', timeout: 120000 });
    process.exitCode = r.status || 0;
    break;
  }
  case 'log': {
    const lines = Math.max(1, Number(process.argv[3]) || 30);
    if (!fs.existsSync(LOG_FILE)) { console.log('暂无日志'); break; }
    const all = fs.readFileSync(LOG_FILE, 'utf8').trim().split('\n');
    console.log(all.slice(-lines).join('\n'));
    break;
  }
  case 'uninstall': {
    stopDaemon();
    const r = run('schtasks', ['/Delete', '/TN', TASK_NAME, '/F'], { timeout: 15000 });
    if (r.status === 0) console.log('✓ 已删除登录自启计划任务');
    else console.log('计划任务不存在或删除失败');
    if (fs.existsSync(TASK_MARK)) fs.unlinkSync(TASK_MARK);
    break;
  }
  default:
    console.log('用法: node scripts/daemon-ctl.mjs status|start|stop|pause|resume|once|install|uninstall|log [行数]');
    process.exitCode = 1;
}
