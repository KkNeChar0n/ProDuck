import {
  previewCookieBootstrap,
  previewRuntimeBootstrap,
} from "../prototypes/preview-environment.js";
import { expandGlobs } from "./glob-imports.js";
import {
  discoverGates,
  gateStateSeeds,
  removeGateMarkup,
  removeGateImports,
} from "./gate-scenarios.js";
export const sourceRuntimeVersion = "prepared-demo-state-5";
import { createOfflineApi, type DemoData } from "./offline-api.js";
import { installOfflineClient } from "./offline-browser.js";
import { prototypeCsp } from "../prototypes/policy.js";
import { build, type Plugin } from "esbuild";
import {
  parse,
  compileScript,
  compileStyle,
  compileTemplate,
} from "@vue/compiler-sfc";
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve, extname } from "node:path";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { projectPath } from "../projects/storage.js";
import type { SourceSnapshot, SourcePage } from "./snapshot.js";
const require = createRequire(import.meta.url);
const vendors = new Set([
  "vue",
  "vue-router",
  "pinia",
  "axios",
  "chart.js",
  "qrcode",
  "js-cookie",
  "file-saver",
  "@fortawesome/fontawesome-free",
]);
export interface SourceMocks {
  demo?: DemoData;
  stores?: Record<string, Record<string, unknown>>;
  responses: { url: string; method?: string; data: unknown }[];
  session?: Record<string, string>;
  local?: Record<string, string>;
}
export interface CompiledPage {
  html: string;
  elements: Record<
    string,
    { file: string; tag: string; line?: number; snippet?: string }
  >;
  files: string[];
}
export async function compilePage(
  root: string,
  snapshot: SourceSnapshot,
  page: SourcePage,
  mocks: SourceMocks,
  overrides: Record<string, string> = {},
): Promise<CompiledPage> {
  const files = new Set(snapshot.files.map((f) => f.path));
  for (const path of Object.keys(overrides))
    if (!files.has(path) || !/\.(vue|js|ts|css|json)$/.test(path))
      throw new Error(`不允许修改文件：${path}`);
  const read = (path: string) => {
    const original = readFileSync(projectPath(root, path));
    if (
      createHash("sha256").update(original).digest("hex") !==
      snapshot.files.find((f) => f.path === path)?.hash
    )
      throw new Error(`源码快照已被外部修改：${path}，请重新导入`);
    return overrides[path] ?? original.toString("utf8");
  };
  const gates = snapshot.gates ?? discoverGates(snapshot, read);
  const seeds =
    page.kind === "gate" ? [] : gateStateSeeds(snapshot, read, gates);
  const isolatedGates =
    page.kind === "gate"
      ? gates
      : gates.filter((g) => seeds.some((s) => s.gate === g.file));
  const transform = (code: string, file: string) => {
    // A dedicated scene owns its dialog. Ordinary pages retain all prerequisite logic.
    if (isolatedGates.length && file === snapshot.layout)
      code = removeGateImports(code, isolatedGates);
    return expandGlobs(code, file, [...files]);
  };
  const elements: CompiledPage["elements"] = {},
    used = new Set<string>(),
    styles: string[] = [];
  const asset = (path: string) => {
    const types: Record<string, string> = {
      ".svg": "image/svg+xml",
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".webp": "image/webp",
      ".gif": "image/gif",
      ".woff": "font/woff",
      ".woff2": "font/woff2",
      ".ttf": "font/ttf",
      ".ico": "image/x-icon",
    };
    return `data:${types[extname(path)] || "application/octet-stream"};base64,${readFileSync(path).toString("base64")}`;
  };
  const inlineCss = (css: string, directory: string) => {
    if (/@import\s/i.test(css))
      throw new Error("暂不支持 CSS @import，请从入口显式导入样式");
    return css.replace(
      /url\(\s*(['"]?)([^)'"\s]+)\1\s*\)/g,
      (all, q, url: string) => {
        if (url.startsWith("data:") || url.startsWith("#")) return all;
        const path = resolve(directory, url.split(/[?#]/)[0]);
        if (
          !path.startsWith(root + "/") &&
          !path.startsWith(
            dirname(
              require.resolve("@fortawesome/fontawesome-free/package.json"),
            ) + "/",
          )
        )
          throw new Error(`样式素材越界：${url}`);
        if (!existsSync(path)) throw new Error(`找不到样式素材：${url}`);
        return `url("${asset(path)}")`;
      },
    );
  };
  const router = `import {createRouter,createMemoryHistory} from 'vue-router'; import Page from ${JSON.stringify(page.kind === "gate" ? "produck-gate" : "@/" + page.file.slice(4))}; ${snapshot.layout ? `import Layout from ${JSON.stringify("@/" + snapshot.layout.slice(4))};` : ""}
const route={path:${JSON.stringify(page.route)},name:${JSON.stringify(page.routeName ?? page.route.slice(1))},component:Page,meta:{title:${JSON.stringify(page.title)}}};
const linkedRoutes=${JSON.stringify(snapshot.pages.filter((p) => p.id !== page.id && p.kind !== "gate").map((p) => ({ path: p.route, name: p.routeName ?? p.route.slice(1) })))};
const router=createRouter({history:createMemoryHistory(),routes:[...linkedRoutes,${snapshot.layout ? `{path:'/',component:Layout,children:[route]}` : "route"}]});
const originalAddRoute=router.addRoute.bind(router);router.addRoute=(...args)=>{const added=args[args.length-1];if(added?.component&&typeof added.path==='string')for(const linked of linkedRoutes)if(linked.path.toLowerCase()===added.path.toLowerCase()&&router.hasRoute(linked.name))router.removeRoute(linked.name);return originalAddRoute(...args)};
router.afterEach(to=>{window.__produckCurrentRoute=to.fullPath;window.dispatchEvent(new CustomEvent('produck-route-observed',{detail:to.fullPath}))});
router.beforeEach(to=>{if(to.name!==${JSON.stringify(page.routeName ?? page.route.slice(1))}&&!to.matched.some(record=>record.components?.default)){window.parent.postMessage({type:'produck-route',route:to.fullPath},'*');return false}}); window.addEventListener('message',event=>{if(event.source!==window.parent||event.data?.type!=='produck-route-context')return;try{const url=new URL(event.data.route,'https://prototype.invalid');const route=url.hash.startsWith('#/')?url.hash.slice(1):url.pathname+url.search;const query=Object.fromEntries(new URLSearchParams(route.split('?')[1]||''));const target=router.resolve({path:route.split('?')[0]});router.replace({path:target.name===${JSON.stringify(page.routeName ?? page.route.slice(1))}?target.path:router.currentRoute.value.path,query})}catch{}}); export default router;`;
  const mocksJson = JSON.stringify(mocks).replace(/</g, "\\u003c");
  const axios = `import axios from ${JSON.stringify(require.resolve("axios/dist/browser/axios.cjs"))};
axios.defaults.adapter=async config=>{const url=new URL(String(config.url||''),'https://produck-preview.invalid');for(const [k,v] of Object.entries(config.params||{}))if(v!==undefined&&v!==null)url.searchParams.set(k,String(v));const result=await window.__produckOfflineRequest(url.href,String(config.method||'get'),config.data);return {data:result,status:200,statusText:'OK',headers:{},config,request:{responseType:config.responseType}}}; export default axios; export const {AxiosError,CancelToken,isCancel,isAxiosError}=axios;`;
  const plugin: Plugin = {
    name: "produck-source",
    setup(b) {
      b.onResolve({ filter: /.*/ }, (args) => {
        if (
          args.path === "produck-gate" ||
          args.path === "produck-entry" ||
          args.path === "produck-router" ||
          args.path === "produck-axios"
        )
          return { path: args.path, namespace: "virtual" };
        if (args.namespace === "source" || args.namespace === "virtual") {
          if (args.path.startsWith("produck-asset:")) {
            const [, mode, ...parts] = args.path.split(":");
            const file = parts.join(":");
            if (!files.has(file) || !["raw", "url"].includes(mode))
              throw new Error("glob 素材不属于快照");
            return {
              path: file,
              namespace: mode === "raw" ? "glob-raw" : "glob-url",
            };
          }
          if (args.path.startsWith("/") && files.has(args.path.slice(1)))
            return { path: args.path.slice(1), namespace: "source" };
          if (args.path === "axios")
            return { path: "produck-axios", namespace: "virtual" };
          if (
            /^(?:@\/router(?:\/index)?|\.\.?\/.*router(?:\/index)?)$/.test(
              args.path,
            )
          )
            return { path: "produck-router", namespace: "virtual" };
          if (args.path.startsWith("@/") || args.path.startsWith(".")) {
            const base = args.path.startsWith("@/")
              ? "src/" + args.path.slice(2)
              : resolve("/", dirname(args.importer), args.path).slice(1);
            const path = [
              base,
              base + ".js",
              base + ".ts",
              base + ".vue",
              base + "/index.js",
              base + "/index.ts",
            ].find((p) => files.has(p));
            if (!path)
              throw new Error(
                `找不到源码依赖：${args.importer} → ${args.path}`,
              );
            return { path, namespace: "source" };
          }
          if (
            args.path.startsWith("/") &&
            args.path === require.resolve("axios/dist/browser/axios.cjs")
          )
            return { path: args.path };
          const vendor = args.path.startsWith("@")
            ? args.path.split("/").slice(0, 2).join("/")
            : args.path.split("/")[0];
          if (!vendors.has(vendor))
            throw new Error(`尚不支持依赖 ${args.path}（${args.importer}）`);
          if (args.path.endsWith(".css"))
            return {
              path: require.resolve(args.path),
              namespace: "vendor-css",
            };
          return {
            path: require.resolve(
              args.path === "vue"
                ? "vue/dist/vue.runtime.esm-bundler.js"
                : args.path === "qrcode"
                  ? "qrcode/lib/browser.js"
                  : args.path,
            ),
          };
        }
        return undefined;
      });
      for (const ns of ["glob-raw", "glob-url"])
        b.onLoad({ filter: /.*/, namespace: ns }, (args) => {
          used.add(args.path);
          const text = read(args.path);
          return {
            contents:
              "export default " +
              JSON.stringify(
                ns === "glob-raw" ? text : asset(projectPath(root, args.path)),
              ),
            loader: "js",
          };
        });
      b.onLoad({ filter: /.*/, namespace: "virtual" }, (args) => ({
        contents:
          args.path === "produck-gate"
            ? `import {h,ref} from 'vue';import Gate from ${JSON.stringify("@/" + page.file.slice(4))};export default {setup(){const open=ref(true);return ()=>h('section',[h('button',{onClick:()=>open.value=true},'重新打开独立拦截场景'),h(Gate,{standalone:true,${JSON.stringify(page.gateProp ?? "modelValue")}:open.value,${JSON.stringify("onUpdate:" + (page.gateProp ?? "modelValue"))}:v=>open.value=v})])}};`
            : args.path === "produck-router"
              ? router
              : args.path === "produck-axios"
                ? axios
                : `import {createApp,h} from 'vue';import {createPinia} from 'pinia';import {RouterView} from 'vue-router';import router from 'produck-router';${snapshot.styles.map((s) => `import ${JSON.stringify(s.startsWith("src/") ? "@/" + s.slice(4) : s)};`).join("")}const app=createApp({render:()=>h(RouterView)});const pinia=createPinia();pinia.use(({store})=>{const states=${JSON.stringify(page.kind === "gate" ? {} : (mocks.stores ?? {}))};if(states[store.$id])store.$patch(states[store.$id]);const seeds=${JSON.stringify(seeds)};for(const seed of seeds.filter(s=>s.store===store.$id)){let target=store;for(const key of seed.path.slice(0,-1)){if(!target[key]||typeof target[key]!=='object')target[key]={};target=target[key]}target[seed.path.at(-1)]=seed.value}});app.use(pinia);app.use(router);app.config.errorHandler=e=>window.dispatchEvent(new CustomEvent('produck-runtime-note',{detail:String(e)}));router.push(window.__produckInitialRoute||${JSON.stringify(page.route)}).then(()=>{app.mount('#app');window.__produckMounted=true});`,
        loader: "js",
      }));
      b.onLoad({ filter: /.*/, namespace: "vendor-css" }, (args) => {
        styles.push(
          inlineCss(readFileSync(args.path, "utf8"), dirname(args.path)),
        );
        return { contents: "", loader: "js" };
      });
      b.onLoad({ filter: /.*/, namespace: "source" }, (args) => {
        used.add(args.path);
        const extension = extname(args.path);
        if (extension === ".css") {
          styles.push(
            inlineCss(read(args.path), dirname(projectPath(root, args.path))),
          );
          return { contents: "", loader: "js" };
        }
        if (extension === ".vue") {
          let text = read(args.path),
            counter = 0;
          // Limit instrumentation to the SFC template block; scripts remain untouched.
          const initial = parse(text, { filename: args.path });
          if (initial.descriptor.template) {
            const template = initial.descriptor.template;
            const patched = removeGateMarkup(
              template.content,
              args.path === snapshot.layout ? isolatedGates : [],
            )
              .replace(
                /<([A-Za-z][\w-]*)(?=[\s/>])/g,
                (tag, name, offset: number) => {
                  if (
                    [
                      "template",
                      "slot",
                      "router-view",
                      "RouterView",
                      "transition",
                      "Transition",
                      "KeepAlive",
                      "Teleport",
                    ].includes(name)
                  )
                    return tag;
                  const id =
                    "src-" +
                    createHash("sha256")
                      .update(args.path + ":" + counter++)
                      .digest("hex")
                      .slice(0, 16);
                  elements[id] = {
                    file: args.path,
                    tag: name,
                    line: text
                      .slice(0, template.loc.start.offset + offset)
                      .split("\n").length,
                    snippet: template.content.slice(offset, offset + 400),
                  };
                  return (
                    tag + ` data-produck-source="${id}" data-produck-id="${id}"`
                  );
                },
              )
              .replace(
                /\b(src|href)=(['"])(\/[^'"]+)\2/g,
                (all, key, q, url: string) =>
                  files.has("public" + url)
                    ? `${key}=${q}${asset(projectPath(root, "public" + url))}${q}`
                    : all,
              );
            text =
              text.slice(0, template.loc.start.offset) +
              patched +
              text.slice(template.loc.end.offset);
          }
          const { descriptor, errors } = parse(text, { filename: args.path });
          if (errors.length)
            throw new Error(`${args.path}: ${errors.join("; ")}`);
          const id = createHash("sha256")
            .update(args.path)
            .digest("hex")
            .slice(0, 10);
          for (const style of descriptor.styles) {
            if (style.lang && style.lang !== "css")
              throw new Error(`${args.path}: 暂不支持 ${style.lang}`);
            const output = compileStyle({
              source: style.content,
              filename: args.path,
              id: "data-v-" + id,
              scoped: style.scoped,
            });
            if (output.errors.length) throw new Error(output.errors.join(";"));
            styles.push(
              inlineCss(output.code, dirname(projectPath(root, args.path))),
            );
          }
          if (
            [
              descriptor.template,
              descriptor.script,
              descriptor.scriptSetup,
              ...descriptor.styles,
            ].some((block) => block?.src)
          )
            throw new Error(`${args.path}: 暂不支持外部 SFC 块 src`);
          const compiled =
            descriptor.script || descriptor.scriptSetup
              ? compileScript(descriptor, {
                  id,
                  inlineTemplate: !!descriptor.scriptSetup,
                  genDefaultAs: "__component",
                })
              : { content: "const __component={};" };
          if (!descriptor.scriptSetup && descriptor.template) {
            const template = compileTemplate({
              source: descriptor.template.content,
              filename: args.path,
              id,
              scoped: descriptor.styles.some((s) => s.scoped),
            });
            if (template.errors.length)
              throw new Error(`${args.path}: ${template.errors.join(";")}`);
            compiled.content +=
              "\n" +
              template.code.replace(
                "export function render",
                "function render",
              ) +
              "\n__component.render=render;";
          }
          return {
            contents:
              transform(compiled.content, args.path) +
              `\n__component.__scopeId='data-v-${id}';export default __component;`,
            loader:
              descriptor.scriptSetup?.lang === "ts" ||
              descriptor.script?.lang === "ts"
                ? "ts"
                : "js",
          };
        }
        if ([".js", ".ts", ".json"].includes(extension))
          return {
            contents:
              extension === ".json"
                ? read(args.path)
                : transform(read(args.path), args.path),
            loader: extension.slice(1) as "js" | "ts" | "json",
          };
        return {
          contents: `export default ${JSON.stringify(asset(projectPath(root, args.path)))}`,
          loader: "js",
        };
      });
    },
  };
  const result = await build({
    stdin: { contents: "import 'produck-entry'", resolveDir: root },
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    minify: true,
    plugins: [plugin],
    define: {
      "process.env.NODE_ENV": '"production"',
      __VUE_OPTIONS_API__: "true",
      __VUE_PROD_DEVTOOLS__: "false",
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false",
      "import.meta.env": "{}",
    },
    logLevel: "silent",
  });
  const offlineBootstrap = `(${installOfflineClient.toString()})((${createOfflineApi.toString()})(${mocksJson}.responses,${mocksJson}.demo));`;
  const bootstrap = `if(!Object.hasOwn(document,"cookie")){${previewCookieBootstrap}}${previewRuntimeBootstrap}(()=>{const mocks=${mocksJson};for(const [key,seed]of [['sessionStorage',mocks.session],['localStorage',mocks.local]]){const data={...seed};Object.defineProperty(window,key,{value:{getItem:k=>data[k]??null,setItem:(k,v)=>data[k]=String(v),removeItem:k=>delete data[k],clear:()=>Object.keys(data).forEach(k=>delete data[k]),key:i=>Object.keys(data)[i]??null,get length(){return Object.keys(data).length}}})}window.addEventListener('produck-navigation-note',e=>{const el=document.getElementById('produck-notice');el.textContent=String(e.detail);el.hidden=false});window.addEventListener('produck-runtime-note',e=>{const el=document.getElementById('produck-notice');el.textContent=String(e.detail);el.hidden=false});const bind=()=>{const counts={};document.querySelectorAll('[data-produck-source]').forEach(el=>{const base=el.getAttribute('data-produck-source');const n=counts[base]||0;counts[base]=n+1;const id=base+(n?'--'+n:'');if(el.getAttribute('data-produck-id')!==id)el.setAttribute('data-produck-id',id)})};new MutationObserver(bind).observe(document.getElementById('app'),{childList:true,subtree:true});window.addEventListener('unhandledrejection',e=>window.dispatchEvent(new CustomEvent('produck-runtime-note',{detail:String(e.reason)})));})();`;
  const safe = (s: string) => s.replace(/<\/script/gi, "<\\/script");
  return {
    html: `<!doctype html><html data-produck-runtime="${sourceRuntimeVersion}"><head><meta http-equiv="Content-Security-Policy" content="${prototypeCsp}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${styles.join("\n").replace(/<\/style/gi, "")}</style></head><body><div id="app"></div><div id="produck-offline-banner" style="position:fixed;bottom:8px;left:8px;z-index:2147483646;max-width:420px;pointer-events:none;background:#eef3e8;color:#43553c;padding:6px 8px;border-radius:5px;font:12px sans-serif">演示数据仅在当前原型中生效，整体刷新后恢复</div><div id="produck-notice" hidden style="position:fixed;bottom:8px;right:8px;z-index:2147483647;max-width:450px;background:#fff3d6;padding:8px;font:12px sans-serif"></div><script id="produck-demo-config" type="application/json">${mocksJson}</script><script>${safe(offlineBootstrap)}</script><script>${safe(bootstrap)}</script><script>${safe(result.outputFiles![0].text)}</script></body></html>`,
    elements,
    files: [...used],
  };
}
