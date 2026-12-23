import { patchChunk } from "./independent-repair.js";

/** Retrieve exact source ranges before editing; never resend the entire dependency tree. */
export async function editSourceChunks(
  files: Record<string, string>,
  requirements: string,
  ask: (prompt: string, execution: boolean) => Promise<any>,
) {
  // A conversational reply is not a patch. Retry the protocol without applying
  // anything or extracting a stray JSON object from explanatory prose.
  const request = async (prompt: string, execution: boolean) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const reply = await ask(
        prompt +
          (attempt
            ? "\n上次回复不是有效的JSON对象。仅返回本任务规定的JSON，不加解释或Markdown；缺少相关源码时使用readChunks请求已索引片段，不要向用户索要代码或声称已读取未提供的链接。"
            : ""),
        execution,
      );
      try {
        const value =
          typeof reply === "string"
            ? JSON.parse(
                reply
                  .trim()
                  .replace(/^```(?:json)?\s*/i, "")
                  .replace(/\s*```$/, ""),
              )
            : reply;
        if (!value || typeof value !== "object" || Array.isArray(value))
          throw new SyntaxError();
        return value;
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        if (attempt === 2)
          throw Error(
            "模型连续未返回可执行的修改内容，本次未改动原型；你的描述已保留，请重试。",
          );
      }
    }
  };
  const chunks: {
    id: number;
    path: string;
    start: number;
    end: number;
    text: string;
  }[] = [];
  for (const [path, text] of Object.entries(files)) {
    for (let start = 0; start < text.length; start += 8000) {
      const end = Math.min(start + 8000, text.length);
      chunks.push({
        id: chunks.length,
        path,
        start,
        end,
        text: text.slice(start, end),
      });
    }
  }
  const selected = new Set<number>();
  // Index pages are bounded independently of project size. No source body is
  // duplicated in the plan, and an unselected range is never silently edited.
  for (let offset = 0; offset < chunks.length; offset += 24) {
    const page = chunks.slice(offset, offset + 24);
    const index = page.map((chunk) => ({
      id: chunk.id,
      file: chunk.path,
      start: chunk.start,
      preview: chunk.text.slice(0, 180),
      symbols: [
        ...chunk.text.matchAll(
          /(?:function\s+|(?:const|let)\s+|@click=["'])([\w$]+)/g,
        ),
      ]
        .map((m) => m[1])
        .slice(0, 24),
    }));
    const result = await request(
      `PRODUCK_SOURCE_EDIT_PLAN\n按用户要求定位修改范围。这是已存在的前端原型，只修改副本；自行模拟数据，不询问后端接口。返回 {"chunks":[相关片段id]}，不相关的索引页返回空数组。请定位入口、对应弹窗结构及其事件处理，不能只选择公共样式。mock-data.json是前端演示配置，test-scenarios.json是现有测试；仅在需求涉及它们时选择。不要因为缺少源码正文而提问，选中后会提供原文。\n${requirements}\n片段索引：${JSON.stringify(index)}`,
      false,
    );
    if (
      !Array.isArray(result?.chunks) ||
      result.chunks.some(
        (id: unknown) => !page.some((chunk) => chunk.id === id),
      )
    )
      throw Error("未能定位本次修改范围，原型和描述已保留");
    for (const id of result.chunks) selected.add(id);
  }
  if (!selected.size) throw Error("未能定位本次要修改的位置，原型和描述已保留");
  const changes: { path: string; start: number; end: number; text: string }[] =
    [];
  for (const id of selected) {
    const chunk = chunks[id];
    let failure = "";
    let context = "";
    for (let attempt = 0; attempt < 3; attempt++) {
      const result = await request(
        `PRODUCK_SOURCE_EDIT_PATCH\n修改当前精确片段，返回 {"patches":[{"before":"唯一精确原文","after":"替换内容"}]}，不返回整页。若缺少弹窗或事件处理等相关代码，先返回 {"readChunks":[最多2个片段id]} 获取原文再修改，禁止猜测未提供内容。当前片段无需修改可返回空patches，但整个任务必须有实际修改。不修改未涉及的页面外观；保留正常前端校验。复用已有页面的导航关系，不能另造一套详情或编辑页。需要数据变化时使用前端临时状态。mock-data.json与test-scenarios.json必须保持有效JSON，未受用户需求影响的测试保持原样。\n${requirements}\n可检索片段：${JSON.stringify(
          chunks
            .filter((c) => c.path === chunk.path || selected.has(c.id))
            .slice(0, 48)
            .map((c) => ({ id: c.id, file: c.path, start: c.start })),
        )}\n相关片段（只读）：${context || "尚未读取，可用readChunks请求"}\n当前文件：${chunk.path}，片段 ${chunk.id}，字符范围 ${chunk.start}-${chunk.end}\n${chunk.text}${failure ? `\n上次补丁未应用：${failure}，请自行纠正。` : ""}`,
        true,
      );
      try {
        if (result?.readChunks !== undefined) {
          if (
            !Array.isArray(result.readChunks) ||
            !result.readChunks.length ||
            result.readChunks.length > 2 ||
            result.readChunks.some(
              (n: unknown) =>
                !Number.isInteger(n) ||
                !chunks.some((c) => c.id === n && c.id !== id),
            )
          )
            throw Error("相关片段请求无效，请选择已有索引中的最多2个其他片段");
          context = result.readChunks
            .map(
              (n: number) =>
                `文件 ${chunks[n].path}，片段 ${n}\n${chunks[n].text}`,
            )
            .join("\n");
          if (attempt === 2)
            throw Error(
              "尚未完成相关弹窗的定位，本次未改动原型；你的描述已保留，请重试。",
            );
          continue;
        }
        const text = patchChunk(chunk.text, result?.patches);
        if (text !== chunk.text) changes.push({ ...chunk, text });
        break;
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
        if (attempt === 2) throw error;
      }
    }
  }
  if (!changes.length)
    throw Error("模型没有完成实际修改，原型和你的描述已保留，请重试。");
  const updated = { ...files };
  for (const change of changes.sort((a, b) => b.start - a.start))
    updated[change.path] =
      updated[change.path].slice(0, change.start) +
      change.text +
      updated[change.path].slice(change.end);
  return updated;
}
