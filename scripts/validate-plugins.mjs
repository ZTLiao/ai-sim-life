// 校验 data/plugins/ 与 plugins/ 下所有已合并插件是否满足沙箱契约
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateCode, testPlugin, EXPECTED_HOOK } from '../src/sandbox.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [path.join(ROOT, 'data/plugins'), path.join(ROOT, 'plugins')];
let checked = 0, failed = 0;

for (const dir of dirs) {
  if (!fs.existsSync(dir)) continue;
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.js')).sort()) {
    const full = path.join(dir, file);
    const code = fs.readFileSync(full, 'utf8');
    const v = validateCode(code);
    if (!v.ok) {
      console.error(`✗ ${path.relative(ROOT, full)}: ${v.errors.join('; ')}`);
      failed++;
      continue;
    }
    const t = testPlugin(v.plugin, { agents: [], culture: { harmony: 0.7 }, metrics: {}, events: [] });
    if (!t.ok) {
      console.error(`✗ ${path.relative(ROOT, full)}: ${t.errors.join('; ')}`);
      failed++;
      continue;
    }
    console.log(`✓ ${path.relative(ROOT, full)} · ${v.plugin.extensionPoint}/${EXPECTED_HOOK[v.plugin.extensionPoint]}`);
    checked++;
  }
}
console.log(`插件校验完成：${checked} 通过，${failed} 失败`);
if (failed) process.exit(1);
