import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { projectPath } from "../projects/storage.js";
export function approvedSourceMemory(workspace: string): string {
  const path = projectPath(workspace, "source-project/state.json");
  if (!existsSync(path)) return "";
  const state = JSON.parse(readFileSync(path, "utf8"));
  return typeof state.memory === "string" &&
    state.approvedMemoryHash ===
      createHash("sha256").update(state.memory).digest("hex")
    ? state.memory
    : "";
}
export function sourcePrototypeContext(
  workspace: string,
  versionId: string,
): string {
  if (!/^[a-f0-9-]{36}$/.test(versionId)) throw new Error("无效原型标识");
  const revision = JSON.parse(
    readFileSync(
      projectPath(workspace, `source-project/revisions/${versionId}.json`),
      "utf8",
    ),
  );
  const page = revision.snapshot.pages.find(
    (p: { id: string }) => p.id === revision.pageId,
  );
  const source =
    revision.independent?.html ??
    revision.overrides[page.file] ??
    readFileSync(
      projectPath(
        workspace,
        `source-project/${revision.snapshot.id}/${page.file}`,
      ),
      "utf8",
    );
  return `源码原型页面：${page.title}\n${page.file}\n已审核理解：${approvedSourceMemory(workspace).slice(0, 6000)}\n页面源码（最多22000字符）：\n${source.slice(0, 22000)}\n模拟数据（最多4000字符）：${JSON.stringify(revision.mocks).slice(0, 4000)}`;
}
