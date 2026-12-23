# ProDuck Harness 专项技术审计

> 交付对象：独立 VS Code + Codex Agent 及项目负责人。本文是当前实现审计，不是设计方案或完成承诺。此次未修改现有代码、模型配置或企业项目数据，未访问企业线上页面，未调用真实模型。仅新增本报告；验证使用现有测试和隔离的本机浏览器测试页面。

## 0. 审计基线与证据等级

- 仓库：`/Users/charon/Product Agent`，远端 `KkNeChar0n/ProDuck`。
- 审计提交：`dc1666476a2adf36d3fef6719006d836245f88d6`，`package.json` 版本 **0.6.19**。
- 初始工作区：仅有原先未跟踪的 `.codex/`；此次未读取其中的凭证资料、未修改该目录。
- 审计目标：企业 URL → 自主探索 → 理解页面及交互 → 忠实的可运行原型。
- 核查范围：当前桌面入口、注册工具、模型传输、参考浏览、产品理解、原型生成/编辑、离线数据、验证与重试、状态和日志。飞书/云效发布不是本报告的功能验收对象。
- 本报告中的行号对应上述提交。文件路径均相对仓库根目录；函数名便于后续代码变动后定位。

证据标记：

| 标记 | 含义 | 不能据此推断的内容 |
| --- | --- | --- |
| C | 当前源码及调用点可确认 | 不自动等于在真实企业系统有效 |
| T | 本次运行现有测试得到的结果 | 固定模型回复的测试不证明真实模型理解能力 |
| R | 只读检查本机现存运行记录/产物 | 历史记录不自动代表用户当前打开的是最新版 |
| U | 本次无法确认 | 必须由外部评审补证，不写成已实现或已验证 |

**版本限制：**下面的实际失败记录早于 0.6.19 修复，不能用于证明 0.6.19 仍会发生同一个 JSON 错误。本次没有验证用户正在运行的安装包版本，也没有真实模型的修复后成功记录。

## 1. 主要结论

### 1.1 当前实现与目标存在架构层面的距离

**当前主流程不是“URL 驱动的通用浏览器 Agent 自动还原整套系统”，而是“页面清单驱动的逐页工作流，浏览器提供有限参考，模型适配源码或给静态底稿补交互”。** [C]

依据：`src/desktop/workbench-ipc.ts:57–69` 组装 `SourceProjectService` 和 `ReferenceController`；`src/source-project/service.ts:814`、`:1068` 分别逐页理解和绘制；`src/source-project/reference-agent.ts:99` 只执行当前已知目标页最多 10 轮参考浏览。没有在这个循环里建立全站待探索队列、为每个控件维护状态覆盖率或自动发现并批准全部页面。

URL-only 不是完全不可用：手动采集可以创建浏览器页面任务，之后进入理解和绘制。但 `storeReference()` 只创建/匹配当前采集的页面，不能据此称为自动全站探索。纯浏览器页面默认按路由生成 ID，相同 URL 下的多个弹窗/状态没有自动成为独立状态节点。见 `service.ts:976`。

### 1.2 “能操作浏览器”必须按实际执行通道区分

当前参考浏览通道对模型只开放 `navigate`、受限 `click`、`done`、`ask`、`source`，**没有 fill/type、scroll、hover、键盘、显式 wait、拖拽、切换标签页工具**。离线原型自检确实能填写、选择、滚动到控件，但它不是线上参考浏览能力。见第 4 节。UI 里保留 `browser_action` 等工具名称映射，也不等于这些工具已注册。 [C]

### 1.3 截图能采到，不等于模型看到了

`ReferenceController.prepare()` 和 `SourceProjectService.ask()` 都要求 `models.capabilities(id)?.image === "supported"` 才发送浏览器截图。当前读取的应用数据库 `model_capabilities` 为 **0 行**；所检查版本最近保留的 **12 次请求 imageCount 均为 0**。本地存在 12 份页面参考，每份都有截图。最后一次错误请求还明确包含“未附浏览器截图”的提示。 [C/R]

这证明该样本中存在“已保存图像，但实际请求仅文本”的落差；**不能证明模型不支持视觉，也不能证明历史所有请求都未发图**。能力检测只确认 API 接受图像并返回文本，不验证视觉识别质量。

### 1.4 当前没有可追溯的页面交互状态模型

已有页面关系、Markdown 理解、静态 DOM 底稿、前端演示实体、测试场景；但没有一个统一、持久化、可回放的“初始状态 → 用户动作 → 页面变化 → 业务状态 → 目标原型实现”模型。参考浏览历史仅记录动作 JSON，不保留每步观察、执行结果与差异；最后通常只保存一个页面参考。 [C]

### 1.5 自检真实存在，但不等于忠实还原验收

原型在隔离 Electron 页面里执行测试，验证数据、表单和操作结果，并尝试修复；这不是空接口。**但没有生产路径上的线上页面与原型截图对比、相同交互轨迹对比或独立业务预期判定。** 实现和测试主要由同一个模型、同一份不完整依据生成，可能一起遗漏功能。 [C/T/R]

### 1.6 当前故障不能简单归因于“页面太大”或“模型不够强”

有代码和记录支持的原因包括：动作集受限、只读入口误拦、POST 查询被拦、图片未发、状态证据丢失、字符截断、参考复用不检查新鲜度、修复子任务没有统一反馈机制，以及测试启发式误报风险。VS Code Agent 的完整 Harness、工具/提示词、模型参数和运行轨迹未提供，**无法定量归因双方差距，更不能称为同等条件比较**。

## 2. 系统架构图与核心索引

```mermaid
flowchart TD
  UI[React 工作台 / Electron IPC]
  UI --> SP[SourceProjectService 逐页理解、生成、编辑、验证]
  UI --> AR[AgentRunner 自定义工作流]
  UI --> TALK[TalkService 只讨论，不执行]
  UI --> DF[DataFillController 数据填充与菜单串联]
  AR --> REG[ToolRegistry 注册工具与逐步授权]
  REG --> SP
  REG --> OTHER[资料 / 原型读取 / 文档 / 发布等工具]
  SP --> RC[ReferenceController 按需准备页面参考]
  RC --> BL[browseForReference 单页最多10轮]
  BL --> DB[DataBrowser 自写CDP客户端]
  DF --> DB
  DB --> CHROME[独立 Google Chrome / 版本级持久Profile]
  BL --> MODEL[ModelService + streamModel]
  SP --> MODEL
  AR --> WORKER[utilityProcess Planner]
  WORKER --> MODEL
  SP --> K[源码快照 / 页面关系 / 审批后的Markdown知识]
  SP --> NATIVE[Vue源码编译 + script及模拟数据适配]
  SP --> FOUNDATION[DOM与计算样式底稿 + 补结构/绑定事件]
  NATIVE --> CHECK[离线Electron原型自检及最多2轮修复]
  FOUNDATION --> CHECK
  CHECK --> V[原型版本 / 检查报告 / 人工验收]
  V --> SURFACE[工作台离线原型画布]
  V --> EXPORT[汇总HTML / 共享演示数据 / 页面导航]
  MODEL --> LOG[最近12条模型工作记录]
```

| 模块 | 文件、关键函数 | 真实职责/边界 |
| --- | --- | --- |
| 主程序 | `src/desktop/main.ts` / `app.whenReady` | Electron 窗口、SQLite、Keychain、IPC 初始化 |
| 生产组装入口 | `src/desktop/workbench-ipc.ts:45` / `registerWorkbenchIpc` | 注入真实验证器和浏览器准备函数；注册当前工具 |
| 通用 Agent | `src/agent/runner.ts:223` / `AgentRunner.loop` | 文本 JSON 决策、工具执行、审批、步数预算、任务落盘 |
| 工具注册 | `src/agent/tools.ts:27` / `ToolRegistry`；`src/source-project/tools.ts` | 参数和范围校验；源码页面生成/编辑以整体工具暴露 |
| 模型进程 | `src/desktop/agent-planner.ts` / `createPlanner`；`src/agent/planner-worker.ts` | 仅通用 Agent 的规划在 utility process 中；不承载所有子流程 |
| 模型通信 | `src/agent/model-service.ts:181` / `request`；`src/agent/model-client.ts:214` / `streamModel` | 拼请求、认证、SSE解析、日志事件；没有统一浏览器工具会话 |
| 页面工作流 | `src/source-project/service.ts:453` / `execute` | 一个版本单任务，生成/理解/编辑/验证各有实现 |
| 参考浏览控制 | `src/desktop/reference-controller.ts:118` / `prepare` | 授权、复用、连接Chrome、调用单页参考循环 |
| 浏览决策循环 | `src/source-project/reference-agent.ts:99` / `browseForReference` | 当前页观察 → JSON决策 → 导航/点击；10轮上限 |
| CDP适配 | `src/desktop/data-browser.ts:42` / `Cdp`、`:119` / `DataBrowser` | Chrome 启动/重连、采样、截图、有限点击、网络方法拦截 |
| 页面参考 | `src/source-project/visual-reference.ts:15` / `saveVisualReference` | 每页单个 JSON，文本/布局/截图/可选底稿 |
| 页面清单与关联 | `src/source-project/snapshot.ts:56` / `importSource`；`page-relationships.ts` / `organizePages` | Vue源码扫描、路由解析、名称启发式分模块、关联 |
| 知识与检索 | `src/source-project/knowledge.ts:84` / `retrieveKnowledge` | 精确页ID + 已审批模块 + 最多2个关联页，不是通用语义检索 |
| 原生生成 | `service.ts:1267` / `generateSourceCandidate`；`compiler.ts:56` / `compilePage` | 编译 Vue3，保留模板样式，适配 script 和模拟响应 |
| 独立生成 | `page-foundation.ts:15` / `capturePageFoundation`；`foundation-generator.ts:42` / `generateFromFoundation`；`independent.ts` | 静态底稿 → 局部结构 → 事件绑定；无底稿则完整HTML生成 |
| 纠偏编辑 | `source-edit.ts:4` / `editSourceChunks`；`independent-edit.ts` | 局部检索和补丁；原生编辑与首次生成使用不同约束 |
| 前端数据 | `offline-api.ts:32` / `createOfflineApi`；`offline-browser.ts` / `installOfflineClient` | 本地CRUD、模拟接口，隔离真实后台 |
| 原型验证 | `src/desktop/prototype-validator.ts:17` / `validatePrototype`；`prototype-scenarios.ts:114` / `runScenarios` | 真正执行离线浏览器交互，非线上一致性评估 |
| 澄清问询 | `src/clarification/service.ts` / `ensure`、`pause`、`beginExecution` | 持久化问答、操作指纹、需求明确性检查、暂停恢复 |
| 版本生命周期 | `version-workflow.ts` / `freeze`、`export` | understand → data → iterate，保留基线、汇总导出 |
| 数据填充 | `src/desktop/data-fill-controller.ts` / `collect`、`collectNavigation` | 填数据/匹配菜单；不是完整页面探索器 |
| 模型工作记录 | `src/agent/work-log.ts:60` / `record` | 最近请求的输入/输出/状态；不是完整浏览器事件轨迹 |
| Skill | `src/skills/repository.ts:233` / `instructions` | 导入说明与受限工具映射；不能等同完整 Codex/Claude 运行环境 |

## 3. Agent 执行流程、完成与恢复

### 3.1 通用 Agent Loop

入口 `agent:start` → `AgentRunner.start()`：创建 `AgentRun`、SQLite任务行与 `workflows/<runId>-agent.json`，步数预算 **1–12**。

每轮 `loop()`：

1. 拼入核心记忆、工具描述、选定 Skill 文本、目标及历史工具步骤。
2. 可经 `ClarificationService.ensure()` 检查业务目标；明确后再调用规划模型。
3. `parseDecision()` 读取 `{call:{tool,args}}`、`{done:string}` 或澄清请求。
4. `ToolRegistry.validate()` 检查工具已注册、所有参数均为已声明的字符串、长度和必填项；写入类工具要求批准。
5. 宿主执行工具；项目/版本范围、signal、授权上下文来自宿主，不由模型指定。
6. 将结果 `JSON.stringify(output).slice(0,20000)` 保存；下一轮只取各步 `output?.slice(0,8000)`，重新拼入一个普通用户消息。
7. `{done}` 直接令任务 succeeded。**没有强制检查之前必须有成功工具调用或交付物证据**；“有依据”在这一层主要是提示词要求。
8. 工具报错一般抛出并终止本次 loop；不是“把失败返回模型，由模型选择恢复动作”。达到预算则 interrupted，不宣称完成。

关键代码：`runner.ts:239` 附近历史拼接、`:327` 结果保存。

```ts
step.output = JSON.stringify(output ?? null).slice(0, 20000);
// 下一轮模型只看到每步前8000字符，且没有独立tool角色消息。
```

`resume()` 从 `run.steps.length` 继续，不追加预算。若恰好耗尽预算再恢复，将再次立即达到上限；失败步骤也占用已有步数。遇到结果不确定的已授权操作，要求人工记录后再恢复。无限循环有步数上限防护，但**无语义进展检测/重复动作检测**。 [C]

### 3.2 当前页面主流程不是由通用 Loop 持续控制

工作台直接调用 `SourceProjectService`。`execute()` 创建 AbortController，将 task 写入 `source-project/state.json`，执行动作函数，结束后写 succeeded/failed/cancelled/waiting-input。浏览器与修复是固定子流程，而不是模型每轮自由选择所有工具。

- `understandModule()`：当前模块逐页理解，每页落盘；模块进入 review 后必须审批才进行下一模块。
- `generate()`：要求当前理解已审批；按页面/模块顺序生成，调用参考准备，再选择源码或独立生成路径。
- `edit()`：使用给定 baseline、元素绑定、用户要求修改副本，验证后保存新候选。
- `checked()`/`checkedIndependent()`：默认第一次测试 + 最多 **2 次修复重测**。
- 候选通常在 `requirePassed()` 之前保存；自检失败也可能有可打开的原型，不应把 failed 解释为“没生成任何东西”。
- 人工验收可通过 `assertValidated()` 的 manual approval 分支绕过自动检查门槛，保留原检查结果。

### 3.3 完整单页执行时序

```mermaid
sequenceDiagram
  actor PM as 用户
  participant UI as 工作台IPC
  participant S as SourceProjectService
  participant R as ReferenceController
  participant B as DataBrowser / Chrome
  participant M as 模型API
  participant P as 本地状态与知识
  participant C as 编译/底稿生成
  participant V as 离线验证器
  PM->>UI: URL、登录授权；源码导入或采集页面
  UI->>S: understand / generate(pageId)
  S->>P: task=running；读取页清单/知识
  S->>R: prepare(pageId,context,answers,signal)
  alt 已有可复用参考 / 未授权 / 用户仅依据源码
    R-->>S: 不重新浏览
  else 需要当前页参考
    R->>B: open/reconnect/connect
    loop 最多10轮
      R->>B: observe：文本、布局、截图、入口
      B-->>R: ReferenceObservation
      R->>M: 当前观察 + 动作历史 + 源码摘要
      M-->>R: navigate / click / done / ask
      alt navigate或click
        R->>B: 执行受限动作 + 固定等待
      else done
        R->>B: 再次visual采集
      else ask
        R-->>S: ReferenceQuestion
        S->>P: 保存问询并暂停
      end
    end
    R-->>S: 最终参考
    S->>P: 每页reference.json（覆盖当前参考）
  end
  alt 理解任务
    S->>M: 当前页依据 → Markdown理解
    S->>P: 知识条目；模块待审批
    PM->>UI: 审批模块
  else 绘制任务（理解已审批）
    S->>M: 源码适配或底稿交互生成
    M-->>S: patches/mocks/scenarios 或 HTML/script/entities
    S->>C: 编译/渲染
    C-->>S: 可运行HTML
    loop 首次验证 + 最多2轮修复
      S->>V: 离线HTML + 模型生成场景
      V-->>S: 步骤结果、错误、覆盖说明
      opt 有失败且有修复预算
        S->>M: 原型代码节选 + 错误 + 原测试
        M-->>S: 补丁与模拟配置
        S->>C: 重新编译
      end
    end
    S->>P: 保存候选HTML、revision、自检结果
    S-->>UI: 完成或失败（候选仍可存在）
    PM->>UI: 检查并审批或提出修改
  end
```

### 3.4 多轮状态与上下文丢失边界

- 任务状态、知识条目、源码快照、候选 revision、澄清记录都有文件持久化；不是完全无记忆。
- 模型 API 调用没有服务端 conversation/thread ID，也没有完整角色消息历史；每轮都是宿主重新组织的单个 `user` 消息。
- 浏览器 profile 持久化；浏览循环本身的 `history` 是函数局部变量，暂停或重试后不会恢复原动作轨迹。
- `stateFingerprint()` 包含 snapshot、candidates、memory、knowledge，不包含 references；有兼容旧指纹的处理。这避免新增参考导致回答失效，但也意味着参考更新本身不会触发相同级别的任务失效检查。
- `retry()`（`service.ts:2507`）：理解跳过已经保存的页面；编辑从原 baseline 重跑；生成多数重新进入 generate。仅特定独立原型失败候选走 validate，原生源码生成没有对称的通用续跑 checkpoint。
- 0.6.19 的格式重试仅加入 `editSourceChunks()`，**不是全系统 JSON 容错层**。例如 `generateSourceCandidate()` 的 `this.json(await this.ask(...))` 在补丁重试的 `try` 外，纯文本回复仍可直接终止；浏览决策 JSON 解析失败也直接抛错。

## 4. 浏览器技术、工具和边界

### 4.1 技术及会话

- 系统 Chrome：默认 `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`。
- 自写 CDP WebSocket 客户端，无 Playwright/Puppeteer 依赖；Electron 用于工作台/原型运行与测试，不等于参考网页使用 Electron 内嵌浏览器。
- 启动参数含 `--user-data-dir=<profile>`、`--remote-debugging-port=0`，通过 `DevToolsActivePort` 和 `/json/version` 校验并重连；已有同源页则保留当前位置。
- 参考 profile：`<userData>/reference-browser/<版本id>`；填数 profile：`<userData>/data-browser/<版本id>`。二者独立，不是用户普通 Chrome 的默认 profile，也不是同一个登录会话。
- `connect()` 选择 `/json/list` 中**第一个同源 page**，不是显式绑定“当前激活标签”；多标签同源场景可能选错，未在真实多标签场景验证。
- 登录由用户完成；授权验证仅 connect/sample，再 disconnect。后续是否需要登录以“可见 password 输入框”启发式判断，不能可靠覆盖二维码、SSO、验证码或失效提示页。

### 4.2 模型可调用的参考浏览决策

这些不是供应商原生 function calling tools，而是 `browseForReference()` 解析的文本 JSON 协议。

| 决策 | 参数结构 | 宿主处理 | 限制 |
| --- | --- | --- | --- |
| navigate | `{action:"navigate",url:string,reason?:string}` | `DataBrowser.navigate(url,signal)` → `Page.navigate` | 只允许本轮列出的同源安全URL；静态源码路由/已观察链接 |
| click | `{action:"click",id:number,reason?:string}` | `clickReference()` → `Runtime.evaluate(...e.click())` | 当前入口编号0–159；重新校验连接、文案、submit和动作过滤 |
| done | `{action:"done",reason:string}` | 接受当前观察，Controller再采集 | 仅检查 reason 非空，没有独立目标状态验证 |
| ask | `{action:"ask",question:string,reason?:string,options?:string[]}` | 抛 ReferenceQuestion，进入问询 | 最多3选项；问题/原因各最多1000字符 |
| source | `{action:"source",reason?:string}` | 仅明确源码选择时跳过浏览，否则问询 | 另有 `resolveReferenceAnswer()` 解释自由回答 |

**没有**线上输入、选择、滚动、hover、键盘、拖拽、明确等待条件、浏览器后退、切标签/iframe工具。不能因为 CDP 理论上支持这些能力，就说产品已经提供给模型。

### 4.3 宿主内部采集接口

| 函数 | 输入 → 输出 | CDP/实现 |
| --- | --- | --- |
| `sample(signal)` | → `BrowserSample` | `Runtime.evaluate`，页面文本、表格、菜单、链接 |
| `visual(signal,includeFoundation=true)` | → `{sample,layout,screenshot,foundation?}` | DOM几何/样式、`Page.captureScreenshot`，可选静态底稿 |
| `observe(signal)` | → `ReferenceObservation` | visual(false) + 当前可点击控件 + loginRequired |
| `navigate(url,signal)` | → void | Page.navigate，固定等待800ms，不返回业务加载结果 |
| `clickReference(id,signal)` | → void | DOM click，固定等待500ms，不返回页面差异 |
| `connect()` | → CDP client | 同源tab连接、Fetch.enable |
| `disconnect()` | → void | Fetch.disable、关闭WebSocket；不清理登录profile |

```ts
interface BrowserSample {
  url: string; title: string; text: string;
  tables: string[][][];
  links: {url: string; text: string}[];
  menu?: {url?: string; text: string; parents: string[]}[];
}
interface ReferenceObservation {
  sample: BrowserSample; layout: string; screenshot: string;
  controls: {id: number; text: string; kind: "link"|"menu"|"button"; url?: string}[];
  loginRequired: boolean;
}
```

### 4.4 DOM、Accessibility、图像和变化观察

- **DOM/文本：已实现。** 使用 `querySelectorAll`、innerText、getBoundingClientRect、getComputedStyle。
- **Accessibility Tree：未在当前链路实现。** 代码搜索未发现 CDP Accessibility.getFullAXTree 等调用；读取 `aria-label` 和 role 属性不等于完整 AX tree。
- **截图：已实现视口 PNG。** `captureBeyondViewport:false`，不主动滚动，不做多状态/全页拼接。只有能力被标记 supported 才附给模型。
- **状态更新：**每次动作之后下一轮重新 observe；但没有前后图像并排、DOM diff、状态签名或动作成功判据。
- **状态历史：**`history` 虽声明可有 result，实际只执行 `history.push({action:JSON.stringify(decision)})`；没有填 result。
- **操作真实性：**线上点击用 DOM `.click()`，不是实际鼠标事件序列；没有自检器那样的中心点遮挡检测。某些被遮挡/离屏控件可能被程序点击，不能把结果当成人类可操作性证明。
- **嵌入页面与封装组件：**采样只针对主文档；没有递归 iframe/Shadow DOM 的通用浏览支持。静态底稿会移除 iframe/object/embed，并报告缺失；ShadowRoot 只报告，不展开采集。

### 4.5 只读策略的双重影响

`DataBrowser.connect()`：

```ts
["GET", "HEAD", "OPTIONS"].includes(e.request.method)
  ? "Fetch.continueRequest" : "Fetch.failRequest"
```

这会拦截当前 target 的 POST/PUT等请求，**也会拦截使用 POST 的合法查询、GraphQL查询、刷新身份等读取依赖**。这种影响不能靠等久一点解决。未发现将被拦截请求摘要反馈给模型的通路。 [C]

`canOpenReference()` 先按文案屏蔽“保存/提交/确认/执行/...”等，再允许“查看/详情/新增/编辑...”。因此 **“查看执行细节”包含“执行”，会被拒绝**。本次直接调用该函数的结果为 `viewExecutionDetails:false`，对照“查看详情”为 `true`。这与当前用户关心的二次详情入口直接相关。 [C/T；本次未在线重放该按钮]

同样不能把策略称为严格只读证明：GET也可能有业务副作用；只拦当前连接 target；disconnect 会解除拦截；当前无跨target/SW副作用的完整验证。应评审安全策略与可观察业务范围如何同时成立，而不是简单删除拦截。

### 4.6 异常与等待

- Chrome启动最多200次×100ms轮询，但每次重连探测还可能耗时；“20秒”错误文案不是严格20秒总deadline。
- CDP连接/单个命令15秒超时；socket关闭会拒绝 pending 请求。
- `sample()` 等 body 存在、readyState非loading、同源；不等接口数据、骨架屏消失、网络空闲或DOM稳定。
- click后500ms、navigate后800ms固定等待；Page.navigate 返回的 errorText 未做专门检查。
- 无入口/非法动作/JSON错误通常直接结束本次浏览，不进入通用恢复策略。浏览 `decide()` 也不复用 `SourceProjectService.ask()` 的503重试逻辑。
- `done` 返回观察后 Controller 又调用一次 visual；页面可能在这两次之间变化，无同状态原子绑定校验。
- Abort 可关闭连接，并在多个阶段检查 signal；但 `/json/list` 的 fetch 没有统一signal/超时，一些等待存在额外取消延迟。

## 5. 页面信息获取与模型决策的逐环节信息流

### 5.1 一轮浏览的数据链路

| 环节 | 文件/函数 | 输入 → 输出 | 清洗、截断或丢失 | 证据 |
| --- | --- | --- | --- | --- |
| 1 页面就绪 | `data-browser.ts:280 sample` | Chrome主文档 → ready信息 | 只判DOM ready和同源，不验证业务数据加载 | C/T |
| 2 文本/表格 | 同上 | DOM → BrowserSample | body文本18000字符；8表×16行×20格×250字；仅Bearer样式清洗 | C |
| 3 链接/菜单 | 同上 | a/menuitem → links/menu | 链接前150、文字80；菜单前150、父层级最多6；同源及URL过滤 | C/T |
| 4 布局/截图 | `visual:335` | DOM/CSS/viewport → layout JSON字符串、PNG | 视口内特定标签前160、文本120；不含完整DOM和完整样式；截图只当前视口 | C/T/R |
| 5 控件列表 | `observe:406` | DOM → controls | 前160个可见尺寸且非disabled；文案160；ID是本轮数组下标，不是跨轮稳定ID | C/T |
| 6 行为筛选 | `reference-agent.ts:135` / `canOpenReference` | controls → permitted controls | 文案黑名单/白名单，存在只读操作误拦；隐藏入口不会被发现 | C |
| 7 上下文 | `browseForReference` | 目标/相关页/观察/历史 → prompt | context前16000；text前8000；layout前5000；表格与menu结构未直接包含在currentPage对象；历史只有动作 | C/T |
| 8 模型请求 | `ReferenceController.prepare` / `decide` | prompt+可选image → SSE文本 | image受能力门槛；决策累计输出16000字符限制；没有原生工具schema约束 | C/R |
| 9 决策解析 | `browseForReference` | 文本 → 单个JSON | 只移除外层代码围栏；格式错就失败；done主要信任模型reason | C/T |
| 10 执行动作 | `navigate` / `clickReference` | url/id → void | 校验范围和按钮文字；无语义成功、变化摘要返回 | C/T |
| 11 下一轮 | `browseForReference` loop | 新observe + history → 新prompt | 重取当前观察；旧观察、截图和动作结果不在history中 | C/T |
| 12 最终存档 | `storeReference` → `saveVisualReference` | visual → 每页JSON | text14000；layout20000；不保存sample.tables/menu/links、controls或浏览轨迹 | C/R |
| 13 理解/生成 | `independentContext` + `ask` | 最终参考+源码+知识 → 模型 | 参考text1800、layout3000；后续还有业务上下文整体截断；截图仍受能力门槛 | C/R |

### 5.2 重要的信息丢失点

1. **采到的内容没有完整传入生成模型。** `BrowserSample` 的结构化 tables/menu/links 不进入最终 VisualReference；原本可以用于字段、菜单、关系判断的结构只可能残留为文本。
2. **观察是单状态，不是交互证据集合。** 打开列表→历史→二次详情时，最终只存一份参考；中间可见字段、关闭/返回关系和动作结果未形成可复用记录。
3. **布局以字符串保存并直接 slice。** `layout.slice(0,20000)`、随后3000/5000字符截断可以切断JSON结构；没有按完整元素边界截取、记录 omittedCount。
4. **实际验证：12份参考中3份 layout 无法 JSON.parse，均长度20000。** 这不意味着读取 reference 外层JSON会失败（layout只是字符串），但模型收到的是不完整布局描述。 [R]
5. **已有参考会阻止再次观察。** 对 Vue 源码页只检查 `state.references[pageId]` 是否存在；不核对源码变化、目标弹窗、采集时间、浏览器地址或业务数据。理解/绘制不一定重新浏览，编辑分支也没有调用 prepare。
6. **首次理解不一定读到交互实现。** `presentation()` 主要为模板/展示摘录；参考目标一确认就停止，并未系统性执行页面内动作。模型写出的“主要交互”可能来自源码局部、文案或推断，而非真实操作验证。

### 5.3 实际运行记录能证明到哪一步

检查的样本根目录（仅供本机复核，不应公开业务资料）：

```text
/Users/charon/Produck-e1b8befa/releases/f8e129eb-c3a0-48dd-bc57-f7cf1e6f8103/
  agent/model-work.json
  source-project/state.json
  source-project/references/<pageId>.json
  source-project/revisions/<versionId>.json
```

只读观察结果：

- 31个页面任务，12个参考文件，3个当前候选原型；知识索引模块均记录为 approved。**approved只是用户审核状态，不是线上探索覆盖证据。**
- 3个候选为 sourceNative：自检分别为 passed（13场景）、passed（10场景）、failed（16场景、2次修复、2项错误）。证明实际有生成和自检报告，不能证明整体系统已还原。
- 当前失败页的2项检查：关联订单打开后未找到预期可见元素；失败执行详情的操作目标被遮挡。仅凭报告不能判断到底是原型错误、场景选择器错误还是测试时序问题。
- 12份参考包含截图和采集时间，只有1份带 foundation。对 sourceNative 页面不采集 foundation 是当前分支设计，不应一概判为采集失败。
- 最近12条模型记录主要是 EDIT_PLAN、EDIT_PATCH、SELF_REPAIR；没有保留 REFERENCE_BROWSE 决策。因此**无法从现存企业日志重建一条完整线上“观察→动作→观察→生成”轨迹**。
- 模型记录没有关联统一 runId/pageId/observationId 的结构化字段；只能从prompt、时间与state推断关联。

具体故障证据（历史）：

```text
record id: 5d666abc-b765-4639-9a9e-af5921690e01
startedAt: 2026-12-23T03:02:20.552Z（原始UTC）
stage prefix: PRODUCK_SOURCE_EDIT_PATCH
status: completed
imageCount: 0
input length: 11360
output length: 113
inputTruncated/outputTruncated: false/false
```

输出为“我没有看到你提到的本地原型链接……”的说明文字加 `{"patches":[]}`。task记录为 `Unexpected token ... is not valid JSON`。这证明：**模型传输 completed 和业务修改成功是不同状态**，而不是网络一定断了。0.6.19 已对 source edit 加格式重试、相关代码读取、页面知识上下文和空修改拒绝；其他生成/浏览/数据映射分支不自动继承此修复。

## 6. 模型调用和上下文管理

### 6.1 传输协议

`model-client.ts:33 requestBody()`：

- OpenAI兼容：`POST <endpoint>/chat/completions`，`messages:[{role:"user",content:...}]`。
- Anthropic：`POST <endpoint>/messages`，同样只有本次拼装的 user message。
- 核心规则、页面参考、用户目标都在文本里，没有模型协议层面的 system/developer/tool 消息分层。
- 实际任务采用文本 JSON 决策；原生 tools/tool_choice 只在 `probeTool` 能力检测时出现。**“工具能力检测通过”不代表实际 Agent 使用原生 tool calling。**
- 未配置 JSON response_format / strict schema；解析由各业务模块自行承担。
- `maxTokens` 在 Anthropic 分支映射 max_tokens；**OpenAI兼容分支没有发送 max_tokens/max_completion_tokens**。规划/浏览/生成设置的输出预算对该分支不是API层上限，只有各调用方字符限制。
- SSE只消费文本 content delta；不处理真正的工作工具调用、推理事件等。遇到[DONE]/message_stop判传输完成，未根据 finish_reason/stop_reason区分token上限截断等停止原因。
- 流式请求无总时限/空闲时限；非流式探测120秒。不能把“取消120秒模型中断”理解为全链路没有任何超时：自检仍有120秒，CDP有15秒等。

### 6.2 各上下文预算（字符，不是token）

| 层次 | 当前规则 | 风险 |
| --- | --- | --- |
| ModelService.request | prompt最长50000字符 | 不等于模型token窗口；未计入图片开销；同字数不同语言差异 |
| SourceProjectService.ask | 独立/源码生成类预检46000，确认后48000；某些后缀和图片提示随后追加 | 多层预算不完全一致；生成可能在发送前失败 |
| 通用Agent | 每步输出存20000，回传8000；确认后可能截prompt到约48000 | 若截在尾部历史，最近执行结果反而丢失；无结构化omitted说明 |
| 交接资料用于理解 | 前5份，每份前1200字符 | 不按当前页相关性检索；尾部业务规则容易遗漏 |
| 已审批知识检索 | 精确当前页；模块摘要≤1500；页条目≤6000；最多2关联页×800 | 有索引但不做问题驱动检索；未审批页条目不返回 |
| independentContext | 页面+知识；参考text1800/layout3000；源码展示总10000 | 单一固定摘要难覆盖二次弹窗、列表与表单状态 |
| 首次原生适配 | 业务依据前4000；源码总24000，主文件15000，其他3500 | 连当前页完整6000字知识都不一定传完；长脚本后部可能丢失 |
| 常规context修复 | 默认总35000；每文件正文≤14000；另取事件函数前8000 | 事件片段在预算检查前添加，实际可能超预算；不是全依赖语义检索 |
| source edit | 源码8000一块，索引24块一批；执行可额外读最多2块；知识前6000 | 新修复改善局部信息，但没有共享的完整计划或持久子任务状态 |
| 独立底稿生成 | 区域≤9000；控件索引6000；binding摘要8000；业务摘要9000 | 选中区域和绑定说明再截断，后部交互可能不参与最终绑定 |
| 澄清历史 | 历史超过24000要求用户汇总；ensure内部也拼入context前48000 | 加核心规则/问答后可能超过ModelService上限；没有统一压缩器 |
| 模型日志 | 通常最近12条，活动请求暂不淘汰；输入前60000、输出后60000；约500ms刷盘 | 旧浏览轨迹会被后续修复覆盖，不能长期审计 |

**检索的实际含义：**`retrieveKnowledge()` 是按页ID的确定性检索，`editSourceChunks()` 是索引定位后的分块读取；没有向量数据库/全局语义搜索/自动多轮补证的一体化检索层。`search_memory` 工具主要是字符串包含匹配，而且不是每次生成自动调用的工具。

### 6.3 Skill 与 VS Code 参照的边界

`SkillRepository.instructions()` 可以加载说明型 Skill 和资源文本；Read/Write/Glob/Grep映射为受限项目工具，Python技能另行授权执行。通用 Agent 选择 Skill 后把文本加入prompt。

当前 `SourceProjectService.generate/ask` 没有一个“每页自动调用外部 prd-feishu 并获得 Codex 全套工具”的通路；内置核心记忆和文档流程规则不等同该技能在 VS Code 中的实际执行环境。不能根据“用了相同模型名称/导入了同名 Skill”推断推理、工具和上下文能力等价。

Talk 是独立讨论记录 `talk/conversation.json`，禁止工具执行；其历史没有自动导入 source edit 的调用点。用户在 Talk 里提供的链接/决定是否进入后续执行上下文，外部评审需检查具体传递，不能默认共享。

## 7. 原型生成、交互还原和验证

### 7.1 有源码时的实际主路径

`generate()` 默认 `rendering="source"`；如果页面是快照中的 `.vue`，调用 `generateSourceCandidate()`，不是先把DOM抽象成组件描述再从零画页面。

1. `importSource()` 只接受 Vue3项目版本声明，扫描src/public；最多3000文件/80MB，单文件>8MB跳过；排除部分秘密配置/构建目录/符号链接。
2. 发现src/views或src/pages的Vue文件；路由AST和名称启发式生成 SourcePage、角色、模块、关联。动态路由无法解析的部分写入 unresolvedRoutes。
3. `compilePage()` 使用esbuild、Vue SFC编译器，替换路由/离线数据/运行环境；仅允许既定依赖集合。React、任意项目构建链、任意第三方UI库、SCSS等不在通用支持范围。
4. 模型得到原生脚本节选与控件绑定索引，输出 `mocks + patches + scenarios`。
5. 初次适配和自检修复经 `assertSourceVisualsUnchanged()`：Vue template/style保持一致，只改业务脚本和演示数据。原生编辑路径另行使用 `editSourceChunks()`，不是同一视觉锁。
6. 再编译，自检和修复，保存revision与HTML。

这里的“保留模板”指对模型补丁的限制，不是逐字不变的最终运行环境：`compiler.ts:260` 附近仍会执行 `removeGateMarkup()`、注入元素ID并改写部分资源地址，其他虚拟模块还会替换路由和运行时。应把编译器变换与模型变换分别纳入审查。

这条路径能保留很多原样式，但仍然**继承了原应用脚本的接口形状、鉴权/依赖状态与控件行为**，需要模型将其适配成本地演示。核心记忆说“不纠结接口”，不等于架构中已移除接口适配任务。当前用户反复遇到后端相关问题，与这一结构有合理关联；具体某次失败仍需定位，不能一概归因。

### 7.2 无可用源码/独立路径

`generate()` 的另一分支优先使用browser foundation；无底稿时可尝试离线编译源码后采底稿，再不行才模型直接生成完整HTML。

`capturePageFoundation()` 的真实行为：

- 克隆当前DOM展示结构、计算样式、表单值、部分aria/属性，赋予data-pf ID。
- 移除原站script/event代码；删除iframe/object/embed/template等；忽略密码/hidden输入。
- CSS只保留白名单属性与当前计算值；原响应式CSS规则、hover/focus状态、媒体查询行为没有完整保留。
- canvas转静态图，Shadow DOM内部不遍历；图片/字体尽可能内联，资源最多40个，总base64字符<4000000。
- 原隐藏元素可能保留为display:none计算状态；新增CSS交互变化不是自动恢复的。
- 不读取原站JavaScript闭包、框架状态或事件监听器语义。

`generateFromFoundation()` 分为区域计划 → 局部HTML补丁/绑定说明 → 普通JS事件绑定和实体/测试生成。**布局与事件生成在此路径有分阶段，但没有独立业务状态模型作为二者共同契约。** 最终绑定仍是模型依据摘要编代码。

### 7.3 已有中间结构与缺失结构

| 结构 | 已实现形式 | 能表示什么 | 不能据此证明什么 |
| --- | --- | --- | --- |
| SourcePage | route/module/role/relatedPageIds/证据字段 | 页面导航和粗分组 | 弹窗层级、按钮状态、业务转移图完整 |
| PageKnowledge | markdown、presentation、sourceHashes、referenceAt | 审批过的页面说明/来源线索 | 说明中的交互均真实体验过 |
| VisualReference | text/layout/screenshot/foundation | 单个采集状态的外观 | 该页面所有状态/二次弹窗已采集 |
| DemoData | entities、handlers、前端CRUD仓库 | 可操作的演示数据及关联 | 与真实系统状态规则完全一致 |
| PrototypeScenario | purpose + steps/action/selector/value | 可执行结果检查 | 测试覆盖完整或独立于生成模型 |
| PreviewState | 画布当前输入/状态的捕获恢复 | 用户编辑时保留部分测试现场 | 在线浏览器行为模型或完整业务状态 |

**未发现统一IR：**没有把某按钮、真实观察前置条件、触发动作、结果状态、对应原型代码、断言用例绑定为一条可验证事实的结构。现有entities和scenarios是局部契约，不是完整页面状态机。

### 7.4 演示数据与页面串联

- `createOfflineApi()` 支持list/get/create/update/delete、筛选、分页和响应模板；`DemoStore`在同次演示中共享。
- 独立HTML通过 `Produck.list/get/create/update/remove/go` 使用前端数据；源码原生版通过离线客户端适配原代码请求。
- `PrototypeSurface` 使用隔离webview，禁止外部请求、窗口、权限和下载，host IPC处理模拟数据。
- `exportVersionHtml()` 将页面合并到一个HTML，以iframe及路由桥切换页面，导出宿主共享模拟数据；每次页面切换会重建iframe，非共享组件临时状态不保证保留。
- `DataFillController.collect()` 当前页加最多3个模型挑选链接，采样后映射数据，不改冻结源码。
- `collectNavigation()` 最多12页，采菜单/链接、与已知页面匹配；它不会主动点击所有无href菜单/弹窗，更不是初始全站自主探索。隐藏菜单仍可能要求用户先展开。

### 7.5 自检机制与局限

`validatePrototype()` 真正在1440×900离线Electron窗口里载入HTML，隔离网络与权限，捕获console/runtime异常。流程包括挂载、DOM内容、至少3条演示行启发式、主要入口覆盖、基础交互探测、声明式场景。

场景动作：`click/fill/select/check/expect-visible/expect-hidden/expect-text/expect-value/expect-count/expect-invalid/expect-route`。每场景重新载入，动作后等120ms，断言最多轮询2200ms；有场景总超时120秒，无场景30秒。

执行器具有唯一选择器、可见性、遮挡、disabled/readOnly检查；对保存动作额外要求新增数据/值结果而非仅成功提示，对初始就成立的断言作失败处理。这些是有价值的保护。 [C/T]

局限：

- 场景主要由生成模型编写，缺少独立的线上事实预期；容易自洽而不忠实。
- “至少3条记录”针对DOM table启发式，隐藏表格/特殊空态也可能影响判断；主要入口覆盖按中文按钮文案，删除/支付等被自动覆盖探测排除，不等于所有业务入口覆盖。
- `expect-invalid`只验证原生validity，不自动理解组件库自定义校验。
- 非bundle场景的expect-route只看跳转请求，不验证目标页完成载入和业务状态；bundle测试才实际检查切页，但只组合已有同模块候选。
- 没有自动线上/原型截图相似度对比，没有同时回放线上观察轨迹，不能证明弹窗外观/行为一致。
- 基础探测会有自己的点击/输入启发式，可能与后续场景测试结果不同；一条失败不能自动归类为用户需求不清。
- 首次源码适配不允许改模板，但某些离线交互问题可能需要最小模板调整；修复受视觉锁限制时仍失败，不能把它包装成“用户没解释接口”。

## 8. 问题与风险清单

优先级含义：P0直接影响目标成立；P1显著影响稳定性/忠实度；P2可维护性、观测和质量控制。均为审计结论，**本次未修复**。

| ID/级别 | 问题 | 证据与位置 | 影响/待核查 |
| --- | --- | --- | --- |
| H01 P0 | 当前主路径依赖预先页面清单，非URL自动全站探索 | C：service.generate/understandModule/storeReference；reference-agent单页目标 | 目标与现有产品流程需先对齐，不能靠提示词补足 |
| H02 P0 | 线上浏览缺少输入/滚动/等待等动作 | C：reference-agent决策类型、DataBrowser方法 | 无法观察依赖筛选、输入、折叠、滚动加载的状态 |
| H03 P0 | 图片已保存但样本请求均未发送 | C/R：能力门槛；capability表0行；12条imageCount=0 | 先确认视觉通道真正启用，再讨论视觉理解质量 |
| H04 P0 | 没有状态转移与前后观察证据链 | C：history仅action，VisualReference每页单份 | 多层弹窗/表单/列表联动难忠实复现，生成靠局部推断 |
| H05 P1 | “查看执行细节”被“执行”黑名单挡住 | C/T：canOpenReference直接调用返回false | 可解释该只读详情入口无法被自主采集；线上实际重放U |
| H06 P1 | 网络方法一刀切，POST只读查询也被阻止 | C：DataBrowser.connect | 页面看似打开但数据/详情不完整；无网络阻塞反馈给模型 |
| H07 P1 | 参考缓存存在即复用，不检验目标状态/时效 | C：ReferenceController.prepare早退；R：失败页参考时间早于最新编辑数日 | 重新理解/重画可能仍引用旧参考；编辑不自动补采 |
| H08 P1 | 多层硬截断破坏结构及上下文 | C：预算表；R：3/12 layout为截断JSON | 模型可能只见入口/部分样式，无法获得完整弹窗关系 |
| H09 P1 | 各Loop的错误处理、重试、完成定义不统一 | C：ask重试 vs browse直接抛错；generate JSON在try外 | 503或格式问题在不同任务表现不同；用户理解为“忽停忽跑” |
| H10 P1 | 自检不是线上一致性验收 | C/T：validator/scenarios | 通过也可能不像，失败也可能是选择器/时序问题 |
| H11 P1 | done仅检查理由非空；无重复动作/无进展检测 | C：browseForReference | 可提前认为看到目标；可重复同一动作10轮后暂停 |
| H12 P1 | OpenAI输出预算未发送；不检查停止原因 | C：requestBody/streamModel | 输出截断/过长后表现为解析失败，预算设定与实际不一致 |
| H13 P1 | 源码原生路径仍要求大量接口/状态适配 | C：SourceMocks + source-native prompt + offline-api | 并非从业务交互IR生成；脚本长/框架状态复杂时工作量扩大 |
| H14 P2 | 日志仅12条，缺动作结果和图片留痕关联 | C/R：ModelWorkLog、ReferenceObservation | 无法用现存真实日志完整还原一次浏览—生成链 |
| H15 P2 | 通用Agent恢复不增加预算、失败工具直接退出 | C：runner.resume/loop | “继续”可能立即再停；不是可自救的通用浏览器循环 |
| H16 P2 | 原生生成重试/编辑重试缺完整子任务checkpoint | C：service.retry/source-edit局部changes | 重复检索/推理成本上升；部分已计算修改不会跨任务复用 |
| H17 P2 | 浏览器状态匹配与时间等待较弱 | C：首个同源tab；密码框识别；固定等待 | 多标签、SSO、慢接口、动画和遮挡场景未充分保障 |
| H18 P2 | 说明型Skill及通用工具与页面主流程割裂 | C：SkillRepository、workbench注册、source ask | 用户预期“像Codex那样按skill操作”未自然成立 |
| H19 P2 | 字符预算而非token预算，流式无空闲deadline | C：ModelService、streamModel | 卡住时只有手动停止；耗时与进度不够可解释 |

其他需关注：日志和DOM清洗仅覆盖部分凭证模式，不是完整业务敏感信息脱敏；发往模型的页面文本、截图可能包含企业业务数据。此项是现有信息流边界，不是此次已发生泄露的结论。

## 9. 本次验证与尚未验证

### 9.1 本次实际执行的验证

| 验证 | 结果 | 范围与限制 |
| --- | --- | --- |
| `npm test` | 232项；230通过、2跳过、0失败 | 单元/契约及已有fixture；不等同真实企业功能验收 |
| `node scripts/run-electron.mjs scripts/reference-agent-smoke.cjs` | exit 0，两条PASS | 真Chrome + 本地HTTP页面 + 预设模型决策；临时profile；无真实业务写入 |
| 只读检查数据库与样本文件 | 能读取能力表/参考/模型日志/候选报告 | 未读取token；未调用会改变state的应用service读接口 |
| 仓库入口与全局符号搜索 | 直接确认当前生产调用点与无直接浏览器注册工具 | 不拿docs、UI标签、旧任务文本代替实际调用 |

本次日志：

```text
/tmp/produck-harness-audit-unit.log
/tmp/produck-harness-audit-browser.log
```

浏览器测试输出：

```text
PASS real SourceProjectService + ReferenceController + Chrome:
  running task saves its own evidence and reaches generation;
  manual concurrent capture stays blocked
PASS automatic reference:
  login without capture, menu, new dialog, dynamic detail,
  restart/reconnect, reuse, question, cancel, source-only and revoke;
  no business writes
```

**重要限制：**该测试加载现存 `dist`，本次没有重建发行包。fixture里的 `models.capabilities()` 返回image unsupported，模型决策是脚本生成；真实SourceProjectService集成段在到达生成模型请求时故意抛 `FIXTURE_GENERATION_REACHED`。它证明浏览器到生成入口连通，不证明真实模型生成质量、视觉能力、复杂系统覆盖或整个产物交付成功。

### 9.2 未验证/未知清单

1. 用户当前正在运行的Produck安装包是否为0.6.19；现存错误日志明确是历史事件，不能当当前版本重现。
2. 真实供应商/代理对图像、推理强度、输出token参数的实际行为；未探测能力、未调用真实模型。
3. 修改后的格式恢复是否已在用户实际“执行细节”页面跑通；本次只核查代码/已有测试，不代替执行修改。
4. 完整真实浏览器任务的每步观察、执行和结束依据：历史日志已被最近请求覆盖，无法还原。
5. 当前截图是否覆盖所需二次弹窗、是否与用户提供的本地参考链接同一版本；没有做人工图像对照。
6. 企业站点的POST查询、SSO、权限弹窗、复杂组件和多标签行为；本次不访问线上。
7. iframe/Shadow DOM/canvas交互、虚拟列表、拖拽、hover菜单的真实站点成功率。
8. 自动测试对实际业务的误报/漏报率、线上/原型视觉相似度、端到端平均耗时与模型成本。
9. 与VS Code参照系统是否相同模型版本、供应商、推理强度、Skill版本、浏览器动作和上下文；缺少对照运行材料。
10. 跨项目/不同前端技术栈的泛化能力；当前源码支持集中于特定Vue3编译路径。

## 10. 建议外部 VS Code Agent 重点评审与复现实验

以下是建议检查内容，不是此次实现或验证结果。先做固定样本对照，不建议首先泛化重构全部项目。

### 10.1 建议先回答的架构问题

1. 产品目标究竟是URL自主发现，还是基于源码页面清单逐页还原？如是前者，当前缺失的页面发现/状态覆盖调度应该由谁负责？
2. 是否需要把浏览观察、动作、执行结果、状态差异做成统一证据契约？哪些事实必须能从原型元素和测试断言回溯到线上观察？
3. 受控输入、滚动、显式等待等能力如何提供，同时避免对真实业务造成写入？不能只按HTTP方法区分读写。
4. 视觉通路为什么依赖手动能力记录？用户如何知道“已采图但模型未看图”？失败时是否应明确显示输入模态？
5. 首次源码编译路径与浏览底稿路径是否应共享交互模型、完成标准和恢复策略，而不是只共享提示词？
6. 自检失败如何区分实现缺陷、用例缺陷、未制作关联页、时序/遮挡问题？是否有独立的需求事实来源？
7. 用户在Talk、澄清、元素修改中给出的参考资料和决定，哪些会被执行任务读到？缺失应如何显式提示？
8. 对于已审批知识，新参考和修改是否需要触发失效/复核？怎样避免“理解更新了，绘制仍用旧证据”？
9. 底稿视觉锁是否妨碍修复必要交互结构？如何保留外观又避免固化真实系统前置依赖？
10. 是否需要统一的结构化模型输出与错误恢复层？重点检查最新source-edit修复没有覆盖的路径。

### 10.2 推荐最小复现集

| 场景 | 要记录/比较什么 | 可定位的风险 |
| --- | --- | --- |
| 列表→执行历史→查看执行细节 | 每轮控件列表、拒绝原因、最终弹窗证据 | “执行”关键词误拦、多层状态遗漏 |
| POST读取详情的只读站点 | 被拦请求、加载状态、模型收到的信息 | 方法拦截导致假空态 |
| 输入关键词后才显示结果 | 工具是否能输入、结果前后差异、原型数据变化 | 线上动作集不完整 |
| 相同URL的新增/编辑/详情弹窗 | stable state id、最终引用哪个状态 | 只按page/route保存一个reference |
| 已采列表后要求修二次弹窗 | 是否重新观察、是否获取相关代码/参考 | 缓存早退和edit缺浏览补证 |
| 页面前160控件之外的入口/虚拟列表 | 被截断计数、滚动、补充检索 | 先截断再决策的盲区 |
| 慢接口/动画/骨架屏 | 点击完成与业务就绪的分离、重试策略 | 固定等待导致过早done |
| 模型纯文本/JSON截断/空补丁 | 浏览、生成、编辑、数据填充分别表现 | 容错分散、错误输出泄漏到PM界面 |
| 视觉能力未配置与已验证两组 | 实际API请求imageCount、模型看见内容 | 把截图保存误认为多模态输入 |
| 同一源页给Produck和VS Code Agent | 相同原始资料、模型参数、工具轨迹、实际输出 | 建立可归因的对照，不凭主观“模型不行” |

建议双方至少输出：任务ID、目标状态、观察ID、输入模态、未传入内容计数、动作参数、工具执行结果、状态差异、结束理由、产物ID、实际测试结果。当前项目尚不具备上述完整记录格式。

### 10.3 外部评审交接说明

请以本报告的提交基线和生产入口为起点，先复核第8节P0/P1，再评估方案；不要把README中的目标、历史探索UI、`browser_action`标签或测试fixture成功当成当前生产能力。任何新增结论应写明C/T/R/U证据类型。未知部分保持未知，特别是完整真实浏览轨迹、图像理解质量和VS Code参照Harness。

本报告不包含API token、企业页面截图或完整模型业务上下文。需要复核R证据时在本机按第5.3节路径只读查看，避免将原始业务数据随公开仓库上传。
