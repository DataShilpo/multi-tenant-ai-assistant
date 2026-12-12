/*!
 * Embeddable chat widget. One script tag, no dependencies:
 *   <script src="https://YOUR-HOST/api/widget.js" data-key="pk_..." defer></script>
 * Optional attributes: data-title, data-color (#rrggbb), data-position ("left" | "right"), data-welcome, data-lang ("bn" | "en")
 * Everything lives in a Shadow DOM, so the host page's CSS cannot break it and it cannot break the page.
 */
(function () {
  "use strict";
  var script = document.currentScript;
  if (!script || window.__mtaiWidget) return;
  window.__mtaiWidget = true;

  var key = script.getAttribute("data-key");
  if (!key) return console.error("[assistant widget] data-key is missing");
  var base = new URL(script.src, location.href).href.replace(/\/widget\.js(\?.*)?$/, "");
  var color = /^#[0-9a-fA-F]{6}$/.test(script.getAttribute("data-color") || "") ? script.getAttribute("data-color") : "#2563eb";
  var left = script.getAttribute("data-position") === "left";
  var bn = script.getAttribute("data-lang") === "bn";
  var T = bn
    ? { open: "চ্যাট খুলুন", close: "বন্ধ করুন", placeholder: "আপনার প্রশ্ন লিখুন...", send: "পাঠান", welcome: "আমি কীভাবে সাহায্য করতে পারি?", sources: "সূত্র", page: "পৃষ্ঠা", error: "দুঃখিত, এখন উত্তর দেওয়া যাচ্ছে না। একটু পরে আবার চেষ্টা করুন।", slow: "আপনি খুব দ্রুত মেসেজ পাঠাচ্ছেন। একটু অপেক্ষা করুন।", notAllowed: "এই ওয়েবসাইটে সহকারীটি চালু করা নেই।", unavailable: "সহকারী এখন সাময়িকভাবে বন্ধ আছে।", thinking: "ভাবছি..." }
    : { open: "Open chat", close: "Close chat", placeholder: "Type your question...", send: "Send", welcome: "Hi! How can I help you?", sources: "Sources", page: "page", error: "Sorry, I can't answer right now. Please try again in a moment.", slow: "You are sending messages too fast. Please wait a moment.", notAllowed: "This website is not allowed to use this assistant.", unavailable: "The assistant is temporarily unavailable.", thinking: "Thinking..." };
  var title = script.getAttribute("data-title") || "";
  var welcome = script.getAttribute("data-welcome") || T.welcome;

  var host = document.createElement("div");
  host.style.cssText = "all:initial;position:fixed;z-index:2147483000;bottom:0;" + (left ? "left:0" : "right:0");
  var root = host.attachShadow({ mode: "open" });
  root.innerHTML =
    "<style>" +
    ":host{all:initial}*{box-sizing:border-box;font-family:system-ui,-apple-system,'Segoe UI',Roboto,'Noto Sans Bengali',sans-serif}" +
    ".fab{position:fixed;bottom:20px;" + (left ? "left" : "right") + ":20px;width:56px;height:56px;border-radius:50%;border:0;background:" + color + ";color:#fff;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.25);display:flex;align-items:center;justify-content:center}" +
    ".fab:focus-visible,button:focus-visible,textarea:focus-visible{outline:3px solid #f59e0b;outline-offset:2px}" +
    ".panel{position:fixed;bottom:88px;" + (left ? "left" : "right") + ":20px;width:min(380px,calc(100vw - 24px));height:min(560px,calc(100vh - 110px));background:#fff;color:#111827;border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.28);display:none;flex-direction:column;overflow:hidden;border:1px solid #e5e7eb}" +
    ".panel.open{display:flex}" +
    ".head{background:" + color + ";color:#fff;padding:14px 16px;display:flex;align-items:center;justify-content:space-between;font-weight:600}" +
    ".head button{background:transparent;border:0;color:#fff;font-size:22px;line-height:1;cursor:pointer;padding:2px 6px}" +
    ".log{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:10px;background:#f9fafb}" +
    ".msg{max-width:88%;padding:9px 12px;border-radius:14px;font-size:14.5px;line-height:1.45;white-space:pre-wrap;word-wrap:break-word}" +
    ".user{align-self:flex-end;background:" + color + ";color:#fff;border-bottom-right-radius:4px}" +
    ".bot{align-self:flex-start;background:#fff;border:1px solid #e5e7eb;border-bottom-left-radius:4px}" +
    ".bot.err{background:#fef2f2;border-color:#fecaca;color:#7f1d1d}" +
    ".src{align-self:flex-start;font-size:12px;color:#4b5563;margin-top:-4px;max-width:88%}" +
    ".src b{font-weight:600}" +
    "form{display:flex;gap:8px;padding:10px;border-top:1px solid #e5e7eb;background:#fff}" +
    "textarea{flex:1;resize:none;border:1px solid #d1d5db;border-radius:10px;padding:9px 10px;font-size:14.5px;max-height:90px;color:#111827;background:#fff}" +
    "form button{border:0;border-radius:10px;background:" + color + ";color:#fff;padding:0 14px;font-weight:600;cursor:pointer}" +
    "form button:disabled{opacity:.5;cursor:default}" +
    "@media (prefers-color-scheme:dark){.panel{background:#111827;color:#f3f4f6;border-color:#374151}.log{background:#0b1220}.bot{background:#1f2937;border-color:#374151;color:#f3f4f6}.src{color:#9ca3af}form{background:#111827;border-color:#374151}textarea{background:#1f2937;color:#f3f4f6;border-color:#4b5563}}" +
    "@media (prefers-reduced-motion:no-preference){.panel.open{animation:pop .15s ease-out}@keyframes pop{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}}" +
    "</style>" +
    '<button class="fab" type="button" aria-label="' + T.open + '" aria-expanded="false"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg></button>' +
    '<section class="panel" role="dialog" aria-label="Chat"><div class="head"><span class="title"></span><button type="button" class="x" aria-label="' + T.close + '">×</button></div>' +
    '<div class="log" role="log" aria-live="polite"></div>' +
    '<form><textarea rows="1" maxlength="2000" aria-label="' + T.placeholder + '" placeholder="' + T.placeholder + '"></textarea><button type="submit">' + T.send + "</button></form></section>";
  document.body.appendChild(host);

  var $ = function (s) { return root.querySelector(s); };
  var fab = $(".fab"), panel = $(".panel"), log = $(".log"), form = $("form"), input = $("textarea"), send = $("form button"), titleEl = $(".title");
  titleEl.textContent = title || "Assistant";
  var history = [], busy = false, hasWelcome = false;

  function add(cls, text) {
    var el = document.createElement("div");
    el.className = "msg " + cls;
    el.textContent = text;
    log.appendChild(el);
    log.scrollTop = log.scrollHeight;
    return el;
  }
  function addSources(sources, cited) {
    var shown = sources.filter(function (s) { return !cited.length || cited.indexOf(s.n) !== -1; });
    if (!shown.length) return;
    var el = document.createElement("div");
    el.className = "src";
    var b = document.createElement("b");
    b.textContent = T.sources + ": ";
    el.appendChild(b);
    el.appendChild(document.createTextNode(shown.map(function (s) { return "[" + s.n + "] " + s.filename + (s.page ? ", " + T.page + " " + s.page : ""); }).join("  ·  ")));
    log.appendChild(el);
    log.scrollTop = log.scrollHeight;
  }
  function toggle(open) {
    panel.classList.toggle("open", open);
    fab.setAttribute("aria-expanded", String(open));
    if (open) {
      if (!hasWelcome) { hasWelcome = true; add("bot", welcome); }
      input.focus();
    } else fab.focus();
  }
  fab.addEventListener("click", function () { toggle(!panel.classList.contains("open")); });
  $(".x").addEventListener("click", function () { toggle(false); });
  root.addEventListener("keydown", function (e) { if (e.key === "Escape") toggle(false); });
  input.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
  });

  fetch(base + "/public/assistant?key=" + encodeURIComponent(key)).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { if (j && j.name && !title) titleEl.textContent = j.name; }).catch(function () {});

  function failMessage(status) {
    return status === 429 ? T.slow : status === 403 ? T.notAllowed : status === 503 ? T.unavailable : T.error;
  }

  async function ask(question) {
    var bot = add("bot", T.thinking);
    var text = "", sources = [], got = false;
    try {
      var res = await fetch(base + "/public/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: key, question: question, history: history.slice(-10) }),
      });
      if (!res.ok || !res.body) { bot.textContent = failMessage(res.status); bot.classList.add("err"); return; }
      var reader = res.body.getReader(), decoder = new TextDecoder(), buf = "", done = null;
      for (;;) {
        var chunk = await reader.read();
        if (chunk.done) break;
        buf += decoder.decode(chunk.value, { stream: true });
        var i;
        while ((i = buf.indexOf("\n\n")) !== -1) {
          var block = buf.slice(0, i); buf = buf.slice(i + 2);
          var kind = (block.match(/^event: ?(.*)$/m) || [])[1], line = (block.match(/^data: ?(.*)$/m) || [])[1];
          if (!kind || line === undefined) continue;
          var data = JSON.parse(line);
          if (kind === "meta") sources = data.sources || [];
          else if (kind === "token") { text += data.text; bot.textContent = text; got = true; log.scrollTop = log.scrollHeight; }
          else if (kind === "done") done = data;
          else if (kind === "error") { bot.textContent = T.error; bot.classList.add("err"); return; }
        }
      }
      if (!got) { bot.textContent = T.error; bot.classList.add("err"); return; }
      history.push({ role: "user", content: question }, { role: "assistant", content: text.slice(0, 2000) });
      if (done && done.answered) addSources(sources, done.citations || []);
    } catch (e) {
      bot.textContent = T.error; bot.classList.add("err");
    }
  }

  form.addEventListener("submit", async function (e) {
    e.preventDefault();
    var q = input.value.trim();
    if (!q || busy) return;
    busy = true; send.disabled = true; input.value = "";
    add("user", q);
    await ask(q);
    busy = false; send.disabled = false; input.focus();
  });
})();
