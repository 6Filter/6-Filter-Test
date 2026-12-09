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
for (const id of ["sff4", "sff5", "sff14", "sff32"]) assert.equal(await pg.$eval("#" + id, (e) => e.tagName), "SELECT", id + " is a dropdown");
assert.ok((await pg.$$eval("#sff5 option", (o) => o.length)) >= 4);
// resubmission arrives from the host
await pg.evaluate(() => window.postMessage({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: { structuredContent: { form: { name: "Asha", team: "CIA", ideaId: "i1", version: 1, values: { "Proposition name": "Oil", Division: "Home Care", "Launch geography": "South", "Declared attribute": "cool", Benchmark: "X", Category: "oil" } } } } }, "*"));
await pg.waitForTimeout(200);
assert.equal(await pg.inputValue("#sff4"), "__other"); assert.equal(await pg.inputValue("#sff4o"), "Home Care");
assert.ok(await pg.$eval("#sff4", (e) => e.disabled), "Division is locked on a resubmission");
assert.equal(await pg.inputValue("#sff5"), "South");
await pg.fill("#sff5o", "x").catch(() => {});
await pg.selectOption("#sff5", "Pan-India"); await pg.waitForTimeout(100);
assert.ok(await pg.$("#sfwhy_sff5"), "a changed value asks for a reason");
assert.ok(!errs.length, errs.join("|"));
await b.close(); console.log("input form ok");
