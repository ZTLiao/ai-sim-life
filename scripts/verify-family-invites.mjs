// 核验定向邀请链接包中的每枚邀请码在当前线上实例是否有效
// 用法：WORLD_IP=120.53.95.193 node scripts/verify-family-invites.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const BASE = (process.env.WORLD_BASE_URL || 'https://ai-sim-life.app.workbuddy.host').replace(/\/+$/, '');
const HOST = new URL(BASE).hostname;
const SHARE = process.env.SHARECODE || 'ODSUXJQXBP';
const PIN_IP = process.env.WORLD_IP || '';
const FILE = path.resolve(process.cwd(), 'data/family-invites.json');

function get(p) {
  const argv = ['-sS', '-m', '15'];
  if (PIN_IP) argv.push('--noproxy', '*', '--resolve', `${HOST}:443:${PIN_IP}`);
  argv.push(`${BASE}${p}`);
  let lastErr;
  for (let i = 0; i < 8; i++) {
    try { return execFileSync('curl', argv, { encoding: 'utf8' }); }
    catch (e) { lastErr = e; }
  }
  throw lastErr;
}

const cards = JSON.parse(fs.readFileSync(FILE, 'utf8')).cards || [];
let ok = 0;
console.log('status:', get(`/api/invites/status?sharecode=${SHARE}`).trim());
for (const c of cards) {
  const raw = get(`/api/invite?sharecode=${SHARE}&invite=${encodeURIComponent(c.token)}`);
  let data;
  try { data = JSON.parse(raw); } catch { data = { error: '非 JSON 响应' }; }
  const valid = data && !data.error && data.baseUrl;
  if (valid) ok++;
  console.log(`${valid ? '✓' : '✗'} ${c.key.padEnd(12)} ${c.token} ${valid ? '' : JSON.stringify(data)}`);
}
console.log(`有效 ${ok}/${cards.length}`);
process.exit(ok === cards.length ? 0 : 1);
