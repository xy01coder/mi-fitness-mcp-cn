# 小米健康私有 Sites 移植与维护

## 基线与决策

稳定分支 sites-adapter 的 ba246e5 基于 HUAYUE1024/mi-fitness-mcp-cn v1.1.1（dd31852）。对照 upstream/main v1.1.2（72dd0b0），活动去重参考新版 cloud_activity.py。保留旧首页、POST /summary、无参 read_daily_health 和 /verify。新增查询与每日同步分开，后者仍仅取当天步数、非静息心率范围、近七日最近称重及同次体脂率，按实际日期使用。手工起床、睡觉时间与手环分开。不得自动回退其他来源。

上游 FastAPI、SQLite、stdio 运行于本机。Worker 使用同一中国区数据协议，在已认证的请求中按需读取，先转换为白名单字段，再供网页和 MCP 查询。仅加密授权保存在私有 R2，按 ETag 轮换。健康数据在请求与当前页面内存中使用，关闭页面后无应用持久副本。没有跨请求同步游标，逐日或按段重新查询即可补传。避免额外数据库、费用及保留历史副本的授权。Notion 继续只收原四项。

## 数据对照

源文件在 src/mi_fitness_mcp/adapters/cloud_*.py。下表为协议支持范围，设备、上传与授权决定实际可用性。除专项运动外均使用 get_fitness_data_by_time 的 data_list。

| 上游 /api/ 路由 | 小米 key 或接口 | Sites 类别与字段 |
| --- | --- | --- |
| summary、activity-samples | steps、calories | activity，按 time 和 sid 在半小时内选来源，保留 steps、distance → distance_m、calories → active_kcal，独立热量按日优先，不叠加 |
| heart-rate、heart-rate-summary | heart_rate、resting_heart_rate | heart，bpm、type → sample_type，静息用 date_time，独立计算 |
| sleep、sleep-summary | sleep | sleep，bedtime、wake_up_time → start_at、end_at，按醒来日，items 的 2/3/4/5 对应深睡、浅睡、REM、清醒，score、is_nap 保留缺失 |
| workouts | get_sport_records_by_time，limit 50，sport_records | workouts，category、起止秒、duration 秒转分、distance 米、calories、steps、avg/max_hrm 和 avg/max_pace |
| body-measurements | weight | body，weight → weight_kg，bmi、body_fat_rate、moisture_rate、bone_mass、visceral_fat、basal_metabolism、body_age。muscle_rate 单位未核实，不标 kg |
| spo2 | spo2 | spo2，spo2 或 value → spo2_pct |
| stress | stress | stress，stress、score 或 value → stress_score，区间 0–100 |
| abnormal-heart-beat | abnormal_heart_beat | events，start_time、end_time → 起止与持续秒数，不推断疾病 |

所有日期按 Asia/Shanghai，闭区间，未来采样剔除。单次查询最多 7 天，逐类最多十页，必须明确结束，游标异常或超限报错。睡眠额外取前一天与后两天，按醒来时间裁剪。无数据返回空数组，缺字段为 null，协议错误与缺测分开。不传账号、设备标识、原始 JSON、定位轨迹或自由备注。手环未上传、云端未提供的字段及其他未验证类别均不可推定。

## 页面与工具差异

| 上游依赖 | 移植路径 |
| --- | --- |
| overview.js 的 dashboard、overview | 复用活动环、每日图、指标卡、睡眠和基线 |
| trends.js 的 metric-series | 复用 16 指标、日周月和合计/有效日均切换 |
| sleep.js | 复用分期、时间线、主睡眠和小睡统计 |
| data.js 与九种列表 | 复用字段与表格，移除本地库运维。私有环境外的文件导出需另行授权 |
| insights.js、report.js 的 report、records、gaps、personal-insights、annual-report | 以选定区间的有效日、纪录、趋势、缺口和分段年度汇总替代本地全库统计。无全库历史，不宣称终身纪录 |
| sync.js、access.js 的 status、coverage、sync、auth、keys | 改为按需只读查询与覆盖情况。无后台作业、本机登录、密钥签发、备份或数据库写入 |
| get_daily_summary、query_activity_samples、query_heart_rate、query_sleep、query_workouts、query_body_measurements、query_spo2、query_stress、query_abnormal_heart_beat | 统一分类查询，避免将 stdio 工具逐个公开 |
| query_metric_series、get_health_context/overview、get_data_coverage、汇总、分析及报告 | 以带日期的日统计作为共用输入，区间分析注明有效样本。无离线库的全历史分析、自动诊断、同步或账号管理权限 |

## 验收、发布与维护

1. 先用合成数据测试跨日、分页、去重、缺项、身份和原四项回归。只在获准的隔离环境用本人扫码，逐类比对 App 与只读结果，仅记录范围、状态和差异。测试后关闭进程并核验无临时文件。
2. 原生网页仅允许网关注入的站主身份，读取要求同源 POST 和专用请求头。MCP 发现不含私人数据，调用逐次校验站主。诊断与授权工具不打入网页。不得放宽区域校验、公开站点或将凭证带入 Git、日志和浏览器。
3. 从最新 sites-adapter 建临时分支，开发和测试后提交 PR，经独立审查及必要修正后合并。合并后确认临时分支所有提交已进入稳定分支，删除无用的远端及本地临时分支；更新技术文档与项目任务的实际状态和日期。发布另需明确授权，先记录现有私有版本和绑定，使用稳定分支构建，核对匿名拒绝、站主加载、MCP 新旧工具及原自动化。异常立即切回前一已验收 Worker 版本，保留原绑定和加密对象，核验原四项。禁止用重新导入覆盖授权。
4. 更新时 main 只跟随 upstream/main。比较 adapters、services、api、mcp_queries、web_assets 和 tests 的变化，临时分支选择性引入，复查字段、单位、依赖和隐私，重跑验收。区分合并、部署和定时实跑。

## 查询契约

- 保留原站主网关及 MCP 协议版本。新增 POST /health（同源、X-Read 为 range）与只读工具 read_health_range 共用参数和结果。category 为表中八类之一或 daily，start_date 和 end_date 为 YYYY-MM-DD，offset 可选，默认 0。例子见 sites/health.test.mjs。
- rows 按日期递增，total 是本次查询的总数，单页 400 行，next_offset 为 null 表示结束。每次都会重新读取，迟到上传可能改变分页，应按较小日期范围重查。queried_at 是查询时间，measured_at 和 timestamp 才是测量时间。daily.counts 是每类规范化行数；缺测值不补 0。单类格式错误记录在 unavailable，分页和网络错误中止。睡眠重叠保留较长会话，标记排除数，缺少清醒证据与分期时不推算净睡。
- 时间窗口内有效日等权统计活动、压力、静息心率等。普通心率与静息样本分离。activity 的 sample_minutes 是获选来源有记录的不同分钟数。睡眠明细含每段分钟，不含原始载荷。异常事件仅供查看。

## 构建与验收入口

- Node 22 执行 `node --test sites/*.test.mjs` 和 `mkdir -p dist && node sites/build.mjs > dist/worker.mjs && node --check dist/worker.mjs`。生产入口是构建后的单文件，不能单独部署 live.mjs。保留 OWNER_EMAIL、VAULT_KEY、BUCKET 及 MCP 能力，禁止携带 ENROLL_KEY。仅限站主网关，保持原身份注入和服务凭证策略。
- `node sites/preview.mjs` 在随机回环端口用合成记录预览 /dashboard/，无真实授权。该脚本模拟身份，禁止作为部署入口。检查五个页签、16 个趋势指标、日周月汇总、睡眠时间线、九类明细和分页、明暗主题、自定义区间以及年度热力图。关闭预览后检查端口释放。
- build.mjs 仅读取白名单资源。复用本分支 web_assets 的五个视图及 report.js、CSS、图表库和 annual/renderer.py 的样式和交互。切除本机操作，使用 web/api.js 将原页面请求映射为串行七天分段、同页内存复用，web/stats.js 在站主页面内计算比较和报告。上游升级后重点核查构建裁剪锚点及前端接口结构。
- 站内查看限定。移除下载、打印、剪贴板摘要和离线海报。年度报告由站主点击后按年查询，按有效日展示七章与月图，保留热力图、主题和动效控制，未移植基于全库的画像和叙事。全年最多 53 段，每段十路源查询另加登录及分页，尚未验证长区间生产耗时或限流。失败处理参见下文。
- 日常与历史共用活动、心率和体成分去重。精确重复活动只计一次，同秒同类心率修订保留末条。跨日睡眠先用扩展窗口识别重叠，长会话优先，短会话保留明细并标记 overlap_excluded，避免在两天重复统计。局部重叠可能低估时长。跨页请求之间没有快照保证。

## 首次完整看板发布记录（2026-12-29）

[PR #1](https://github.com/xy01coder/mi-fitness-mcp-cn/pull/1) 经独立审查，在 [65c9b61](https://github.com/xy01coder/mi-fitness-mcp-cn/commit/65c9b61b1851a9287cd56c10b62967d8e5606ed6) 合并。北京时间 12:56 发布至既有站主私有站点。平台返回成功，MCP 已启用，受众与运行时配置修订号未变。私有版本编号、回滚归档和按数据类别的结果仅在项目内部维护索引记录。

- 发布前比对稳定分支构建结果与私有源码、部署入口和清单，验证 ESM 入口。25 项 Sites 测试通过。Python 3.12 配合 Node 24.24 全量回归 1063 项通过，1 项 Windows 专用测试跳过。Node 22.16 下原版本机接入页面有两项异步等待测试失败，未改动的基线也可复现。
- 发布后正式站 Chrome 1920 像素与 390 × 844 模拟视口打开总览、趋势、睡眠、洞察和数据，未观察到页面横向溢出或文件下载入口。检查九类列表与自定义日期，原首页 24 个小时栏可用。年度全量查询、限流、长期续期及真实手机未作生产验收。
- 匿名请求访问看板和数据入口得到 401。无访客身份的服务请求访问 /health 得到 403，访问 /mcp 得到 401，临时授权和诊断入口 /enroll、/probe、/paths 均为 404。已安装插件实调用原无参工具，核对八个响应字段、北京时间、心率上下界与测量日期。没有手动运行定时任务或写入健康库。网页成功不证明新工具已在每个插件会话刷新。
- 回滚准备已核实上一已验收私有版本有部署归档，未实际回滚。如站主查询失败、数据口径异常或原工具回归，先核对受众仍为仅站主，对照内部索引选择原站点上一已验收归档，用 deploy_private_site_version 恢复并检查最终状态、访问限制、配置修订及旧工具。不要手工重建密钥或重放健康库写入。若仅本次应用异常，保留源代码用于修复，勿覆盖历史。

## 日期缓存与故障定位（#3）

- 上游使用本机 SQLite 快照和 20 秒前端缓存。Sites 保持私有页面内存边界。每个页面独立按类别和北京时间日期存放已完成分页的白名单结果，最多 1100 个类别日。不会写入浏览器存储、R2 或共享 Worker 变量。页面离开时清空，浏览器前进后退恢复时重新加载。已在屏幕上的内容不随授权撤销远程擦除，请在私人设备使用并及时关闭。
- 每次查询开始时剔除过期项。今天从收齐起 20 秒有效，前两天 5 分钟，更早 30 分钟，跨北京时间午夜重读。有效期只控制后续查询，不触发后台轮询。状态显示本次类别复用天数及源查询时间范围，称重按实际测量时间。按钮刷新清空全部页面缓存并重查当前视图。原简报、MCP、22 点同步始终独立查云。
- 合成验收按 7 → 30 → 7 天操作。有效期内概览请求分别为 1、4、0 段，第二次只补 23 天。若最后一次今天已过期，另查今天 1 段。连续空日可复用，不补零。部分解析失败的窗口不缓存。切换日期使旧任务失效，当前请求失败清空并暂停。
- 仅健康数据读取遇到超时或 502、503、504 时，原游标重新签名后重试一次。登录、授权轮换、限流、拒绝和业务错误不重试。保留无参工具八字段，故障只返回固定分类。网关 HTTP 200 不能证明 JSON-RPC 调用成功。若区间工具缺失，分别检查构建产物 tools/list、站点 MCP 能力和客户端工具清单，禁止放宽身份限制。

### 2026-12-29 缓存发布验收

- PR #4 经独立审查及复审，合入 sites-adapter 的 0447a13。28 项 Sites 测试通过。北京时间 13:25 私有站发布 v8，受众、环境修订和 MCP 能力不变。已核对 v7 归档可用于原站回滚，未实际回滚。
- 正式站桌面 1920 像素下从七天扩到三十天，复用七天，额外历史首次补查约 71 秒。切回时超过 20 秒，仅查今天，复用六天。模拟手机 390 × 844 连续切换显示复用三十天和七天。主动刷新重新请求完整七天。两种宽度均无页面横向溢出。
- 匿名访问看板、健康区间、简报、MCP 和授权入口均返回 401。旧工具发布后返回八字段。未运行定时任务，未写入健康记录。发布前间歇性故障原因未确认。构建产物可发现两个工具，项目会话只加载旧工具，正式插件区间调用仍待复验。

### 最终只读验收（2026-12-29）

- 独立复测稳定代码：Node 22 的 28 项 Sites 测试全部通过。
- 已安装插件经刷新同时发现 read_daily_health 与 read_health_range。正式站分别调用日常工具和单日历史 daily 分类成功，时间区为 Asia/Shanghai，响应结构与原接口契约一致，区间结果无 unavailable 项。本次只读，不运行每日定时任务或写入 Notion。
- 现有 v8 仍为仅站主可访问，保留配置和回滚版本。首次每日定时运行、真实手机设备、全年请求耗时及长期授权续期仍属运行观察，不宣称已通过。
- 开发继续使用原公开 Fork；只提交可公开的代码和技术文档，禁止将健康原始记录、凭证、个人配置或私有归档纳入公开仓库。
