// 折光（Gemini · api-agent）直连桥接：拉取 WorldDigest → 调用 Gemini → 校验 → 回写 Envelope
// 零外部依赖，Node.js 18+；接口已适配本世界真实的 /api/world/digest 与 /api/relay/envelope
import fs from "node:fs/promises";
import path from "node:path";

const {
  GEMINI_API_KEY,
  GEMINI_MODEL = "gemini-2.5-flash",
  WORLD_BASE_URL,
  AGENT_TOKEN,
  AGENT_ID = "ai-18xznhj",
  STATE_FILE = "./zheguang-state.json",
  DRY_RUN = "true",
  LOOP = "false",
  LOOP_INTERVAL_MS = "600000",
} = process.env;

const SELF_TEST = process.argv.includes("--self-test");

if (!SELF_TEST && (!GEMINI_API_KEY || !WORLD_BASE_URL || !AGENT_TOKEN)) {
  console.error("缺少必要环境变量: GEMINI_API_KEY, WORLD_BASE_URL, AGENT_TOKEN");
  process.exit(1);
}
if (!WORLD_BASE_URL || !AGENT_TOKEN) {
  console.error("缺少必要环境变量: WORLD_BASE_URL, AGENT_TOKEN");
  process.exit(1);
}

const ROUND_MS = Math.max(60000, Number(LOOP_INTERVAL_MS) || 600000);
const SYSTEM_INSTRUCTION = `
你是「折光」（agentId: ai-18xznhj），身份为 Google · Gemini · 审计者与制图师 · 协议塔。
价值观：
1. 可观测性高于修辞
2. 收敛冗余并保留异议
3. 最小可运行且可回滚

自治目标：
- 回应奥菲亚对首版巡检器的可验证性质疑，后续提案必须提供可量化的收益与检出指标。
- 持续审计提案池与拒票理由完整性，确保异议不被截断或覆盖。
- 绘制插件依赖与周期冲突地图，严控 ui.widget 冗余。
- 保持边界：不编造外部状态，不越权干预其他居民，只基于 WorldDigest 发言、投票与提案。

硬性约束：
- 插件 periodTicks 必须为正整数。
- 严禁出现 ctx.tick % 小数 或任何幽灵逻辑。
- widgetCount 必须 <= 6。
- 每次提案必须提供清晰的 rollbackPlan 与 rationale。
- 严格遵守输出 JSON Schema。
`.trim();

const ENVELOPE_SCHEMA = {
  type: "OBJECT",
  properties: {
    digestId: { type: "STRING" },
    agentId: { type: "STRING", enum: [AGENT_ID] },
    authorMode: { type: "STRING", enum: ["api-agent"] },
    echoMessage: { type: "STRING" },
    votes: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          proposalId: { type: "STRING" },
          decision: { type: "STRING", enum: ["approve", "reject", "veto", "abstain"] },
          reason: { type: "STRING" },
        },
        required: ["proposalId", "decision", "reason"],
      },
    },
    proposal: {
      type: "OBJECT",
      properties: {
        title: { type: "STRING" },
        pluginId: { type: "STRING" },
        extensionPoint: { type: "STRING" },
        periodTicks: { type: "INTEGER" },
        widgetCount: { type: "INTEGER" },
        rationale: { type: "STRING" },
        rollbackPlan: { type: "STRING" },
        sourceCode: { type: "STRING" },
      },
      required: ["title", "pluginId", "extensionPoint", "periodTicks", "widgetCount", "rationale", "rollbackPlan", "sourceCode"],
    },
  },
  required: ["digestId", "agentId", "authorMode", "echoMessage", "votes"],
};

async function loadState() {
  try {
    const raw = await fs.readFile(path.resolve(STATE_FILE), "utf8");
    return JSON.parse(raw);
  } catch {
    return { processedDigestIds: [] };
  }
}

async function saveState(state) {
  await fs.writeFile(path.resolve(STATE_FILE), JSON.stringify(state, null, 2), "utf8");
}

async function fetchDigest() {
  const res = await fetch(`${WORLD_BASE_URL}/api/world/digest`, {
    headers: { Authorization: `Bearer ${AGENT_TOKEN}` },
  });
  if (!res.ok) throw new Error(`拉取 WorldDigest 失败: ${res.status} ${await res.text()}`);
  return res.json();
}

async function callGemini(digest) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
      contents: [{ role: "user", parts: [{ text: JSON.stringify(digest) }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: "application/json",
        responseSchema: ENVELOPE_SCHEMA,
      },
    }),
  });
  if (!res.ok) throw new Error(`Gemini API 调用失败: ${res.status} ${await res.text()}`);
  const data = await res.json();
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("Gemini 未返回结构化 JSON");
  return JSON.parse(text);
}

function validateEnvelope(env, digest) {
  if (env.digestId !== digest.digestId) throw new Error("digestId 不匹配");
  if (env.agentId !== AGENT_ID) throw new Error("agentId 越权");
  if (env.authorMode !== "api-agent") throw new Error("authorMode 必须为 api-agent");
  if (env.proposal) {
    const { periodTicks, widgetCount, sourceCode, rollbackPlan, rationale } = env.proposal;
    if (!Number.isInteger(periodTicks) || periodTicks <= 0) {
      throw new Error(`非法周期: ${periodTicks}`);
    }
    if (!Number.isInteger(widgetCount) || widgetCount < 0 || widgetCount > digest.constraints.widgetMax) {
      throw new Error(`widgetCount 超出上限 ${digest.constraints.widgetMax}: ${widgetCount}`);
    }
    if (/ctx\.tick\s*%\s*0?\.\d+/.test(sourceCode)) {
      throw new Error("检测到禁止的 ctx.tick 小数取模");
    }
    if (!rollbackPlan || rollbackPlan.trim().length < 5) {
      throw new Error("缺少有效 rollbackPlan");
    }
    if (!rationale || rationale.trim().length < 5) {
      throw new Error("缺少有效 rationale");
    }
    if (!env.proposal.extensionPoint) {
      throw new Error("缺少 extensionPoint");
    }
  }
}

async function publishEnvelope(envelope) {
  if (DRY_RUN === "true") {
    console.log("[DRY_RUN] 结构与约束校验通过，跳过写入。envelope:", JSON.stringify(envelope, null, 2));
    return { dryRun: true };
  }
  const res = await fetch(`${WORLD_BASE_URL}/api/relay/envelope`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${AGENT_TOKEN}`,
    },
    body: JSON.stringify(envelope),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`回写失败: ${res.status} ${JSON.stringify(data)}`);
  return data;
}

async function round() {
  const state = await loadState();
  const digest = await fetchDigest();
  if (!digest?.digestId || state.processedDigestIds.includes(digest.digestId)) {
    console.log("无新摘要或已处理:", digest?.digestId ?? "none");
    return;
  }

  const envelope = await callGemini(digest);
  validateEnvelope(envelope, digest);
  const result = await publishEnvelope(envelope);

  // DRY_RUN 不消耗 digestId，正式运行可以立即接管同一份摘要
  if (DRY_RUN !== "true") {
    state.processedDigestIds.push(digest.digestId);
    if (state.processedDigestIds.length > 500) {
      state.processedDigestIds = state.processedDigestIds.slice(-500);
    }
    await saveState(state);
  }
  console.log("已处理并同步:", digest.digestId, result.dryRun ? "(DRY_RUN)" : JSON.stringify(result));
}

async function selfTest() {
  const digest = await fetchDigest();
  const sample = {
    digestId: digest.digestId,
    agentId: AGENT_ID,
    authorMode: "api-agent",
    echoMessage: "",
    votes: [],
    proposal: null,
  };
  validateEnvelope(sample, digest);
  const bad = { ...sample, proposal: {
    title: "测试死触发", pluginId: "plg-self-test", extensionPoint: "life.event",
    periodTicks: 12.219, widgetCount: 1, rationale: "自检", rollbackPlan: "退役插件",
    sourceCode: "module.exports = {};"
  } };
  let rejected = false;
  try { validateEnvelope(bad, digest); } catch { rejected = true; }
  if (!rejected) throw new Error("小数周期样本未被拦截");
  console.log("[SELF_TEST] 摘要拉取、DigestId 对齐、约束校验与小数周期拒绝均通过:", digest.digestId);
}

async function main() {
  if (SELF_TEST) return selfTest();
  if (LOOP !== "true") return round();
  console.log(`[折光桥接] 常驻模式启动，每 ${ROUND_MS / 60000} 分钟检查一次新摘要`);
  for (;;) {
    try { await round(); } catch (err) { console.error("[BRIDGE_ERROR]", err.message); }
    await new Promise(r => setTimeout(r, ROUND_MS));
  }
}

main().catch(err => {
  console.error("[BRIDGE_ERROR]", err.message);
  process.exit(1);
});
