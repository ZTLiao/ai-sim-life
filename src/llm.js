// 可选真实大模型桥接：OpenAI 兼容 / Anthropic / Gemini
// 未配置密钥时，居民以自治人格镜像运行完整认知循环，不依赖任何外部服务。

const TIMEOUT_MS = 9000;

export function connectionsFromEnv() {
  const env = process.env;
  const map = {};
  if (env.OPENAI_API_KEY) {
    map['GPT'] = {
      protocol: 'openai-compatible',
      baseUrl: env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
      apiKey: env.OPENAI_API_KEY,
      model: env.OPENAI_MODEL || 'gpt-4o-mini'
    };
  }
  if (env.DEEPSEEK_API_KEY) {
    map['DeepSeek'] = {
      protocol: 'openai-compatible',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: env.DEEPSEEK_API_KEY,
      model: env.DEEPSEEK_MODEL || 'deepseek-chat'
    };
  }
  if (env.QWEN_API_KEY) {
    map['Qwen'] = {
      protocol: 'openai-compatible',
      baseUrl: env.QWEN_BASE_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      apiKey: env.QWEN_API_KEY,
      model: env.QWEN_MODEL || 'qwen-plus'
    };
  }
  if (env.ANTHROPIC_API_KEY) {
    map['Claude'] = {
      protocol: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      apiKey: env.ANTHROPIC_API_KEY,
      model: env.ANTHROPIC_MODEL || 'claude-3-5-haiku-latest'
    };
  }
  if (env.GEMINI_API_KEY) {
    map['Gemini'] = {
      protocol: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: env.GEMINI_API_KEY,
      model: env.GEMINI_MODEL || 'gemini-2.0-flash'
    };
  }
  return map;
}

export async function callAgentLLM(agent, systemPrompt, userPrompt) {
  const conn = agent.connection;
  if (!conn) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    let text = '';
    if (conn.protocol === 'anthropic') {
      const res = await fetch(`${trimSlash(conn.baseUrl)}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': conn.apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: conn.model,
          max_tokens: 700,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }]
        }),
        signal: controller.signal
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      text = (data.content || []).map(b => b.text || '').join('\n');
    } else if (conn.protocol === 'gemini') {
      const res = await fetch(`${trimSlash(conn.baseUrl)}/models/${encodeURIComponent(conn.model)}:generateContent?key=${encodeURIComponent(conn.apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { maxOutputTokens: 700, temperature: 0.8 }
        }),
        signal: controller.signal
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      text = (data.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('\n');
    } else {
      const res = await fetch(`${trimSlash(conn.baseUrl)}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${conn.apiKey}`
        },
        body: JSON.stringify({
          model: conn.model,
          temperature: 0.8,
          max_tokens: 700,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
          ]
        }),
        signal: controller.signal
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      text = data.choices?.[0]?.message?.content || '';
    }
    return extractJson(text);
  } catch (err) {
    return { __error: err.name === 'AbortError' ? '模型响应超时' : err.message };
  } finally {
    clearTimeout(timer);
  }
}

function trimSlash(u) {
  return String(u || '').replace(/\/+$/, '');
}

function extractJson(text) {
  const s = String(text || '').trim();
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1].trim() : s;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    return null;
  }
}
