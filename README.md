# Garmin Connect → Google Drive → ChatGPT

## English overview

> **Ask ChatGPT on your phone about your Garmin data — without uploading screenshots or exporting files.**
>
> “How did my training load, sleep, and overnight HRV change over the past week?”
>
> This project automatically syncs a rolling 30-day summary of your Garmin Connect activities and wellness data to a private file in Google Drive. Once you connect Google Drive to ChatGPT, you can ask questions about your training and recovery directly from your phone.
>
> The sync runs entirely in the cloud, even when your computer is off. No OpenAI API key or additional AI API costs are required for syncing.
>
> Supports both Garmin Connect China and Global accounts.

## 中文简介

> **打开手机 ChatGPT，直接询问你的佳明训练和恢复数据。无需截图，无需手动导出文件。**
>
> 「我最近一周的训练负荷、睡眠和夜间 HRV 有什么变化？」
>
> 本项目自动将 Garmin Connect 最近30天的训练和健康数据同步至你的私有 Google 云盘。完成配置并将 Google Drive 连接到 ChatGPT 后，即可在手机上通过自然语言查询和分析训练数据。
>
> 全程云端运行，电脑关机后仍可自动同步。同步过程无需 OpenAI API 密钥，不产生额外的 AI API 费用。
>
> 支持佳明中国区和国际区账号。

[开始配置](#配置前先选区) · [用 Codex 配置](./CODEX.md) · [手机提问示例](#手机上的第一句话) · [版本与验证范围](#版本状态与实验性功能)

## 国际区手机示例 · Global mobile preview

| 同步时间与数据范围 · Sync status & coverage | 心率、HRV 与睡眠 · Heart rate, HRV & sleep |
| :---: | :---: |
| [<img src="./screenshots/sync.jpg" width="320" alt="手机 ChatGPT 从 Google Drive 读取摘要，显示同步时间和数据覆盖范围">](./screenshots/sync.jpg) | [<img src="./screenshots/wellness.jpg" width="320" alt="ChatGPT shows heart rate, overnight HRV, sleep stages, stress and Body Battery">](./screenshots/wellness.jpg) |

## 可以查看哪些数据

| 数据 | 有返回值时可读的项目 |
| --- | --- |
| 训练 | 当地时间、类型、距离、API 时长、总经过和移动时长、心率、爬升、消耗、训练效果与负荷 |
| 跑步 | 步频、步幅、功率、触地时间、垂直振幅、垂直比、VO₂max、心率区间时长 |
| 日常 | 步数、静息与最高最低心率、压力、身体电量变化与高低值 |
| 恢复 | 睡眠时长、评分、睡眠阶段、夜间与周均 HRV 等 |

API 时长、总经过和移动时间分别保留，不用其中一个补另一个。[佳明官方说明](https://developer.garmin.com/gc-developer-program/personal/personal-faq/)指出，设备和接口提供的字段可能与 Garmin Connect App 中看到的不同。

## 同步流程 · How it works

1. **手表上传。** 运动记录先同步到你所用地区的 Garmin Connect。
2. **云端自动同步。** Google Apps Script 每 15 分钟通过佳明官方 Personal API 检查训练变化，按需更新 Google Drive 中的私有摘要。
3. **手机按需读取。** 在已连接 Google Drive 的 ChatGPT 中提问。ChatGPT 读取云盘里已有的摘要，提问本身不会触发佳明同步。

- **更新时间**　新活动、导出字段变化或日期窗口滚动时更新。北京时间 08:00 和 20:00 之后首次成功检查也会刷新健康信息。无变化时跳过写入，文件里的同步时间可能早于最近检查时间。
- **日期与单位**　日期按北京时间确定，活动保留当地开始时间，健康记录使用佳明日历日期。单位写在列名里。`—` 表示未获取到，0 表示实际返回零。
- **文件与隐私**　每个地区只写一份私有纯文本。首次建档后绑定文件 ID，后续原位更新，不设公开分享链接。文件包含活动 ID，仍属私人数据。
- **同步延迟**　实际延迟取决于手表上传、佳明入库、Google 调度和 Drive 读取。没有实时推送、自动 AI 点评、Siri 指令或聊天内强制刷新的功能。

The script checks for activity changes every 15 minutes and schedules wellness refreshes for the morning and evening (Beijing time). ChatGPT reads the saved summary on request. Your usual ChatGPT usage limits and app permissions apply.

## 配置前先选区

Use **one private project per region**. Run `createChinaTarget` for China or `createGlobalTarget` for Global. Check the region code in `probeCloud` before entering a key.

| 项目 | 中国区 CN | 国际区 GLOBAL |
| --- | --- | --- |
| 先核对近期运动 | [中国区 Connect](https://connect.garmin.cn/) | [国际区 Connect](https://connect.garmin.com/) |
| 密钥入口 | [中国区 Personal API Key](https://connect.garmin.cn/app/settings/personalApiToken) | [国际区 Personal API Key](https://connect.garmin.com/app/settings/personalApiToken) |
| 私有项目建议名称 | Garmin 中国区私有同步 | Garmin Global 私有同步 |
| 首次运行的函数 | `createChinaTarget` | `createGlobalTarget` |
| 脚本临时属性名 | `GARMIN_CN_KEY` | `GARMIN_KEY` |
| 私有摘要 | `GarminCN-Training.txt` | `GarminGlobal-Training.txt` |
| API 主机 | `personal.connectapi.garmin.cn` | `personal.connectapi.garmin.com` |

**只用一个地区，就只配置对应的一列。** 地区以能看到目标运动的账号和密钥签发站点为准。手机语言、居住地、邮箱后缀都不足以判定。项目建档后绑定地区，后续不会自动改用另一站点。脚本无法从密钥文字判断签发地，务必先核实来源。

**已有国际区同步，想再加中国区？** 保留原项目，另建私有项目运行 `createChinaTarget`。两个项目互不写入对方的文件。旧版公开模板的 `createTarget` 仍是国际区入口，旧版已绑定的国际区项目可沿用原文件和用户属性。不要把两组密钥放在同一项目里。

**中国区数据处理**　中国区数据将经 Google 处理并保存到 Drive，选择 ChatGPT 读取时也会提供给该服务。请先确认同意这种处理方式，且能使用相关服务。中国区手机端仍待逐项核对。

## 准备工作

1. 在所选地区的 Garmin Connect 确认目标账号已经能看到自己的运动。刚切换地区时，先核对同一条活动。只看手表记录或语言设置不足以确认数据已进入该账号。
2. 准备能使用 [Apps Script](https://script.google.com/home) 和 Drive 的个人 Google 账号。先确认 ChatGPT 的「设置 → 插件」或「设置 → 应用」里能找到并连接 [Google Drive](https://help.openai.com/en/articles/10929079-google-drive-app-and-setup-in-chatgpt)。使用同一个 Google 账号。若应用不可用，仍可从 Drive 手动下载 TXT 再上传到对话。
3. 在上表对应地区的密钥页检查是否有可用的 Personal API Key，按需自行创建并妥善保存。[官方入门](https://developer.garmin.com/gc-developer-program/personal/personal-api/)和 [FAQ](https://developer.garmin.com/gc-developer-program/personal/personal-faq/)说明了期限、撤销和限流。请勿把密钥交给作者、Codex 或任何聊天窗口。
4. 仅处理本人的数据，个人非商业使用。请先阅读 Garmin 条款、Google 和 ChatGPT 的数据处理设置，确认自己愿意让对应服务处理这些数据。脚本运行受 [Google 配额](https://developers.google.com/apps-script/guides/services/quotas)与佳明限流约束。本项目无需开通付费 API。

**已有自动同步或同名文件？** 先核对原有流程。默认建档遇到同名文件会停止。只有早期版本留下的中国区连接检查占位文件可使用下方的专用绑定步骤。不要为了绕过检查删除或公开现有数据。

## 安装

也可以直接把 [CODEX.md](./CODEX.md) 的指令交给能访问本仓库的 Codex。手动配置按下面顺序操作。

**首次安装默认只同步摘要。** 只需复制 [Code.gs](./apps-script/Code.gs) 和 [appsscript.json](./apps-script/appsscript.json)，无需另行粘贴 `src/`。已有项目请先阅读[升级、复核与回退指南](./docs/UPGRADE-1.3.md)。

### 1. 建立自己的私有项目

在 [Apps Script](https://script.google.com/home) 新建独立项目，按上表命名。确认项目在自己的云盘中，只有本人可访问。将 [Code.gs](./apps-script/Code.gs) 全文替换默认代码。打开「项目设置」，勾选显示 `appsscript.json` 清单文件，返回编辑器，用 [appsscript.json](./apps-script/appsscript.json) 替换默认清单，保存。服务栏应出现 Drive v3。使用默认 Google Cloud 项目即可。

**先了解权限，再授权。** 清单申请整个 Drive 的读写权限、访问外部服务、管理本项目触发器。模板只检查项目、查找同名文件、创建并更新绑定的摘要，外部请求只发往绑定地区的佳明 API 主机。Google 的 Drive 授权范围大于实际用途。自行审查源码、开发者身份和授权范围，任何一项不符都应停止。无需发布为网站或开放匿名访问。

### 2. 初始化并探测

在编辑器顶部选择函数，点「运行」。每步看「执行日志」，成功后再继续。

| 顺序 | 函数 | 应看到的结果 |
| --- | --- | --- |
| 1 | 中国区运行 `createChinaTarget`，国际区运行 `createGlobalTarget` | 首次由本人完成 Google 授权。`PRIVATE_TARGET_OK` 表示已创建并绑定对应的私有文件，初始正文只有 `GARMIN_SYNC_PENDING` |
| 2 | `probeCloud` | `PRIVATE_DRIVE_OK GARMIN_REACHABLE`。这里的 400 或 401 来自特意不带密钥的探测，只证明接口可达。核对日志末尾的地区代码和文件名，不匹配就停下 |

**仅供旧中国区占位文件迁移**　若已确认云盘内恰有一份私有 `GarminCN-Training.txt`，正文只有原版“等待佳明授权，尚无真实数据”的三行连接检查，且没有其他写入者，可在全新项目用 `bindChinaPlaceholder` 代替第 1 步。收到 `CN_PLACEHOLDER_BOUND` 再运行 `probeCloud`。绑定时不写文件。真实摘要、修改过的正文、非私有或重名文件都会被拒绝。

### 3. 由本人输入密钥

在「项目设置 → 脚本属性」新增属性，中国区名称填 `GARMIN_CN_KEY`，国际区填 `GARMIN_KEY`，值由本人粘贴原始 Key，不加引号或前缀。保存后切回编辑器，立即运行下一步。**不要截图、录屏或让助手读取属性页面。**

[脚本属性](https://developers.google.com/apps-script/guides/properties)对项目用户共享。导入函数会先取走并删除临时脚本属性。首次鉴权成功后，密钥即保存到当前用户属性。若后续数据解析失败，可直接重试预览。已有密钥时，替换用的新密钥仍须通过完整预览才会生效。用户属性不是专用密钥保险库，项目编辑者可以改代码间接读取密钥。始终保持项目私有。若导入中断，检查并清除遗留的临时属性。

### 4. 验证后开启定时同步

| 顺序 | 函数 | 成功条件 |
| --- | --- | --- |
| 3 | `importKeyAndPreview` | `READ_ONLY`。使用真实凭据取数，内存生成摘要，尚未写入训练内容 |
| 4 | `controlledWrite` | 30 分钟内运行，活动未变时返回 `VERIFIED`。写后对照 Drive 的 SHA-256 |
| 5 | 人工核对 | 在 Drive 确认文件仅本人可见。对照佳明同一条活动，检查日期、类型、距离、时间口径和平均心率 |
| 6 | `startCloud` | `ACTIVE_15_MIN`。触发器页应只有一个 `cloudTick`，核对其设置为「时间驱动 → 分钟定时器 → 每 15 分钟」 |
| 7 | `cloudTick` | 无变化时返回 `NO_CHANGE`，有变化或到刷新时段时返回 `VERIFIED` |

在「脚本执行」页等到一条类型为「时间驱动」的 `cloudTick` 完成。「编辑器」只代表手动运行。实际调度时间可浮动，参见 [定时触发器说明](https://developers.google.com/apps-script/guides/triggers/installable)。

## 手机上的第一句话

在手机 ChatGPT 中选择已连接的 Google Drive，复制下方对应地区的提问。第一次使用时，先核对摘要里的同步时间和最近一次训练，再让 ChatGPT 分析。

**中国区**

> 只读 GarminCN-Training.txt，确认首行是 Garmin Connect 中国区。告诉我文件内的同步时间、最近一次训练的日期、类型、距离、API 时长、总经过、移动时间和平均心率。缺失请注明，文件未找到或地区不符时请停止。

**国际区**

> 读取我的 Google Drive 中的 GarminGlobal-Training.txt。先告诉我文件内的同步时间，再给出最近一次活动的当地日期、类型、距离、API 时长、总经过时间、移动时间和平均心率。距离换算成公里，时间换成时分秒。缺失项请注明。找不到文件时请明确说没读到，不要用聊天记忆补全。

电脑关机后正常保存一次新运动。记下 Garmin Connect 显示新记录的时间，再看 Drive 修改时间，最后核对手机回答。三者分开记录，可以定位上传、轮询和读取的延迟。需要立即检查时，登录自己的脚本编辑器运行 `cloudTick`。这会按原规则检查，未发现变化就不会重写。

## 版本状态与实验性功能

**V1.2 / V1.3 候选版** · [升级、复核与回退](./docs/UPGRADE-1.3.md) · [合成 TXT 示例](./examples/core.txt)

| 功能 | 当前验证范围 |
| --- | --- |
| 训练和健康摘要 | 默认开启。旧版已在中国区和国际区验证云端同步，手机截图来自国际区。中国区手机端逐项对照仍待完成 |
| 跑步逐圈、间歇分组与恢复段 | 默认关闭。新版通过合成数据离线测试，尚待在 Google Apps Script 和双区真实设备上验证 |
| 自动补抓、字段缺失保护和运行自检 | 新版通过离线测试，尚待云端实测 |

**Release candidate.** The default is summary-only. The mobile examples show the Global account workflow. The China workflow has been tested through Drive readback and scheduled execution with the earlier summary version. Mobile verification for China is pending. Optional lap and interval details have only been tested offline with synthetic data.

默认模式不下载 FIT。仅显式启用 `FIT_AUTO` 后，原始 ZIP 与 FIT 会进入本人的 Google 脚本内存，文件可能包含路径和设备标识。解析器只导出白名单字段，不保存原件、GPS、活动标题、账号资料或原始响应。

08:00 和 20:00 后，如果当天睡眠或夜间 HRV 尚缺，脚本会在同一触发器后续轮次有限补查。摘要未变时也能补抓到期明细。执行 `syncStatus` 查看检查、摘要取数与写入时间。

**中国区验证范围**　已核对[中国区参考源码](https://github.com/williamslay/Garmin-China-Data-GPT-Sync)的请求路径，并在真实中国区账号上验证了活动和健康取数、私有文件原位更新、SHA-256 校验、Drive 读回、无变化跳过写入及 Google 时间驱动执行。部分睡眠记录的日期无法确认，已逐条跳过并注明。中国区手机端逐项对照仍待验收。

## 维护和排错

| 看到的提示 | 怎么处理 |
| --- | --- |
| `NAME_EXISTS` / `NO_TARGET` | 存在同名文件或尚未绑定。先确认是否已有项目。新装按地区建档，勿删除旧档。既有同名文件即使是空占位也不会被自动接管。`NOT_PLACEHOLDER` 表示不满足旧版迁移条件 |
| `REGION_LOCKED` / `KEY_REGION` | 地区或临时属性名不匹配。检查探测结果。另一区须用独立项目，清除误放的临时属性并核对密钥来源 |
| `PROBE_403` / `NETWORK` | 检查所选站点和 Google 云端网络。不要改域名试送密钥 |
| `HEALTH_UNAVAILABLE` | 接口缺失或日期不明导致旧指标可能丢失，先保留旧摘要。首次遇到无效日期时会跳过该条并标明缺失，不按数组顺序推算日期 |
| `NOT_OWNER_ONLY` / `DRIVE_TARGET` | 核对项目和文件是否仅本人可见、名称与类型正确且未进回收站。不要开放共享来解决权限错误 |
| `NO_KEY` / `GARMIN_401` / `GARMIN_403` | 检查对应地区密钥、期限、授权。若已运行，先执行 `stopCloud`，再由本人按步骤 3～7 更新。请勿向他人提供 Key |
| `NO_DATA` / `HEALTH_EMPTY` / `ACTIVITIES_EMPTY` | 核对对应地区最近 30 天记录，等待设备同步。整体空数据保护不代表各项指标一定完整 |
| `GARMIN_429` / `COOLDOWN` | 已限流，留出冷却时间，避免连续手工重试 |
| `PREVIEW_REQUIRED` / `PREVIEW_PENDING` | 重新预览并在 30 分钟内完成首次写入。已导入的密钥通常无需再次输入 |
| `EXTERNAL_CHANGE` / `CONFLICT` / `SHA_MISMATCH` | 停止触发器，核查文件版本、其他写入者和原始内容。不要直接改校验值或盲目重试 |
| `SERVICE_ERROR` | 检查授权、Drive v3、执行记录和配额。报错时只分享经过脱敏的错误码 |

错误码统一带 `SYNC_` 前缀。脚本用锁防止本项目并发写入，并在写入前再次核对版本。写入超时后先读取并比较校验值，确认旧版本未变化才会重试一次。无法核实时停止。请勿让其他程序同时写该文件。写后校验失败不等于云端已自动回滚。

**暂停**　运行 `stopCloud`，检查触发器已移除。文件和密钥保留，便于恢复。恢复时运行 `startCloud`。永久停用时再由本人决定是否撤销佳明 Key、Google 授权及清理项目和数据。撤销原密钥会影响所有复用该密钥的程序。

## 开发与验证

- 公开模板采用自写 Apps Script，无需 Python、Cloudflare、MCP 服务器或任何第三方登录库。
- 修改 `src/` 后运行 `node build.cjs` 重新生成 `apps-script/Code.gs`。使用 Node.js 18+ 运行 `node tests/run.cjs` 检查生成文件并执行全部离线测试。只检查原版摘要时可运行 `node tests/smoke.cjs`。
- 自用原型已完成国际区取数、原位写入、校验和定时执行。手机端示例来自国际区，不能代替中国区验收。电脑关机后新增运动的端到端延迟仍待实测。
- 自用原型保留了从 Windows 迁移的部分 FIT 快照。公开模板已通过双区离线测试。中国区实测使用了绑定已有空白占位文件的流程。新建文件分支由模拟测试覆盖。
- 提交问题时请隐去个人健康数据、密钥、属性值和私人链接。

[脚本源码](./apps-script/Code.gs) · [权限清单](./apps-script/appsscript.json) · [从零复盘与小红书图文稿](./XIAOHONGSHU.md)

## 用过哪些 GitHub 项目

| 仓库 | 在这次工作中的用途 |
| --- | --- |
| [garmin/connect-personal-api-python](https://github.com/garmin/connect-personal-api-python) | 佳明官方示例，参考密钥换令牌、请求和字段。云端用 Apps Script 实现 |
| [garmin/fit-python-sdk](https://github.com/garmin/fit-python-sdk) | Windows 归档实际使用的官方 FIT 解码库，未打入本模板 |
| [adamginzberg/garmin-mcp](https://github.com/adamginzberg/garmin-mcp) | 研究 fit.py 解析和降采样思路，未运行其 MCP 服务 |
| [williamslay/Garmin-China-Data-GPT-Sync](https://github.com/williamslay/Garmin-China-Data-GPT-Sync) | 参考中国区主机、令牌路径、活动与四类健康数据的响应结构。无需部署其 Worker |
| [BorisBW/garmin-mcp-cn](https://github.com/BorisBW/garmin-mcp-cn) | 调研中国区登录与工具兼容性，未接入 |
| [BorisBW/claude-fitness-cn](https://github.com/BorisBW/claude-fitness-cn) | 参考跑步复盘的使用场景，未安装 |
| [cyberjunky/python-garminconnect](https://github.com/cyberjunky/python-garminconnect) | 调研额外指标的可行性，没有切换到非官方认证 |

以上项目各自遵循原仓库许可。本仓库是独立的个人实践，与 Garmin、Google、OpenAI 无官方隶属关系。
