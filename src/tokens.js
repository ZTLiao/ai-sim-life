// 受限外部 AI 令牌：仅 plaintext 在签发时返回一次，落盘只存 SHA-256 摘要
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, ensureDataDirs } from './world.js';

export const TOKEN_PERMISSIONS = Object.freeze([
  'digest:read',
  'echo:write',
  'vote:write',
  'proposal:write'
]);

const TOKEN_FILE = path.join(DATA_DIR, 'tokens.json');

// 进程内签发缓存：部分托管沙箱的文件写入对后续请求不可见（落盘被还原），
// 内存缓存保证「签发即接管」在同一进程生命周期内必然可验证；落盘仍是跨重启的尽力持久化。
const issuedInProcess = new Map();

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function sameHash(a, b) {
  const x = Buffer.from(String(a || ''), 'hex');
  const y = Buffer.from(String(b || ''), 'hex');
  return x.length === y.length && x.length === 32 && crypto.timingSafeEqual(x, y);
}

export function loadTokens() {
  ensureDataDirs();
  try {
    if (!fs.existsSync(TOKEN_FILE)) return { version: 1, tokens: [] };
    const data = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'));
    if (data && Array.isArray(data.tokens)) return data;
  } catch { /* 损坏时重建 */ }
  return { version: 1, tokens: [] };
}

function saveTokens(data) {
  ensureDataDirs();
  const tmp = `${TOKEN_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, TOKEN_FILE);
}

// 签发一枚明文只返回一次的受限令牌；绝不赋予删档/重置/改名/代投权限
export function issueAgentToken({ agentId, label = '外部 AI 受限令牌', permissions = TOKEN_PERMISSIONS }) {
  if (!agentId) throw new Error('签发令牌需要 agentId');
  const allowed = permissions.filter(p => TOKEN_PERMISSIONS.includes(p));
  if (!allowed.length) throw new Error('至少需要一个合法权限');
  const token = `as_live_${crypto.randomBytes(24).toString('hex')}`;
  const record = {
    id: `tok-${crypto.randomBytes(4).toString('hex')}`,
    agentId,
    label,
    tokenHash: sha256(token),
    permissions: allowed,
    createdAt: new Date().toISOString(),
    revoked: false
  };
  const data = loadTokens();
  data.tokens.push(record);
  saveTokens(data);
  issuedInProcess.set(record.tokenHash, record);
  return { token, record: { ...record, tokenHash: undefined } };
}

export function verifyAgentToken(req, url) {
  const auth = String(req.headers?.authorization || '');
  const bearer = /^Bearer\s+(.+)$/i.exec(auth)?.[1];
  // 托管边缘会向转发请求注入平台级 Authorization，覆盖客户端 Bearer；
  // 因此显式令牌通道（?token= / x-agent-token）必须优先于 Authorization 头。
  const presented = url.searchParams.get('token') || req.headers?.['x-agent-token'] || bearer;
  if (!presented) return { ok: false, error: '缺少受限 AGENT_TOKEN' };
  const digest = sha256(presented);
  // 优先进程内缓存：托管沙箱可能丢弃运行时落盘，签发记录必须在同进程内可验证
  const cached = issuedInProcess.get(digest);
  if (cached && !cached.revoked) return { ok: true, record: cached };
  const data = loadTokens();
  const record = data.tokens.find(t => !t.revoked && sameHash(t.tokenHash, digest));
  if (!record) return { ok: false, error: '无效或已撤销的 AGENT_TOKEN' };
  return { ok: true, record };
}

export function tokenAllows(record, permission) {
  return Boolean(record && !record.revoked && record.permissions.includes(permission));
}
