# 工单业务接口

前端与 API 使用同一来源。除配置、健康探针和登录外，接口都校验会话。写请求使用 JSON，请求成功后界面应从最新响应更新工单版本。时间以带时区的 ISO 字符串传递，金额单位为人民币分。

## 登录与订单

| 方法 | 路径 | 请求与返回 |
| --- | --- | --- |
| GET | /api/config | 返回 demo 标志，控制演示账号和演示订单按钮 |
| GET | /api/health | 返回服务状态 ok |
| POST | /api/login | username、password；返回 user 并写入有效期 12 小时的 HttpOnly 会话 Cookie |
| GET | /api/me | 返回当前 user，包含 id、name、role |
| POST | /api/logout | 提交空对象，服务端注销当前会话 |
| GET | /api/orders | 返回 orders。顾客可查看自己的订单，商家可查看店铺订单 |
| POST | /api/orders/demo | 演示顾客提交空对象，生成一笔新的已签收模拟订单 |

## 处理一笔到货破损工单

| 方法 | 路径 | 内容 |
| --- | --- | --- |
| POST | /api/tickets | 顾客提交 orderId、description，可填 damagedQuantity 和 photos。一单一案 |
| GET | /api/tickets | 返回 tickets，按最近处理时间降序。顾客只能看到自己的工单 |
| GET | /api/tickets/{id} | 返回 ticket，包含订单、分析结果、凭证、最终决定和处理事件 |
| POST | /api/tickets/{id}/supplement | 顾客提交 version 及新增说明、校正数量或照片。重新运行助手核对材料 |
| POST | /api/tickets/{id}/decision | 商家提交 version、outcome、amountCents、note；approve 的金额须为正且不超过实付，reject 对应零元 |
| POST | /api/tickets/{id}/confirm | 顾客提交 version，确认处理结果，工单转为已结案 |
| GET | /api/evidence/{id} | 按工单归属鉴权后直接返回图片二进制 |

创建返回 HTTP 201，正常读取和更新返回 HTTP 200。凭证 photos 中每项包括 name 与形如 data:image/png;base64,... 的 dataUrl。服务端校验实际可解码的 PNG/JPEG，单张最多 2 MiB，单次最多 3 张，每案累计最多 6 张。证据仅用于审查，建议金额以订单和模拟政策核算。工单里的退款方案记录处理决定；实际支付清算需要另外接入支付系统。

ticket.analysis 为最近一次助手建议。ticket.assessments 按处理顺序保存每轮核对的时间、对应工单版本、描述、破损件数、附件编号及完整处理建议。可通过建议中的政策版本、条款文本和工具轨迹还原当时的依据。商家决定与顾客结案保留这些记录。旧版待审数据只能还原最后一轮可证实的材料和结果。

| 状态 | 后续操作 |
| --- | --- |
| needs_info 待补料 | 顾客补材料，或商家说明原因驳回 |
| in_review 待审核 | 顾客仍可更正材料；商家批准或驳回 |
| resolved 待确认 | 顾客查看决定并确认 |
| closed 已结案 | 可查阅 |

重复提交、旧版本写入或与当前状态不相容的请求返回 409；客户端需刷新工单。无会话返回 401，角色不符返回 403，访问他人订单、工单或附件返回 404。校验错误返回 400。所有 API 错误使用含 error 字段的 JSON 对象。

## 私有模式的订单数据

私有模式启动时创建顾客 customer、customer2 和商家 merchant，口令来自环境变量，初始订单为空。将订单准备为 UTF-8 JSON 数组，示例见 examples/orders.json。使用与服务器相同的MySQL 连接设置和 MYSQL_DATABASE 执行以下命令。

如果订单属于其他顾客，管理员可先通过环境变量 NEW_CUSTOMER_PASSWORD 提供独立口令，再执行 `node --env-file-if-exists=.env scripts/create-customer.mjs buyer_42 小林`。成功后从当前环境移除 NEW_CUSTOMER_PASSWORD。新增账号可以在同一登录页面使用。开通操作不会覆盖已有身份。

```sh
node --env-file-if-exists=.env scripts/import-orders.mjs examples/orders.json
```

将示例签收时间换成实际签收时间后再作为新订单导入。相同订单重复导入会跳过，已有订单发生字段冲突时整批回滚。不能重写归属、价格或已有关联工单的订单。订单名称、数量、金额及顾客归属均在服务端校验。演示和私有模式使用不同的 MySQL 库，口令轮换会撤销该账号现有会话。

## 重跑私有部署验收

安装开发依赖后运行 `node --env-file-if-exists=.env scripts/private-smoke.mjs`。需要 OpenSSL 和本机 Chrome 或 Chromium；可通过 OPENSSL_PATH 与 BROWSER_PATH 指定它们的位置。脚本建立临时数据库和仅监听回环地址的 HTTPS 代理，校验会话、账号开通、订单导入、工单申报、商家查看与跨顾客隔离，然后清理临时证书和文件。本次验收覆盖本地私有部署路径，Docker 容器运行与公网证书另行验证。

