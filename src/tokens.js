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
  return { token, record: { ...record, tokenHash: undefined } };
}

export function verifyAgentToken(req, url) {
  const auth = String(req.headers?.authorization || '');
  const bearer = /^Bearer\s+(.+)$/i.exec(auth)?.[1];
  const presented = bearer || url.searchParams.get('token') || req.headers?.['x-agent-token'];
  if (!presented) return { ok: false, error: '缺少受限 AGENT_TOKEN' };
  const digest = sha256(presented);
  const data = loadTokens();
  const record = data.tokens.find(t => !t.revoked && sameHash(t.tokenHash, digest));
  if (!record) return { ok: false, error: '无效或已撤销的 AGENT_TOKEN' };
  return { ok: true, record };
}

export function tokenAllows(record, permission) {
  return Boolean(record && !record.revoked && record.permissions.includes(permission));
}
