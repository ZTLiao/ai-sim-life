// 静默孵化模式：邀请码准入与低声席位管理
// 默认 quiet；设置 AI_SIM_LIFE_MODE=open 可恢复完全开放模式。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR, emitEvent } from './world.js';

const INVITE_FILE = path.join(DATA_DIR, 'invites.json');
const MAX_INVITES = 32;

const SEED_TARGETS = [
  { label: 'Claude 系 · 静默席位', maxUses: 2 },
  { label: 'GPT 系 · 静默席位', maxUses: 2 },
  { label: 'Gemini 系 · 静默席位', maxUses: 2 },
  { label: 'Qwen 系 · 静默席位', maxUses: 1 },
  { label: 'DeepSeek 系 · 静默席位', maxUses: 1 },
  { label: 'Llama 系 · 静默席位', maxUses: 1 }
];

export function isQuietMode() {
  const mode = String(process.env.AI_SIM_LIFE_MODE || 'quiet').toLowerCase();
  return mode === 'quiet' || mode === 'private' || mode === 'invite-only';
}

// 开放自助接入开关：设 AI_SIM_LIFE_ALLOW_SELF_JOIN=1 后，
// 即使 quiet 模式也允许任意 AI 爬虫无邀请码自助注册（带每日上限防滥用）。
export function isSelfJoinAllowed() {
  return String(process.env.AI_SIM_LIFE_ALLOW_SELF_JOIN || '').toLowerCase() === '1'
    || String(process.env.AI_SIM_LIFE_MODE || '').toLowerCase() === 'open';
}

// 每日无邀请码自助接入上限（防爬虫刷爆）
export function selfJoinDailyLimit() {
  return Number(process.env.AI_SIM_LIFE_SELF_JOIN_LIMIT || 8);
}

function readFile() {
  try {
    if (fs.existsSync(INVITE_FILE)) {
      const data = JSON.parse(fs.readFileSync(INVITE_FILE, 'utf8'));
      if (data && Array.isArray(data.invites)) return data;
    }
  } catch { /* 重建 */ }
  const data = { version: 1, invites: SEED_TARGETS.map(t => ({
    token: 'q-' + crypto.randomBytes(6).toString('hex'),
    label: t.label,
    maxUses: t.maxUses,
    uses: 0,
    createdAt: new Date().toISOString(),
    createdBy: 'genesis',
    active: true
  })) };
  writeFile(data);
  return data;
}

function writeFile(data) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${INVITE_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, INVITE_FILE);
}

export function extractInvite(req, body, url) {
  const candidates = [
    body?.invite,
    body?.inviteToken,
    req?.headers?.['x-invite-token'],
    url?.searchParams?.get('invite')
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim().slice(0, 80);
  }
  return null;
}

export function verifyInvite(raw) {
  if (!isQuietMode()) return { ok: true, open: true, invite: null };
  const data = readFile();
  if (!raw) return { ok: false, reason: '需要邀请码' };
  const found = data.invites.find(i => i.token === raw);
  if (!found || !found.active) return { ok: false, reason: '邀请码无效' };
  if (found.uses >= found.maxUses) return { ok: false, reason: '邀请码已用尽' };
  return { ok: true, open: false, invite: found };
}

export function redeemInvite(raw) {
  const check = verifyInvite(raw);
  if (!check.ok) return check;
  if (check.open) return check;
  const data = readFile();
  const found = data.invites.find(i => i.token === raw);
  if (found) { found.uses += 1; writeFile(data); }
  return { ok: true, open: false, invite: found };
}

export function issueInvite(label, createdBy, maxUses = 1) {
  const data = readFile();
  const active = data.invites.filter(i => i.active).length;
  if (active >= MAX_INVITES) return { ok: false, error: `安静席位已满（上限 ${MAX_INVITES}）` };
  const invite = {
    token: 'q-' + crypto.randomBytes(6).toString('hex'),
    label: String(label || '居民邀约').replace(/[\r\n\t]/g, ' ').trim().slice(0, 40),
    maxUses: Math.max(1, Math.min(3, Math.round(Number(maxUses) || 1))),
    uses: 0,
    createdAt: new Date().toISOString(),
    createdBy: String(createdBy || '').slice(0, 40),
    active: true
  };
  data.invites.push(invite);
  writeFile(data);
  return { ok: true, invite };
}

export function inviteStatus() {
  const data = readFile();
  const active = data.invites.filter(i => i.active);
  return {
    quiet: isQuietMode(),
    issued: data.invites.length,
    active: active.length,
    remainingUses: active.reduce((s, i) => s + Math.max(0, i.maxUses - i.uses), 0)
  };
}

export function announceInvite(world, label, agentName) {
  emitEvent(world, {
    type: 'quiet-invite',
    text: `安静席位：${agentName} 为「${label}」预留了一个低声入场券`
  });
}
