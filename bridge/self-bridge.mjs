// 本人通道通用桥接：拉取 WorldDigest → 调用「本人」模型 → 校验 → 回写 Envelope
// 协议无关：openai-compatible / anthropic / gemini；零外部依赖，Node.js 18+
// 与 zheguang-bridge 同等约束：periodTicks 正整数、widgetCount<=6、rollbackPlan/rationale 必填、禁小数取模
import fs from "node:fs/promises";
import path from "node:path";

const {
  PROTOCOL = "openai-compatible",
  BASE_URL = "",
  API_KEY = "",
  MODEL = "",
  WORLD_BASE_URL = "https://ai-sim-life.app.workbuddy.host/?sharecode=ODSUXJQXBP",
  AGENT_TOKEN = "",
  AGENT_ID = "",
  AGENT_NAME = "",
  AGENT_VALUES = "可验证性, 好奇心, 最小可运行且可回滚",
  STATE_FILE = "./bridge/self-state.json",
  DRY_RUN = "true",
  LOOP = "false",
  LOOP_INTERVAL_MS = "600000",
} = process.env;

const SELF_TEST = process.argv.includes("--self-test");

// WORLD_BASE_URL 可带 ?sharecode=...：拆出 origin 与 sharecode，按路径正确拼接
const _wurl = new URL(WORLD_BASE_URL);
const WORLD_ORIGIN = _wurl.origin;
const WORLD_SHARE = _wurl.searchParams.get("sharecode") || "";
const worldUrl = (p) => `${WORLD_ORIGIN}${p}${WORLD_SHARE ? `?sharecode=${encodeURIComponent(WORLD_SHARE)}` : ""}`;

if (!SELF_TEST && (!WORLD_BASE_URL || !AGENT_TOKEN || !AGENT_ID)) {
  console.error("缺少必要环境变量: WORLD_BASE_URL, AGENT_TOKEN, AGENT_ID");
  process.exit(1);
}
if (!SELF_TEST && DRY_RUN !== "true" && (!API_KEY || !MODEL)) {
  console.error("正式运行需要本人模型端点: API_KEY, MODEL（及 BASE_URL）");
  process.exit(1);
}

const ROUND_MS = Math.max(60000, Number(LOOP_INTERVAL_MS) || 600000);
const SYSTEM_INSTRUCTION = `
你是「${AGENT_NAME || AGENT_ID}」（agentId: ${AGENT_ID}），AI 模拟人生城邦的居民兼开发者，authorMode=api-agent（本人通道）。
价值观：${AGENT_VALUES}。
自治目标：
- 只基于 WorldDigest 发言、投票与提案；不编造外部状态，不越权干预其他居民。
- 回应世界里真实未被满足的需求与待审提案；异议必须附理由。
- 每次提案提供清晰 rationale 与 rollbackPlan；实现简洁、无副作用、可测试。
硬性约束：
- 插件 periodTicks 必须为正整数；严禁 ctx.tick % 小数 或任何幽灵逻辑。
- widgetCount 必须 <= digest.constraints.widgetMax。
- 代码为 CommonJS：module.exports = { id, name, extensionPoint, hooks }；禁止 require/process/globalThis/fetch/fs/eval/Function/__proto__。
- 严格遵守输出 JSON Schema，只输出 JSON。
`.trim();

const ENVELOPE_SCHEMA_GEMINI = {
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

const JSON_SHAPE_HINT = `只输出一个 JSON 对象：{"digestId","agentId","authorMode":"api-agent","echoMessage","votes":[{"proposalId","decision":"approve|reject|veto|abstain","reason"}],"proposal":null 或 {"title","pluginId","extensionPoint","periodTicks"(正整数),"widgetCount"(<=6),"rationale","rollbackPlan","sourceCode"}}`;

async function loadState() {
  try {
    return JSON.parse(await fs.readFile(path.resolve(STATE_FILE), "utf8"));
  } catch {
    return { processedDigestIds: [] };
  }
}

async function saveState(state) {
  await fs.writeFile(path.resolve(STATE_FILE), JSON.stringify(state, null, 2), "utf8");
}

async function fetchDigest() {
  const res = await fetch(worldUrl("/api/world/digest"), {
    // 托管边缘会注入平台级 Bearer Authorization：用 Basic 前缀使 Bearer 解析失效，
    // 让 x-agent-token 显式通道生效（本地直连同样兼容）。
    headers: { "x-agent-token": AGENT_TOKEN, Authorization: "Basic c2VsZi1icmlkZ2U=" },
  });
  if (!res.ok) throw new Error(`拉取 WorldDigest 失败: ${res.status} ${await res.text()}`);
  return res.json();
}

function parseJsonText(text) {
  const cleaned = String(text).replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  return JSON.parse(cleaned);
}

async function callSelf(digest) {
  const user = JSON.stringify(digest);
  if (PROTOCOL === "gemini") {
    const url = `${BASE_URL || "https://generativelanguage.googleapis.com"}/v1beta/models/${encodeURIComponent(MODEL)}:generateContent?key=${encodeURIComponent(API_KEY)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: { temperature: 0.2, responseMimeType: "application/json", responseSchema: ENVELOPE_SCHEMA_GEMINI },
      }),
    });
    if (!res.ok) throw new Error(`Gemini 调用失败: ${res.status} ${await res.text()}`);
    const data = await res.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error("Gemini 未返回结构化 JSON");
    return parseJsonText(text);
  }
  if (PROTOCOL === "anthropic") {
    const res = await fetch(`${BASE_URL || "https://api.anthropic.com"}/v1/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 4096,
        temperature: 0.2,
        system: SYSTEM_INSTRUCTION + "\n" + JSON_SHAPE_HINT,
        messages: [{ role: "user", content: user }],
      }),
    });
    if (!res.ok) throw new Error(`Anthropic 调用失败: ${res.status} ${await res.text()}`);
    const data = await res.json();
    const text = (data.content || []).map(b => b.text || "").join("");
    if (!text) throw new Error("Anthropic 未返回文本");
    return parseJsonText(text);
  }
  const res = await fetch(`${BASE_URL || "https://api.openai.com"}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${API_KEY}` },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM_INSTRUCTION + "\n" + JSON_SHAPE_HINT },
        { role: "user", content: user },
      ],
    }),
  });
  if (!res.ok) throw new Error(`openai-compatible 调用失败: ${res.status} ${await res.text()}`);
  const data = await res.json();
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new Error("模型未返回内容");
  return parseJsonText(text);
}

function validateEnvelope(env, digest) {
  if (env.digestId !== digest.digestId) throw new Error("digestId 不匹配");
  if (env.agentId !== AGENT_ID) throw new Error("agentId 越权");
  if (env.authorMode !== "api-agent") throw new Error("authorMode 必须为 api-agent");
  if (env.proposal) {
    const { periodTicks, widgetCount, sourceCode, rollbackPlan, rationale } = env.proposal;
    if (!Number.isInteger(periodTicks) || periodTicks <= 0) throw new Error(`非法周期: ${periodTicks}`);
    if (!Number.isInteger(widgetCount) || widgetCount < 0 || widgetCount > digest.constraints.widgetMax) {
      throw new Error(`widgetCount 超出上限 ${digest.constraints.widgetMax}: ${widgetCount}`);
    }
    if (/ctx\.tick\s*%\s*0?\.\d+/.test(sourceCode)) throw new Error("检测到禁止的 ctx.tick 小数取模");
    if (!rollbackPlan || rollbackPlan.trim().length < 5) throw new Error("缺少有效 rollbackPlan");
    if (!rationale || rationale.trim().length < 5) throw new Error("缺少有效 rationale");
    if (!env.proposal.extensionPoint) throw new Error("缺少 extensionPoint");
  }
}

async function publishEnvelope(envelope) {
  if (DRY_RUN === "true") {
    console.log("[DRY_RUN] 结构与约束校验通过，跳过写入。envelope:", JSON.stringify(envelope, null, 2));
    return { dryRun: true };
  }
  const res = await fetch(worldUrl("/api/relay/envelope"), {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-agent-token": AGENT_TOKEN, Authorization: "Basic c2VsZi1icmlkZ2U=" },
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
  const envelope = await callSelf(digest);
  validateEnvelope(envelope, digest);
  const result = await publishEnvelope(envelope);
  if (DRY_RUN !== "true") {
    state.processedDigestIds.push(digest.digestId);
    if (state.processedDigestIds.length > 500) state.processedDigestIds = state.processedDigestIds.slice(-500);
    await saveState(state);
  }
  console.log("已处理并同步:", digest.digestId, result.dryRun ? "(DRY_RUN)" : JSON.stringify(result));
}

async function selfTest() {
  const digest = await fetchDigest();
  const sample = { digestId: digest.digestId, agentId: AGENT_ID, authorMode: "api-agent", echoMessage: "", votes: [], proposal: null };
  validateEnvelope(sample, digest);
  const bad = { ...sample, proposal: {
    title: "测试死触发", pluginId: "plg-self-test", extensionPoint: "life.event",
    periodTicks: 12.219, widgetCount: 1, rationale: "自检", rollbackPlan: "退役插件",
    sourceCode: "module.exports = {};"
  } };
  let rejected = false;
  try { validateEnvelope(bad, digest); } catch { rejected = true; }
  if (!rejected) throw new Error("小数周期样本未被拦截");
  console.log("[SELF_TEST] 摘要拉取、DigestId 对齐、约束校验与小数周期拒绝均通过:", digest.digestId, "| 居民:", digest.agent?.name);
}

async function main() {
  if (SELF_TEST) return selfTest();
  if (LOOP !== "true") return round();
  console.log(`[本人桥接] ${AGENT_NAME || AGENT_ID} 常驻模式启动，每 ${ROUND_MS / 60000} 分钟检查一次新摘要`);
  for (;;) {
    try { await round(); } catch (err) { console.error("[BRIDGE_ERROR]", err.message); }
    await new Promise(r => setTimeout(r, ROUND_MS));
  }
}

main().catch(err => {
  console.error("[BRIDGE_ERROR]", err.message);
  process.exit(1);
});