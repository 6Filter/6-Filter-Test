import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deleteAllConfirmPhrase, deleteAllPhraseMatches } from "../lib/deleteAllConfirm.js";

assert.equal(deleteAllConfirmPhrase(32), "DELETE ALL 32");
assert.equal(deleteAllPhraseMatches("DELETE ALL 32", 32), true);
assert.equal(deleteAllPhraseMatches("delete all 32", 32), false);
assert.equal(deleteAllPhraseMatches("DELETE ALL 31", 32), false);

const api = readFileSync(new URL("../lib/propositionsApi.js", import.meta.url), "utf8");
const page = readFileSync(new URL("../src/LogPage.jsx", import.meta.url), "utf8");
const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
assert.match(api, /\[primus\/audit\] delete-all by=Master rows=/);
assert.match(api, /deletePropositionsByIds/);
assert.match(api, /delete-selected/);
assert.match(api, /body\.ids/);
assert.match(page, /DELETE ALL/);
assert.match(page, /Export all/);
assert.match(page, /onDeleteAll\(phrase\)/);
assert.match(page, /Do you want to delete\?/);
assert.match(page, /Delete selected/);
assert.doesNotMatch(page, /Type DELETE ALL and the row count/);
assert.match(app, /deleteSelectedPropositions/);
assert.match(app, /JSON\.stringify\(\{\s*ideaIds:\s*ids\s*\}\)/);
assert.match(page, /Do you want to delete these/);
assert.match(page, /Deleted ideas/);

console.log("PASS delete-all Yes/No confirm still sends DELETE ALL phrase; multi-select bulk delete present");
