import { parse } from "@vue/compiler-sfc";

/** Initial runtime adaptation may change scripts, never the authored presentation. */
export function assertSourceVisualsUnchanged(
  path: string,
  before: string,
  after: string,
) {
  if (before === after) return;
  if (/\.(css|scss|sass|less|styl|svg)$/.test(path))
    throw Error(`模拟适配不能修改原样式或素材：${path}`);
  if (!path.endsWith(".vue")) return;
  const signature = (source: string) => {
    const parsed = parse(source, { filename: path });
    if (parsed.errors.length) throw Error(`原组件格式无效：${path}`);
    const block = (value: any) =>
      value ? { content: value.content, attrs: value.attrs } : null;
    return JSON.stringify({
      template: block(parsed.descriptor.template),
      styles: parsed.descriptor.styles.map(block),
    });
  };
  if (signature(before) !== signature(after))
    throw Error(`模拟适配必须保留原模板和CSS，只修改业务脚本：${path}`);
}
export const sourceAdaptationRules = `原组件原生渲染：已有template、CSS、图标、组件事件和响应式规则就是交付底稿，不返回HTML，不重建DOM，不改template或style。只能修改已提供文件的业务script和模拟配置。优先保留原事件处理，仅把后端读取/写入改为当前前端共享数据。普通页默认可操作，登录/实名/权限前置状态通过虚构数据或script替换满足，不把真实凭据、接口故障带入原型。必填、格式和明确的业务规则仍需保留。静态成功响应不能替代新增/编辑/删除后的数据变化；列表返回、重新查询、编辑回显必须使用同一份前端仓库。源码和已授权浏览器是判断业务的依据；任何接口/实现细节由你自行解决，禁止向产品经理索要源码、接口或缩减验收。`;

/** Model context contains runtime logic and selector hints, not duplicate CSS/template bodies. */
export function sourceRuntimeExcerpt(path: string, source: string) {
  if (!path.endsWith(".vue")) return source;
  const { descriptor } = parse(source, { filename: path });
  const scripts = [descriptor.script, descriptor.scriptSetup]
    .filter(Boolean)
    .map((b) => b!.content)
    .join("\n");
  const selectors = [
    ...new Set(
      (descriptor.template?.content || "").match(
        /(?:id|class|@click|@submit(?:\.prevent)?|v-model(?:\.[\w]+)?|v-if)=["'][^"']+["']/g,
      ) || [],
    ),
  ].join("\n");
  return `脚本（保留原template/style）：\n${scripts}\n原控件绑定索引：\n${selectors.slice(0, 2500)}`;
}

/** Seed an existing route sample only when source explicitly reads the same route storage key. */
export function routeStorageSeeds(files: { path: string; source: string }[]) {
  const samples = files.filter((f) =>
    /(?:routers?|routes)\.sample\.json$/.test(f.path),
  );
  if (samples.length !== 1) return {};
  let data: unknown;
  try {
    data = JSON.parse(samples[0].source);
  } catch {
    return {};
  }
  if (
    !Array.isArray(data) ||
    !data.every((r) => r && typeof r.name === "string")
  )
    return {};
  const result: {
    session?: Record<string, string>;
    local?: Record<string, string>;
  } = {};
  for (const file of files)
    for (const match of file.source.matchAll(
      /\b(sessionStorage|localStorage)\.getItem\(\s*['"]([^'"]*[Rr]outes[^'"]*)['"]\s*\)/g,
    )) {
      const kind = match[1] === "sessionStorage" ? "session" : "local";
      (result[kind] ??= {})[match[2]] = JSON.stringify(data);
    }
  return result;
}
