# Garmin FIT 云端自动下载与解析｜Codex 开发任务书

**目标仓库**　[zzsheepzz/Garmin-Connect-ChatGPT-Sync](https://github.com/zzsheepzz/Garmin-Connect-ChatGPT-Sync)  
**核查基线**　2026-12-30 · main · [bc1e2799](https://github.com/zzsheepzz/Garmin-Connect-ChatGPT-Sync/tree/bc1e2799b783dd52033c621bdbef8332c77f5c98) · [候选功能提交 00da96a2](https://github.com/zzsheepzz/Garmin-Connect-ChatGPT-Sync/commit/00da96a22309b42429be70c148b43652aa022354)

## 交给 Codex 的指令

请直接在现有仓库实现、测试并交付可安装的代码。先读 `CODEX.md`、`docs/UPGRADE-1.3.md` 和当前源码，比较当前 HEAD 与上述基线。已有功能复用，已修复的问题补回归测试。先完成离线开发，不要停在方案讨论。

我要在电脑关机时，手表经手机或 Wi-Fi 把跑步上传 Garmin Connect，云端自动发现新活动、下载原始 ZIP、解压 FIT、提取实际圈和间歇，再把逐公里数据及可选的约 5 秒采样写进原有私有 TXT。手机 ChatGPT 按需读取即可。我不想每次手动导出、上传、运行命令或发截图。

**验收优先级**　先保护现有文件，再跑通真实活动的自动逐圈和补抓，最后补齐逐公里与时间序列。两阶段都要交付代码，线上验证受限时明确列出未测项。优先免费，不开通结算，不购置服务器，不引入新的常驻进程、公开接口或 AI API。未经单独授权，不改线上项目、密钥、触发器、真实文件或仓库远端。

## 1. 现状与必须先修的问题

- 仓库已有 V1.2 / V1.3 候选实现。`DETAIL_MODE` 缺省为 `OFF`，`JSON` 可取类型合计，`FIT_AUTO` 已有二进制下载、解压、逐圈、间歇归组及补抓。当前只选 `running`，未导出 Record / Event 时间序列。仅打开开关无法获得历史样式的逐公里和 5 秒数据。
- 12 月 30 日北京时间 20:07 的国际区文件有 12 份本机解析的历史快照，当日新增跑步只有摘要。20:03 的中国区文件和国际区文件均未见 `[训练明细 v1]`。这次只核对了文件结构，线上脚本版本、属性、API 权限和触发器状态待查。GitHub 更新不会自动证明私有项目已升级。
- 在 Node.js 24.24.0 上运行 `node tests/run.cjs`，基线通过 51 项 FIT 检查、28 个集成场景、6 个模拟完整流程等。**以下两个额外实验使用合成数据，不涉及真实 Garmin 请求。**

| 额外实验 | 基线结果 | 对交付的影响 |
|---|---|---|
| 给国际区模拟摘要追加旧版快照标记，模拟可信的旧文件基线，在 OFF 下预览并受控写入 | 预览保留，写后返回 `VERIFIED`，旧尾段消失 | 上线前必须修复。附录给出可运行的复现用例 |
| 对同一合成活动分别使用正常 ZIP、内部 FIT 校验失败的 ZIP、下载返回 404 | 三次写入都能返回 `VERIFIED`。圈数依次为 4、0、0，后两次为 `pending` | `VERIFIED` 仅说明写入校验通过，不能作为 FIT 成功证据 |

### P0 · 旧快照不得静默丢失

定位 `src/details.js:splitFile_`、`src/sync.js:executeSync_` 和 `src/core.js:compose_`。基线将无 v1 标记的整份旧文件视作前缀，常规刷新会重建摘要和健康表，只拼回能识别的明细块。旧版尾段可能随之消失。文件校验值只能确认写入结果与候选内容相符。

1. 先用附录复现。解析时分开处理摘要、旧快照、新版明细。识别旧标记，校验分区、结构、活动归属和边界。首次迁移前给出脱敏预览，列出各类块数、预计保留数、冲突数、字节数及移除数。**无法识别的尾段、块重复、损坏或可能丢失时，拒绝写入并报告原因。**
2. 可确认的旧块按原文保留，将旧快照与新明细隔开。相同活动只统计一次，优先使用当次校验有效的云端明细。旧块仅作历史参考，活动变更后不得据此填补新值。既有 30 天窗口与历史存档策略分开处理，旧存档移除或迁出须经本人确认并有可恢复副本。
3. 覆盖 OFF、JSON、FIT_AUTO、健康刷新、跨日、旧新版混排、第二次读回、写入中断、超限及外部编辑。保留原文件 ID、私有权限、写前版本与 SHA 核对、写后读回和中断恢复。发现另一写入者或未知 SHA 必须停止，禁止用重设线上校验值解决冲突。
4. 识别到新旧块并存时要能连续运行。遇到未知格式允许安全停止，但仅靠停止不能算完成对已知历史格式的兼容。

## 2. 推荐实现路径

```text
手表 → 同区 Garmin Connect
          ↓ 每 15 分钟由该区唯一的 cloudTick 检查
活动列表 → 选择新增或到期活动 → 详情核验 → 原始 ZIP → 内存解压 FIT
          ↓                                    ↓
  训练和健康摘要                     实际圈 / 间歇 / 公里 / 采样
          └──────────── 合并、校验、原位写入 ────────────┘
                    私有 Google Drive TXT → 手机 ChatGPT 按需读取
```

保留现有 Google Apps Script V8、Drive 高级服务 v3 和三项权限。国际区 GLOBAL 与中国区 CN 各用原有私有项目、原密钥、原目标文件和一个触发器。两个目标名分别为 `GarminGlobal-Training.txt` 与 `GarminCN-Training.txt`。建议先验国际区，因为最新跑步和旧快照都在这里。中国区保持原状直至单独验收。两区不共享令牌，不跨区重试，同一场训练可能有不同活动 ID，跨区汇总时不可直接相加。

| 代码位置 | 保留或扩展的职责 |
|---|---|
| `src/core.js`、`src/ops.js` | 同区鉴权、活动列表、二进制请求、额度、锁和脱敏状态。扩展状态以区分上次检查、摘要成功、FIT 成功与写入成功 |
| `src/details.js`、`src/zip.js` | 复用 `fetchDetails_`、`extractFit_`。下载二进制后在内存中解压，禁止按文本读取。区分 ZIP 结构、尺寸、CRC 和 FIT 编码错误 |
| `src/fit.js`、`src/laps.js` | 保持 `decodeFitLaps_` 和原有 L/G 行兼容。扩展公共解码流程，一次扫描提取所需消息，避免反复解压 |
| `src/queue.js`、`src/sync.js` | 新活动优先、自动补抓、版本迁移、单次合并写入、确认写入后再推进状态。将输出级别与解析版本纳入预览和缓存指纹 |
| `src/selftest.js`、`tests/`、`build.cjs` | 新模块加入构建清单，覆盖真实部署用的生成文件，更新合成样例和操作文档 |

### P1 · 先验通下载、逐圈和间歇

1. 按既有同区配置，用 Personal API Key 换短期令牌。按活动列表中的 ID 请求 `GET /activity-service/activity/{activityId}`，核对来源、活动 ID、类型及可比字段。用 `GET /download-service/files/activity/{activityId}` 取原始 ZIP。课表接口 `GET /activity-service/activity/{activityId}/workouts` 仅按需调用，默认 `INCLUDE_PLAN=false`。不得猜测国区下载能力。
2. 保留 ZIP 单一扁平 FIT 条目、压缩后 ≤ 2 MiB、展开 ≤ 8 MiB、膨胀 ≤ 40 倍、双层 CRC、文件头及长度检查。这些是现有项目保护值。真实文件被拒时先输出安全分类，例如压缩时间戳、额外条目、索引不连续或 CRC 错误。针对可验证的合法变体补样例和兼容实现，禁止关闭校验或随意取第一个文件。
3. 核对 FIT 的 Session、Lap、活动总量及有效开始时间。若双方都有可比较的 UTC 起点，应核对起点以避免等距离活动串单。当地时间缺时区时不可直接当 UTC。继续保留活动级 API 时长、FIT 计时、总经过、移动时长的区别。距离为米，时长为秒，配速为 `1000 × 计时秒 / 距离米`，分母为零或字段缺失时显示未知。
4. 逐圈 L 来自实际 Lap，工作组 G 必须有明确阶段或步骤、实际边界和恢复证据。相同步骤索引可多次出现，索引 0 有效。S 是类型合计，P 是计划。普通自动圈、手动圈、暂停和计划次数都不能单独证明实跑组数。只读取 `ok/partial` 中有证据的 G。无证据时保留 L，并写“实际组数未知”。
5. 单次下载成功后尽量一次完成所有已选解析。每 15 分钟检查一次，摘要未变也要补到期项。沿用首次失败后 15、60、360、1440 分钟的有限重试。404、暂缺、格式不支持、认证失败和 429 要分开处理。429 尊重 `Retry-After` 及现有冷却，401/403 或跳转不绕行。单条解析失败不清空旧明细，标为过期或待补。遇账户、授权或文件完整性错误则停止相关写入。

### P2 · 让新增活动也具备逐公里和时间序列

建议新增脚本属性 `FIT_OUTPUT=LAPS|KM|SERIES_5S`，仅在 `FIT_AUTO` 下生效。保持默认 LAPS，KM 追加逐公里，SERIES_5S 同时包含逐圈、逐公里和采样。该属性及以下 K/R 行均为**拟新增设计**。不得让旧用户自动开启额外数据处理。

- **解码。** 在现有白名单基础上读取 Record、Event 及必要的 Session 字段。参考 FIT Profile 对照无效值、比例和单位。支持有时间基准的压缩时间戳记录头，覆盖回绕、缺基准和截断。读取真实记录时间，支持智能记录的不等间隔。可将 Garmin 官方 SDK 用作离线交叉校验，避免把依赖 Node 或浏览器 API 的包直接粘进 Apps Script。
- **逐公里 K。** 按场次累计距离跨越 1000 米边界计算，保留最后不足一公里的余段。仅在连续、距离单调、无暂停歧义的相邻点之间插值，标明估算值。使用 timer 启停事件计算计时，经过时间单列。用原始记录算分段心率和功率，说明均值口径。缺失启停证据时，不能将经过时间直接当计时。遇到距离回退、长缺口或跨场次时不要强行补齐。
- **约 5 秒采样 R。** 基于真实时间选取实际记录点，保留首尾和必要的启停边界，按时间去重。输出相对秒、累计米、心率、速度，按可用性补充步频、步幅、功率、触地、垂直振幅及垂直比。核实跑步步频是步还是周期，避免重复乘二。不得凭空生成每秒数据。公里统计和间歇归组须在降采样前计算。
- **格式。** 现有 v1 有固定表头、行列数和完整性检查。新增 K/R 采用有版本的读写协议，兼容旧版读取与可控迁移，覆盖 `splitFile_`、`validLine_`、`detailBody_`、`joinFile_`、状态校验、队列与移除预览。每活动记录来源、实际覆盖范围、采样策略、缺失原因和最近成功时间。不要直接向 v1 拼接未知行。
- **容量。** 继续按 UTF-8 字节核算明细块 ≤ 2 MiB、全文 < 9,000,000 字节。建议只保留最新 3 次跑步的 R，超过预算先减少较旧活动的可选采样，优先保留 K 和 L/G，明确记录降级，不静默截断，不动旧快照。核心内容仍超限则保留上一份完整文件并给出诊断。禁止把 FIT、GPS、设备号、原始响应、令牌或序列存进日志、Git、脚本属性或公开样例。
- **容错。** K/R 缺数据不能抹掉可用的 L/G。各层状态单列，手表未记录的字段显示 `—`。只有确认原件损坏或无法安全解析时，才拒绝该文件。新旧解析版本切换应自动安排补抓，优先新跑步，避免全量重复下载。

## 3. 免费运行与维护边界

按现有个人账户和轻量训练量设计，目标为**新增月费 0 元**。沿用云端触发器，日常无需开机。手表仍须先把记录传到 Garmin Connect。同步不调用 OpenAI API，用户在手机发问时才会读取 Drive 中已发布的版本。

| 限制来源 | 设计与验证 |
|---|---|
| Google 消费者账户配额 | 每用户触发器总计 90 分钟/天，单次 6 分钟，URL Fetch 20,000 次/天。两区同一用户共享预算。如两区各每 15 分钟轮询，约 192 次/天，全部占满 90 分钟时平均每次约 28 秒。该值是预算示意，须给其他脚本和异常留余量 |
| 基线项目自限 | 每区滚动约 24 小时明细请求最多 24 次，其中 ZIP 最多 6 次。每轮最多 1 条活动、1 次 ZIP。约 20 秒后不再发新明细请求，累计约 24 分钟暂停历史回填、30 分钟暂停明细。记录真实耗时，别将此写成官方额度 |
| 下载预算分配 | 实验中一次 FIT 探测、预览、受控写入共下载 3 次。建议为新活动预留最后 2 次 ZIP 预算，历史回填和常规复查先让位。预算不足仅顺延，不计作解析失败。仅回填近 30 天符合条件的活动 |
| Garmin 认证 | 个人接口按拉取方式工作，限流可变。国际区官方说明短期令牌最长有效 24 小时，可用有效 Key 再换。个人 Key 有期限，最长一年，到期需本人更新。中国区按当地实际规则验证 |

若真实长活动在 Apps Script 上耗时或占用过高，先减采样、限制回填和优化内存。即便只能稳妥输出逐圈，也先保留已验证能力，给出受限样本、阶段耗时与缺失范围。没有明确同意，不引入外部解析服务或需要绑定结算的方案。

## 4. 交付与上线顺序

### 离线阶段直接完成

在独立分支改 `src/`，更新测试、示例、安装与迁移说明，重新生成完整 `apps-script/Code.gs`。不要只手改生成文件。把新测试纳入 `tests/run.cjs`，在仓库根目录执行以下命令并报告实际结果。

```sh
node tests/run.cjs
# 修改源模块和测试后
node build.cjs
node build.cjs --check
node tests/run.cjs
```

| 合成用例 | 必须通过的断言 |
|---|---|
| 旧历史尾段、未知尾段、版本冲突 | 已知且在保留范围内的格式连续两轮无损，未知格式拒写且文件版本不变，外部修改不被覆盖 |
| 计划 8 组，实际有证据 6 组；移除证据 | 只显示 6 组；移除证据后保留实际圈，组数未知。计时 160 秒、经过 190 秒的 800 米计时配速为 3分20秒/公里 |
| 模拟 2,350 米、每 2 公里自动计圈、含暂停 | 原始圈与公里分段独立，K 为 1000、1000、350 米，计时排除已知暂停，余段不丢失 |
| Record 非等间隔、仅有 Lap、CRC 损坏、ZIP 超限 | 无虚构采样。只有 Lap 时保留圈。损坏或超限不冒充成功。缺失心率和真实零值分开 |
| 首次 404 后恢复、429、同 ID 修改、重复轮询、两区同 ID | 摘要未变也能补抓，冷却有效，旧值先隔离，同一有效版本不重复写，地区不串用 |
| 大文件、达到预算、任务中断、回滚 | 控制耗时及字节数，优先处理新活动，能从校验过的状态恢复，降级有标记 |

### 线上阶段按地区单独验证

1. 先在私有测试项目运行 `selfTestDetails`，确认含 `SYNTHETIC_ONLY` 和 `CRC_OK`。对新增解析也提供无密钥的合成自测。无访问条件就交付离线结果与待验收步骤，不要求我提交账号密码、Key 或原始 FIT。
2. 经本人授权后，只读核对现有 GLOBAL 项目版本、时区、目标、权限、唯一写入者及备份可恢复性。旧版无 `syncStatus` 时据实记录。**P0 未通过不要替换线上代码。** 备份代码与私有原件，保护既有用户属性。获准后用原版 `stopCloud` 暂停该区，再更新生成脚本，保留原清单、绑定和密钥，不运行建档函数。
3. 运行 `syncStatus`。获准后先设 `DETAIL_MODE=JSON` 并运行 `probeDetails`，再经允许处理原件后设 `DETAIL_MODE=FIT_AUTO` 并探测。先测普通跑，要求 `L>0` 且圈数可核对。普通跑 `G=0` 合理。探测会消耗请求预算，且只检查最近一条符合条件的跑步。若无对应样本，不冒充已测。
4. 由本人确认该区试写，私下设置 `DETAIL_VERIFIED=GLOBAL:FIT_AUTO`。中国区独立使用 `CN:FIT_AUTO`。不可在代码中默认放行。保持停止状态，运行 `importKeyAndPreview`，确认 `READ_ONLY` 且预览无非预期丢失，30 分钟内运行 `controlledWrite`。配置、目标版本或批次变化则重新预览。
5. 读回同一文件。除 `VERIFIED` 外，逐项确认旧快照仍在、摘要及健康数据完整、目标活动 A 行来源为 `fit` 且状态为 `ok` 或 `partial`、L 行真实存在且与手表一致。对结构化间歇核对 G、计时、配速、心率和恢复。若启用了 K/R，另验末段、暂停和实际采样。明细待补时记录退避状态，不能靠反复手动重写。
6. 确认后 `startCloud`，核对恰有一个 15 分钟 `cloudTick`。已启动后若需补抓，运行 `queueDetailRetry` 将符合条件的跑步排入后续轮次。等一次真正的时间驱动执行。电脑关机时用新跑步做端到端测试，记录 Connect 可见时间、首次发现、FIT 成功、Drive 更新、手机读回时间。手动执行不作为关机验收。完成 GLOBAL 后再决定是否在 CN 独立验证。
7. 回退时先 `stopCloud`。同版本关闭明细可切回 OFF，重新预览、受控写入并核对。OFF 保留已有明细。旧脚本无法读取新格式时先做兼容回退或从已核验备份恢复。任何清理都需单独授权，不能为回退静默丢弃旧快照或新明细。

**手机验收提问**

> 只读 Google Drive 里的 GarminGlobal-Training.txt。先告诉我文件同步时间、最新跑步的明细获取时间和来源，再列出实际圈的距离、计时、配速、平均心率，以及有证据的快段和紧接的恢复。若有逐公里和采样记录，请单独说明覆盖范围。分清原始圈、推算公里、计划、类型合计和已完成组数。缺失或过期请直说，不要用旧活动补齐。

**最终回报**　提供修改文件清单、可直接安装的完整脚本、测试命令及结果、脱敏模拟输出、私有升级与回退说明。按「离线通过 / 云端合成通过 / 真实 GLOBAL / 真实 CN / 关机后手机读回」分别报告，不得把未验证的项目标记为已上线。

## 附录 A · 可复制的旧快照回归测试

保存为 `tests/legacy-tail.cjs`，在根目录执行 `node tests/legacy-tail.cjs`。基线实测返回 `VERIFIED legacyPreserved= false` 后断言失败。此处尾段是故意简化的未知内容，允许明确拒写。另须为完整、可识别的模拟旧块增加连续两轮成功保留测试。仅在测试沙箱构造旧状态。

```js
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { sandbox, regions } = require('./smoke.cjs')
const cfg = regions.find(r => r.code === 'GLOBAL')
const { ctx, state, p, temp, key } = sandbox(cfg)
ctx[cfg.setup]()
temp.setProperty(cfg.temp, key)
ctx.importKeyAndPreview()
ctx.controlledWrite()
const tail = '以下为本机已解析且关键时间和距离仍匹配的历史 FIT 快照。新活动由云端更新摘要。\nSYNTHETIC_LEGACY_ONLY\n'
state.content += tail
// 只在内存模拟一个已通过旧项目校验的文件。绝不对真实项目改写基线。
p.setProperty('published', createHash('sha256').update(state.content).digest('hex'))
const before = state.content
const writes = state.writes
try {
  assert.equal(ctx.importKeyAndPreview(), 'READ_ONLY')
  assert.equal(state.content, before)
  const status = ctx.controlledWrite()
  console.log(status, 'legacyPreserved=', state.content.includes(tail))
  assert.ok(state.content.includes(tail), 'legacy tail was lost')
} catch (e) {
  if (!/^SYNC_LEGACY_(UNSUPPORTED|REVIEW_REQUIRED)$/.test(e.message)) throw e
  assert.equal(state.content, before)
  assert.equal(state.writes, writes)
}
```

## 附录 B · 核查依据

- [仓库候选版验收记录](https://github.com/zzsheepzz/Garmin-Connect-ChatGPT-Sync/blob/bc1e2799b783dd52033c621bdbef8332c77f5c98/docs/UPGRADE-1.3.md) · [基线源码](https://github.com/zzsheepzz/Garmin-Connect-ChatGPT-Sync/tree/bc1e2799b783dd52033c621bdbef8332c77f5c98/src) · [生成脚本](https://github.com/zzsheepzz/Garmin-Connect-ChatGPT-Sync/blob/bc1e2799b783dd52033c621bdbef8332c77f5c98/apps-script/Code.gs)
- [Garmin Personal API 概览](https://developer.garmin.com/gc-developer-program/overview/) · [个人使用、密钥有效期与限流](https://developer.garmin.com/gc-developer-program/personal/personal-faq/) · [官方客户端的下载实现](https://github.com/garmin/connect-personal-api-python/blob/main/src/garmin_personal_api/client.py#L280-L310)
- [Garmin FIT 活动文件的消息定义](https://developer.garmin.com/fit/file-types/activity) · [官方解码指南](https://developer.garmin.com/fit/articles/cookbook/decoding_activity_files.html) · [FIT Profile](https://github.com/garmin/fit-javascript-sdk/blob/main/src/profile.js)
- [Apps Script 消费者账户配额](https://developers.google.com/apps-script/guides/services/quotas) · [定时触发器](https://developers.google.com/apps-script/guides/triggers/installable) · [V8 环境限制](https://developers.google.com/apps-script/guides/v8-runtime)
