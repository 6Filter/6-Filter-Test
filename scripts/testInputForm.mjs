// The stand-alone input form app: dropdown lists, Other box, resubmission pre-fill, and the Send button.
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
const { INPUT_FORM_HTML } = await import("../lib/skillInputForm.js");
const b = await chromium.launch(); const pg = await b.newPage(); const errs = [];
pg.on("pageerror", (e) => errs.push(String(e)));
await pg.exposeFunction("hostMsg", (m) => (globalThis.__m = [...(globalThis.__m || []), m]));
await pg.setContent(INPUT_FORM_HTML.replace("<script>", `<script>window.addEventListener("message",()=>{});const __p=parent.postMessage.bind(parent);`));
// simulate the host: answer requests posted by the page
await pg.evaluate(() => { window.__out = []; const orig = window.parent; });
await pg.evaluate(() => { window.__out = []; window.addEventListener("message", () => {}); });
await pg.waitForSelector("#sff2");
assert.equal(await pg.textContent("#sfsend"), "Send");
for (const id of ["sff4", "sff5", "sff14", "sff32"]) { await pg.click("#" + id + " .ddb"); assert.ok(await pg.isVisible("#" + id + " .ddl"), id + " list opens"); await pg.click("#" + id + " .ddb"); }
assert.ok((await pg.$$eval("#sff5 .ddo", (o) => o.length)) >= 4);
// resubmission arrives from the host
await pg.evaluate(() => window.postMessage({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: { structuredContent: { form: { name: "Asha", team: "CIA", ideaId: "i1", version: 1, values: { "Proposition name": "Oil", Division: "Home Care", "Launch geography": "South", "Declared attribute": "cool", Benchmark: "X", Category: "oil" } } } } }, "*"));
await pg.waitForTimeout(200);
assert.equal(await pg.getAttribute("#sff4", "data-v"), "__other"); assert.equal(await pg.inputValue("#sff4o"), "Home Care");
assert.ok(await pg.$eval("#sff4", (e) => e.classList.contains("dis")), "Division is locked on a resubmission");
await pg.click("#sff4 .ddb"); assert.ok(!(await pg.isVisible("#sff4 .ddl")), "a locked list does not open");
assert.equal(await pg.getAttribute("#sff5", "data-v"), "South");
await pg.click("#sff5 .ddb"); await pg.click('#sff5 .ddo[data-v="Pan-India"]'); await pg.waitForTimeout(100);
assert.ok(await pg.$("#sfwhy_sff5"), "a changed value asks for a reason");
assert.ok(!errs.length, errs.join("|"));
await b.close(); console.log("input form ok");
