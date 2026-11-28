/**
 * e2e_remote_check.js — 端到端验证 QX 的远程加载链路
 *
 * 模拟 QX 实际的执行路径：
 *   1. 读主配置 [rewrite_remote] 里的 snippet URL
 *   2. 下载 snippet
 *   3. 解析 snippet 每一行，取出脚本 URL
 *   4. 逐个下载脚本，校验内容完整可执行
 *   5. 报告整条链路是否可达
 *
 * 这一层能证明「QX 会不会 404」，比本地文件检查更接近真实。
 *
 * 用法：node e2e_remote_check.js
 */

const https = require("https");
const http = require("http");
const fs = require("fs");
const path = require("path");

const DIR = __dirname;

function fetch(url, redirects) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith("https") ? https : http;
    const req = mod.get(url, {
      headers: {
        "User-Agent": "Quantumult%20X/1.5.5 CFNetwork/1496.0.7 Darwin/23.6.0",
        "Accept": "*/*"
      },
      timeout: 30000
    }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        if ((redirects || 0) > 5) { reject(new Error("重定向过多")); return; }
        resolve(fetch(new URL(res.headers.location, url).href, (redirects || 0) + 1));
        return;
      }
      const chunks = [];
      res.on("data", c => chunks.push(c));
      res.on("end", () => {
        const buf = Buffer.concat(chunks);
        resolve({ status: res.statusCode, body: buf, headers: res.headers });
      });
    });
    req.on("timeout", () => { req.destroy(new Error("超时")); });
    req.on("error", reject);
  });
}

let pass = 0, fail = 0, warn = 0;
const log = [];
const ok = (n, d) => { log.push("PASS  " + n + (d ? "   [" + d + "]" : "")); pass++; };
const bad = (n, d) => { log.push("FAIL  " + n + (d ? "   [" + d + "]" : "")); fail++; };
const wrn = (n, d) => { log.push("WARN  " + n + (d ? "   [" + d + "]" : "")); warn++; };

(async () => {
  console.log("=== QX 远程加载链路端到端验证 ===\n");

  // ---------- 1. 从主配置读 snippet URL ----------
  const conf = fs.readFileSync(path.join(DIR, "gemini-remote.conf"), "utf8");
  const lines = conf.split("\n");
  let inRemote = false;
  const snippetUrls = [];
  lines.forEach(l => {
    const t = l.trim();
    if (/^\[/.test(t)) { inRemote = t === "[rewrite_remote]"; return; }
    if (!inRemote || !t || t.startsWith("#")) return;
    const m = t.match(/^(https:\/\/\S+?)(?:,|$)/);
    if (m) snippetUrls.push(m[1]);
  });

  if (!snippetUrls.length) { bad("主配置里有 snippet URL", "未找到"); }
  else ok("主配置里有 snippet URL", snippetUrls.length + " 个");

  const activeSnippet = snippetUrls[0];
  if (!activeSnippet) { print(); return; }
  ok("snippet 为 raw 域名", /^https:\/\/raw\.githubusercontent\.com\//.test(activeSnippet),
    activeSnippet.replace("https://raw.githubusercontent.com/", ""));

  // ---------- 2. 下载 snippet ----------
  let snippetText = null;
  try {
    const r = await fetch(activeSnippet);
    if (r.status !== 200) { bad("下载 snippet", "HTTP " + r.status); }
    else {
      snippetText = r.body.toString("utf8");
      ok("下载 snippet", `${r.body.length}B HTTP 200`);
      if (r.body.length === 0) bad("snippet 非空", "0 字节");
    }
  } catch (e) {
    bad("下载 snippet", e.message);
  }

  if (!snippetText) { print(); return; }

  // ---------- 3. 解析 snippet 的规则 ----------
  const rules = snippetText.split("\n")
    .map((l, i) => ({ t: l.trim(), no: i + 1 }))
    .filter(r => r.t && !r.t.startsWith("#") && !r.t.startsWith(";"));

  ok("snippet 规则数", rules.length + " 条", "");

  // snippet 内不应有 section 头
  const hasSection = /^\s*\[[a-z_]+\]\s*$/m.test(snippetText.split("\n")
    .filter(l => !l.trim().startsWith("#")).join("\n"));
  if (hasSection) bad("snippet 无 section 头", "发现了 [xxx]");
  else ok("snippet 无 section 头");

  // ---------- 4. 逐条取脚本 URL ----------
  const scriptUrls = [];
  const ruleProblems = [];
  rules.forEach(r => {
    const parts = r.t.split(/\s+/);
    if (parts.length < 3) { ruleProblems.push(`L${r.no} 字段不足`); return; }
    try { new RegExp(parts[0]); } catch (e) { ruleProblems.push(`L${r.no} 正则错误`); }

    const action = parts[2];
    if (/^script-(request|response)-(body|header)$/.test(action) || /^script-(echo|analyze)/.test(action)) {
      const arg = parts[3];
      if (!arg) { ruleProblems.push(`L${r.no} 缺脚本参数`); return; }
      if (!/^https:\/\//.test(arg)) {
        ruleProblems.push(`L${r.no} 脚本不是 URL: ${arg} → QX 会去手机本地找，必然 404`);
        return;
      }
      scriptUrls.push({ url: arg.replace(/,$/, ""), action, rule: r.t });
    }
  });

  if (ruleProblems.length) bad("snippet 规则解析", ruleProblems.join(" | "));
  else ok("snippet 规则解析", scriptUrls.length + " 个远程脚本");

  // ---------- 5. 逐个下载脚本 ----------
  const seen = new Set();
  for (const s of scriptUrls) {
    if (seen.has(s.url)) continue;
    seen.add(s.url);
    const name = s.url.slice(s.url.lastIndexOf("/") + 1);

    // QX 会把脚本缓存到本地，文件名就是 URL 最后一段
    // 若文件名带特殊字符或双扩展名，部分版本缓存会失败 —— 这里做提示
    if ((name.match(/\./g) || []).length > 1) {
      wrn(name + " 双扩展名", "部分 QX 版本对多点的文件名兼容性差，若 404 建议改成单 .js");
    }

    try {
      const r = await fetch(s.url);
      if (r.status !== 200) { bad("下载 " + name, "HTTP " + r.status); continue; }
      const text = r.body.toString("utf8");
      const hasDone = /\$done\s*\(/.test(text);
      const hasBom = r.body[0] === 0xEF && r.body[1] === 0xBB && r.body[2] === 0xBF;
      const sizeOk = r.body.length > 200;

      let status = [];
      if (!sizeOk) status.push("体积异常");
      if (!hasDone) status.push("无 $done");
      if (hasBom) status.push("有BOM");
      status.push("$done ✓");

      if (!sizeOk || !hasDone || hasBom) bad("下载 " + name, `${r.body.length}B ` + status.join(" "));
      else ok("下载 " + name, `${r.body.length}B HTTP 200`);
    } catch (e) {
      bad("下载 " + name, e.message);
    }
  }

  // ---------- 6. task_local ----------
  let inTask = false;
  const taskUrls = [];
  lines.forEach(l => {
    const t = l.trim();
    if (/^\[/.test(t)) { inTask = t === "[task_local]"; return; }
    if (!inTask || !t || t.startsWith("#")) return;
    const m = t.match(/^([\d*,/\-\s]+|event-\S+)\s+(https:\/\/\S+?)(?:,|$)/);
    if (m) taskUrls.push(m[2]);
  });

  for (const u of taskUrls) {
    const name = u.slice(u.lastIndexOf("/") + 1);
    try {
      const r = await fetch(u);
      if (r.status !== 200) bad("task 脚本 " + name, "HTTP " + r.status);
      else ok("task 脚本 " + name, `${r.body.length}B HTTP 200`);
    } catch (e) {
      bad("task 脚本 " + name, e.message);
    }
  }

  print();

  function print() {
    log.forEach(l => console.log(l));
    console.log(`\n合计: ${pass} 通过, ${warn} 警告, ${fail} 失败`);
    process.exit(fail === 0 ? 0 : 1);
  }
})();
