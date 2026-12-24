// The receipt job against the fake repo: check it out to a temp folder, run the jobs, commit what they wrote.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { FakeGitHub } from "../../../src/storage/testing/fakeGitHub.ts";

const run = promisify(execFile);

export async function runReceiptJob(fake: FakeGitHub, answer: unknown): Promise<string[]> {
  const dir = await mkdtemp(path.join(tmpdir(), "nooki-e2e-"));
  try {
    const root = path.join(dir, "repo");
    for (const p of fake.listPaths()) {
      await mkdir(path.dirname(path.join(root, p)), { recursive: true });
      await writeFile(path.join(root, p), fake.readFile(p)!);
    }
    const answerFile = path.join(dir, "answer.json");
    await writeFile(answerFile, JSON.stringify(answer));
    const script = path.join(__dirname, "receiptJob.run.ts");
    const { stdout } = await run(process.execPath, ["--experimental-strip-types", "--no-warnings", script, root, path.join(dir, "out"), answerFile]);
    const result = JSON.parse(stdout) as { decisions: string[]; files: string[] };
    const files: Record<string, string> = {};
    for (const p of result.files) files[p] = await readFile(path.join(root, p), "utf8");
    await fake.commitAsOther(files, "receipt-reader: 1 receipt(s)");
    return result.decisions;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
