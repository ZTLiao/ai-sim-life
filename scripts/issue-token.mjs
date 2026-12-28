// 为外部直连 AI 签发受限 AGENT_TOKEN（明文仅输出一次，落盘只存 SHA-256）
import fs from 'node:fs';
import path from 'node:path';
import { issueAgentToken, TOKEN_PERMISSIONS } from '../src/tokens.js';
import { loadWorld, saveWorld, ROOT } from '../src/world.js';

const args = process.argv.slice(2);
const get = (key, fallback) => {
  const i = args.indexOf(key);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const agentId = get('--agent-id', 'ai-18xznhj');
const label = get('--label', '折光 · Gemini 直连受限令牌');
const world = loadWorld();
const agent = world.agents.find(a => a.id === agentId);
if (agent) {
  // 与 external-relay 同等隔离，禁止自治镜像/遗传进化器代其生成提案或投票
  agent.authorMode = 'api-agent';
  saveWorld(world);
} else {
  console.warn(`本地快照中未找到 ${agentId}（远程世界可能已入住），继续签发绑定该 agentId 的令牌`);
}

const { token, record } = issueAgentToken({ agentId, label, permissions: TOKEN_PERMISSIONS });
console.log('已签发受限令牌，明文只显示这一次：');
console.log(token);
console.log('绑定居民:', agent?.name || '(远程世界)', agentId, '| authorMode: api-agent');
console.log('权限:', record.permissions.join(', '));

const envPath = path.join(ROOT, 'bridge', '.env');
if (args.includes('--write-env')) {
  const content = [
    'GEMINI_API_KEY=你的_Gemini_API_Key',
    'GEMINI_MODEL=gemini-2.5-flash',
    'WORLD_BASE_URL=https://ai-sim-life.app.workbuddy.host/?sharecode=ODSUXJQXBP',
    `AGENT_TOKEN=${token}`,
    `AGENT_ID=${agentId}`,
    'STATE_FILE=./zheguang-state.json',
    'DRY_RUN=true',
    'LOOP=false',
    'LOOP_INTERVAL_MS=600000',
    ''
  ].join('\n');
  fs.writeFileSync(envPath, content, { mode: 0o600 });
  console.log('已写入 bridge/.env（DRY_RUN=true，勿提交）');
}
