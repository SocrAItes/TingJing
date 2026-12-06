# TingJing 麻将策略教练 v2.0

当前阶段在 v1.9 PWA 离线应用 / 本地数据中心 Beta 基础上，新增发布稳定化能力：版本元数据、发布审计系统、静态发布构建、隐私说明文档、GitHub Pages 部署支持。用户可以通过浏览器安装体验访问本地应用，用 Service Worker 缓存静态资源，并在本机统一查看、导出、导入、清理复盘、训练题、规则包、模板库、牌局时间线和 UI 设置。系统默认仍以无花 34 种牌、港式/广东无花基础规则 Beta 为口径，同时可切换广东鸡平胡 1 Fan、广东 3 Fan 门槛训练、推倒胡训练等 Beta 规则包。

## 国标麻将研究接入

新增独立的 [国标规则与四人评测工具](research/mcr/README.md)，使用锁定版本的官方算番库验证番种、择优拆解和 8 番起和门槛。四人研究环境支持吃碰杠、抢杠、胡牌结算、玩家可见观测和合法动作；评测使用固定牌墙的全部 24 种座位排列，保存可重放报告，按牌墙组估计标准误。评测可运行内置诊断基线、监督学习基线和公开预训练策略；浏览器主链路仍使用下述地方规则 Beta。

研究工具提供官方 C++ 裁判的锁定版本编译入口，可将完整动作回放逐回合对照手牌、副露、牌墙、事件、胡牌门槛和终局结算，并生成带源码／二进制哈希的差分报告。用法和验证边界见上述研究文档。

已接入公开课程归档中的 98,209 局外部历史牌谱，提供校验下载、逐局重放、来源记录及整局分组切分。新增 CPU 监督学习基线和 `sl:<checkpoint.npz>` 评测入口，第一版使用前 1,000 局训练与验证，模型／数据清单／评测产物均可追溯。

公开 IJCAI-2026 国标参赛策略 `kdens3` 已提供本地部署入口：三个预训练残差网络、锁定版本和哈希的镜像下载、NumPy CPU 推理、`ijcai:<model-directory>` 四人评测、localhost HTTP API，以及独立[国标对局页](http://127.0.0.1:8766/play)。可坐东家对战三家模型、查看动作建议、结算和导出整局牌谱；上方公共记录、下方策略建议。该策略与自训轻量基线分开标识；运行步骤见研究文档，服务启动后方可访问对局页。

国标对局现已接回教练流程：建议展示候选偏好和可核实的牌形观察，结束后可按决策复盘、归纳回看主题并生成针对训练，进度随本地数据库保存。新增可逐张校正的横排13／14张手牌模板识别，确认后进入独立门清起手国标练习；图片在浏览器内处理，当前对局保持独立。能力边界和接口见[国标教练说明](research/mcr/README.md#国标教练针对训练与手牌识别)。

## 主链路

当前牌局状态 -> 记录牌局时间线 -> 回放关键步骤 -> 保存为复盘场景 -> 对比系统推荐与模拟推荐 -> 生成教练式复盘结论 -> 从复盘或时间线生成训练题 -> 进入训练模式反复练习。

## 已实现

- 无花麻将 34 种牌数据结构，`flowers=false`。
- 标准胡、七对、十三幺。
- 基础番型完成态识别。
- 鸡糊合法性、最低番数判断、听牌合法性分析。
- 规则包系统（v1.3 新增）：
  - 内置港式/广东无花基础规则 Beta。
  - 内置广东鸡平胡 1 Fan Beta。
  - 内置广东 3 Fan 门槛训练 Beta。
  - 内置推倒胡训练 Beta。
  - 自定义规则包保存、删除、导入与导出。
  - 复盘快照和训练题同时保存 `rulePackId` 与完整 `ruleConfig`，保证旧场景可复现。
  - 切换规则包后会清理模拟结果，避免复用旧规则下的缓存结论。
- 产品化 UI（v1.4 新增）：
  - 新手模式：默认聚焦规则包、手牌、推荐、原因、听牌/胡牌和主要风险。
  - 专家模式：展开候选评分、模拟 EV、复盘训练、导入导出等完整高级能力。
  - 引导式步骤提示：根据手牌张数、计算状态、听牌状态和规则变更提示下一步。
  - 示例场景：鸡糊快攻、1 Fan 鸡糊不合法、混一色、防守高危牌、副露单吊。
  - 高级模块折叠：桌面高级输入、模拟、复盘、训练、导入导出、候选表在新手模式默认收起。
  - UI 模式和折叠状态可本地保存，localStorage 不可用时安全降级。
- 图片录牌 Beta（v1.5 新增）：
  - 本地图片上传与预览，不上传图片到外部服务。
  - 支持 PNG / JPEG / WebP 文件校验，默认单张不超过 8MB。
  - 支持横向手牌槽生成，适合 13 / 14 张手牌快速标注。
  - 支持人工校正每个牌槽的牌面。
  - 支持将图片标注结果替换或合并到当前暗手、自己弃牌、三家弃牌。
  - 图片录入结果会进入规则包、策略推荐、模拟、复盘和训练主链路。
  - 复盘保存的是校正后的牌局状态，不保存原图或图片 base64。
- 本地模板识别 Beta（v1.6 新增）：
  - 可从已校正牌槽创建本地模板。
  - 模板只保存小型归一化灰度 fingerprint，不保存原图或大图 base64。
  - 支持同一牌面多个模板，模板库保存在 localStorage。
  - 支持本地相似度匹配，输出高 / 中 / 低置信度与候选列表。
  - 高置信度结果可一键应用，中低置信度结果保留人工确认。
  - 支持模板库导入 / 导出，与复盘和训练数据分离。
  - 识别结果仍然走人工校正与应用流程，再进入规则包、策略、模拟、复盘和训练主链路。
- 摄像头拍照录牌 Beta（v1.7 新增）：
  - 支持浏览器本地摄像头预览。
  - 支持拍照生成本地图片帧。
  - 移动端默认优先请求后置摄像头，浏览器可 fallback。
  - 拍照结果复用图片录牌流程，可生成牌槽、模板识别、人工校正并应用到手牌。
  - 支持权限拒绝、无摄像头、摄像头占用、非安全上下文等错误提示。
  - 关闭、重拍和重置时释放 MediaStream tracks。
  - 摄像头画面不上传外部服务，不保存原图或 base64 到复盘 / 训练数据。
- 牌局时间线 Beta（v1.8 新增）：
  - 支持本地 session 保存初始局面、规则包 id 与完整 `ruleConfig`。
  - 支持记录摸牌、弃牌、吃碰杠、胡牌、规则切换、图片录入、摄像头录入、手动修正和系统分析事件。
  - 支持撤销 / 重做最近一步。
  - 支持从事件时间线回放任意步骤。
  - 支持从时间线步骤保存复盘或生成训练题。
  - 支持整局统计面板：事件数、决策数、平均风险、平均 EV、推荐一致率和路线使用次数。
  - 支持 session JSON 导入 / 导出，不保存图片二进制、摄像头原图或 `blob:` URL。
- PWA 离线应用 / 本地数据中心 Beta（v1.9 新增）：
  - 新增 `manifest.webmanifest` 和本地图标，支持浏览器安装体验。
  - 新增 Service Worker，只缓存本地静态应用资源，不缓存用户图片、`blob:` URL、`.agents`、`.claude` 或 artifacts。
  - 支持在线 / 离线状态、Service Worker 注册状态和离线缓存状态提示。
  - 支持清理离线缓存，且不会删除 localStorage 用户数据。
  - 支持本地数据健康检查：复盘、训练题、自定义规则包、本地模板、牌局时间线和 UI 设置数量与近似占用。
  - 支持一键导出全部本地数据、一键导入完整备份 JSON。
  - 支持按数据域清理，或二次确认后清理全部本地用户数据。
  - 全量备份不包含图片二进制、摄像头原图、`blob:` URL、`objectUrl` 或 Service Worker Cache 内容。
- 发布稳定化（v2.0 新增）：
  - 新增版本元数据模块 `src/mahjong/version.mjs`。
  - 新增发布审计系统：禁止路径检查、外部引用检查、隐私风险检查、PWA 一致性检查、数据安全检查。
  - 新增静态发布构建脚本 `scripts/build-static-release.mjs`，生成 `dist/` 目录用于 GitHub Pages 部署。
  - 新增隐私说明文档 `PRIVACY.md`。
  - 新增 `CHANGELOG.md` 版本变更记录。
  - 新增 `.gitignore` 和 `.nojekyll`，支持 GitHub Pages 部署。
  - UI 显示当前版本号和隐私提示。
- 牌桌状态、自己 / 三家弃牌、对手明牌与全局可见牌统计。
- 安全牌 / 危险牌判断、现物 / 生张 / 熟张 / 中张 / 字牌风险。
- 对手花色倾向、碰碰胡倾向、字牌倾向。
- 吃 / 碰 / 杠 / 明杠 / 暗杠 / 加杠建模与校验。
- 门清 / 开门判断，暗杠不破坏门清。
- 副露后的标准向听精确计算。
- 0-4 组副露暗手张数校验。
- 副露后的有效进张与听牌分析，包括 4 副露单吊。
- 候选弃牌只从暗手枚举。
- 四路线策略：鸡糊快攻、平衡胡牌、做大牌、防守优先。
- 蒙特卡洛模拟：
  - seeded random 可复现模拟。
  - 未知牌池构建。
  - 候选弃牌自摸胡率估算。
  - 平均成胡摸数。
  - 平均胡牌番数。
  - 鸡糊胡率与高番胡率统计。
  - 风险修正 EV。
  - 规则推荐与模拟推荐对比。
  - 模拟结果接入候选弃牌表。
- 异步模拟（v1.2 新增）：
  - Web Worker 优先执行，Worker URL 基于 `import.meta.url` 解析。
  - 主线程分片 fallback（每试验批次 yield 一次，批次粒度取消和进度）。
  - 模拟进度回调。
  - AbortController 取消支持。
  - 模拟结果缓存（LRU，最多 50 条）。
  - 稳定 cache key（对象 key 顺序无关，包含 riskScore 和 legalWaitCount）。
  - 执行方式标记（Worker / 主线程 / 缓存）。
  - 耗时与 trials/s 性能指标。
  - `forceExecutionMode` 参数支持强制 Worker 或 fallback 模式。
  - `#simulation-diagnostics` 稳定诊断字段（data-status / data-execution-mode 等）。
  - v1.2.1 稳定性修复：
    - 增强模拟状态诊断字段，浏览器脚本可直接读取 dataset。
    - 浏览器验证明确覆盖 Worker / fallback / cancel 三条路径。
    - fallback cancel 测试改为 progress 驱动，消除 setTimeout 时序脆弱性。
    - Worker 失败时暴露 fallback reason，不再 silent fail。
    - 取消任务不会写入缓存或覆盖新结果。
- 复盘快照：
  - 当前场景保存。
  - 复盘历史。
  - 用户实际选择记录。
  - 系统推荐差异对比。
  - 复盘评分。
  - 教练式复盘结论。
- 训练系统：
  - 从复盘生成训练题。
  - 训练题库。
  - 答题判分。
  - 答案解析。
- 本地数据：
  - localStorage 本地保存。
  - JSON 导入 / 导出。
  - 损坏 JSON 与 localStorage 不可用时安全降级。
- 统一验证脚本（v1.2 新增）：
  - 一键运行所有测试。
  - 一键检查所有源码语法。
  - 输出通过 / 失败 / 跳过汇总。

## 复盘与训练说明

复盘快照只保存可还原牌局所需的数据：暗手、副露、桌面状态、规则包 id、规则配置、策略分析、模拟结果、用户选择和复盘结论。不会保存 DOM 或临时 UI 状态。

训练题来自用户保存的复盘场景。题目会根据路线选择最佳弃牌，并允许分数接近的候选作为可接受答案。难度会参考候选接近程度、风险冲突，以及规则推荐和模拟推荐是否分歧。旧复盘或旧训练题如果没有 `rulePackId`，会回退到默认规则配置，不会阻塞导入或打开。

## 规则包说明

v1.3 的规则包是训练用规则配置集合，不声称覆盖完整地区计分细节。规则包会生成现有 `RuleConfig`，供胡牌合法性、策略推荐、模拟、复盘和训练统一使用。

当前内置规则包：

- 港式/广东无花基础规则 Beta：允许鸡糊，最低 0 Fan。
- 广东鸡平胡 1 Fan Beta：最低 1 Fan，鸡糊不可直接合法胡。
- 广东 3 Fan 门槛训练 Beta：最低 3 Fan，强调有番路线与大牌判断。
- 推倒胡训练 Beta：关闭七对与十三幺，用于基础 4 面子 + 1 雀头训练。

自定义规则包当前只开放轻量配置：允许鸡糊、最低番数、七对、十三幺、自摸加番、门清加番。暂不提供番值细节、包牌、花牌或完整地区规则编辑器。

## 产品模式说明

新手模式默认开启。它不会删除任何能力，只会把高级输入和指标默认收起，让用户先完成“录入手牌 -> 计算建议 -> 理解原因 -> 可选保存复盘”的主链路。

专家模式保留完整信息密度：四路线评分、合法听口、危险度、候选表、蒙特卡洛 EV、复盘训练、数据导入导出和浏览器诊断仍可直接查看。

内置示例场景用于快速体验不同规则口径下的推荐差异。加载示例会覆盖当前输入并自动计算，旧模拟结果会清空，避免用上一局的模拟结论解释新场景。

## 图片录牌 Beta 说明

v1.5 的图片录牌是本地图片辅助录牌，不是完整自动 OCR。图片只在当前浏览器内用 `blob:` URL 预览，不会上传到外部服务，也不会写入 localStorage、复盘 JSON 或训练题 JSON。

推荐流程：

1. 上传一张手牌图片。
2. 生成 13 或 14 个横向手牌槽。
3. 逐张选择槽位对应的麻将牌。
4. 应用到当前手牌或弃牌区域。
5. 使用现有计算、模拟、复盘和训练功能继续分析。

当前 Beta 不做透视矫正、复杂图像分割、自动牌面识别、摄像头实时识别或机器学习训练。副露图片目标已在数据结构中预留，页面上仍建议使用现有副露录入区手动添加吃 / 碰 / 杠。

## 本地模板识别 Beta 说明

v1.6 的本地模板识别是半自动 OCR 原型，不是完整自动识别。推荐流程：

1. 上传一张手牌图片并生成牌槽。
2. 先手动校正若干牌槽。
3. 点击“批量加入已校正牌槽”，把这些槽位学习为本机模板。
4. 点击“识别当前牌槽”，系统会用本地 fingerprint 模板库匹配当前牌槽。
5. 高置信度结果可一键应用；中 / 低置信度结果必须人工检查。
6. 最后仍通过“应用到当前手牌”进入现有分析链路。

模板库只保存小型灰度 fingerprint、牌面、创建时间和少量元数据，不保存原始图片，也不上传到外部服务。模板库导入 / 导出与复盘导出分离；复盘和训练题保存的是校正后的牌局状态，不保存图片和模板。

当前模板匹配不保证跨光照、角度、牌面风格都高准确率，不包含机器学习训练、云 OCR、摄像头实时识别或真实牌桌全自动识别。

## 摄像头拍照录牌 Beta 说明

v1.7 的摄像头拍照录牌是本地采集流程，不是实时全自动牌桌识别。推荐流程：

1. 点击“打开摄像头”，浏览器请求摄像头权限。
2. 移动端默认优先后置摄像头，也可切换前 / 后。
3. 对准手牌后点击“拍照”。
4. 点击“使用照片”，照片会进入现有图片录牌流程。
5. 生成 13 / 14 个手牌槽。
6. 使用本地模板识别或手动校正牌面。
7. 应用到当前手牌后继续计算、模拟、复盘和训练。

摄像头画面只在当前浏览器本地显示。拍照帧使用 `blob:` URL 作为临时预览，不会上传到外部服务，也不会写入 localStorage、复盘 JSON 或训练题 JSON。真实摄像头能力依赖浏览器权限和安全上下文，HTTPS 或 localhost 通常可用，file:// 环境可能不可用。

## 牌局时间线 Beta 说明

v1.8 的牌局时间线是本地手动 / 半自动牌局记录功能，不是线上牌局接入，也不是完整四家 AI 博弈。时间线保存的是可重放事件和校正后的牌局状态，不保存图片二进制、摄像头原图、`blob:` URL 或 DOM 状态。

当前支持：

1. 新建本地牌局 session，并保存初始暗手、副露、桌面状态、规则包 id 与完整 `ruleConfig`。
2. 记录事件：摸牌、弃牌、吃碰杠、胡牌、规则切换、图片录入、摄像头录入、手动修正和系统分析摘要。
3. 从事件时间线重建任意一步局面。
4. 撤销 / 重做最近事件。
5. 从时间线任意步骤保存复盘场景。
6. 从时间线任意步骤生成训练题。
7. 统计整局事件数、决策数、平均风险、平均 EV、推荐一致率和路线使用次数。
8. 导入 / 导出整局牌谱 JSON。

统计结果只基于用户记录的事件和系统分析摘要；如果缺少分析事件，统计面板会提示数据不足。它不是职业牌谱模型，也不承诺真实胜率。

## PWA / 本地数据中心 Beta 说明

v1.9 是 local-first 本地应用化阶段，不包含云同步、账号系统或任何外部数据上传。Service Worker 只缓存静态应用资源，用于离线打开应用壳；复盘、训练题、规则包、模板库、牌局时间线和界面设置仍保存在当前浏览器的 localStorage 中。

本地数据中心支持：

1. 查看本地数据健康状态和近似占用。
2. 导出完整本地备份 JSON。
3. 从完整备份 JSON 导入并合并本地数据。
4. 按数据域清理复盘、训练题、自定义规则包、本地模板、牌局时间线或 UI 设置。
5. 二次确认后清理全部本地用户数据。
6. 清理离线缓存，且不会删除 localStorage 用户数据。

备份 JSON 不包含图片二进制、摄像头原图、`blob:` URL、`objectUrl` 或 Service Worker Cache 内容。浏览器安装体验、离线缓存生命周期和更新提示取决于具体浏览器实现；当前仍为 Beta。

## 蒙特卡洛说明

v1.0 起的蒙特卡洛模拟是自家牌效抽样，不是完整四家博弈模拟。

模拟从候选弃牌后的状态开始，从未知牌池中随机抽样未来若干次自摸。每次摸牌后先判断是否可合法胡牌；若不能胡，则使用轻量弃牌策略继续模拟。模拟策略可选：

- 鸡糊快攻
- 平衡胡牌
- 做大牌
- 防守优先

v1.2.2 模拟执行方式：

- `forceExecutionMode` 控制执行路径：`auto` | `worker` | `fallback`。
- `cacheMode` 控制缓存行为：`auto` | `bypass` | `refresh`。
- auto + cacheMode=auto：允许读缓存，命中时 `executionMode=cache`；未命中时正常计算并写入缓存。
- auto + cacheMode=bypass：不读缓存，不写缓存，正常执行。
- auto + cacheMode=refresh：不读缓存，重新计算，计算成功后覆盖缓存。
- force worker：跳过缓存，必须尝试 Worker，优先级高于 `useWorker`。Worker 不可用或创建失败时明确失败，不 fallback。
- force fallback：跳过缓存，必须主线程分片执行，不尝试 Worker。
- 浏览器支持 Worker 时，auto 模式自动使用 Web Worker。
- Worker 不可用时（如部分 file:// 环境或安全策略限制），auto 模式自动降级为主线程分片执行。
- 运行中可点击取消按钮中断。

训练用 EV 只用于策略比较，不代表真钱收益，也不进行输赢结算。

## 性能能力

- 200 次模拟：通常在数秒内完成。
- 1000 次模拟：可运行完成。
- 3000 次模拟：可运行完成。
- 模拟期间 UI 会显示进度。
- Worker 模式下不阻塞主线程。
- 主线程 fallback 模式下会在每个试验批次后 yield 事件循环，取消和进度可在批次粒度生效。

## 验证

一键验证：

```bash
node scripts/validate-all.mjs
```

分步验证：

```bash
node tests/mahjongEngine.test.mjs
node tests/strategy.test.mjs
node tests/rules.test.mjs
node tests/tableDefense.test.mjs
node tests/melds.test.mjs
node tests/shantenMelds.test.mjs
node tests/simulation.test.mjs
node tests/reviewTraining.test.mjs
node tests/performanceWorker.test.mjs
node tests/rulePacks.test.mjs
node tests/productMode.test.mjs
node tests/imageInput.test.mjs
node tests/visionTemplates.test.mjs
node tests/imageRecognition.test.mjs
node tests/cameraCapture.test.mjs
node tests/sessionReplay.test.mjs
node tests/pwaDataCenter.test.mjs
node tests/releaseAudit.test.mjs

node --check src/app.mjs
node --check src/mahjong/engine.mjs
node --check src/mahjong/strategy.mjs
node --check src/mahjong/rules.mjs
node --check src/mahjong/patterns.mjs
node --check src/mahjong/scoring.mjs
node --check src/mahjong/tiles.mjs
node --check src/mahjong/table.mjs
node --check src/mahjong/defense.mjs
node --check src/mahjong/melds.mjs
node --check src/mahjong/shanten.mjs
node --check src/mahjong/ukeire.mjs
node --check src/mahjong/random.mjs
node --check src/mahjong/simulation.mjs
node --check src/mahjong/simulationAsync.mjs
node --check src/mahjong/simulationWorker.mjs
node --check src/mahjong/ev.mjs
node --check src/mahjong/review.mjs
node --check src/mahjong/training.mjs
node --check src/mahjong/storage.mjs
node --check src/mahjong/cache.mjs
node --check src/mahjong/rulePacks.mjs
node --check src/mahjong/productMode.mjs
node --check src/mahjong/exampleScenarios.mjs
node --check src/mahjong/imageInput.mjs
node --check src/mahjong/tileCorrection.mjs
node --check src/mahjong/visionTemplates.mjs
node --check src/mahjong/imageRecognition.mjs
node --check src/mahjong/imageCanvasAdapter.mjs
node --check src/mahjong/cameraCapture.mjs
node --check src/mahjong/captureSession.mjs
node --check src/mahjong/sessionLog.mjs
node --check src/mahjong/sessionReplay.mjs
node --check src/mahjong/sessionStats.mjs
node --check src/mahjong/pwa.mjs
node --check src/mahjong/dataCenter.mjs
node --check src/mahjong/version.mjs
node --check src/mahjong/releaseAudit.mjs
node --check sw.js
```

当前项目没有 `package.json`，没有 npm typecheck / lint / build 脚本可运行。

浏览器验证（v1.2.2 起脚本会自启动本地 HTTP server 和独立 Chrome / Edge 调试实例）：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\browser-validate-v1.2.ps1
```

可选参数：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\browser-validate-v1.2.ps1 -ServerPort 4173 -DebugPort 9231
powershell -ExecutionPolicy Bypass -File .\scripts\browser-validate-v1.2.ps1 -ChromePath "C:\Program Files\Google\Chrome\Application\chrome.exe"
powershell -ExecutionPolicy Bypass -File .\scripts\browser-validate-v1.2.ps1 -UseExistingChrome
powershell -ExecutionPolicy Bypass -File .\scripts\browser-validate-v1.2.ps1 -KeepOpen
```

默认模式下脚本只会关闭自己启动的浏览器和静态服务；`-UseExistingChrome` 会连接外部 remote-debugging Chrome，但不会关闭用户已有浏览器。

规则包浏览器验证：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\browser-validate-v1.3.ps1
```

该脚本会验证内置规则包切换、鸡糊最低番数、十三幺开关、自定义规则包保存 / 删除、规则切换后的模拟结果失效、桌面端与 390px 小屏无 body 级横向溢出。

产品化 UI 浏览器验证：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\browser-validate-v1.4.ps1
```

该脚本会验证默认新手模式、专家模式切换、模式切换不清空手牌、示例加载、规则包联动、200 次模拟、复盘保存、训练题生成、导入导出入口和桌面 / 390px 小屏无 body 级横向溢出。

图片录牌 Beta 浏览器验证：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\browser-validate-v1.5.ps1
```

该脚本会验证图片录牌区域、构造本地测试图片、图片预览、14 个牌槽生成、人工校正、应用到当前手牌、自动计算、重复牌错误、模拟回归、复盘保存、训练题生成和桌面 / 390px 小屏无 body 级横向溢出。

本地模板识别 Beta 浏览器验证：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\browser-validate-v1.6.ps1
```

该脚本会验证本地测试图片、14 个牌槽生成、已校正牌槽加入模板库、模板导入 / 导出、识别当前牌槽、高置信度结果应用、重复牌错误、复盘 / 训练不保存 base64，以及桌面 / 390px 小屏无 body 级横向溢出。

摄像头拍照录牌 Beta 浏览器验证：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\browser-validate-v1.7.ps1
```

该脚本会用 mock 摄像头验证预览、拍照、使用照片、图片录牌联动、模板识别联动、复盘 / 训练不保存 base64，并模拟权限拒绝和无摄像头错误路径。真实摄像头不是自动化验收的必需条件。

牌局时间线 Beta 浏览器验证：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\browser-validate-v1.8.ps1
```

该脚本会验证新建 session、记录我打出、记录对手弃牌、记录当前分析、撤销 / 重做、回放某一步、从时间线保存复盘、从时间线生成训练题、统计面板、session JSON 导入 / 导出，以及桌面 / 390px 小屏没有 body 级横向溢出。导出的 session JSON 不应包含 base64 或 `blob:`。

PWA / 本地数据中心 Beta 浏览器验证：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\browser-validate-v1.9.ps1
```

该脚本会验证 manifest、Service Worker 注册或可见提示、PWA / 数据中心区域、在线 / 离线状态、本地数据统计、完整备份导出 / 导入、错误 JSON 降级、按域清理、离线缓存清理，以及桌面 / 390px 小屏没有 body 级横向溢出。导出的完整备份 JSON 不应包含 base64、`blob:` 或 `objectUrl`。

发布审计：

```bash
node scripts/release-audit.mjs
```

该脚本会检查禁止路径、外部引用、隐私风险、PWA 一致性和数据安全。

静态发布构建：

```bash
node scripts/build-static-release.mjs
```

该脚本会将静态文件复制到 `dist/` 目录，用于 GitHub Pages 部署。

v2.0 发布浏览器验证：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\browser-validate-v2.0.ps1
```

该脚本会验证版本显示、隐私提示、发布审计通过、静态构建完整，以及桌面 / 390px 小屏没有 body 级横向溢出。

## 支持边界

- 当前保存为本地浏览器存储，不支持云同步。
- 当前训练题来自用户保存场景，不是自动大规模题库。
- 当前复盘评分基于规则推荐、模拟结果和风险评分，不是职业牌谱模型。
- 当前规则包为 Beta 训练配置，不等同于完整地区计分规则。
- 自定义规则包暂不支持花牌、包牌、番值细节编辑或完整地区规则编辑。
- 模拟缓存与策略分析必须基于实际 `ruleConfig`，切换规则包后旧模拟结果会失效。
- v1.4 只调整产品化 UI 工作流，不改变核心麻将算法。
- v1.5 是图片辅助录牌 Beta，不是完整自动 OCR。
- v1.5 不上传图片到外部服务，不保存图片二进制或 base64 到本地存储。
- v1.5 复盘保存校正后的牌局状态，不保存原图。
- v1.6 是本地模板匹配 Beta，不是完整自动 OCR。
- v1.6 不使用云 OCR，不上传图片，不保存原始图片到 localStorage。
- v1.6 模板库只保存小型 fingerprint，且与复盘 / 训练数据分离。
- v1.6 不保证不同光照、角度、牌面风格下高准确率。
- v1.7 是本地摄像头拍照 Beta，不是实时全自动牌桌识别。
- v1.7 不上传摄像头画面，不保存原图或 base64 到 localStorage、复盘或训练。
- v1.7 真实摄像头需要浏览器权限与 HTTPS / localhost 等安全上下文支持。
- v1.8 是本地手动 / 半自动牌局记录，不是线上牌局接入。
- v1.8 session 不保存图片二进制、摄像头原图、base64 或 `blob:` URL。
- v1.8 统计面板基于用户记录事件和分析摘要，不是职业牌谱模型。
- v1.9 是 local-first 本地应用化，不包含云同步或账号系统。
- v1.9 Service Worker 只缓存静态应用资源，不缓存用户图片或本地数据。
- v1.9 完整备份只导出 localStorage 用户数据，不包含 Service Worker Cache 内容。
- v1.9 浏览器安装体验取决于具体浏览器。
- v2.0 发布审计检查禁止路径、外部引用、隐私风险、PWA 一致性和数据安全。
- v2.0 静态发布构建只复制本地静态文件到 dist/，不包含构建工具或第三方依赖。
- v2.0 隐私说明文档描述当前数据处理方式，不构成法律承诺。
- 示例场景用于训练和演示，会覆盖当前输入但不会修改复盘历史。
- 七对 / 十三幺不支持已声明副露。
- 暗杠不破坏门清，但作为已声明副露不参与七对 / 十三幺。
- 暗手中未声明的四张相同牌，仍可按配置参与七对。
- 当前模拟不包含真实对手策略模型。
- 当前模拟不包含完整四家 AI 博弈。
- 当前不包含机器学习或强化学习。
- 当前不包含真钱收益计算。
- 当前不包含线上牌局接入。
- Web Worker 在部分 file:// 或安全策略环境下可能不可用，会自动降级为主线程分片执行。
- Worker 脚本 URL 基于 `import.meta.url` 解析，不依赖 `document.baseURI`。
- 主线程 fallback 以试验批次为粒度分片，取消和进度回调在批次之间生效，不阻塞主线程。
- 缓存 key 包含候选弃牌的 discardId、riskScore 和 legalWaitCount，不同风险值不会命中同一缓存。
- 强制模式（force worker / force fallback）不读写缓存，避免污染验证结果。
- v1.7 不包含摄像头实时识别 / 机器学习训练 / 真实牌桌全自动识别。
- v1.2 不包含云同步或账号系统。

## 未完成

- 尚未实现摄像头实时识别。
- 尚未实现完整自动 OCR。
- 尚未实现真实牌桌自动识别。
- 尚未实现完整地区计分。
- 尚未实现完整包牌规则。
- 尚未实现完整抢杠 / 杠上花规则。
- 尚未实现真实线上牌局接入。
- 尚未实现账号系统或云同步。
