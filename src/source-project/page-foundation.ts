/** A visual shell contains presentation only, never the original application's code. */
export interface PageFoundation {
  html: string;
  nodes: number;
  viewport: { width: number; height: number };
  notes: string[];
}
export interface FoundationOrigin {
  kind: "browser" | "source" | "source-native" | "generated";
  nodes: number;
  notes: string[];
}

/** Serialized into an isolated renderer or the authorized reference tab. Read-only. */
export function capturePageFoundation(
  assets: Record<string, string> = {},
): PageFoundation {
  const notes = new Set<string>();
  const rules: string[] = [];
  const styles = new Map<string, string>();
  let nodes = 0;
  const escape = (value: string) =>
    value
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  const safeAsset = (url: string, base = location.href) => {
    if (
      /^data:image\/(png|jpeg|webp|gif|svg\+xml);/i.test(url) ||
      /^data:(font\/|application\/(font|x-font|vnd.ms-fontobject))/i.test(url)
    )
      return url;
    try {
      return assets[new URL(url, base).href] || "";
    } catch {
      return "";
    }
  };
  const cssUrls = (value: string, base = location.href) =>
    value.replace(/url\(\s*(["']?)(.*?)\1\s*\)/gi, (_, _q, url: string) => {
      if (url.startsWith("#")) return `url("${url}")`;
      const data = safeAsset(url, base);
      if (!data) notes.add("部分图片或字体未能内联，需按页面效果补充。");
      return data ? `url("${data}")` : "none";
    });
  const properties =
    "display position box-sizing width height min-width max-width min-height max-height margin-top margin-right margin-bottom margin-left padding-top padding-right padding-bottom padding-left top right bottom left z-index overflow-x overflow-y opacity visibility color background-color background-image background-size background-position background-repeat background-clip border-top border-right border-bottom border-left border-radius box-shadow outline font-family font-size font-weight font-style line-height letter-spacing text-align text-decoration text-transform text-overflow white-space word-break overflow-wrap vertical-align list-style-type list-style-position table-layout border-collapse border-spacing flex-direction flex-wrap flex-grow flex-shrink flex-basis align-items align-self align-content justify-content justify-items justify-self gap row-gap column-gap grid-template-columns grid-template-rows grid-auto-flow order float clear cursor object-fit object-position transform transform-origin fill stroke stroke-width appearance accent-color".split(
      " ",
    );
  const css = (e: Element, pseudo?: string) => {
    const s = getComputedStyle(e, pseudo);
    return properties
      .map((p) => `${p}:${cssUrls(s.getPropertyValue(p))}`)
      .join(";");
  };
  const classFor = (text: string) => {
    let id = styles.get(text);
    if (!id) {
      id = "pf" + styles.size;
      styles.set(text, id);
      rules.push(`.${id}{${text}}`);
    }
    return id;
  };
  // Preserve accessible @font-face definitions, with only already loaded assets.
  const fonts = (items: CSSRuleList, base: string) => {
    for (const rule of Array.from(items)) {
      if (rule.type === CSSRule.FONT_FACE_RULE) {
        const text = cssUrls(rule.cssText, base);
        if (/url\("data:/i.test(text)) rules.push(text);
      } else if ("cssRules" in rule)
        fonts((rule as CSSGroupingRule).cssRules, base);
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      fonts(sheet.cssRules, sheet.href || location.href);
    } catch {
      notes.add("跨域字体样式无法读取，可能使用系统字体。");
    }
  }
  const omit = new Set([
    "SCRIPT",
    "STYLE",
    "LINK",
    "META",
    "BASE",
    "NOSCRIPT",
    "IFRAME",
    "OBJECT",
    "EMBED",
    "TEMPLATE",
  ]);
  const render = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return escape(node.textContent || "");
    if (
      node instanceof Element &&
      ["IFRAME", "OBJECT", "EMBED"].includes(node.tagName.toUpperCase())
    )
      notes.add("嵌入页面无法作为普通结构复用，需要补充该区域。");
    if (!(node instanceof Element) || omit.has(node.tagName.toUpperCase()))
      return "";
    const e = node;
    if (e.shadowRoot)
      notes.add("部分封装组件的内部结构未采集，需要补充该区域。");
    if (e instanceof HTMLCanvasElement)
      notes.add("图表已保留静态外观，交互需接入演示数据。");
    if (
      e instanceof HTMLInputElement &&
      ["password", "hidden"].includes(e.type)
    )
      return "";
    nodes++;
    const ref = `n${nodes}`,
      tag = e.tagName.toLowerCase();
    const classes = [e.getAttribute("class") || "", classFor(css(e))]
      .filter(Boolean)
      .join(" ");
    const attributes: Record<string, string> = {
      "data-pf": ref,
      class: classes,
    };
    const allowed =
      /^(id|name|type|role|title|placeholder|required|pattern|min|max|step|minlength|maxlength|multiple|rows|cols|colspan|rowspan|for|open|viewbox|d|points|x|y|x1|x2|y1|y2|cx|cy|r|rx|ry|width|height|fill|stroke|stroke-width|xmlns|preserveaspectratio|aria-[\w-]+)$/i;
    for (const a of Array.from(e.attributes))
      if (allowed.test(a.name)) attributes[a.name] = a.value;
    if (e instanceof HTMLInputElement) {
      attributes.value = e.value;
      if (e.checked) attributes.checked = "";
      // Current-site permissions are not prototype constraints; readonly is retained for display fields.
      if (e.readOnly) attributes.readonly = "";
    }
    if (e instanceof HTMLOptionElement) {
      attributes.value = e.value;
      if (e.selected) attributes.selected = "";
      if (e.disabled) attributes.disabled = "";
    }
    if (e instanceof HTMLAnchorElement) {
      try {
        const target = new URL(e.href);
        if (target.origin === location.origin)
          attributes.href = target.hash.startsWith("#/")
            ? target.hash
            : "#" + target.pathname + target.search;
      } catch {}
    }
    if (tag === "use") {
      const href = e.getAttribute("href") || e.getAttribute("xlink:href");
      if (href?.startsWith("#")) attributes.href = href;
      else notes.add("外部SVG图标未能内联。");
    }
    if (e instanceof HTMLImageElement || e instanceof HTMLCanvasElement) {
      let data =
        e instanceof HTMLImageElement ? safeAsset(e.currentSrc || e.src) : "";
      if (!data)
        try {
          const canvas = document.createElement("canvas");
          canvas.width =
            e instanceof HTMLImageElement ? e.naturalWidth : e.width;
          canvas.height =
            e instanceof HTMLImageElement ? e.naturalHeight : e.height;
          if (
            canvas.width &&
            canvas.height &&
            canvas.width * canvas.height < 4000000
          ) {
            canvas.getContext("2d")!.drawImage(e, 0, 0);
            data = canvas.toDataURL("image/png");
          }
        } catch {}
      if (data) attributes.src = data;
      else notes.add("部分图片或图表未能内联，需补充素材。");
      attributes.alt = e.getAttribute("alt") || "";
    }
    for (const pseudo of ["::before", "::after"]) {
      const content = getComputedStyle(e, pseudo).content;
      if (content && content !== "none" && content !== "normal")
        rules.push(
          `[data-pf="${ref}"]${pseudo}{${css(e, pseudo)};content:${cssUrls(content)}}`,
        );
    }
    const outputTag = tag === "canvas" ? "img" : tag;
    const attrs = Object.entries(attributes)
      .map(([k, v]) => ` ${k}="${escape(v)}"`)
      .join("");
    if (
      ["input", "img", "br", "hr", "area", "col", "wbr", "source"].includes(
        outputTag,
      )
    )
      return `<${outputTag}${attrs}>`;
    const children =
      e instanceof HTMLTextAreaElement
        ? escape(e.value)
        : Array.from(e.childNodes).map(render).join("");
    return `<${outputTag}${attrs}>${children}</${outputTag}>`;
  };
  const rootClass = classFor(css(document.documentElement));
  const body = render(document.body);
  // Scriptless shell: forms must not navigate even before demo handlers are attached.
  const html = `<!doctype html><html class="${rootClass}"><head><meta charset="utf-8"><style>${rules.join("\n").replace(/<\/style/gi, "<\\/style")}</style></head>${body}</html>`;
  return {
    html,
    nodes,
    viewport: { width: innerWidth, height: innerHeight },
    notes: [...notes],
  };
}
