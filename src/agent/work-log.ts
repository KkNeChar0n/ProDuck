import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type {
  ModelWorkEvent,
  ModelWorkRecord,
  ModelWorkSummary,
} from "../contracts/models.js";
import { atomicWrite, projectPath } from "../projects/storage.js";
import type { ProjectRepository } from "../projects/repository.js";
const LIMIT = 60000;
export function redactWorkText(text: string, token: string): string {
  return (token ? text.replaceAll(token, "[凭证已隐藏]") : text)
    .replace(/(Bearer\s+)[\w.\-]+/gi, "$1[已隐藏]")
    .replace(
      /((?:api[_-]?key|app[_-]?secret|access[_-]?key[_-]?secret|api[_-]?token)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi,
      "$1[已隐藏]",
    );
}
const stage = (s: string) =>
  s.startsWith("PRODUCK_DISCOVERY_STEP")
    ? "探索决策"
    : s.startsWith("PRODUCK_DISCOVERY_MODULE")
      ? "模块整理"
      : s.startsWith("PRODUCK_DISCOVERY_REPORT")
        ? "理解汇总"
        : s.startsWith("PRODUCK_PAGE_PATCH")
          ? "页面交互与局部修改"
          : s.startsWith("PRODUCK_PAGE_REGION")
            ? "页面重建"
            : s.includes("原型工程师")
              ? "原型修改"
              : s.includes("Markdown PRD")
                ? "文档撰写"
                : "模型问答与任务";
export class ModelWorkLog {
  private cached = new Map<string, ModelWorkRecord[]>();
  private flushed = new Map<string, number>();
  constructor(private projects: ProjectRepository) {}
  private path(scope: string) {
    return projectPath(
      this.projects.context(scope).workspace,
      "agent/model-work.json",
    );
  }
  private records(scope: string) {
    const path = this.path(scope);
    if (!this.cached.has(path)) {
      const records: ModelWorkRecord[] = existsSync(path)
        ? JSON.parse(readFileSync(path, "utf8"))
        : [];
      for (const r of records)
        if (r.status === "waiting" || r.status === "streaming") {
          r.status = "interrupted";
          r.error = "应用曾退出，保留已收到的内容";
        }
      this.cached.set(path, records);
    }
    return this.cached.get(path)!;
  }
  record(scope: string, event: ModelWorkEvent) {
    const records = this.records(scope),
      path = this.path(scope),
      now = new Date().toISOString();
    let record = records.find((r) => r.id === event.id);
    if (event.type === "start") {
      const input = event.text ?? "";
      record = {
        id: event.id || randomUUID(),
        stage: stage(input),
        model: event.model ?? "",
        imageCount: event.imageCount ?? 0,
        evidence: event.evidence,
        startedAt: now,
        updatedAt: now,
        status: "waiting",
        input: input.slice(0, LIMIT),
        inputTruncated: input.length > LIMIT,
        output: "",
        outputTruncated: false,
        characters: 0,
      };
      records.unshift(record);
      // Retain active requests so unrelated concurrent chat cannot evict a running task.
      while (records.length > 12) {
        let index = records.length - 1;
        while (
          index >= 0 &&
          (records[index].status === "waiting" ||
            records[index].status === "streaming")
        )
          index--;
        if (index < 0) break;
        records.splice(index, 1);
      }
    } else if (record) {
      record.updatedAt = now;
      if (event.type === "output") {
        record.status = "streaming";
        record.output = (event.text ?? "").slice(-LIMIT);
        record.characters = event.characters ?? record.output.length;
        record.outputTruncated = record.characters > LIMIT;
      } else if (event.type === "delta") {
        const text = event.text ?? "";
        record.status = "streaming";
        record.characters += text.length;
        const combined = record.output + text;
        record.outputTruncated ||= combined.length > LIMIT;
        record.output = combined.slice(-LIMIT);
      } else {
        record.status = event.type;
        record.stopReason = event.stopReason;
        record.error =
          event.type === "failed" || event.type === "cancelled"
            ? event.text
            : undefined;
      }
    }
    if (
      (event.type !== "delta" && event.type !== "output") ||
      Date.now() - (this.flushed.get(path) ?? 0) > 500
    ) {
      atomicWrite(path, JSON.stringify(records));
      if (
        record &&
        ["start", "completed", "failed", "cancelled"].includes(event.type) &&
        /^[a-f0-9-]{36}$/i.test(record.id)
      )
        atomicWrite(
          projectPath(
            this.projects.context(scope).workspace,
            `agent/requests/${record.id}.json`,
          ),
          JSON.stringify(record),
        );
      this.flushed.set(path, Date.now());
    }
  }
  list(scope: string): ModelWorkSummary[] {
    return this.records(scope).map(
      ({ input: _input, output: _output, ...summary }) => summary,
    );
  }
  read(scope: string, id: string) {
    const record = this.records(scope).find((r) => r.id === id);
    if (!record) throw new Error("当前版本不存在此模型工作记录");
    return record;
  }
}
