import {
  addGatePages,
  discoverGates,
  type GateScenario,
} from "./gate-scenarios.js";
import { describePage } from "./page-description.js";
import {
  readdirSync,
  readFileSync,
  lstatSync,
  realpathSync,
  mkdirSync,
  rmSync,
} from "node:fs";
import { join, extname, relative } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { atomicWrite, projectPath } from "../projects/storage.js";

import type { SourcePage } from "../contracts/source-project.js";
export type { SourcePage } from "../contracts/source-project.js";
import { organizePages, relationshipVersion } from "./page-relationships.js";
export interface SourceSnapshot {
  id: string;
  name: string;
  createdAt: string;
  root: string;
  files: { path: string; hash: string; bytes: number }[];
  pages: SourcePage[];
  relationshipVersion?: number;
  styles: string[];
  layout?: string;
  warnings: string[];
  gates?: GateScenario[];
}
const extensions = new Set([
  ".vue",
  ".js",
  ".ts",
  ".jsx",
  ".tsx",
  ".css",
  ".json",
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".woff",
  ".woff2",
  ".ttf",
  ".ico",
]);
const excluded =
  /^(?:\.|node_modules$|dist$|build$|coverage$)|(?:secret|credential|private[-_]?key|config\.local)/i;
export function importSource(
  source: string,
  workspace: string,
): SourceSnapshot {
  const root = realpathSync(source);
  const pkgPath = join(root, "package.json");
  if (lstatSync(pkgPath).isSymbolicLink())
    throw new Error("package.json 不允许符号链接");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  if (
    !/^[~^]?3\./.test(pkg.dependencies?.vue ?? pkg.devDependencies?.vue ?? "")
  )
    throw new Error("当前支持 Vue 3 项目，请选择包含 package.json 的前端目录");
  const id = randomUUID();
  const target = projectPath(workspace, `source-project/${id}`);
  mkdirSync(target, { recursive: true });
  const result: SourceSnapshot = {
    id,
    name: String(pkg.name || "本地项目"),
    root,
    createdAt: new Date().toISOString(),
    files: [],
    pages: [],
    styles: [],
    warnings: [],
  };
  let bytes = 0;
  try {
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isSymbolicLink() || excluded.test(entry.name)) continue;
        const input = join(dir, entry.name),
          path = relative(root, input).split("\\").join("/");
        if (entry.isDirectory()) {
          walk(input);
          continue;
        }
        if (!entry.isFile() || !extensions.has(extname(path))) continue;
        const size = lstatSync(input).size;
        if (size > 8 * 1024 * 1024) {
          result.warnings.push(`跳过过大文件：${path}`);
          continue;
        }
        if (result.files.length >= 3000 || bytes + size > 80 * 1024 * 1024)
          throw new Error("源码超过导入限制（3000 文件 / 80 MB）");
        const content = readFileSync(input);
        bytes += content.length;
        atomicWrite(projectPath(target, path), content);
        result.files.push({
          path,
          hash: createHash("sha256").update(content).digest("hex"),
          bytes: content.length,
        });
        if (
          /^src\/(?:views|pages)\/.*\.vue$/.test(path) &&
          !path.includes("/components/")
        ) {
          const name = path
            .split("/")
            .at(-1)!
            .replace(/\.vue$/, "");
          const text = content.toString("utf8");
          const title =
            text.match(/<h[12][^>]*>\s*([^<{]+)</)?.[1]?.trim() || name;
          result.pages.push({
            id: createHash("sha256").update(path).digest("hex").slice(0, 16),
            file: path,
            ...describePage(text, title),
            route: "/" + name,
          });
        }
      }
    };
    // Only application sources and public assets; never repository tooling/configuration.
    for (const directory of ["src", "public"]) {
      const path = join(root, directory);
      try {
        if (lstatSync(path).isDirectory() && !lstatSync(path).isSymbolicLink())
          walk(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    if (!result.pages.length)
      throw new Error("未找到 src/views 或 src/pages 下的 Vue 页面");
    const routerFile = result.files.find((f) =>
      /^src\/router\/(?:index|routes)\.[jt]s$/.test(f.path),
    );
    if (routerFile) {
      const router = readFileSync(projectPath(target, routerFile.path), "utf8");
      for (const page of result.pages) {
        const stem = page.file.split("/").at(-1)!.replace(".vue", "");
        const escaped = stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const symbol = router.match(
          new RegExp(`(?:const|import)\\s+(\\w+)[^\\n]*[/'\"]${escaped}\\.vue`),
        )?.[1];
        if (!symbol) continue;
        const route =
          router.match(
            new RegExp(
              `path:\\s*['\"]([^'\"]+)['\"][^}]*component:\\s*${symbol}\\b`,
            ),
          )?.[1] ||
          router.match(new RegExp(`['\"]([^'\"]+)['\"]:\\s*${symbol}\\b`))?.[1];
        if (route && !route.includes(":"))
          page.route = "/" + route.replace(/^\//, "");
      }
    }
    result.layout = result.files.find(
      (f) => f.path === "src/layouts/MainLayout.vue",
    )?.path;
    const main = result.files.find((f) => /^src\/main\.[jt]s$/.test(f.path));
    if (main) {
      const text = readFileSync(projectPath(target, main.path), "utf8");
      result.styles = [
        ...text.matchAll(
          /import\s+['"]([^'"]+\.(?:css|scss|sass|less|styl))['"]/g,
        ),
      ].map((m) => (m[1].startsWith("./") ? "src/" + m[1].slice(2) : m[1]));
    }
    addGatePages(
      result,
      discoverGates(result, (file) =>
        readFileSync(projectPath(target, file), "utf8"),
      ),
    );
    result.pages = organizePages(result.pages, result.files, (file) =>
      readFileSync(projectPath(target, file), "utf8"),
    );
    result.relationshipVersion = relationshipVersion;
    atomicWrite(
      projectPath(target, "manifest.json"),
      JSON.stringify(result, null, 2),
    );
    return result;
  } catch (error) {
    rmSync(target, { recursive: true, force: true });
    throw error;
  }
}
export function snapshotDirectory(workspace: string, snapshot: SourceSnapshot) {
  if (!/^[a-f0-9-]{36}$/.test(snapshot.id)) throw new Error("无效源码快照");
  return projectPath(workspace, `source-project/${snapshot.id}`);
}
