// Checks data/multiverse.json and data/faq.json with the same rules the Data Studio uses.
// Run: node tools/validate.mjs   (exit code 1 when there are errors)
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
globalThis.window = globalThis;
vm.runInThisContext(fs.readFileSync(path.join(root, "data.js"), "utf8"), { filename: "data.js" });
const D = globalThis.CB.data;

let failed = false;
const raw = JSON.parse(fs.readFileSync(path.join(root, "data/multiverse.json"), "utf8"));
if (raw.format !== D.FORMAT) {
  console.error(`data/multiverse.json: "format" must be "${D.FORMAT}".`);
  process.exit(1);
}
const doc = D.normalize(raw);
const issues = D.validate(doc);
for (const i of issues) {
  const where = i.ref ? ` [${i.ref.type} ${i.ref.id}]` : "";
  console[i.level === "error" ? "error" : "warn"](`${i.level.toUpperCase()}${where}: ${i.msg}`);
  if (i.level === "error") failed = true;
}
console.log(`multiverse.json: ${doc.universes.length} universes, ${doc.titles.length} titles, ${doc.characters.length} characters, ${doc.events.length} events, ${issues.length} issue(s).`);

const faq = JSON.parse(fs.readFileSync(path.join(root, "data/faq.json"), "utf8"));
if (faq.format !== "canonball-faq" || !Array.isArray(faq.sections)) {
  console.error('data/faq.json: needs "format": "canonball-faq" and a "sections" list.');
  failed = true;
} else {
  for (const s of faq.sections) for (const it of s.items || []) if (!it.q || !it.a) { console.error(`data/faq.json: an item in "${s.title}" is missing q or a.`); failed = true; }
  console.log(`faq.json: ${faq.sections.reduce((n, s) => n + (s.items || []).length, 0)} questions.`);
}

// Artwork must be repo-local (images/) or https, and must carry a credit.
for (const x of [...doc.titles, ...doc.characters]) {
  if (x.image && !fs.existsSync(path.join(root, x.image)) && !x.image.startsWith("https://")) {
    console.error(`Missing image file for "${x.name}": ${x.image}`);
    failed = true;
  }
}
process.exit(failed ? 1 : 0);
