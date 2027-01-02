// X-01 regression tests for the workflow controls (docs/security-review.md). Text checks on the YAML files,
// so no YAML library is needed: jobs sit at 2 spaces, their steps start with "      - " (6 spaces).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = join(ROOT, "data-repo", ".github", "workflows");
const CODE = join(ROOT, ".github", "workflows");
const read = (dir, name) => readFileSync(join(dir, name), "utf8");
const ymls = (dir) => readdirSync(dir).filter((n) => n.endsWith(".yml")).sort();

/** Jobs of a workflow as { name, steps: string[] } (each step is its text). */
function jobs(text) {
  const lines = text.split("\n");
  const start = lines.indexOf("jobs:");
  assert.ok(start >= 0, "no jobs:");
  const out = [];
  let job = null;
  let step = null;
  for (const line of lines.slice(start + 1)) {
    const j = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (j) {
      job = { name: j[1], steps: [] };
      out.push(job);
      step = null;
      continue;
    }
    if (!job) continue;
    if (/^ {6}- /.test(line)) {
      step = [line];
      job.steps.push(step);
    } else if (step && (line.startsWith("        ") || line.trim() === "")) step.push(line);
    else step = null;
  }
  return out.map((x) => ({ name: x.name, steps: x.steps.map((s) => s.join("\n")) }));
}

/** Bodies of every `run: |` block. */
function runBlocks(text) {
  const blocks = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)(?:- )?run:\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    if (m[2] !== "|" && m[2] !== ">") {
      blocks.push(m[2]);
      continue;
    }
    const indent = m[1].length;
    const body = [];
    for (i++; i < lines.length && (lines[i].trim() === "" || lines[i].search(/\S/) > indent); i++) body.push(lines[i]);
    i--;
    blocks.push(body.join("\n"));
  }
  return blocks;
}

const isNookiCheckout = (s) => /repository: \$\{\{ env\.NOOKI_CODE_REPO \}\}/.test(s);
const isShaGuard = (s) => /merge-base --is-ancestor "\$NOOKI_CODE_SHA" "refs\/remotes\/origin\/\$\{NOOKI_CODE_BRANCH\}"/.test(s);
const runsNookiCode = (s) => /npm ci|node .*nooki\//.test(s);

test("data-repo: every Nooki checkout has full history and is followed by the main-branch guard before any Nooki code runs", () => {
  let checkouts = 0;
  for (const name of ymls(DATA)) {
    const text = read(DATA, name);
    if (isNookiCheckout(text) || runsNookiCode(text)) {
      assert.match(text, /\n {2}NOOKI_CODE_BRANCH: claude\/tego-prototype\n/, `${name}: NOOKI_CODE_BRANCH`);
    }
    for (const job of jobs(text)) {
      const i = job.steps.findIndex(isNookiCheckout);
      const firstRun = job.steps.findIndex(runsNookiCode);
      if (i < 0) {
        assert.equal(firstRun, -1, `${name}/${job.name}: runs Nooki code without checking it out`);
        continue;
      }
      checkouts++;
      assert.match(job.steps[i], /fetch-depth: 0/, `${name}/${job.name}: fetch-depth 0`);
      assert.match(job.steps[i], /persist-credentials: false/, `${name}/${job.name}: persist-credentials`);
      assert.ok(isShaGuard(job.steps[i + 1] ?? ""), `${name}/${job.name}: guard right after the checkout`);
      assert.ok(firstRun > i + 1, `${name}/${job.name}: guard before npm ci / node`);
    }
  }
  assert.equal(checkouts, 6, "prepare, apply, probe, scrape, alerts, lookup");
});

test("all workflows: actions pinned to a full SHA, no ${{ }} inside run blocks, least privilege at the top", () => {
  for (const [dir, name] of [...ymls(DATA).map((n) => [DATA, n]), ...ymls(CODE).map((n) => [CODE, n])]) {
    const text = read(dir, name);
    for (const m of text.matchAll(/uses:\s*([^\s#]+)/g)) assert.match(m[1], /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/, `${name}: ${m[1]}`);
    for (const body of runBlocks(text)) assert.doesNotMatch(body, /\$\{\{/, `${name}: expression in a run block`);
    if (dir === DATA) assert.match(text, /\npermissions: \{\}\n/, `${name}: permissions {}`);
    assert.doesNotMatch(text, /pull_request_target/, name);
  }
});

test("receipt-reader: the Claude secret is in one step only, the model is an allow-listed literal, the work tree is checked first", () => {
  const text = read(DATA, "receipt-reader.yml");
  assert.equal(text.match(/secrets\.CLAUDE_CODE_OAUTH_TOKEN/g)?.length, 1);
  assert.doesNotMatch(text.replace(/^#.*$/gm, ""), /secrets\.(?!CLAUDE_CODE_OAUTH_TOKEN)/, "no other secret");
  assert.doesNotMatch(text, /--model \$\{\{ needs\.prepare\.outputs\.model \}\}/, "raw job output in claude_args");
  assert.match(text, /--model \$\{\{ needs\.prepare\.outputs\.model == 'opus' && 'opus' \|\| 'sonnet' \}\}/);
  assert.match(text, /--permission-mode default/);
  assert.match(text, /"defaultMode": "default"/);
  const read_ = jobs(text).find((j) => j.name === "read");
  assert.ok(read_);
  const claude = read_.steps.findIndex((s) => /anthropics\/claude-code-action@/.test(s));
  const guard = read_.steps.findIndex((s) => /Refuse anything but the staged inputs/.test(s));
  const download = read_.steps.findIndex((s) => /name: receipt-input/.test(s));
  assert.ok(download >= 0 && guard > download && claude > guard, "download, then the file check, then Claude");
  assert.match(read_.steps[claude], /claude_code_oauth_token: \$\{\{ secrets\.CLAUDE_CODE_OAUTH_TOKEN \}\}/);
  assert.match(text, /\n {4}permissions:\n {6}contents: read\n {4}steps:\n {6}# The action needs/, "read job is contents: read");
});

test("alerts: the Telegram secrets reach only the send step", () => {
  const text = read(DATA, "alerts.yml");
  const steps = jobs(text).flatMap((j) => j.steps).filter((s) => /TELEGRAM_/.test(s));
  assert.equal(steps.length, 1);
  assert.match(steps[0], /name: Send due alerts and commit/);
});

test("code repo CI and Pages install without lifecycle scripts and keep no git credentials", () => {
  for (const name of ymls(CODE)) {
    const text = read(CODE, name);
    for (const body of runBlocks(text)) if (/npm ci/.test(body)) assert.match(body, /npm ci --ignore-scripts/, name);
    for (const job of jobs(text)) {
      for (const s of job.steps) if (/actions\/checkout@/.test(s)) assert.match(s, /persist-credentials: false/, `${name}/${job.name}`);
    }
  }
});

test("data-repo: receipt-inbox is a trigger only (no checkout, no secrets, no permissions) and starts the reader", () => {
  const trigger = read(DATA, "receipt-inbox.yml");
  assert.match(trigger, /\npermissions: \{\}\n/);
  assert.doesNotMatch(trigger, /secrets\.|actions\/checkout|uses:|npm |node /);
  const reader = read(DATA, "receipt-reader.yml");
  assert.match(reader, /workflow_run:\n {4}workflows: \[receipt-inbox\]\n {4}types: \[completed\]/);
  assert.doesNotMatch(reader, /\n {2}push:/, "claude-code-action refuses push events");
  assert.match(reader, /github\.event\.workflow_run\.conclusion == 'success'/);
});

test("receipt-reader: no deny rule blocks the work tree or the answer (first live runs: Read(~/**), then a bare Edit)", () => {
  const reader = read(DATA, "receipt-reader.yml");
  // The checkout lives in /home/runner/work/<repo>/<repo>, inside the runner's home folder.
  const denyJson = reader.match(/"deny": \[([\s\S]*?)\]\}\}/)?.[1] ?? "";
  const fromJson = [...denyJson.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const fromCli = (reader.match(/--disallowedTools "([^"]+)"/)?.[1] ?? "").split(",");
  assert.ok(fromJson.length > 5 && fromCli.length > 5, "both deny lists found");
  const covers = ["Read(~/**)", "Read(~/*)", "Read(//home/**)", "Read(//home/runner/**)", "Read(//home/runner/work/**)", "Read(./**)", "Read(./out/**)", "Read(./inbox/**)",
    // Claude Code's Edit rules cover every file-writing tool (Write included): a bare Edit deny blocks the answer.
    "Edit", "MultiEdit", "Write", "Edit(./out/**)", "Write(./out/**)"];
  for (const rule of [...fromJson, ...fromCli]) assert.ok(!covers.includes(rule), `deny rule ${rule} would block the reader`);
});

test("D43: the scraper's store choice lists every store adapter, and only those", async () => {
  const { ADAPTERS } = await import("../jobs/adapters/index.ts");
  const m = /^\s+options: \[(.+)\]\s*$/m.exec(read(DATA, "scraper.yml"));
  assert.ok(m, "scraper.yml has a store options list");
  const options = m[1].split(",").map((s) => s.trim());
  assert.deepEqual([...options].sort(), ["all", ...ADAPTERS.map((a) => a.retailerId)].sort());
});
