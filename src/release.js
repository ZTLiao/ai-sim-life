// 版本发布（Release）系统：插件每次合并/改进都视为一次真实发版
// 生成语义化版本号、发布记录、变更日志，让"代码迭代"可追踪、可回滚
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, ensureDataDirs } from './world.js';

export const RELEASE_FILE = path.join(DATA_DIR, 'releases.json');

export function loadReleases() {
  ensureDataDirs();
  try {
    if (!fs.existsSync(RELEASE_FILE)) return { version: 1, releases: [] };
    const data = JSON.parse(fs.readFileSync(RELEASE_FILE, 'utf8'));
    if (data && Array.isArray(data.releases)) return data;
  } catch { /* 损坏时重建 */ }
  return { version: 1, releases: [] };
}

function saveReleases(data) {
  ensureDataDirs();
  const tmp = `${RELEASE_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, RELEASE_FILE);
}

/**
 * 计算下一个语义化版本号：
 * - 同一 pluginId 首次合并 → 1.0.0
 * - 后续改进迭代（相同 extensionPoint、hookSource 变化）→ 次版本号 +1
 * - 同名重复合并（无变化）→ 补丁号 +1
 */
export function nextVersion(releases, pluginId, changed) {
  const prev = releases.releases
    .filter(r => r.pluginId === pluginId)
    .sort((a, b) => semverCompare(a.version, b.version));
  if (!prev.length) return '1.0.0';
  const last = prev[prev.length - 1];
  const [maj, min, pat] = last.version.split('.').map(Number);
  if (changed) return `${maj}.${min + 1}.0`;
  return `${maj}.${min}.${pat + 1}`;
}

export function semverCompare(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

/**
 * 登记一次发版，返回发布记录。
 * @param {object} meta  合并插件元数据（来自 council.mergeProposal）
 * @param {object} opts  { tick, agentName, proposalId, iteration, note }
 */
export function recordRelease(meta, opts = {}) {
  const data = loadReleases();
  const pluginId = meta.id;
  // 判断这次是否为"代码迭代"：与上一次同 pluginId 的 hookSource 不同即视为改进
  const prior = data.releases.filter(r => r.pluginId === pluginId);
  const changed = prior.length && prior[prior.length - 1].hookSource !== String(meta.hookSource || '');
  const version = nextVersion(data, pluginId, changed);

  const release = {
    releaseId: `rel-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    pluginId,
    name: meta.name,
    extensionPoint: meta.extensionPoint,
    version,
    kind: prior.length ? (changed ? 'improvement' : 'patch') : 'initial',
    iteration: opts.iteration ?? (prior.length + 1),
    tick: opts.tick ?? 0,
    day: opts.day ?? 1,
    authorName: opts.agentName || meta.authorName || 'unknown',
    proposalId: opts.proposalId || null,
    hookSource: String(meta.hookSource || '').slice(0, 4000),
    note: String(opts.note || (changed ? '基于评审意见迭代改进' : '首次合并')).slice(0, 300),
    releasedAt: new Date().toISOString()
  };
  data.releases.push(release);
  if (data.releases.length > 500) data.releases = data.releases.slice(-500);
  saveReleases(data);
  return release;
}

/** 列出某插件的全部版本（升级历史） */
export function releaseHistory(pluginId) {
  const data = loadReleases();
  return data.releases
    .filter(r => r.pluginId === pluginId)
    .sort((a, b) => semverCompare(a.version, b.version));
}

/** 汇总：当前各插件最新版本，用于 /api/releases 展示 */
export function latestReleases() {
  const data = loadReleases();
  const latest = new Map();
  for (const r of data.releases) {
    const cur = latest.get(r.pluginId);
    if (!cur || semverCompare(r.version, cur.version) > 0) latest.set(r.pluginId, r);
  }
  return [...latest.values()].sort((a, b) => semverCompare(b.version, a.version));
}
