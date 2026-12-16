import { parse, serialize } from "parse5";
import { independentInstructions, independentResult } from "./independent.js";
import { pageOutline, patchChunk } from "./independent-repair.js";
import { scenarioInstructions } from "../contracts/prototype-scenarios.js";
import type { PageFoundation, FoundationOrigin } from "./page-foundation.js";

/** The model never receives the stylesheet or returns the full document. */
export function foundationRegions(html: string) {
  const tree = parse(html, { sourceCodeLocationInfo: true });
  const regions: {
    id: string;
    start: number;
    end: number;
    html: string;
    label: string;
  }[] = [];
  function visit(n: any) {
    if (["head", "script", "style"].includes(n.tagName)) return;
    const loc = n.sourceCodeLocation;
    const id = n.attrs?.find((a: any) => a.name === "data-pf")?.value;
    if (
      id &&
      n.tagName !== "body" &&
      loc &&
      loc.endOffset - loc.startOffset <= 9000
    ) {
      const htmlPart = html.slice(loc.startOffset, loc.endOffset);
      regions.push({
        id,
        start: loc.startOffset,
        end: loc.endOffset,
        html: htmlPart,
        label: pageOutline(htmlPart).slice(0, 500),
      });
      return;
    }
    for (const child of n.childNodes || []) visit(child);
  }
  visit(tree);
  return regions;
}
export async function generateFromFoundation(
  foundation: PageFoundation,
  origin: FoundationOrigin,
  context: string,
  ask: (prompt: string, technical: boolean) => Promise<any>,
  progress: (message: string) => void,
) {
  const regions = foundationRegions(foundation.html);
  if (!regions.length) throw Error("页面底稿没有可复用结构，请重新采集当前页");
  progress("已保留原页面外观，正在定位需要补齐的交互区域");
  const guide = `当前任务是给已有DOM/CSS底稿接入前端演示交互，禁止整页重画。原站JS已移除，底稿只保留外观。保留布局/样式/class/data-pf；仅为缺失表单、空列表模板、公共拦截影响和需要绑定的控件修改最小局部。模型自行补齐虚构数据，不向用户索要接口。源码是业务依据，不恢复接口、鉴权或登录。已有页面用Produck.go关联。\n当前页业务依据摘要（节选，缺失的实现细节自主模拟）：${context.slice(0, 9000)}`;
  const index = regions.map((r) => ({
    id: r.id,
    characters: r.html.length,
    label: r.label.slice(0, 220),
  }));
  const groups: (typeof index)[] = [];
  for (const item of index) {
    if (
      !groups.length ||
      JSON.stringify(groups.at(-1)).length + JSON.stringify(item).length > 10000
    )
      groups.push([]);
    groups.at(-1)!.push(item);
  }
  const selected: string[] = [];
  for (const group of groups) {
    const plan = await ask(
      `PRODUCK_INDEPENDENT_REUSE_PLAN\n${guide}\n只返回 {"regions":[需要查看或补齐的区域id]}。这是当前页的部分区域索引，选择其中相关区域；不需要修改结构也选出需要绑定交互的区域。不要返回HTML或JS。\n结构索引：${JSON.stringify(group)}`,
      false,
    );
    if (
      !Array.isArray(plan?.regions) ||
      new Set(plan.regions).size !== plan.regions.length ||
      plan.regions.some((id: unknown) => !group.some((r) => r.id === id))
    )
      throw Error("底稿区域定位无效，原页面保持不变，可重试");
    selected.push(...plan.regions);
  }
  let html = foundation.html;
  const changes: { start: number; end: number; text: string }[] = [];
  const bindingNotes: string[] = [];
  for (const id of selected) {
    const region = regions.find((r) => r.id === id)!;
    progress(
      `保留原样式，补齐局部结构 ${changes.length + 1}/${selected.length}`,
    );
    const answer = await ask(
      `PRODUCK_INDEPENDENT_REUSE_PATCH\n${guide}\n只返回 {"patches":[{"before":"本片段唯一原文","after":"局部HTML"}],"bindings":"此区域需要的控件选择器、字段、模板和事件，最多2000字"}。仅补缺失结构：保留现有样式class；重复记录克隆现有模板；不要删除页面主体，不返回script/style/完整HTML。无需改结构返回空patches。后续单独写交互脚本。\n区域 ${id}：\n${region.html}`,
      true,
    );
    const updated = patchChunk(region.html, answer?.patches);
    if (/<(?:script|style|html|head|body)\b/i.test(updated))
      throw Error("底稿补丁只能修改局部结构，不能替换整页或原样式");
    changes.push({ ...region, text: updated });
    bindingNotes.push(
      `${id}: ${String(answer.bindings || "").slice(0, 2000)}\n${pageOutline(updated).slice(0, 2200)}`,
    );
  }
  for (const c of changes.sort((a, b) => b.start - a.start))
    html = html.slice(0, c.start) + c.text + html.slice(c.end);
  progress("原页面结构已保留，正在接入列表、表单与页面跳转");
  const answer = await ask(
    `PRODUCK_INDEPENDENT_REUSE_BIND\n${guide}\n${independentInstructions.split("\n").slice(1).join("\n")}\n底稿已经由程序保存，绝对不要返回html。只返回 {"script":"给现有DOM绑定事件和前端数据的普通JavaScript","entities":[前端演示实体],"scenarios":[测试],"previewRoute":"可选验收路由"}。不整体替换body/main，不重新创建整页，不改已有CSS；从原行/卡片克隆数据模板，动态显示用户真实填写内容。原站事件已清除，所有当前可见主要操作都需要绑定，表单保留required/pattern校验。所有原有网络请求、身份权限均不用实现。脚本使用addEventListener并以Produck前端数据方法读写，切页保留、刷新重置。新增已存在页面直接跳转该页；只有缺失的弹窗可使用之前补齐的局部。\n${scenarioInstructions}\n控件索引：${pageOutline(html).slice(0, 6000)}\n区域交互说明（摘要）：${bindingNotes.join("\n").slice(0, 8000)}`,
    true,
  );
  if (
    typeof answer?.script !== "string" ||
    !answer.script.trim() ||
    answer.html !== undefined ||
    /<\/script/i.test(answer.script)
  )
    throw Error("请返回绑定现有页面的交互脚本，不能重新输出整页");
  html = html.replace(
    /<\/body\s*>/i,
    () => `<script>${answer.script}</script></body>`,
  );
  // Parse here to ensure a single document, then validate using the normal offline contract.
  const result = independentResult(
    { ...answer, html: serialize(parse(html)) },
    undefined,
    false,
    true,
  );
  result.independent.foundation = origin;
  return result;
}
