const { app, BrowserWindow } = require("electron");
const assert = require("node:assert/strict");
(async () => {
  await app.whenReady();
  const { assembleRegions } =
    await import("../dist/prototypes/page-painter.js");
  const make = (color, label) =>
    `<html><head><style>body{padding:7px}button{color:${color}}</style></head><body><button id="button">${label}</button><script>document.getElementById('button').onclick=()=>{document.querySelector('button').textContent+=' clicked';};</script></body></html>`;
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  try {
    await win.loadURL(
      "data:text/html;charset=utf-8," +
        encodeURIComponent(
          assembleRegions("区域", [
            make("rgb(255, 0, 0)", "A"),
            make("rgb(0, 0, 255)", "B"),
          ]),
        ),
    );
    const result = await win.webContents.executeJavaScript(
      `(()=>{const a=document.querySelector('#produck-region-0 button'),b=document.querySelector('#produck-region-1 button');a.click();return [a.textContent,b.textContent,getComputedStyle(a).color,getComputedStyle(b).color]})()`,
    );
    assert.deepEqual(result, [
      "A clicked",
      "B",
      "rgb(255, 0, 0)",
      "rgb(0, 0, 255)",
    ]);
    const { planRegions } = await import("../dist/prototypes/region-layout.js");
    for (const width of [1100, 1800]) {
      win.setSize(width, 800);
      const plan = planRegions({
        html: `<html><body><div><aside style="position:fixed;width:240px;height:800px;background:#234">menu</aside><header style="position:fixed;width:1560px;height:60px">header</header><main style="margin:60px 0 0 240px;width:1560px">workspace</main></div></body></html>`,
        text: "",
        structure: "",
      });
      const output = assembleRegions(
        "layout",
        plan.parts.map(
          (p) =>
            `<html><body>${p.input.includes("menu") ? "<button>menu</button>" : p.input.includes("header") ? "<div>header</div>" : "<div>workspace</div>"}</body></html>`,
        ),
        { template: plan.template, slotIds: plan.parts.map((p) => p.id) },
      );
      await win.loadURL(
        "data:text/html;charset=utf-8," + encodeURIComponent(output),
      );
      const rects = await win.webContents.executeJavaScript(
        `(()=>{const boxes=[...document.querySelectorAll('[data-produck-slot]')].map(e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,right:r.right}});return {boxes,width:innerWidth}})()`,
      );
      assert.equal(rects.boxes.length, 3);
      const [side, header, main] = rects.boxes;
      assert(Math.abs(side.width - 240) < 2);
      assert(Math.abs(header.x - side.right) < 2);
      assert(Math.abs(main.x - header.x) < 2);
      assert(main.y >= header.y);
      assert(main.right <= rects.width + 1);
    }
    const { snapshotExpression } =
      await import("../dist/discovery/snapshot.js");
    const { planPageBaseline, applyPagePatches } =
      await import("../dist/prototypes/page-baseline.js");
    win.setContentSize(1440, 900);
    const source = `<!doctype html><html><head><style>*{box-sizing:border-box}body{margin:0;font:14px Arial;background:#f2f5fa;color:#172d4b}aside{position:fixed;left:0;top:0;width:232px;height:900px;background:#173c71;color:white;padding:24px}header{position:fixed;left:232px;top:0;width:1208px;height:64px;background:white;padding:20px}main{margin:64px 0 0 232px;padding:24px}table{width:100%;border-collapse:collapse;background:white}td,th{padding:12px;border-bottom:1px solid #ddd;text-align:left}button,input{font:14px Arial;padding:8px;border:1px solid #ddd;border-radius:4px}button{background:#2563eb;color:white}</style></head><body><aside><svg width="24" height="24" viewBox="0 0 24 24"><path fill="#fff" d="M2 2h20v20H2z"/></svg><p>产品管理</p><p>客户列表</p></aside><header>演示产品</header><main><h1>客户管理</h1><input placeholder="搜索客户"><button>筛选</button><button>新增</button><table><thead><tr><th>名称</th><th>状态</th></tr></thead><tbody>${Array.from({ length: 12 }, (_, i) => `<tr><td>客户 ${i}</td><td>${i % 2 ? "暂停" : "正常"}</td></tr>`).join("")}</tbody></table></main></body></html>`;
    const measure = `(()=>Object.fromEntries(['aside','header','main','table','button','input'].map(s=>{const e=document.querySelector(s),r=e.getBoundingClientRect(),c=getComputedStyle(e);return [s,{x:r.x,y:r.y,width:r.width,height:r.height,color:c.color,background:c.backgroundColor}]})))()`;
    await win.loadURL(
      "data:text/html;charset=utf-8," + encodeURIComponent(source),
    );
    const before = await win.webContents.executeJavaScript(measure);
    const capture = await win.webContents.executeJavaScript(snapshotExpression);
    const plan = planPageBaseline({ ...capture, text: "", structure: "" });
    assert.equal(plan.parts.length, 1);
    const sourceShot = await win.webContents.capturePage();
    const patch = {
      replacements: [],
      appendHtml:
        '<dialog id="demo-dialog"><p>模拟新增客户</p><button id="close-dialog">关闭</button></dialog>',
      css: "#demo-dialog{padding:24px;border:1px solid #aaa}",
      script: `(()=>{const buttons=[...document.querySelectorAll('button')];buttons.find(b=>b.textContent==='筛选').onclick=()=>{const query=document.querySelector('input').value;for(const row of document.querySelectorAll('tbody tr'))row.style.display=row.textContent.includes(query)?'':'none';};buttons.find(b=>b.textContent==='新增').onclick=()=>document.querySelector('#demo-dialog').showModal();document.querySelector('#close-dialog').onclick=()=>document.querySelector('#demo-dialog').close();})()`,
    };
    const candidate = applyPagePatches(plan.template, [patch]);
    await win.loadURL(
      "data:text/html;charset=utf-8," + encodeURIComponent(candidate),
    );
    const after = await win.webContents.executeJavaScript(measure);
    for (const selector of Object.keys(before)) {
      for (const key of ["x", "y", "width", "height"])
        assert(
          Math.abs(before[selector][key] - after[selector][key]) < 1,
          `${selector} ${key}: ${before[selector][key]} -> ${after[selector][key]}`,
        );
      assert.equal(before[selector].color, after[selector].color);
      assert.equal(before[selector].background, after[selector].background);
    }
    await win.webContents.executeJavaScript(
      "new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))",
    );
    const candidateShot = await win.webContents.capturePage();
    const a = sourceShot.toBitmap(),
      b = candidateShot.toBitmap();
    let changed = 0;
    for (let i = 0; i < a.length; i += 4)
      if (
        Math.max(
          Math.abs(a[i] - b[i]),
          Math.abs(a[i + 1] - b[i + 1]),
          Math.abs(a[i + 2] - b[i + 2]),
        ) > 32
      )
        changed++;
    const ratio = changed / (a.length / 4);
    assert(ratio < 0.03, `first screen pixel difference ${ratio}`);
    const clicks = await win.webContents.executeJavaScript(
      `(()=>{document.querySelector('input').value='客户 11';[...document.querySelectorAll('button')].find(b=>b.textContent==='筛选').click();const count=[...document.querySelectorAll('tbody tr')].filter(r=>r.style.display!=='none').length;[...document.querySelectorAll('button')].find(b=>b.textContent==='新增').click();const opened=document.querySelector('dialog').open;document.querySelector('#close-dialog').click();return {count,opened,closed:!document.querySelector('dialog').open}})()`,
    );
    assert.deepEqual(clicks, { count: 1, opened: true, closed: true });
    const { reviewPage } =
      await import("../dist/desktop/page-visual-review.js");
    const fs = require("node:fs"),
      path = require("node:path");
    const temp = fs.mkdtempSync(
      path.join(require("node:os").tmpdir(), "produck-visual-"),
    );
    try {
      fs.mkdirSync(path.join(temp, "sources"));
      fs.writeFileSync(
        path.join(temp, "sources/source.png"),
        sourceShot.toPNG(),
      );
      const review = await reviewPage(
        temp,
        temp,
        {
          ...capture,
          title: "通用后台测试页",
          screenshotPath: "sources/source.png",
        },
        candidate,
        "test",
        new AbortController().signal,
        plan.template,
      );
      assert(review.path, review.warning);
      assert.deepEqual(review.layoutIssues, []);
      assert(fs.existsSync(path.join(temp, review.path)));
      fs.mkdirSync("docs/verification", { recursive: true });
      fs.writeFileSync(
        "docs/verification/page-first-render.json",
        JSON.stringify(
          {
            viewport: capture.viewport,
            modelTasks: plan.parts.length,
            anchors: after,
            pixelDifferencePercent: Math.round(ratio * 10000) / 100,
            interactions: clicks,
            scope:
              "Synthetic rendered source, real snapshot and patch application. Not a real model acceptance test.",
          },
          null,
          2,
        ) + "\n",
      );
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
    console.log(
      `PASS: page baseline anchors/colors, pixel difference ${(ratio * 100).toFixed(2)}%, one task, filter/dialog and isolated visual review`,
    );
    const { PrototypeSurface } =
      await import("../dist/desktop/browser-surface.js");
    const preview = new PrototypeSurface(() => win);
    try {
      await preview.load(candidate, capture.viewport);
      preview.show({ x: 0, y: 0, width: 720, height: 600 });
      const view = win.contentView.children[0];
      assert(view);
      const fitted = await view.webContents.executeJavaScript(
        '({viewport:innerWidth,width:document.querySelector("aside").getBoundingClientRect().width})',
      );
      assert(Math.abs(fitted.viewport - 1440) < 2);
      assert(Math.abs(fitted.width - 232) < 1);
    } finally {
      preview.close();
    }
    console.log(
      "PASS: region controls/styles and responsive sidebar/header/workspace layout at 1100 and 1800px",
    );
  } finally {
    win.destroy();
    app.quit();
  }
})().catch((e) => {
  console.error(e);
  app.exit(1);
});
