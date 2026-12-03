# Produck

面向产品经理的 macOS Agent：理解本地源码、调整可操作原型、撰写需求文档并推进工作流。

当前处于 MVP 实施阶段。已生成 arm64 本地开发测试包，尚不是完整或可公开分发的 Agent。

## 已有成果

- [OpenSpec 提案与设计](openspec/changes/produck-mvp/)
- [可操作工作台原型](prototypes/produck-workbench/index.html)：米白色三栏布局，项目/模型配置演示、页面交互、示例 prompt 修改、版本确认与文档流程。
- 已接入真实项目状态的 Electron + React + TypeScript 工作台：创建与切换项目、独立工作空间、连接地址及资料导入。
- 项目级模型配置、macOS 钥匙串凭证、连接测试与流式文本问答；支持 OpenAI-compatible 和 Anthropic 文本协议。
- 本地 Vue 3 源码只读快照、页面索引、可审核产品理解；编译实际组件、样式与素材，接口使用隔离模拟数据。
- 单文件模拟原型生成、页面 prompt 修改、带 ID 的元素选择、版本确认/恢复/源文件对比、失败任务显式重试。
- 根据批准版本保存状态截图、生成本地 PRD 草稿并导出含截图 HTML；未批准候选不能进入文档流程。
- 受控 Agent 多步骤任务、逐项敏感操作批准、取消与中断恢复；可读取资料/记忆、保存笔记和逐页制作源码原型。
- 说明型 Skill 导入、相对资源与版本指纹校验、兼容性报告；脚本和未适配宿主工具明确阻止运行。
- 模型文本/图像/原生工具能力检测，原型元素 ID 保持、基础表单状态恢复及人工交互检查记录。
- 飞书自建应用 / 云效 AK 与 PAT 配置、项目隔离钥匙串凭证及只读连接测试；可配置云效状态 ID 映射，首次发布成功后可核对工作项并同步状态。
- 发布前本地审阅包：固定正文、截图和批准原型，核对飞书父节点，绑定材料指纹；确认材料不会执行发布。
- 飞书首次发布：单独确认后创建需求子文档、维护共用原型附件、上传截图并读回校验正文及文件；保存阶段收据，结果不明时阻止盲目重试。
- 已发布 PRD 的线上读取、普通文字章节定位和增删差异评审；批准前重新读回检查冲突，尚不执行线上合并。
- 隔离 IPC、原型网络限制、本地 SQLite schema 和原子文件存储。

## 项目与产品版本

先创建项目、配置模型，再点击左侧“当前版本”旁的 ＋ 创建产品版本（如 V1.0.0）。点击版本右侧齿轮，在“版本设置”填写本次迭代的飞书知识库父节点地址，然后在此版本中制作原型和撰写 PRD。

项目右侧齿轮打开项目设置，版本右侧齿轮打开版本设置。项目共享模型、工作空间、飞书应用凭证、云效项目连接、资料记忆与技能；版本独立保存原型、截图、文档、审批、任务与交付记录。“版本设置”可复制同项目旧原型为未批准候选，需重新检查并通过。切换版本不改变已启动任务的归属。

升级时旧项目成果自动归入“默认版本”，原文件路径、批准和收据保持不变；旧飞书迭代地址只归入该默认版本。新版本须独立填写迭代地址。数据库升级前自动备份，旧版应用不能打开升级后的数据库。详见 [版本隔离验证](docs/verification/project-releases.md)。

## 体验界面原型

直接用浏览器打开 `prototypes/produck-workbench/index.html`，或运行：

```sh
npm run preview:prototype
```

访问 http://127.0.0.1:4173 。预览服务需要开发机 Python 3；这不是正式应用的用户依赖。

原型只使用内存模拟数据，刷新重置。使用 demo-token 测试配置，不要输入真实密钥。模拟浏览器不访问真实网站；自由 prompt、真实模型调用和平台发布尚未实现。

[体验与验证记录](docs/verification/prototype-review.md) · [桌面截图](docs/verification/source-workbench.png)

## 开发

开发机需要 Node.js 24.14+、npm、Xcode Command Line Tools（编译钥匙串程序），以及 macOS arm64。正式应用目标是安装后无需这些开发工具。

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run dev
```

```sh
# 使用独立临时 profile、Vue 源码及模拟模型服务验证 Electron
npm run test:desktop
npm run test:packaged

# 原型服务已启动且测试机安装 Python Playwright/Chromium 后
python3 tests/prototype_smoke.py
```

## 代码边界

- `src/desktop`：桌面生命周期、受控 preload、导航约束。
- `src/ui`：React 桌面界面。
- `src/contracts`：跨进程类型。
- `src/projects`：SQLite、原子文件和工作空间路径边界。
- `src/source-project`：只读源码快照、Vue 编译、模拟数据、理解和源码版本任务。
- `prototypes`：用户界面演示，与真实应用功能明确分开。
- `scripts`、`tests`：开发验证，不作为用户运行依赖。

`src/agent`、`src/prototypes`、`src/workflows` 和 `src/integrations` 分别承载模型生成、版本管理、本地文档和凭证能力。

## 进度和限制

[任务清单](openspec/changes/produck-mvp/tasks.md) 按验证结果勾选。界面已获用户确认；模型与原型、PRD 流程通过本地模拟 API 测试。用户已要求暂时跳过真实模型验证，因此重建视觉与交互质量未验收。普通问答自动参考已审核的项目理解，仍不保存对话历史。

飞书首次发布已接入（模拟平台验证通过，真实租户待联调）；云效状态同步已接入（模拟平台验证）；线上差异合并按用户选择暂缓，已支持受限标准库 Python 技能；任意第三方依赖、干净机器验收尚未完成。详见 [原型验证记录](docs/verification/prototype-workflow.md) 和 [Agent/Skill 验证记录](docs/verification/agent-skills.md)、[平台连接验证记录](docs/verification/platform-connections.md)、[首次发布验证记录](docs/verification/feishu-publication.md)、[文档差异验证记录](docs/verification/document-diff.md)。

## macOS 开发测试包

```sh
npm run package:mac
```

输出 `release/Produck-0.2.0-arm64-test.dmg`，包含 Electron、编译后的钥匙串程序与应用资源。目标最低系统为 macOS 13，当前只在 macOS 26.3 arm64 上构建和检查；尚未在最低系统或无开发工具的机器完成验收。

包使用临时签名，未完成 Developer ID 签名和公证，不用于公开分发。安装包未提交 Git；第三方运行组件许可证随包保存。打包验证不代表真实模型与平台集成已通过。

内置工作流入口位于 Skills 页面，包含原型制作、PRD 首次发布和只读差异评审。详见 [内置工作流范围](docs/verification/builtin-workflows.md) 与 [平台恢复验证](docs/verification/platform-recovery.md)。

工作流页现可选择“内置 · 原型制作”和“内置 · PRD 草稿”。Agent 可查看项目成果，在逐步批准后生成候选/草稿；原型通过、文档发布和平台状态更新仍在原有界面独立确认。

“内置 · 发布与差异准备”可由 Agent 准备发布审阅包、线上章节差异及云效同步计划，回到文档页继续审阅。批准、发布与状态写入仍通过独立界面确认；飞书原文合并暂缓。

安装包自带运行资源清单，可运行 `npm run test:packaged` 验证 DMG 提取副本的资源哈希及无 CLI 模拟闭环。详情见 [随包运行时验证](docs/verification/packaged-runtime.md)。

已支持声明式标准库 Python Skill，运行时随安装包提供。导入 [Python 汇总示例](examples/python-summary)，在 Skills 页填写 JSON 并逐次授权运行；文件和网络范围、依赖限制见 [Python 技能说明](docs/verification/python-skills.md)。

当前功能边界、剩余验收条件与记录模板集中在 [首版验收清单](docs/verification/release-readiness.md)。运行组件许可扫描记录可通过 `node scripts/audit-runtime-licenses.mjs` 更新；已补充对应 Python 完整构建元数据引用的原生组件许可文本，正式签名与公证仍待完成。

云效连接新配置默认选择 AccessKey（AK）：填写 AccessKey ID 与 Secret 后保存，二者均进入系统钥匙串。原 PAT 配置继续可用；切换认证方式需要重新填写凭证。AK 使用官方 2021-06-25 API 的杭州端点，无需安装 SDK 或 CLI。详见 [AK 验证记录](docs/verification/yunxiao-ak.md)。

### 原型多处调整

在工作台右侧点击「拾取元素」，依次点击目标，并为每处填写独立要求，最后点击「提交 N 处」。可选择最多 12 处，一次生成新候选。切换原型清空选择；失败保留输入。标题栏左上角可收起和展开导航。交接文档在「工作台 → 交接资料」导入；「工作流」用于执行及恢复多步骤任务。详见 [验收记录](docs/verification/element-prompts.md)。

### 从本地源码制作原型（0.2.2）

工作台中间仅展示原型，右侧依次为「交接资料 → 理解产品 → 绘制原型」。

1. 交接资料：只导入其他 Agent 的 Markdown / 文本文件，没有资料可直接跳过。本地前端项目目录在「理解产品」中填写或选择。
2. 理解产品：调用项目模型梳理产品目的、模块和页面，审核文字后保存。
3. 绘制原型：逐页选择「制作」，编译实际 Vue 组件和公共布局。模型生成模拟接口数据；体验后在「当前原型」展开检查并通过，再制作下一页。
4. 在右侧拾取元素、填写多处修改要求并一起提交。修改只写版本源码副本，重新编译为候选。原仓库保持不变。
5. 通过候选后保存页面状态截图，进入文档页生成 PRD。文档输入是源码摘要与页面状态，不是整包编译后的 JavaScript。

源码导入排除隐藏文件、凭证文件名、依赖、构建目录和符号链接；不执行原项目 npm scripts、Vite 配置或插件。预览禁止真实网络请求，使用内存路由与隔离存储。缺少模拟接口会在页面右下角提示；可在调整要求中补充具体场景。

首版适配 Vue 3、JS/TS、普通 CSS、`@/` 别名、`src/views` 或 `src/pages`，自动复用 `src/layouts/MainLayout.vue`（存在时）。内置 Vue Router、Pinia、Axios、Chart.js、QRCode、js-cookie、file-saver 和 Font Awesome。其他依赖、预处理器、自定义构建约定会明确报错。当前模拟适配器支持 Axios；直接 fetch / WebSocket 请求受网络策略阻止。

任务显示阶段、模型输出字符数及工作记录；可停止、失败重试，临时网络/服务错误最多自动重试三次。源码快照、模拟数据和每次修改保存在版本工作空间 `source-project/`。已保存历史网页原型与记忆仍可读取，通用网页探索已移除；0.3.0 的独立 Chrome 只用于可选的数据填充。

详见 [源码工作台验证](docs/verification/source-project-workbench.md)。

工作台使用固定尺寸的原型画板，左右工具栏叠在原型上方，可分别收起；右侧面板标题的箭头可收起，窗口右上角「显示 AI」可展开。放大或拖动原型时，其内容可以延伸到工具栏下方，收起工具栏即露出对应部分。底部支持缩放、100% 和适应画布；拖动空白处平移，原型内可用手形工具、空格拖动或鼠标中键平移，按 Ctrl / Command 滚轮缩放。缩放不会改变原型布局宽度。右侧仅显示当前步骤的操作，工作记录默认折叠。详见 [画布验收记录](docs/verification/floating-prototype-canvas.md)。

0.2.3 修复 data: 原型的 Cookie 访问限制：预览提供页面级内存 Cookie（重新加载清空），兼容 js-cookie 读写和删除，不访问真实浏览器 Cookie。已有原型无需重制。运行异常显示在右侧并提供「重新加载原型」；生成完成表示待体验审核。

0.2.4 将「通过当前页」放到右侧页面列表上方，当前页名称、说明与验收重点直接可见。每页根据源码静态标题、提示和按钮提取简述，已有快照自动补齐；无法提取时明确提示未知。无需重新生成原型。

0.2.5 支持原型内部离线提交：必填、格式和自定义前端校验保持原样；校验通过后的 axios/fetch 请求使用本地模拟响应，缺失接口不再直接抛错，页面可继续执行提交成功或下一步逻辑。明确标注模拟操作，不发送短信或写入真实后台。旧源码原型打开时本地更新，无需调用模型；特殊业务协议仍需对应模拟数据。


### 分阶段版本工作流（0.3.0）

理解产品（可跳过交接资料）→审核并固定现状→可选数据填充→正式迭代。正式迭代使用独立副本，支持与现状比较；全部页面审核后导出一份版本 HTML，再截图和撰写 PRD。导出文件包含页面切换、方形需求说明标记和默认收起的右侧说明列表。

导入源码时可选择完全重绘，或选择同项目其他版本对比重绘。已审核且依赖未变化的现状页面独立复用，其余页面重新制作；不会继承参考版本后续的设计改动。

[完整操作说明与验证边界](docs/guides/versioned-workflow.md)。数据采集使用独立 Chrome，需要安装 Chrome 并手动登录；无须安装浏览器插件。

### 原型自检（0.3.1）

源码原型生成或修改后先实际运行并检查基础交互；发现错误最多自动修复两轮，失败候选不能通过。右侧可以查看步骤和错误，旧页面可「重新自检并修复」。静态 Vite glob 与已加载子页面跳转已兼容。

0.3.2 已撤回普通页面的自动去拦截：恢复认证入口、弹窗与状态流转，本地模拟认证完成后再推进业务。独立场景仍可单独测试。见 [自检与独立拦截操作说明](docs/guides/prototype-self-validation.md) 和 [验证记录](docs/verification/prototype-self-validation.md)。

### 版本讨论 Talk（0.3.3）

右侧输入区的发送按钮旁新增 **Talk**。点击打开独立聊天窗口，可讨论当前版本、已审核产品理解和当前源码原型。Talk 只返回文本建议，不执行工具、不修改原型；原输入区仍用于提交修改要求。

聊天按版本保存，关闭窗口后回复继续，重新打开或重启可查看历史。支持停止回复，失败保留部分内容。长对话只携带最近记录，完整聊天仍保存在版本工作空间的 `talk/conversation.json`。使用项目已有模型配置。
