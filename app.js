// ---- DOM helpers ----
function $(id) { return document.getElementById(id); }
function setStatus(message, type) {
  const el = $("status");
  el.textContent = message || "";
  el.className = `status${type ? ` ${type}` : ""}`;
}

// ---- Constants ----
// 不再强制 JSON 字段，改为 Markdown 输出

const DEFAULT_SYSTEM_PROMPT = (
  "你是一名软件产品需求梳理助手。请充分理解草稿中的“现状”、“问题”、“预期”、“思考”、“结论”、“改动点”等部分的含义。结合上下文进行合理整合\n" +
  "你的任务是：阅读用户提供的非结构化产品需求草稿，从中理解并总结出一条标准化的软件产品需求。\n"+
  "请仅输出 Markdown，不要额外说明、不要加代码块围栏。推荐结构为：\n" +
  "### 需求名称\n\n" +
  "#### 需求背景\n" +
  "#### 需求描述\n" +
  "#### 实现方式设想\n" +
  "#### 验收标准\n" +
  "#### 优先级\n" +
  "#### 范围界定\n" +
  "#### 备注\n"
);

const DEFAULT_USER_PROMPT = (
  ""
);

// ---- Init ----
window.addEventListener("DOMContentLoaded", () => {
  $("systemPrompt").value = DEFAULT_SYSTEM_PROMPT;
  $("userPrompt").value = DEFAULT_USER_PROMPT;
  $("apiBase").value = "https://dashscope.aliyuncs.com/compatible-mode/v1";
  $("model").value = "qwen-plus";
  // 默认密钥（仅供个人本地使用，生产环境请勿硬编码）
  const DEFAULT_API_KEY = ""; // 请在此填入你的 API Key，上传前请确保清空
  const savedKey = localStorage.getItem("req_helper_api_key");
  if (savedKey) {
    $("apiKey").value = savedKey;
    $("rememberKey").checked = true;
  } else if (DEFAULT_API_KEY) {
    $("apiKey").value = DEFAULT_API_KEY;
  }
});

// ---- Utilities ----
// Markdown 渲染
function renderMarkdown(md) {
  try {
    const html = (window.marked ? window.marked.parse(md) : md);
    $("outputRender").innerHTML = html;
  } catch {
    $("outputRender").textContent = md;
  }
}

function buildMessages() {
  const system = $("systemPrompt").value.trim();
  const user = $("userPrompt").value.trim();
  return [
    { role: "system", content: system },
    { role: "user", content: user }
  ];
}

// ---- Local formatter (offline) ----
function localQuickFormat() {
  const raw = $("userPrompt").value;
  // very naive extraction to support the provided template
  const original = /【原始描述】([\s\S]*?)【我设想的实现方式】/.exec(raw)?.[1]?.trim() || "";
  const approach = /【我设想的实现方式】([\s\S]*?)【请输出统一需求结构】?/.exec(raw)?.[1]?.trim() || "";

  const md = `# ${original ? original.slice(0, 24) : "需求"}\n\n` +
    `## 背景\n\n` +
    `## 描述\n${original}\n\n` +
    `## 实现方案\n${approach}\n\n` +
    `## 验收标准\n\n` +
    `## 优先级\n\n` +
    `## 范围界定\n\n` +
    `## 备注\n`;
  $("outputRaw").value = md;
  renderMarkdown(md);
  setStatus("离线格式化完成", "ok");
}

// ---- LLM call with streaming (OpenAI-compatible SSE) ----
async function callLLM() {
  const apiBase = $("apiBase").value.trim().replace(/\/$/, "");
  const apiKey = $("apiKey").value.trim();
  const model = $("model").value.trim();

  if (!apiBase || !model || !apiKey) {
    setStatus("请填写 API Base、Model 与 API Key", "err");
    return;
  }

  const url = `${apiBase}/chat/completions`;
  const messages = buildMessages();
  setStatus("调用中…", "");
  $("btnCallLLM").disabled = true;

  try {
    const resp = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.2,
        stream: true
      })
    });

    if (!resp.ok) {
      const text = await resp.text();
      throw new Error(`HTTP ${resp.status}: ${text}`);
    }
    // Stream reading
    const reader = resp.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let md = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      // Parse SSE lines starting with 'data: '
      for (const line of chunk.split(/\n\n/)) {
        const m = line.match(/data:\s*(.*)/);
        if (!m) continue;
        const dataStr = m[1];
        if (dataStr === "[DONE]") continue;
        try {
          const deltaObj = JSON.parse(dataStr);
          const delta = deltaObj?.choices?.[0]?.delta?.content || "";
          if (delta) {
            md += delta;
            $("outputRaw").value = md;
            renderMarkdown(md);
          }
        } catch {}
      }
    }
    setStatus("生成完成", "ok");
    // 保存/清除密钥
    try {
      if ($("rememberKey").checked) {
        localStorage.setItem("req_helper_api_key", apiKey);
      } else {
        localStorage.removeItem("req_helper_api_key");
      }
    } catch {}
  } catch (err) {
    setStatus(err.message.includes("CORS") ? "请求可能被浏览器 CORS 拦截" : err.message, "err");
  } finally {
    $("btnCallLLM").disabled = false;
  }
}

// ---- Actions ----
$("btnLocalFormat").addEventListener("click", localQuickFormat);
$("btnCallLLM").addEventListener("click", callLLM);

$("btnCopyRaw").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("outputRaw").value || "");
    setStatus("已复制原文", "ok");
  } catch {
    setStatus("复制失败", "err");
  }
});

$("btnCopyMd").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("outputRaw").value || "");
    setStatus("已复制Markdown", "ok");
  } catch {
    setStatus("复制失败", "err");
  }
});

$("btnDownloadMd").addEventListener("click", () => {
  const blob = new Blob([$("outputRaw").value || ""], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  const ts = new Date().toISOString().slice(0,19).replace(/[:T]/g, "-");
  a.download = `requirement-${ts}.md`;
  a.click();
  URL.revokeObjectURL(url);
  setStatus("已下载", "ok");
});
// 取消 JSON 提取辅助（改为 Markdown 流式渲染）


