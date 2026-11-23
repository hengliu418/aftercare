# 回单 · 电商售后工单处理平台

本科毕设《基于大语言模型智能体的电商售后工单处理平台设计与实现》。顾客提交到货破损申请，助手检查订单和材料、引用店规、提出建议，商家核定处理结果，顾客确认结案。

![商家工单队列](docs/screenshots/merchant-queue.png)

## 本地运行

使用 Node.js 24 和 MySQL 8.0.17 或更高的 8.x 版本。本次交付的电脑已配置好数据库账号，以后在项目目录运行 `npm.cmd run dev` 即可打开开发模式。如果重启电脑后连不上数据库，先在 PowerShell 中用 `Get-Service MySQL80` 查看状态，显示 Stopped 时在管理员 PowerShell 中执行 `Start-Service MySQL80`。

新电脑首次使用时先启动本机 MySQL，在项目目录执行以下命令。第二条命令通过交互输入本机 MySQL 管理员密码，创建独立的项目账号和两个数据库，连接信息写入 Git 忽略的 .env。

```shell
npm ci
npm run db:setup
```

从旧版升级时，先停止旧工作台，在首次启动新版之前运行 `npm run db:migrate`。它会分别读取两份 SQLite 数据，校验账号、会话、订单、工单、照片和元数据。全新安装可直接执行 `npm start`。本机现有数据已完成迁移。

打开 [本机工作台](http://127.0.0.1:3210)。登录页提供“顾客体验”和“商家体验”。可用两个浏览器窗口（其中一个使用无痕模式）分别登录，演示同一张工单。演示数据保存在 MySQL 的 `aftercare_demo` 库，重启后保留。

在本次交付的 Windows 工作区可使用 **npm run start:local**，启动脚本会使用已下载的本地 Qwen，优先选择独立显卡。便携源码包默认不包含数 GB 的模型与训练数据缓存。

### 边改边看

在项目目录执行 `npm run dev`（Windows PowerShell 也可用 `npm.cmd run dev`），打开 [开发工作台](http://127.0.0.1:5173)。首次使用源码时先执行 `npm ci` 安装开发依赖。终端按 Ctrl+C 退出。

| 保存的文件 | 开发页的行为 |
|---|---|
| `public/style.css` | 新样式立即出现，已展开的弹窗、焦点和未提交的输入保留 |
| `public/*.js` 或 `public/index.html` | 浏览器自动刷新页面，未提交的输入可能丢失 |
| `agent.mjs`、`workflow.mjs` 等后端模块 | 自动重新载入网站服务，Qwen 继续运行。新建工单或补料可验证新逻辑，已有分析保留原记录 |

开发模式使用 `aftercare_dev` 库和独立登录 Cookie，可与 3210 端口的演示工作台同时运行。两者都可复用已经启动的本机 Qwen。若需使用其他开发端口，可设置 `DEV_PORT`。运行 `npm run test:dev` 会在临时项目副本里实际修改文件，用 Chrome 验证这些行为。

|演示身份|账号|演示密码|
|---|---|---|
|顾客|customer|DemoBuyer2026!|
|商家|merchant|DemoShop2026!|
|第二位顾客|customer2|DemoSecond2026!|

首次体验可在“我的订单”生成新的演示订单，提交“苹果到货后发现碰伤，希望退还部分货款”，数量与照片先留空。在助手追问后补 3 件和一张照片，商家核对 20.40 元建议，顾客确认结果。fixtures/sample-evidence.png 是用于演示上传的示意图。实际审核需查看顾客提交的原图。

## 运行方式

- **规则演示**。未配置模型时，系统从店规、材料和订单计算建议，界面显示“规则演示”。这条路径可在无网络的课堂演示。
- **真实模型**。在已有的 .env 中设置 LLM_BASE_URL 和 LLM_MODEL；云服务通常还需要 LLM_API_KEY。本机已准备的 Qwen 和 llama.cpp 可按部署文档启动。模型自行选择工具，建议必须通过规则、引用和金额检查。故障时界面显示“规则回退”。
- **视觉辅助**。服务端直接加载 vision/weights.json 对上传图片做清晰度初筛；训练不是运行应用的前置条件。

## 交付物

|希望查看的内容|入口|
|---|---|
|方案、状态机和范围|[需求与设计](docs/需求与设计.md)|
|开题、实验设计与答辩讲解|[开题与答辩](docs/开题与答辩.md)|
|验证结果、迭代记录与局限|[验收报告](docs/验收报告.md)|
|启动、外部模型、HTTPS 与数据卷|[部署与运维](docs/部署与运维.md)|
|接口、订单导入和状态约束|[接口说明](docs/API.md)|
|模型接入与政策对照实验|[工单评测](evaluation/README.md)|
|图片数据集、训练和复现|[视觉实验](vision/README.md)|

## 重跑验证

```shell
npm test
npm run test:browser
node evaluation/evaluate.mjs --report
```

浏览器测试需要 Chrome 或 Chromium。可用 BROWSER_PATH 指向本机可执行文件。执行 npm run test:browser -- --screenshots 可更新三张演示截图。测试使用临时数据库和固定规则，真实模型验证单独执行 node --env-file-if-exists=.env evaluation/live-smoke.mjs --report。

## 代码入口

public/ 是中文响应式工作台，server.mjs 处理 HTTP、登录和权限，mysql.mjs 定义 MySQL 表，store.mjs 管理事务、会话和数据归属。workflow.mjs 实现工单状态转换，agent.mjs 编排工具调用，knowledge/ 存放版本化政策，vision/ 包含训练和推理代码。Dockerfile、compose.yaml 和 Caddyfile 提供带 MySQL 数据卷和 HTTPS 入口的部署配置。
