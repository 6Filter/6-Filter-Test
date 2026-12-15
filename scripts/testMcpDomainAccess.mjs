/** MCP connector: whole-domain access (MCP_ALLOWED_DOMAINS). No Anthropic. */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.REQUIRE_AUTH = "false";
process.env.PRIMUS_DATA_DIR = mkdtempSync(path.join(tmpdir(), "primus-mcp-domain-"));
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;
delete process.env.MCP_ALLOWED_EMAILS;
delete process.env.MCP_ALLOWED_DOMAINS;

const m = await import("../lib/mcpAccess.js");
let n = 0;
const check = (name, ok) => { assert.ok(ok, name); n += 1; };

m.resetMcpAccessMemory();
check("nothing set: nobody", (await m.mcpAccessAllowed("a@cavinkare.com")) === false);

process.env.MCP_ALLOWED_DOMAINS = " CavinKare.com ";
check("domain member allowed", (await m.mcpAccessAllowed("Someone.New@CavinKare.com")) === true);
check("state says domain", (await m.mcpAccessState("x@cavinkare.com")).status === "domain");
check("other domain refused", (await m.mcpAccessAllowed("x@gmail.com")) === false);
check("subdomain refused", (await m.mcpAccessAllowed("x@evil.cavinkare.com")) === false);
check("lookalike refused", (await m.mcpAccessAllowed("x@cavinkare.com.evil.io")) === false);
check("two @ refused", (await m.mcpAccessAllowed("x@evil.io@cavinkare.com")) === false);
check("empty/garbage refused", (await m.mcpAccessAllowed("")) === false && (await m.mcpAccessAllowed("cavinkare.com")) === false);

process.env.MCP_ALLOWED_DOMAINS = "*, @, *.com, cavinkare";
check("wildcards and bad entries are ignored", m.mcpAllowedDomains().length === 0 && (await m.mcpAccessAllowed("x@cavinkare.com")) === false);

process.env.MCP_ALLOWED_DOMAINS = "cavinkare.com";
await m.requestMcpAccess("blocked@cavinkare.com").catch(() => {});
await m.decideMcpAccess("blocked@cavinkare.com", "deny", "admin@cavinkare.com");
check("admin denial beats the domain rule", (await m.mcpAccessAllowed("blocked@cavinkare.com")) === false);
check("denied state reported", (await m.mcpAccessState("blocked@cavinkare.com")).status === "denied");

process.env.MCP_ALLOWED_EMAILS = "owner@cavinkare.com";
check("email list still works", (await m.mcpAccessAllowed("owner@cavinkare.com")) === true);
console.log(`testMcpDomainAccess: ${n} checks passed`);
