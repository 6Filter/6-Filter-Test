/**
 * Verify-your-email form: the page calls verify_identity_code with the Slack code kept as text.
 * Claude uses tools/call. ChatGPT may use window.openai.callTool. Both must open the menu.
 */
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { buildHomePayload, LOGS_HTML } from "../lib/skillLogsView.js";

const menu = buildHomePayload({ me: { name: "Asha", team: "PC", email: "asha@cavinkare.com", role: "BM" } });

async function openForm(host) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.setContent(LOGS_HTML);
  await page.evaluate(({ hostName, menuPayload }) => {
    window.__log = { calls: [], args: [] };
    const txt = (o, isError) => ({ content: [{ type: "text", text: JSON.stringify(o) }], structuredContent: o, isError: !!isError });
    const answer = (name, args) => {
      window.__log.calls.push(name);
      window.__log.args.push({ name, args });
      if (name === "request_identity_code") return txt({ sent: true });
      if (name === "verify_identity_code") {
        if (args.code === "012345") return txt({ verified: true, name: "Asha", team: "PC", email: args.email, identityToken: "tok-form" });
        if (args.code === "111111") return txt({ error: "That code has expired. Send a new code." }, true);
        return txt({ error: "That code is wrong." }, true);
      }
      if (name === "open_home") return { content: [{ type: "text", text: "{}" }], structuredContent: menuPayload };
      return txt({ error: "unknown" }, true);
    };
    if (hostName === "chatgpt") {
      window.openai = {
        callTool: async (name, args) => answer(name, args || {}),
      };
    }
    window.addEventListener("message", (e) => {
      const m = e.data;
      if (!m || m.jsonrpc !== "2.0" || m.id == null || !m.method) return;
      const reply = (result, error) => window.postMessage(error ? { jsonrpc: "2.0", id: m.id, error } : { jsonrpc: "2.0", id: m.id, result }, "*");
      if (m.method === "ui/initialize") return reply({ hostCapabilities: { message: {}, serverTools: {} } });
      if (m.method === "ui/message") return reply({});
      if (m.method === "ui/update-model-context") return reply({});
      if (m.method === "tools/call") {
        if (hostName === "chatgpt" && window.openai) return reply(null, { code: -32601, message: "use callTool" });
        return reply(answer(m.params.name, m.params.arguments || {}));
      }
      reply(null, { code: -32601, message: "no" });
    });
  }, { hostName: host, menuPayload: menu });
  await page.evaluate((d) => window.postMessage({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: { structuredContent: d } }, "*"), buildHomePayload({ me: null }));
  await page.waitForTimeout(300);
  return { browser, page, errors };
}

async function verifyOn(host) {
  const { browser, page, errors } = await openForm(host);
  const text = () => page.evaluate(() => document.body.innerText);
  assert.match(await text(), /Verify your email/);
  await page.fill("#em", "asha@cavinkare.com");
  await page.click("#vsend");
  await page.waitForTimeout(300);
  assert.ok(await page.$("#cd"), `${host} shows the code box`);

  await page.fill("#cd", "000000");
  await page.click("#vver");
  await page.waitForTimeout(300);
  assert.match(await text(), /That code is wrong/);
  assert.doesNotMatch(await text(), /Submit an idea/);

  await page.fill("#cd", "111111");
  await page.click("#vver");
  await page.waitForTimeout(300);
  assert.match(await text(), /That code has expired/);

  await page.$eval("#cd", (el) => { el.value = " 012345 "; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await page.click("#vver");
  await page.waitForTimeout(400);
  const body = await text();
  assert.match(body, /Submit an idea/);
  assert.match(body, /Asha/);
  assert.match(body, /PC/);
  assert.doesNotMatch(body, /tok-form/);
  const sent = await page.evaluate(() => window.__log.args.filter((x) => x.name === "verify_identity_code").map((x) => x.args));
  assert.equal(sent.at(-1).code, "012345");
  assert.equal(typeof sent.at(-1).code, "string");
  assert.equal(sent.at(-1).email, "asha@cavinkare.com");
  assert.ok(sent.every((args) => typeof args.code === "string"), `${host} sends the code as text`);
  assert.ok(!errors.length, errors.join("|"));
  await browser.close();
}

await verifyOn("claude");
await verifyOn("chatgpt");
console.log("PASS testIdentityFormVerify");
