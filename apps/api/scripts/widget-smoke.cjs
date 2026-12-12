const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 900, height: 700 } });
  const errors = []; p.on("console", m => { if (m.type()==="error") errors.push(m.text()); }); p.on("pageerror", e => errors.push(String(e)));
  await p.goto(process.env.PAGE_URL || "http://localhost:3000/index.html");
  await p.waitForFunction(() => window.__mtaiWidget === true);
  const root = () => p.locator("div").first(); 
  // shadow DOM pierced by playwright css selectors
  await p.click(".fab");
  await p.waitForSelector(".panel.open");
  console.log("title:", await p.locator(".title").innerText());
  console.log("welcome:", await p.locator(".msg.bot").first().innerText());
  await p.fill("textarea", "delivery inside Dhaka takes how many days");
  await p.keyboard.press("Enter");
  await p.waitForFunction(() => { const r = document.querySelector("div[style*='2147483000']").shadowRoot; return r.querySelector(".src"); }, null, { timeout: 15000 });
  const msgs = await p.locator(".msg").allInnerTexts();
  console.log("messages:", JSON.stringify(msgs));
  console.log("sources:", await p.locator(".src").innerText());
  await p.fill("textarea", "What is the capital of Peru?"); await p.keyboard.press("Enter");
  await p.waitForFunction(() => document.querySelector("div[style*='2147483000']").shadowRoot.querySelectorAll(".msg.bot").length >= 3 && !document.querySelector("div[style*='2147483000']").shadowRoot.querySelector("button[type=submit]").disabled);
  console.log("refusal:", (await p.locator(".msg.bot").allInnerTexts()).at(-1));
  await p.screenshot({ path: process.env.SHOT || "widget.png" });
  await p.keyboard.press("Escape");
  console.log("closed:", !(await p.locator(".panel.open").count()));
  console.log("console errors:", JSON.stringify(errors));
  await b.close();
})();
