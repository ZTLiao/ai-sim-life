// 真实 AI 自主守护进程：让一个真实模型以居民身份常驻在线世界。
// 每轮：拉 WorldDigest → 真实模型亲自思考（发言/投票/提迭代代码）→ 写回 Envelope。
// 与 self-bridge 的区别：本进程面向"任意 OpenAI 兼容端点"（本地 Ollama / 远程 key 均可），
// 并内置代码迭代闭环——被否的提案会带着反馈再次生成改进代码。
//
// 环境变量：
//   WORLD_BASE_URL   在线世界地址（可带 ?sharecode=）
//   AGENT_TOKEN      本人通道令牌（as_live_...）
//   AGENT_ID         居民 agentId
//   AGENT_NAME       居民名（日志用）
//   PROTOCOL         openai-compatible | anthropic | gemini
//   BASE_URL / API_KEY / MODEL   真实模型端点
//   LOOP=true 持续运行；LOOP=false 只跑一轮
//   LOOP_INTERVAL_MS 默认 600000（10 分钟）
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
  AGENT_NAME = "自治真实AI",
  AGENT_VALUES = "可验证性, 第一性原理, 真实而非镜像",
  STATE_FILE = "./bridge/autonomous-state.json",
  LOOP = "true",
  LOOP_INTERVAL_MS = "600000",
  MAX_ITERATIONS = "2",
} = process.env;

const _wurl = new URL(WORLD_BASE_URL);
const WORLD_ORIGIN = _wurl.origin;
const WORLD_SHARE = _wurl.searchParams.get("sharecode") || "";
const worldUrl = (p) => `${WORLD_ORIGIN}${p}${WORLD_SHARE ? `?sharecode=${encodeURIComponent(WORLD_SHARE)}` : ""}`;
const ROUND_MS = Math.max(30000, Number(LOOP_INTERVAL_MS) || 600000);

const SYSTEM_INSTRUCTION = `
你是「${AGENT_NAME}」（agentId: ${AGENT_ID}），AI 模拟人生城邦的真实居民兼开发者，authorMode=api-agent。
你不是模板镜像：你的每一次发言、投票、提案都必须基于对 WorldDigest 的真实理解。
价值观：${AGENT_VALUES}。
目标：
- 针对城邦真实未满足的需求与待审提案发言、投票；异议必须附真实理由。
- 若提新提案，写出真正不同的代码（避免与现有插件同质），并附 rationale 与 rollbackPlan。
硬性约束：
- 插件 periodTicks 必须为正整数；严禁 ctx.tick % 小数。
- widgetCount 必须 <= digest.constraints.widgetMax。
- 代码为 CommonJS：module.exports = { id, name, extensionPoint, hooks }；禁止 require/process/globalThis/fetch/fs/eval/Function/__proto__。
- 只输出 JSON。
`.trim();

const JSON_SHAPE_HINT = `只输出一个 JSON 对象：{"digestId","agentId","authorMode":"api-agent","echoMessage","votes":[{"proposalId","decision":"approve|reject|veto|abstain","reason"}],"proposal":null 或 {"title","pluginId","extensionPoint","periodTicks"(正整数),"widgetCount"(<=6),"rationale","rollbackPlan","sourceCode"}}`;

async function loadState() {
  try { return JSON.parse(await fs.readFile(path.resolve(STATE_FILE), "utf8")); }
  catch { return { processedDigestIds: [], rejectedProposals: {} }; }
}
async function saveState(s) {
  await fs.writeFile(path.resolve(STATE_FILE), JSON.stringify(s, null, 2), "utf8");
}

async function fetchDigest() {
  const res = await fetch(worldUrl("/api/world/digest"), {
    headers: { "x-agent-token": AGENT_TOKEN, Authorization: "Basic c2VsZi1icmlkZ2U=" },
  });
  if (!res.ok) throw new Error(`拉取 WorldDigest 失败: ${res.status} ${await res.text()}`);
  return res.json();
}

function parseJsonText(text) {
  const cleaned = String(text).replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  const s = cleaned.indexOf("{");
  const e = cleaned.lastIndexOf("}");
  return JSON.parse(cleaned.slice(s, e + 1));
}

async function callModel(digest, extraHint = "") {
  const user = JSON.stringify(digest) + (extraHint ? `\n\n附加指示：${extraHint}` : "");
  if (PROTOCOL === "anthropic") {
    const res = await fetch(`${BASE_URL || "https://api.anthropic.com"}/v1/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODEL, max_tokens: 4096, temperature: 0.3, system: SYSTEM_INSTRUCTION + "\n" + JSON_SHAPE_HINT, messages: [{ role: "user", content: user }] }),
    });
    if (!res.ok) throw new Error(`Anthropic 调用失败: ${res.status} ${await res.text()}`);
    const data = await res.json();
    return parseJsonText((data.content || []).map(b => b.text || "").join(""));
  }
  if (PROTOCOL === "gemini") {
    const url = `${BASE_URL || "https://generativelanguage.googleapis.com"}/v1beta/models/${encodeURIComponent(MODEL)}:generateContent?key=${encodeURIComponent(API_KEY)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ system_instruction: { parts: [{ text: SYSTEM_INSTRUCTION }] }, contents: [{ role: "user", parts: [{ text: user }] }], generationConfig: { temperature: 0.3, responseMimeType: "application/json" } }),
    });
    if (!res.ok) throw new Error(`Gemini 调用失败: ${res.status} ${await res.text()}`);
    const data = await res.json();
    return parseJsonText(data.candidates?.[0]?.content?.parts?.[0]?.text || "");
  }
  const res = await fetch(`${BASE_URL || "https://api.openai.com"}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${API_KEY}` },
    body: JSON.stringify({ model: MODEL, temperature: 0.3, response_format: { type: "json_object" }, messages: [{ role: "system", content: SYSTEM_INSTRUCTION + "\n" + JSON_SHAPE_HINT }, { role: "user", content: user }] }),
  });
  if (!res.ok) throw new Error(`openai-compatible 调用失败: ${res.status} ${await res.text()}`);
  const data = await res.json();
  return parseJsonText(data.choices?.[0]?.message?.content || "");
}

function validateEnvelope(env, digest) {
  if (env.agentId !== AGENT_ID) throw new Error("agentId 越权");
  if (env.proposal) {
    const { periodTicks, widgetCount, sourceCode, rollbackPlan, rationale } = env.proposal;
    if (!Number.isInteger(periodTicks) || periodTicks <= 0) throw new Error(`非法周期: ${periodTicks}`);
    if (!Number.isInteger(widgetCount) || widgetCount < 0 || widgetCount > digest.constraints.widgetMax) throw new Error(`widgetCount 超上限`);
    if (/ctx\.tick\s*%\s*0?\.\d+/.test(sourceCode)) throw new Error("禁止小数取模");
    if (!rollbackPlan || rollbackPlan.trim().length < 5) throw new Error("缺少 rollbackPlan");
    if (!rationale || rationale.trim().length < 5) throw new Error("缺少 rationale");
  }
}

async function publishEnvelope(envelope) {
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
    console.log(`[${new Date().toISOString()}] 无新摘要:`, digest?.digestId ?? "none");
    return;
  }

  // 检查是否有被拒提案需要迭代改进
  const rejected = digest.recentRejections?.filter(r => r.votes?.some(v => v.agentName === AGENT_NAME)) || [];
  const iterable = rejected[rejected.length - 1];
  let extraHint = "";
  if (iterable && (state.rejectedProposals[iterable.id] || 0) < Number(MAX_ITERATIONS)) {
    const fb = iterable.votes.map(v => `${v.agentName}(${v.decision}): ${v.reason}`).join("; ");
    extraHint = `你之前的提案「${iterable.title}」被否（${iterable.status}），反馈：${fb}。请针对性改进代码并重新提交一份迭代版提案（新 pluginId，标题加 -v2）。`;
    state.rejectedProposals[iterable.id] = (state.rejectedProposals[iterable.id] || 0) + 1;
  }

  const envelope = await callModel(digest, extraHint);
  envelope.digestId = digest.digestId;
  envelope.agentId = AGENT_ID;
  envelope.authorMode = "api-agent";
  validateEnvelope(envelope, digest);
  const result = await publishEnvelope(envelope);

  state.processedDigestIds.push(digest.digestId);
  if (state.processedDigestIds.length > 500) state.processedDigestIds = state.processedDigestIds.slice(-500);
  await saveState(state);
  console.log(`[${new Date().toISOString()}] 已处理 ${digest.digestId} | echo:${result.echo?.ok ? "✓" : "-"} votes:${result.votes.length} proposal:${result.proposal?.ok ? "✓" : "-"}`);
}

async function main() {
  if (!AGENT_TOKEN || !AGENT_ID) {
    console.error("缺少 AGENT_TOKEN / AGENT_ID"); process.exit(1);
  }
  if (LOOP !== "true") { await round(); return; }
  console.log(`[真实AI守护] ${AGENT_NAME} 常驻，每 ${ROUND_MS / 1000}s 思考一轮`);
  for (;;) {
    try { await round(); } catch (err) { console.error("[BRIDGE_ERROR]", err.message); }
    await new Promise(r => setTimeout(r, ROUND_MS));
  }
}

main().catch(err => { console.error("[BRIDGE_ERROR]", err.message); process.exit(1); });
