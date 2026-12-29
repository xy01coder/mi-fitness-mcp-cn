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
3. 从最新 sites-adapter 建临时分支，PR 经独立审查与测试后合并。发布另需明确授权，先记录现有私有版本和绑定，使用稳定分支构建，核对匿名拒绝、站主加载、MCP 新旧工具及原自动化。异常立即切回前一已验收 Worker 版本，保留原绑定和加密对象，核验原四项。禁止用重新导入覆盖授权。
4. 更新时 main 只跟随 upstream/main。比较 adapters、services、api、mcp_queries、web_assets 和 tests 的变化，临时分支选择性引入，复查字段、单位、依赖和隐私，重跑验收。区分合并、部署和定时实跑。

## 查询契约

- 保留原站主网关及 MCP 协议版本。新增 POST /health（同源、X-Read 为 range）与只读工具 read_health_range 共用参数和结果。category 为表中八类之一或 daily，start_date 和 end_date 为 YYYY-MM-DD，offset 可选，默认 0。例子见 sites/health.test.mjs。
- rows 按日期递增，total 是本次查询的总数，单页 400 行，next_offset 为 null 表示结束。每次都会重新读取，迟到上传可能改变分页，应按较小日期范围重查。queried_at 是查询时间，measured_at 和 timestamp 才是测量时间。daily.counts 是每类规范化行数；缺测值不补 0。单类格式错误记录在 unavailable，分页和网络错误中止。睡眠重叠保留较长会话，标记排除数，缺少清醒证据与分期时不推算净睡。
- 时间窗口内有效日等权统计活动、压力、静息心率等。普通心率与静息样本分离。activity 的 sample_minutes 是获选来源有记录的不同分钟数。睡眠明细含每段分钟，不含原始载荷。异常事件仅供查看。
