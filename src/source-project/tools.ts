import { NeedsInputError } from "../clarification/service.js";
import type { AgentTool, ToolContext } from "../agent/tools.js";
import type { SourceProjectService } from "./service.js";
export function sourceProjectTools(service: SourceProjectService): AgentTool[] {
  const run = async (c: ToolContext, fn: () => Promise<unknown>) => {
    const cancel = () => service.cancel(c.projectId);
    c.signal.addEventListener("abort", cancel, { once: true });
    try {
      c.signal.throwIfAborted();
      return await fn();
    } finally {
      c.signal.removeEventListener("abort", cancel);
    }
  };
  return [
    {
      description: {
        name: "source_pages",
        description:
          "列出用户已导入源码页面、理解审核状态和候选原型；不读取其他目录",
        args: {},
        required: [],
        approval: false,
      },
      run: (c) => {
        const s = service.state(c.projectId);
        return {
          pages: s.snapshot?.pages ?? [],
          memoryApproved: !!s.approvedMemoryHash,
          candidates: s.candidates,
          task: s.task,
        };
      },
    },
    {
      description: {
        name: "generate_source_page",
        description:
          "编译一个已导入源码页面，生成模拟数据和候选；须先审核理解与上一页",
        args: { pageId: "string" },
        required: ["pageId"],
        approval: true,
      },
      run: (c, a) =>
        run(c, async () => {
          const s = await service.generate(c.projectId, a.pageId);
          if (s.task?.state === "waiting-input") throw new NeedsInputError();
          if (s.task?.state === "failed") throw new Error(s.task.message);
          return { task: s.task, versionId: s.candidates[a.pageId] };
        }),
    },
    {
      description: {
        name: "edit_source_page",
        description: "按要求修改当前版本源码副本并重新编译候选，原仓库不变",
        args: { versionId: "string", change: "string" },
        required: ["versionId", "change"],
        approval: true,
      },
      run: (c, a) =>
        run(c, () => service.edit(c.projectId, a.versionId, a.change)),
    },
  ];
}
