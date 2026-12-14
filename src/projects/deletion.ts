import type { DatabaseSync } from "node:sqlite";
import {
  existsSync,
  lstatSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import type { CredentialStore } from "../integrations/credentials.js";
import { ProjectRepository } from "./repository.js";
import { atomicWrite, projectPath } from "./storage.js";
export type DeletionKind = "project" | "release";

/** Executed at startup before registering services: no old task can recreate deleted files. */
export class ProjectDeletion {
  private pending: string;
  constructor(
    private db: DatabaseSync,
    private projects: ProjectRepository,
    private credentials: CredentialStore,
    private userData: string,
  ) {
    this.pending = join(userData, "pending-deletion.json");
  }
  request(kind: DeletionKind, id: string) {
    this.validate(kind, id);
    if (existsSync(this.pending)) throw Error("已有删除操作等待重启完成");
    if (kind === "project") this.projects.get(id);
    else this.projects.release(id);
    atomicWrite(this.pending, JSON.stringify({ kind, id }));
  }
  private validate(kind: unknown, id: unknown) {
    if (
      !["project", "release"].includes(String(kind)) ||
      typeof id !== "string" ||
      !/^[a-f0-9-]{36}$/i.test(id)
    )
      throw Error("删除目标无效");
  }
  async resume() {
    if (!existsSync(this.pending)) return false;
    const { kind, id } = JSON.parse(readFileSync(this.pending, "utf8"));
    this.validate(kind, id);
    const present = this.db
      .prepare(
        `SELECT id FROM ${kind === "project" ? "projects" : "releases"} WHERE id=?`,
      )
      .get(id);
    if (!present) {
      rmSync(this.pending);
      return true;
    }
    const project =
      kind === "project"
        ? this.projects.get(id)
        : this.projects.get(this.projects.release(id).projectId);
    const releases =
      kind === "project"
        ? this.projects.releases(id)
        : [this.projects.release(id)];
    // Only application-created workspaces may be recursively removed. Never follow an imported source path.
    const root = resolve(project.workspace);
    if (
      basename(root) !== `Produck-${project.id.slice(0, 8)}` ||
      (existsSync(root) &&
        (lstatSync(root).isSymbolicLink() || realpathSync(root) !== root))
    )
      throw Error("工作空间路径异常，已停止删除以保护原始资料");
    const paths: string[] = [];
    if (kind === "project") paths.push(root);
    else if (existsSync(root)) {
      const release = releases[0];
      if (release.relativePath === "") {
        // Pre-versioning releases share the project root. Keep shared sources, memory, skills and other releases.
        for (const folder of [
          "prototypes",
          "documents",
          "workflows",
          "source-project",
          "agent",
          "clarifications",
          "talk",
        ])
          paths.push(projectPath(root, folder));
      } else {
        if (release.relativePath !== `releases/${release.id}`)
          throw Error("版本目录异常，已停止删除");
        paths.push(projectPath(root, release.relativePath));
      }
    }
    for (const scope of new Set([
      ...(kind === "project" ? [id] : []),
      ...releases.map((r) => r.id),
    ])) {
      for (const folder of ["reference-browser", "data-browser"]) {
        const profile = projectPath(this.userData, `${folder}/${scope}`);
        const lock = join(profile, "SingletonLock");
        try {
          const pid = Number(readlinkSync(lock).split("-").at(-1));
          if (!Number.isSafeInteger(pid) || pid <= 0)
            throw Error(
              "无法确认浏览器状态，请关闭 Produck 的独立 Chrome 后重新打开应用",
            );
          try {
            process.kill(pid, 0);
          } catch (e) {
            if ((e as NodeJS.ErrnoException).code === "ESRCH") {
              paths.push(profile);
              continue;
            }
            throw e;
          }
          throw Error(
            "请关闭 Produck 的独立 Chrome 窗口后重新打开应用，删除将自动继续",
          );
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
        }
        paths.push(profile);
      }
    }
    // Keep the journal and DB records until all external cleanup succeeds; a failed restart can retry safely.
    if (kind === "project") {
      const refs = this.db
        .prepare(
          "SELECT credential_ref FROM connections WHERE project_id=? UNION SELECT credential_ref FROM model_profiles WHERE id=?",
        )
        .all(id, id);
      for (const row of refs)
        if (row.credential_ref) {
          const ref = String(row.credential_ref);
          const shared = this.db
            .prepare(
              "SELECT 1 FROM connections WHERE project_id<>? AND credential_ref=? UNION SELECT 1 FROM model_profiles WHERE id<>? AND credential_ref=?",
            )
            .get(id, ref, id, ref);
          if (!shared) await this.credentials.delete(ref);
        }
    }
    for (const path of paths) rmSync(path, { recursive: true, force: true });
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const column = kind === "project" ? "project_id" : "release_id";
      const artifacts = `SELECT id FROM artifact_versions WHERE ${column}=?`;
      const runs = `SELECT id FROM task_runs WHERE ${column}=?`;
      this.db
        .prepare(
          `DELETE FROM sync_receipts WHERE step_id IN (SELECT id FROM step_runs WHERE run_id IN (${runs}))`,
        )
        .run(id);
      this.db
        .prepare(`DELETE FROM step_runs WHERE run_id IN (${runs})`)
        .run(id);
      this.db.prepare(`DELETE FROM task_runs WHERE ${column}=?`).run(id);
      this.db
        .prepare(`DELETE FROM approvals WHERE artifact_id IN (${artifacts})`)
        .run(id);
      this.db
        .prepare(
          `UPDATE artifact_versions SET baseline_id=NULL WHERE baseline_id IN (${artifacts})`,
        )
        .run(id);
      this.db
        .prepare(`DELETE FROM artifact_versions WHERE ${column}=?`)
        .run(id);
      if (kind === "project") {
        this.db.prepare("DELETE FROM releases WHERE project_id=?").run(id);
        this.db.prepare("DELETE FROM connections WHERE project_id=?").run(id);
        this.db
          .prepare("DELETE FROM model_capabilities WHERE project_id=?")
          .run(id);
        this.db.prepare("DELETE FROM model_profiles WHERE id=?").run(id);
        this.db.prepare("DELETE FROM projects WHERE id=?").run(id);
      } else this.db.prepare("DELETE FROM releases WHERE id=?").run(id);
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
    // state() resolves stale selections; persist that fallback before clearing the journal.
    atomicWrite(
      join(this.userData, "workspace-state.json"),
      JSON.stringify(this.projects.state()),
    );
    rmSync(this.pending);
    return true;
  }
}
