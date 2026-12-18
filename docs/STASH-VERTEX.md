# Stash 上用 DeepSeek 对话、Vertex AI 绘图

适用于 [Stash 本地版 v1.7.2](https://github.com/hakityc/siri-llm/releases/tag/stash-v1.7.2)。假设 Siri 已能用 DeepSeek 对话。首次安装见 [README](../README.md#stash-本地版)。

**已有项目 ID 和可用的 Vertex AI 专用密钥，直接从第 2 步开始。** 配置保存后，日常只需让 Siri 画图。无需部署中转、手动刷新令牌或给 AI Studio 充值。

## 1. 在 Google Cloud 准备密钥（首次配置）

1. 在控制台选定项目，确认它已关联目标结算账号，记下项目 ID，别填项目显示名称。确认 [Agent Platform API](https://console.cloud.google.com/apis/library/aiplatform.googleapis.com)（`aiplatform.googleapis.com`）已启用。
2. 在[服务账号](https://console.cloud.google.com/iam-admin/serviceaccounts)中选一个专用账号，没有再创建。在项目 [IAM](https://console.cloud.google.com/iam-admin/iam) 确认该服务账号已有 Agent Platform User（`roles/aiplatform.user`）。已有权限就跳过授权。
3. 在同一项目的[凭据](https://console.cloud.google.com/apis/credentials)中创建 API 密钥，选择绑定上述服务账号，API 限制只选 Agent Platform API。若选项置灰，先看下方排障。保留原来仅允许 Gemini API 的密钥。

这是[绑定服务账号的 Cloud API 密钥](https://docs.cloud.google.com/docs/authentication/api-keys)。无需下载服务账号 JSON 私钥。仅在自己的设备上填写密钥，勿写入仓库、公开覆写、截图或日志。

## 2. 在 iPhone 上保存绘图设置

在 Stash 首页打开「Siri 大模型」→「模型」→「绘图设置」。保留原有 DeepSeek 对话配置和通用请求策略。

| 字段 | 怎么填 |
| --- | --- |
| 服务商 | Google Cloud（Vertex AI） |
| 项目 ID | 第 1 步的完整项目 ID |
| Cloud API 密钥 | 该项目的专用密钥 |
| 模型 | 沿用默认的 `gemini-nano-banana-3`，插件已使用全局端点 |
| 绘图代理策略 | 点「策略组」选择已有的「谷歌服务」。组名不同就选自己的实际组名 |

点「保存」，重新打开面板，确认绘图服务、项目、策略及密钥已配置状态。绘图策略只影响绘图相关请求，对话沿用原策略。

## 3. 用一张图验收

1. 直接对 Siri 说「帮我画一张戴红围巾的小企鹅」。确认收到图片。面板的「画一张试试」适合单独排查绘图服务，正常验收可跳过，避免多生成一张。
2. 在 Stash 连接记录里按时间查 `aiplatform.googleapis.com`，确认命中「谷歌服务」，并查看最终节点。面板显示组名只能说明选了该组。
3. 新开一轮普通问答，确认 Siri 正常回复，面板对话服务仍为 DeepSeek。

试画和 Siri 生图都可能产生费用。如果使用赠金，先在 [Cloud Billing](https://console.cloud.google.com/billing) 核实适用范围。入账后按项目、日期和 SKU 对照原始费用、赠金名称或 ID 及净费用。仅凭净费用为零无法判断用了哪笔赠金。月赠金的自动领取见[开发者权益说明](https://developers.google.com/profile/help/benefits)。

## 仅在创建密钥或调用失败时排查

### 创建密钥时 Agent Platform API 置灰

只有提示 `constraints/iam.managed.disableServiceAccountApiKeyCreation` 时才走这条分支。

1. 在[组织政策](https://console.cloud.google.com/iam-admin/orgpolicies)顶部选择**目标项目**，查找「Block service account API key bindings」，查看有效政策和来源。若已允许 `aiplatform.googleapis.com`，检查创建密钥和绑定服务账号的权限，无需再改政策。
2. 若继承的政策不允许该服务，请有权限的管理员评估**仅覆盖此项目**。保持实施开启，保留原有条件和允许项，在适用规则的 `allowedServices` 中追加 `aiplatform.googleapis.com`。例如原来只有 `generativelanguage.googleapis.com`，则同时保留这两项。托管约束不会自动合并父级配置。
3. 保存前复核范围。例外也适用于本项目内其他具备相应权限的密钥创建者，且后续父级调整不会自动合并。无需关闭整个组织的限制或授予 Owner (Legacy)。经批准的政策生效后（最多约 15 分钟），返回第 1 步创建密钥。

参考 [Google 授权密钥条件](https://docs.cloud.google.com/gemini/platform/models/start/api-keys?usertype=standard)和[托管约束继承规则](https://docs.cloud.google.com/organization-policy/create-organization-policies)。

### 已有密钥，绘图仍报 403

先核对手机使用的项目和绘图密钥。若能看到 Google 返回的 `error.details[].reason`，按原因检查。

| 提示 | 优先检查 |
| --- | --- |
| `API_KEY_SERVICE_BLOCKED` | 核对密钥的 API 限制和所属项目启用的服务。仅允许 Gemini API 的密钥无法调用 Vertex AI |
| `SERVICE_DISABLED` | 检查报错指向的项目是否已启用 `aiplatform.googleapis.com` |
| 缺少 `aiplatform.endpoints.predict` | 检查密钥实际绑定的服务账号在目标项目的权限 |

只有「GenerateContent 被拦截」时，先核对以上三项。创建密钥受限和已有请求返回 403 是两个独立的检查点。排障时只分享脱敏后的错误原因和服务名。
