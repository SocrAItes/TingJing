# 国标麻将规则参考入口

本目录提供国标成胡计分、四人研究环境、固定牌墙评测、牌谱导入、监督学习基线和公开 IJCAI 策略的本地对局。成胡评分输入沿用项目的 34 种牌计数和副露结构，输出带规则身份、引擎版本、番种明细与合法性。

原浏览器主页面仍采用港式／广东 Beta；独立国标对局页由 Python 环境和 `kdens3` 驱动，支持存档与复盘。国标不能通过把现有 `minFan` 改为 8 来实现。

## 安装和运行

需要 Python 3.9+ 和 C++ 编译器。以下命令从项目根目录执行：

```sh
python3 -m venv .venv-mcr
.venv-mcr/bin/python -m pip install -r research/mcr/requirements.txt
.venv-mcr/bin/python research/mcr/reference.py < research/mcr/examples.jsonl
.venv-mcr/bin/python -m unittest discover -s research/mcr -p 'test_*.py' -v
```

依赖固定为赛事参赛实现使用的 `PyMahjongGB==1.3.0`，并锁定源包 SHA256。版本升级需要重新核对规则样例。该 Python 包仅调用算番接口；牌效使用下述固定版本的官方 C++ 向听实现，不调用该包的向听接口。

样例依次应得到：

| 样例 | 总番 | 不含花牌的番数 | 合法胡牌 |
| --- | --- | --- | --- |
| 全求人＋老少副＋1 花 | 8 | 7 | 否 |
| 全求人＋喜相逢＋老少副 | 8 | 8 | 是 |
| 十三幺 | 88 | 88 | 是 |

标准输入、输出均为 JSON Lines；每行独立处理。非胡牌、低于门槛是有效评分结果（`ok=true`），错误输入／缺少引擎是 `ok=false`。任一行出现错误时进程最终退出码为 1，后续行仍会处理。输出 `line` 为输入行号，便于关联牌谱记录。

## 输入契约（schemaVersion=1）

所有请求显式携带 `rulesetId: "mcr-botzone"`；不能直接把现有地方规则的复盘快照当成国标数据输入。

| 字段 | 约定 |
| --- | --- |
| `concealedHand` | 长度 34 的整数计数数组，每种 0..4 张，**包含和牌张**。有 k 组已声明副露时共 14−3k 张。暗杠也计入 k。 |
| `winningTile` | 和牌张的 tile ID，必须已包含在暗手中；转换给算番库时只移除一次。 |
| `selfMelds` | 0..4 组自己的吃、碰、明杠、暗杠或加杠，`tiles` 使用整数 tile ID。 |
| `context.winBy` | `selfDraw` 或 `discard`。 |
| `context.seatWind` / `roundWind` | 门风／圈风，0=东、1=南、2=西、3=北。 |
| `context.flowerCount` | 0..8；花牌加入总番，但不计入 8 番起和门槛。 |
| `context.is4thTile` | 是否和绝张，显式 boolean。 |
| `context.isAboutKong` | 是否杠相关胡牌：自摸时杠上开花，荣和时抢杠和。 |
| `context.isWallLast` | 是否为牌墙最后一张对应的胡牌。 |

牌 ID 与 `src/mahjong/tiles.mjs` 一致：0..8=万、9..17=筒、18..26=索、27..30=东南西北、31..33=中发白。Botzone 使用 W/B/T/F/J 编码；筒与索的顺序在适配器中显式映射。

副露使用项目已有 `type`、`tiles`、`kongType`、`fromPlayer`、`open`、`owner` 字段。碰／明杠／加杠必须提供 `fromPlayer`（`left`／`opposite`／`right`）；加杠保留原碰牌来源。暗杠的来源为空，`kongType="concealed"`。如果提供 `open`，其值必须与副露类型一致。

**吃牌额外要求 `claimedTile`**，表示顺子中哪张牌由上家打出，同时要求 `fromPlayer="left"`。现有存档没有这个字段，导入前需要补全事实，不能默认为顺子的某一张。主观猜测的来源和上下文标志不会在这里自动补齐。

调用方负责提供正确的牌局上下文；本工具检查牌数、格式、来源和副露形状，无法仅凭一手牌核实整局历史中的末张、抢杠或和绝张事实。

## 输出与后续接入

成功结果包含 `rulesetId`、`engine.name/version`、`isWinning`、`isLegalWin`、`totalFan`、`qualifyingFan`、`minimumFan`、`patterns` 与 `reason`。每个番种包含中文名、英文名、单项番值、次数和小计。总番沿用库的择优拆解及排除重复计番规则。

失败结果携带结构化 `error.code/message`，可区分 `INVALID_INPUT`、`INVALID_JSON`、`ENGINE_UNAVAILABLE`、`ENGINE_VERSION_MISMATCH`、`ENGINE_ERROR`。缺少依赖或版本不匹配时会明确失败。

在统一检查中启用真实国标测试：

```sh
TINGJING_MCR_PYTHON="$PWD/.venv-mcr/bin/python" node scripts/validate-all.mjs
```

未指定解释器时，统一检查会明确跳过这一组。该依赖只用于离线研究，不进入静态发布包。

## 四人环境与固定牌墙评测

```sh
# 10 组牌墙 × 24 种座位排列 = 240 局，第一位为候选策略
.venv-mcr/bin/python research/mcr/arena.py \
  --groups 10 --seed 20261104 --policies shape random random random \
  --include-replays --out artifacts/mcr-arena-20261104.json

# 重新读取报告内的完整牌墙和配置，重算相同结果
.venv-mcr/bin/python research/mcr/arena.py \
  --walls artifacts/mcr-arena-20261104.json --out artifacts/mcr-arena-repeated.json
```

报告保存完整牌墙、SHA256、随机种子、圈风、策略名单、规则／环境／算番库版本、每局座位映射和结算。开启 `--include-replays` 后，动作也会保存，能用 `arena.replay_game(wall, actions, round_wind)` 逐步重放验证最终结果。`--walls` 可读取旧报告并继承配置，也接受仅包含 `walls` 数组的 JSON；显式传入的 CLI 参数覆盖继承配置。重复牌墙被拒绝，避免将同一牌墙当作多个独立样本。

每组使用四个独立 agent 身份的全部 24 种座位排列。每个身份在每个座位出现 6 次；各座位的初始手牌和后续摸牌流保持相同。每局重建策略实例，随机种子按牌墙组和 agent 身份固定，避免上一局的策略状态污染下一局。

`summary.candidateMeanDelta` 是候选 agent 0 的得分减其余三家平均分，再按 24 局求组均值、最后跨组求平均。`standardError` 使用**牌墙组均值**的样本标准差除以组数平方根。24 个相关座位排列不视为 24 个独立样本；只有一组时标准误为 `null`。小规模基线结果用于验证工具链，不能代表职业水平或训练收益。

### 环境规则口径

`environment.py` 的 `MahjongEnvironment` 实现无花 136 张、四人单局，环境版本为 `mcr-botzone-136-v1`。依据[官方裁判源码](https://github.com/ailab-pku/Chinese-Standard-Mahjong/blob/master/judge/main.cpp)中的复式赛约定：

- 固定东家先摸，每席分配 34 张独立牌墙，每家先从自己牌墙末尾发 13 张，后续摸牌和杠后补牌也取自该席牌墙。
- 支持弃牌、吃、碰、明杠、暗杠、加杠、抢加杠和胡牌；吃碰后先弃牌，杠后先补牌。暗杠不能被抢。
- 其他三家的响应同时收集，再按胡优先、碰杠优先于吃处理；多个胡按出牌者之后的行棋顺序选择最近一家。
- 下一行棋者的个人牌墙为空时，当前牌的胡牌窗口仍有效，吃碰杠不再开放；需要从空牌墙摸牌时流局。末张、自摸、杠相关和和绝张标志由环境传入国标算番适配器。
- 自摸时另外三家各付 `8 + 番数`；荣和／抢杠时放铳者付 `8 + 番数`，另两家各付 8。流局四家均为 0，所有结算零和。

这是 Python 研究环境，已针对上述规则做真实算番和状态机回归，并提供下述官方 C++ 整局差分验证。不包含花牌补花、16 局累计赛制和线上 Botzone 进程通信。非法策略动作会使运行明确失败，不套用 Botzone 的违规罚分或从统计中静默移除。

### 策略接口与信息边界

`players_to_act` 给出当前需要决策的席位；`observation(seat)` 只提供该席手牌、公开副露／弃牌、各家暗手张数和牌墙余量、公开事件、待响应牌及 `legalActions`。对手暗杠只显示类型和数量，牌面隐藏；完整牌墙和对手暗手不会传给策略。所有观测均复制，策略修改输入不会改变对局。

```python
from environment import MahjongEnvironment, make_wall
from policies import make_policy

env = MahjongEnvironment(make_wall(123), round_wind=0)
policies = [make_policy("shape", seat) for seat in range(4)]
while env.result is None:
    moves = {seat: policies[seat](env.observation(seat)) for seat in env.players_to_act}
    env.step(moves)
    env.assert_invariants()
print(env.result)
```

从其他 Python 文件使用时，将 `research/mcr` 加入模块查找路径。策略可替换为接收 observation 并返回一个合法动作字典的 callable。当前内置 `random` 和 `shape` 仅作为诊断基线：两者均选择可用的胡牌；random 随机弃牌并放弃副露，shape 按重复牌和相邻牌连接度弃牌、优先吃碰明杠。两者均无训练权重。评测在同一 Python 进程中运行，观测的信息隐藏不是对不可信策略代码的进程隔离。

带完整牌墙和回放动作的报告属于评测记录，不能整体作为策略观测或专家标签输入。下述数据入口记录规则、引擎、观测版本及标签来源；本地对局题中的模型参考不能标为人类专家行为。公开高分参赛者题库见文末独立来源说明。

## 官方 C++ 整局差分验证

```sh
# 首次下载并校验官方裁判、JsonCpp 1.9.5、Boost 1.85.0 源码，编译独立 oracle
.venv-mcr/bin/python research/mcr/build_oracle.py

# 对上面的 240 局完整动作回放逐回合比较
.venv-mcr/bin/python research/mcr/differential.py \
  --oracle artifacts/mcr-oracle-build/oracle \
  --report artifacts/mcr-arena-20261104.json \
  --out artifacts/mcr-differential-20261104.json

# 在统一验证中同时启用真实算番及官方 C++ 定向用例
TINGJING_MCR_PYTHON="$PWD/.venv-mcr/bin/python" \
TINGJING_MCR_ORACLE="$PWD/artifacts/mcr-oracle-build/oracle" \
node scripts/validate-all.mjs
```

编译要求 POSIX 系统（macOS/Linux）、Python 3.9+ 及 `clang++`，也可用 `--compiler g++` 指定编译器。首次源码下载约 140 MB，后续复用已校验的归档；解压使用临时目录。编译产物与下载缓存均位于 `artifacts/mcr-oracle-build`。该工具链不进入网页发布包。

官方裁判锁定提交 [`5e818212d833a74f0ed1f4e6fb24c5b533a48ef9`](https://github.com/ailab-pku/Chinese-Standard-Mahjong/commit/5e818212d833a74f0ed1f4e6fb24c5b533a48ef9)，直接编译其中的 `judge/main.cpp` 和随仓库提供的 C++ 算番源码。`oracle.cpp` 仅重命名 main、捕获输出并读取内部状态；每个请求 fork 出初始状态的子进程，避免全局变量残留。裁判的规则逻辑和算番实现保持原样，未替换为 Python 实现。

`oracle.provenance.json` 记录官方提交、官方源文件哈希、三个依赖归档的 URL/SHA256、包装器哈希、编译器和二进制哈希。差分驱动运行前校验二进制与提交身份，报告嵌入完整来源信息及输入牌谱文件哈希。

每次请求将同一完整牌墙、圈风和截至当前的全部决策历史交给官方裁判。对齐后比较：

- 每家暗手计数、声明副露的牌面／来源、个人牌墙的完整顺序，以及公开牌计数。
- 当前阶段、事件类型、行动者、待响应牌、各可行动玩家是否满足 8 番胡牌门槛。
- 终局类型、赢家、四家得分、总番及每个番种的名称／次数／分值；终局手牌和牌墙也参与比较。

协议对齐是显式的：官方把吃／碰和后续弃牌放在一条指令里，驱动等待 Python 的两步完成后发送；官方杠牌广播需要额外 PASS 确认，驱动自动补齐该阶段。官方将刚摸到的牌单独存储，驱动在比较时合并为手牌。官方在抢杠窗口前已把碰改成杠，比较时将该暂态（及抢杠终局）投影回“原碰＋待抢牌”。这些转换只在差分驱动中发生，不改写裁判或环境的运行规则。

若出现差异，报告记录牌墙组、局索引、Python 动作步骤、首个不同字段、双方值及官方原始状态包；失败返回非零退出码。没有 `--include-replays` 动作记录的 arena 报告不能做该验证。`test_differential.py` 另外使用完整合法牌墙覆盖立即自摸、多家同时胡、暗杠、明杠、加杠补牌、抢杠和流局，并注入错误手牌／胡牌标志／终局得分来验证检测器确实会报错。

验证结果针对锁定提交和实际运行轨迹；不会穷举所有牌墙、番型和未选择的动作。未设置 `TINGJING_MCR_ORACLE` 时，专项测试会明确跳过官方 C++ 用例。

## 外部牌谱与监督学习基线

已定位公开的[北大 2024 春课程配套归档](https://github.com/zhuozhiyongde/Fundamentals-of-Artificial-Intelligence-2024Spring-PKU/blob/08b9a07cfd5cbca8666561e003ca04b58b343e1e/Homework/10-Mahjong/handout/Mahjong.zip)。归档中 `data.txt` 含 **98,209 局**（200,348,170 字节），`sample.txt` 含前 16 局。`dataset.py fetch` 固定 Git 提交，并检查压缩包和两个文本文件的 SHA256；原始数据及来源清单位于 `artifacts/mcr-data`，不进入源码或网页发布包。

这些旧标签保留 `external-recorded`（外部历史牌谱）以兼容已有训练产物。[赛事组织者论文](https://www.mdpi.com/1999-4893/16/5/235)明确说明第二届约98千局数据为首届顶尖AI在Botzone上的自对弈；第一届约50万真人局则采用另一种计分规则。课程归档不能改标国标真人高手。自有数据可通过 `--source-id` 和 `--source-kind` 声明来源，类型可为 `human-declared`、`external-ai`、`local-baseline`、`test-fixture` 等；这是来源声明，不是强度认证。现有网页生成题目不会自动作为专家样本导入。

```sh
# 基础算番依赖与额外的 NumPy 学习依赖分开安装
.venv-mcr/bin/python -m pip install -r research/mcr/requirements.txt
.venv-mcr/bin/python -m pip install -r research/mcr/requirements-learning.txt
.venv-mcr/bin/python research/mcr/dataset.py fetch

# 第一版先用前 1000 局。记录内容指纹分组，默认约 80% 训练、20% 验证
.venv-mcr/bin/python research/mcr/dataset.py export \
  --input artifacts/mcr-data/data.txt --out artifacts/mcr-dataset-1000 --limit 1000

OPENBLAS_NUM_THREADS=1 .venv-mcr/bin/python research/mcr/supervised.py \
  --dataset artifacts/mcr-dataset-1000 --out artifacts/mcr-sl-1000.npz --epochs 20

# 在新的完整随机牌墙上，与现有 shape 基线做 240 局复式评测
OPENBLAS_NUM_THREADS=1 .venv-mcr/bin/python research/mcr/arena.py \
  --groups 10 --seed 20261114 \
  --policies sl:artifacts/mcr-sl-1000.npz shape shape shape \
  --include-replays --out artifacts/mcr-sl-vs-shape-20261104.json
```

输入为课程／Botzone 的 `Match / Wind / Player Deal / Draw / Play / Chi / Peng / Gang / AnGang / BuGang / Hu / Fan / Score` 文本。导入器保留 `Ignore Player ...` 中明确记录的被抢占动作；在有声明抢占的窗口，未注明的其他玩家不被自动标为 PASS。只有后续直接摸牌、明确表示无人响应的窗口才生成推断过牌标签。样本分别记录 `explicit` 或 `inferred-pass`；只存储至少有两个合法选项的决策，强制动作不抬高准确率。

每局在环境中重放，核对实际摸牌、标签合法性、牌张守恒、番数和最终得分。默认遇到无效局即失败；显式 `--skip-invalid` 才隔离无效局，manifest 记录所有拒绝原因。相同内容的复制局会去重；同一 Match ID 的冲突记录被拒绝。按整局内容指纹和固定种子分配 split，同局及改名复制局不能跨训练／验证。

牌谱没有记录未摸出的牌：为了验证原有动作轨迹，导入器把已记录的初始手牌和各家摸牌前缀固定，再合法补齐未使用的牌墙尾部。该补全部分**不是还原出来的原始牌墙**，仅供原轨迹重放；不能用这些补全牌墙宣称新策略的反事实对打成绩。上面的 arena 评测独立生成完整新牌墙。

导入产物：`train.jsonl`、`validation.jsonl`、`replays.jsonl`、`manifest.json`。每个训练样本含原始文件哈希、来源类型、对局 ID、内容分组、步骤、玩家、规则／环境／引擎／观测版本、可见观测和动作标签。训练观测经白名单压缩，不含牌墙、对手暗手、未来动作和终局得分。`replays.jsonl` 属于含特权信息的审计记录，不进入特征编码。

监督学习模型是 **134 维共享特征的线性合法动作排序器**：为每个合法候选提取动作类型、牌面、手牌重复／相邻结构、可见余牌、摸牌关联及阶段交互特征，再用 masked softmax 交叉熵和 Adam 拟合动作。模型只在合法候选中取最高分，支持全部八类环境动作。它是轻量 CPU 基线，当前训练器在内存中预计算特征，建议从子集开始；完整 98,209 局训练需进一步引入分片／流式训练。

检查点保存为安全读取的 NPZ（不使用 pickle），同时生成 `.report.json` 和训练清单快照 `.dataset.json`。记录数据哈希、训练／验证分组、超参数、NumPy 版本、最佳 epoch、交叉熵、总体及分类准确率、均匀随机合法选择的期望准确率。按验证交叉熵选择最佳检查点。测试覆盖分组泄漏、标签合法性、未知响应不误标、隐私特征隔离、文件篡改、保存加载和训练确定性；缺少 NumPy 时明确跳过学习专项。

`sl:<checkpoint.npz>` 可作为 arena 的任一策略。报告保存权重哈希、数据清单哈希和特征版本；重读旧 arena 报告时，若模型文件已经变化就拒绝直接复现。验证准确率与对局实力分开报告，第一版不保证胜过启发式基线。

## Botzone JSON 与 221 局边界案例

`botzone_json.py` 将完整 Botzone 比赛 JSON 转为现有 `arena.replay_game`／`differential.check_replay` 使用的牌墙和动作序列。支持两种输入：

- 原始比赛包装：`{"match_id": "...", "initdata": {"quan": 0, "srand": 123, "walltiles": "136个牌代码"}, "log": [...]}`。`initdata` 和 `log` 也可为 JSON 编码字符串。`log` 是裁判 `output` 包与四席 `response/verdict` 包交替排列，最后为 `finish`。
- 整理后的记录：`game_id / quan / srand / wall / turns / expected`，每个 `turn` 含 `display / request / responses`，终局没有响应。

容器支持单局 `.json`、对局 JSON 数组、`.jsonl` 和 `.jsonl.gz`。必须提供真实完整的 136 张牌墙：原始包装使用 `initdata.walltiles` 或顶层 `wall`；缺失即报错，本入口不补造未摸到的牌。花色使用 Botzone 的 W=万、B=筒、T=索、F=风、J=箭，与项目 ID 显式转换。

```sh
# 固定版本下载，默认使用 hf-mirror.com；约 7.5 MB 边界牌谱及来源文件
.venv-mcr/bin/python research/mcr/fetch_botzone.py

# 验证全部 221 局，并把转换后的轨迹送到已有官方 C++ 裁判逐局差分
.venv-mcr/bin/python research/mcr/botzone_json.py \
  --golden-dir artifacts/mcr-botzone-golden \
  --oracle artifacts/mcr-oracle-build/oracle \
  --out-dir artifacts/mcr-botzone-golden-validation

# 导入自己的完整 Botzone JSON
.venv-mcr/bin/python research/mcr/botzone_json.py \
  --input /absolute/path/match.json --out-dir artifacts/imported-botzone
```

边界集来自参赛者整理的 [`Dannibal/mcr-final2026-testset`](https://huggingface.co/datasets/Dannibal/mcr-final2026-testset)，锁定提交 `6477e6266dd47da1d406c973783f53c233da166e`。数据、标签清单、README、使用说明和上游验证器都固定 SHA256，下载缓存按哈希复核。用于研究和工程验证，遵循随包 `LICENSE` 的使用说明；牌谱不包含选手源码或权重。221 局按发布者清单核对对局 ID 与完整标签覆盖，包括 28 局抢杠和、36 局恰好 8 番、20 局多家同时和牌、23 局暗杠，以及末张、杠上开花和高番案例。

`BotzoneEngine.reset(wall, quan, srand)`／`step(responses)` 独立生成协议事件，只读取原始牌墙和已记录响应，不读取日志里的下一步、预期番数或结算来驱动状态。导入器比较每席私有请求字符串、公开事件、每席余牌数、完整 `canHu` 番数、最终番种／番数及得分。`canHu` 可以为 1～7 番，因此环境提供只读的 `_score(..., legal_only=False)` 查询；实际合法动作仍严格要求 8 番。

协议适配保留吃／碰响应中的后续弃牌；明杠／暗杠广播后先确认再补牌；补杠先经过抢杠窗口。低于 8 番的成胡、暗杠不公开牌面、和绝张等都按真实裁判上下文核对。数据标注的 20 局 `gb_discrepancy` 和 20 局 `gb_fan_diff` 不被跳过或降级比较，预期结果沿用比赛裁判。

输出为 `replays.jsonl` 与 `report.json`。回放文件包含完整原始牌墙、实际动作、圈风、最终结果、选手标识及原数据标签；报告保存输入哈希、固定来源、适配器源码哈希、规则／引擎版本、事件计数、标签覆盖和各局通过／失败记录。指定 `--oracle` 时还记录 C++ 来源与状态核对数量。任一对局失败则退出码为 1，并报告首个差异的对局、事件索引和字段；不会悄悄改牌、改番数或把无效动作替换为过。失败批次仅导出已明确通过的对局，不能将其视为整批通过。

导入记录保留特权信息用于验证和复盘，不直接作为玩家实时观测，也不把比赛测试集自动加入训练数据。

### 网页牌谱复盘

启动本地服务后，在 <http://127.0.0.1:8766/play> 点击顶部“牌谱复盘”：

- 选择完整 Botzone JSON、JSON 数组、JSONL 或 gzip 文件，点击“导入牌谱”。单文件和解压后的内容均不超过 8 MiB，每批最多 250 局，覆盖整份 221 局案例集。
- 每局先经过上述完整协议与算番校验，全部成功后才一次性保存；任一局损坏则整批拒绝。按原始对局 ID、牌墙、圈风和实际动作去重，重复选择同一牌谱不会产生重复记录。
- 文件内仅一局时直接打开回放；多局时从“已导入”列表选择。导入记录存于现有 SQLite 数据库的独立 `replays` 表，服务重启后仍可访问，不改变当前对局及其存档指针。
- 边界案例无需手工上传。服务默认读取已校验的 `artifacts/mcr-botzone-golden`，列出全部 221 局；可按抢杠和、暗杠、恰好 8 番、多人响应、和绝张等标签筛选。`--golden-dir` 可指定固定语料目录。语料缺失或哈希不匹配时展示明确错误，普通文件导入仍可使用，服务不会自动联网下载。
- 回放覆盖每一个环境动作步骤，包含同时响应、吃碰后的后续弃牌、杠后补牌及终局。点击上一步／下一步或拖动进度条，查看该步之前的牌桌和即将执行的真实动作；终点显示原局结算与番种。
- “手牌视角”可切换东南西北四家，牌桌座位与风位随之旋转，只展示所选玩家当步的私有手牌和其他公开信息。界面显示原始牌谱玩家名称，不将比赛动作标成 `kdens3` 建议。外部回放不计算模型建议。
- “导出 Botzone JSON”导出完整、可重新导入的整理后牌谱；“返回当前局”回到原有对局，导入和回放不推进或覆盖它。

页面与旧复盘共用牌桌、牌面及步骤工具栏。`web_replay.py` 负责上传验证、案例目录和只读观测，`GameStore` 只负责批量事务保存；旧对局存档格式与恢复逻辑保持兼容。

API：`GET /replays` 列出导入记录与边界案例元数据；`POST /replays/import` 接受 `rulesetId / filename / dataBase64`（请求体上限 12 MiB）；`GET /replays/review?replayId=...&index=0&seat=0` 返回指定步骤与视角；`GET /replays/export?replayId=...` 返回整理后原谱。回放响应不发送完整牌墙，仅终局步骤附加四家最终手牌与副露 `reveal`。与现有 API 一样，仅接收同来源本地浏览器请求。

默认回归内含一局带来源的真实比赛小样本 `fixtures/botzone_ron.json`，覆盖原始包装、JSON 编码、压缩输入、隐私请求、错误动作、损坏结果和重复 ID 拒绝。完整 221 局回归使用本地已下载文件，不自动联网：

```sh
OPENBLAS_NUM_THREADS=1 TINGJING_MCR_PYTHON="$PWD/.venv-mcr/bin/python" \
TINGJING_MCR_ORACLE="$PWD/artifacts/mcr-oracle-build/oracle" \
TINGJING_IJCAI_DIR="$PWD/artifacts/ijcai-kdens3" \
TINGJING_BOTZONE_GOLDEN_DIR="$PWD/artifacts/mcr-botzone-golden" \
node scripts/validate-all.mjs

# 也可用发布者的验证器驱动本项目引擎，完整比较协议字段
PYTHONPATH="$PWD/research/mcr" .venv-mcr/bin/python \
  artifacts/mcr-botzone-golden/validate_engine.py \
  --engine botzone_json:BotzoneEngine \
  artifacts/mcr-botzone-golden/mcr_final2026_golden.jsonl
```

## 本地部署公开 IJCAI 策略：kdens3

已接入参赛者发布的 [`Dannibal/ijcai-mahjong-ckpts-2026`](https://huggingface.co/Dannibal/ijcai-mahjong-ckpts-2026) 中的 `kdens3`：三个蒸馏学生模型（各 40 块、128 通道 ResNet）对合法动作的 softmax 概率取均值后决策。其模型卡声明用于 IJCAI-2026 MCR 参赛，目录中的 `champion` 是发布者的制品命名；本项目不据此认定其是赛事总冠军。

```sh
# 默认使用 hf-mirror.com；下载约 80 MB 权重及原版推理／特征代码
.venv-mcr/bin/python research/mcr/fetch_ijcai.py

# 启动本地 CPU 推理服务（无需 Torch/GPU）
OPENBLAS_NUM_THREADS=1 .venv-mcr/bin/python research/mcr/serve_policy.py \
  --model-dir artifacts/ijcai-kdens3 --port 8766

# 在另一终端检查服务和本次部署生成的请求示例
curl http://127.0.0.1:8766/health
curl -H 'Content-Type: application/json' \
  --data-binary @artifacts/ijcai-kdens3/request-example.json \
  http://127.0.0.1:8766/predict

# 同一策略也接入现有四人评测
OPENBLAS_NUM_THREADS=1 .venv-mcr/bin/python research/mcr/arena.py \
  --groups 10 --seed 20261114 \
  --policies ijcai:artifacts/ijcai-kdens3 shape shape shape \
  --include-replays --out artifacts/ijcai-kdens3-vs-shape-240-20261104.json
```

下载锁定上游提交 `6964d80b9f8a6670dda44f14b664c61112f61009`，三个 NPZ 按模型仓库的 LFS SHA256 校验，两个 Python 文件也固定 SHA256。缓存和 `provenance.json` 位于 `artifacts/ijcai-kdens3`；缺少文件或校验失败时明确报错。模型卡标记 MIT，来源链接和校验值随评测报告记录。

特征代码及 NumPy 前向代码使用上游原文件。其特征依赖私有事件历史，且更新时机具有状态性；桥接器按原协议回放，保留其更新行为，不能把任意中途局面快照当成新局输入。原文件缺少的 `MahjongGBAgent` 仅是基类接口，加载时提供空接口兼容层，不改变特征方法。观测为原版 `38×4×9`，动作空间 235；桥接器显式处理本项目万／筒／索与上游万／索／筒的排列差异。最终掩码由已校验的四人环境给出，输出只从这些合法候选中选取。

`IJCAIPolicy` 每局每席新建，权重只读共享驻留内存。策略只能读取自己的手牌／摸牌和公开事件；对手暗杠牌面仍隐藏。API 仅监听 `127.0.0.1`，提供推理、研究评测和独立国标对局页；原网页的港式／广东规则推荐仍沿用原规则。

### 浏览器对局

启动上述服务后打开 <http://127.0.0.1:8766/play>。你固定坐东家，与三种不同配置的 `kdens3` 对手对战，采用已与官方 C++ 差分验证的无花 136 张国标环境，8 番起和。

新局阵容固定如下，座位显示名字，悬停可查看打法说明；公共记录、存档恢复和复盘使用同一阵容信息。

| 座位 | 对手 | 权重 | 决策方式 |
| --- | --- | --- | --- |
| 南家 | 均衡 · S0 | `kdens_s0_fp16.npz` | 单模型合法动作排序，有合法和牌时优先和牌。 |
| 西家 | 进攻 · S1 | `kdens_s1_fp16.npz` | 模型基础上提高吃、碰、杠的倾向，有合法和牌时优先和牌。 |
| 北家 | 谨慎 · S2 | `kdens_s2_fp16.npz` | 按公开同张数量、对手近期弃牌、副露数量和局程调整舍牌与副露偏好，有合法和牌时优先和牌。 |

这三份权重来自同一个蒸馏模型系列，哈希各不相同，不是三个独立团队训练的策略。进攻／谨慎是本项目在单模型合法动作对数概率上加入的轻量启发式偏好，不是重新训练出的进攻／防守模型，也不据此声称棋力提升。谨慎型只使用公开信息；国标不能把对手曾经打过的牌视为绝对安全。你的“查看建议”和 `/predict` 仍使用未经风格调整的原版三模型集成。

`IJCAIPolicy(directory, profile="ensemble")` 保留默认行为，其他配置为 `balanced-s0-v1`、`attacking-s1-v1`、`careful-s2-v1`。新存档的 `policyProfiles` 保存四席配置，快照和本地复盘的 `players` 附带名称、说明、模型索引与权重哈希；结束后导出的策略来源包含各席配置。配置 ID 同时锁定风格算法版本，修改风格行为时必须创建新版本 ID。旧存档没有该字段时，四席仍按原版集成恢复；不会把已开局的对手换成新策略。`/health` 的 `newGamePlayers` 给出新局默认阵容，进行中局面仍以自身 `players` 为准。

- 点击“新开一局”，选中手牌，再点“打出”。吃、碰、杠、过、和牌按当前合法动作显示。
- 右栏上方显示公共记录，下方“查看建议”显示经过合法性校验的模型动作选择，同时在手牌中标出建议打出的牌。“国标牌效、八番与候选偏好”显示向听、进张、八番条件、可见牌形事实和前五个候选的模型偏好；这些观察由当前局面计算，不声称是模型内部思路，候选概率不是胡牌胜率。索子在界面统一称为“一条、二条……”；存档仍使用原牌种 ID。
- 对手自动行动，网页依次播放各家的公开动作，播放期间锁定操作；仅有“过”时自动跳过，需要你决策时暂停。每次请求包含局号和步骤号，重复／过期动作返回 409，并刷新牌桌。
- 结算亮出四家最终手牌和全部副露，显示得分与国标番种；本地复盘和 Botzone 牌谱的终局步骤同样亮牌。结束后可导出完整 JSON 牌谱，使用 `arena.replay_game(wall, actions, roundWind)` 验证。
- 开局、动作与查看建议均自动保存。刷新页面或重启服务后恢复同一局、同一步，包含当时是否已显示建议。
- 顶部“对局记录”保留进行中和已结束的对局。新开一局会保留旧局，可从记录里继续；已结束的对局可复盘。
- “复盘本局”按你实际作决策的时刻回看手牌、公共记录、实际动作和当时的模型建议；支持前后切换、拖动步骤条和查看最终结算。不同选择只标注与建议不同，不据此判定失误。复盘只读，不推进当前对局。

### 国标教练、针对训练与手牌识别

“查看建议”显示建议弃牌后的向听数、有效进张种类与未见张数，展开“国标牌效、八番与候选偏好”可查看逐张进张、34种牌的可见余量、前五个模型候选与全部合法弃牌的牌效。复盘与答题反馈并列比较模型参考和实际选择，实际弃牌也可展开进张和番数。面板使用原有牌面与设计变量，展开内容支持正常滚动。

`efficiency.py` 只读取当时的私有观测：自己暗手、自己副露和已公开的弃牌／副露。未见量为四张减去这些已知牌，包含对手暗手，**不是牌墙实际剩余，也不是摸牌概率或胜率**；自己的弃牌从暗手移入牌河，不增加未见量。已见尽的形状进张保留为0张提示，不计入进张总数；对手暗杠不揭示牌种。计算结果为派生信息，不写入历史模型决策，不读取终局亮牌或未来牌墙。旧存档可以重算牌效，仍不补造原候选概率。

向听按基本和型、七对、十三幺、全不靠（含七星不靠）和组合龙取最小值，考虑固定副露组数；国标七对中四张计为两对。0向听只表示牌形听牌。听牌时逐张调用已锁定的算番接口，分别返回普通自摸／荣和的番种、有效番数、达到八番与否以及还差几番，并按未见量汇总可满足八番的等待。计算使用当时门风、圈风和已知绝张条件，不预设未来杠后、抢杠、末张或花牌；非听牌不预测最终番数。当前是否允许和牌仍以裁判 `legalActions` 为准。吃碰杠后的牌效在动作完成进入弃牌决策时重算，不把未知的杠后补牌当作已知。

向听原实现来自与官方整局差分裁判相同的 [Chinese-Standard-Mahjong 源码](https://github.com/ailab-pku/Chinese-Standard-Mahjong/tree/5e818212d833a74f0ed1f4e6fb24c5b533a48ef9/fan-calculator-usage/ChineseOfficialMahjongHelper/Classes/mahjong-algorithm)，保持原 MIT 许可。`efficiency.cpp` 只提供校验输入与万／筒／条映射的 C 接口；仅传入13−3×副露组数张立牌。构建复用 `artifacts/mcr-oracle-build/official.tar.gz`，核验锁定 SHA256，不联网。需要本机 C++11 编译器；首次分析自动构建并缓存，也可先显式构建：

```sh
.venv-mcr/bin/python research/mcr/efficiency.py
.venv-mcr/bin/python -m unittest discover -s research/mcr -p test_efficiency.py -v
```

如缺少源码，先按前文 `build_oracle.py` 步骤准备固定版本官方裁判。共享库缓存按接口源码、上游归档和系统架构区分。模型候选概率仍在作决策时保存，`analysis` 为可选字段，版本1存档兼容。原有对子、刻子与顺子种类观察保留，顺子种类可能重叠，不能当作唯一拆解。

结束后从“教练复盘与训练”或本地复盘中的“教练复盘”进入。`review_focus.py` 用同一时刻的全部合法弃牌筛选重点，和模型一致与否单独统计，不作为重点排序依据：

- **向听取舍**：实际弃牌后的向听高于其他合法弃牌能保留的最小向听。如果较低向听为0，但这些选择都没有普通八番等待，改归“八番条件”；若等待全部见尽则归“可见余量”，不把形式听牌直接当作更好的选择。
- **进张比较**：在相同向听中，未见有效进张比最多的选择少至少4张，且差额至少为最多进张的25%；细小差异不自动进入重点。
- **可见余量**：实际选择没有未见进张，提示形状进张见尽，但不推断后续无法改良。
- **八番条件**：0向听且仍有未见等待时，普通自摸／荣和有不足八番的等待，或另一种同向听弃牌在自摸、荣和的八番未见等待上均不减少且至少一项增加。两种和牌方式各有利弊时，不用相加的数量判优。已见尽的等待归入余量主题，不误作活等待的番数不足。
- **成胡机会**：当前裁判允许和牌而选择其他动作，保留实际特殊成胡条件的裁判结果，不用普通条件估算否定当前合法和牌。

报告按重点等级、向听差、进张差等可核实事实排序；相同条件按原决策顺序。默认只显示牌效重点，可按主题过滤或切回全部决策。每行给出筛选原因，“开始针对训练”按当前筛选形成连续题组，先进入未练的题；“下一题”保持题组范围。无重点时提供空状态，仍可在全部决策中自由练习。牌效重点不是防守／做番错误、失误率或预计失分，也不按终局输赢判错。

练习题提示只携带主题和通用问题，提交前隐藏原建议、原实际动作、具体差值、最佳弃牌和候选概率。提交后按**这次答题选择**重新核验向听、进张与八番条件，同时显示独立的模型参考对照。不同弃牌可以同样满足牌效基准，不要求复现模型动作。候选概率至少达到参考动作的80%时仍标为“候选接近”，仅表示模型偏好。进行中的对局不能生成未来练习题。

答题进度写入同一 SQLite 数据库的独立 `coach_attempts` 表，不改变当前桌、实际动作或当前局指针；刷新／重启后可从同一复盘题继续，支持重练。新答题记录附加有版本的 `assessment`，旧答题记录仍可加载。`GET /coach/summary?gameId=...` 返回重点、原因、各主题计数和派生题组 `training`；`GET /coach/question?gameId=...&index=0` 返回只含通用提示的 `topic / prompt / exercises`；`POST /coach/answer` 接收 `gameId / index / action` 和规则身份，动作必须属于题目当时的合法动作。提交后 `coaching.focus` 与保存的 `attempt.assessment` 分别给出当前牌效反馈；原 `comparison.status` 仍表示模型一致性。无需迁移版本1对局存档。

本地对局题明确标注“本地对局·玩家席位”和“模型参考＋可见牌效”，不标成人类专家答案。外部实战牌谱、真人身份、高手水平是不同来源属性。课程数据与文末高分参赛者来源分开，日麻与国标也不混用。

“识别手牌”支持 PNG／JPEG／WebP 本地图片，不超过8 MiB／2400万像素，长边在浏览器内缩至1600像素再处理。先定位横排13／14张手牌；定位失败时可拖选选区或调整数值，再按选区识别。首版是**可校正的本地模板识别**：预置同款34种牌面，复用原项目的灰度指纹匹配，匹配值不代表识别准确率；不同牌面、反光、透视或遮挡仍需人工校正。每张牌可从34种牌面中改选，低匹配结果必须逐张确认，整手还需明确核对；同张超过四张或遗漏未选牌面会被拦截。13张照片需另选摸牌，14张照片需核对摸牌位置。

确认后只发送牌种ID、摸牌位置、门风和圈风，创建独立的**门清起手局面练习**；不把识别结果写进正在打的对局，也不把缺失的公开弃牌／副露当作真实已知桌面。计分按所选门风、圈风、自摸条件及普通非末张／非杠后／非绝张条件核实；候选包括舍牌、可用暗杠和满足八番的和牌。分析后可“遮住参考练一题”。练习及模型来源保存在 `coach_studies`，最近30份可重新打开；模型版本不匹配时明确拒绝沿用原参考。

图片、文件名、原图二进制和预览URL不发送给模型服务，也不写入 SQLite。勾选“记住本次牌面模板”才在当前浏览器的 `tingjing.mcrHandTemplates.v1` 保存最多200份小型灰度指纹，可单独清除。该模板库与旧主页面的数据域分开；SQLite备份包含手牌练习和答题进度，不包含浏览器模板。

手牌接口：`GET /coach/hands` 列出练习；`POST /coach/hand` 接收 `tiles / drawnIndex / seatWind / roundWind`；`GET /coach/hand?studyId=...&mode=analysis` 查看分析，省略 `mode` 时返回未提前揭示参考的练习（已有答题时可恢复反馈）；`POST /coach/hand/answer` 接收 `studyId / action`。写请求均携带 `rulesetId: "mcr-botzone"`。手牌创建接口拒绝图片字段和未知参数。

页面重用主项目的颜色、字体、牌种数据，独立加载 `play.mjs`，不把港式规则合法动作传给国标模型。模型和裁判都运行在 Python 服务中；进行中仅向页面发送东家的私有观测和公开信息。开局随机种子、牌墙、对手暗手和未公开的同时响应均不发送给进行中的浏览器，完整牌墙仅在结束后导出。终局响应另附只用于展示的 `reveal`（四家最终手牌和副露），不会传给模型；此前步骤的 `reveal` 为 null。

`POST /game/action` 在原有 `game` 最终快照之外返回 `frames`，逐步呈现这次操作后的公开动作。服务先推进到下一次玩家决策或终局并持久保存，再回复全部展示帧；中途刷新或服务重启会恢复已保存的最终状态。帧使用各步骤当时的私有观测，进行中仍隐藏对手暗手；不包含牌墙，不改动版本 1 的存档格式。

当前为**单桌本地服务，支持多局存档**：同一服务的其他标签页看到同一张当前牌桌，复盘不改变当前局。没有账号或云同步。

默认存档数据库为项目下 `artifacts/mcr-games/games.sqlite3`，可通过 `--state-db <path>` 指定。每次操作完成后，以一次 SQLite 事务保存对局和当前局指针，提交成功才回复；失败会回到上一份存档并返回 503。存档包含有版本的 JSON 数据、原始牌墙、完整实际动作、各次决策及模型版本，不序列化 Python 对象。服务启动时按实际动作重建裁判和每家模型的私有特征历史，避免重新让模型选择历史动作。会校验规则、算番库、模型版本、动作合法性和结算；损坏或不兼容的当前存档会明确阻止启动，不覆盖为空局。

存档位于被 Git 忽略的本地数据目录，请保留该目录。停止服务后复制 SQLite 文件即可备份；更换 `--state-db` 会使用另一套存档。只在一份服务进程中使用同一数据库。服务重启不会清空存档，运行仍需原模型权重与 Python 依赖。

`GET /game` 读取当前桌，`GET /games` 列出存档元数据；`POST /game/new`、`/game/hint`、`/game/action`、`/game/load` 管理对局，均要求 `rulesetId: "mcr-botzone"`。动作和建议请求还要求 `gameId` 与整数 `revision`，动作必须来自返回的 `observation.legalActions`。`/game/load` 通过 `gameId` 继续历史对局；`GET /game/review?gameId=...&index=0` 读取已结束对局的第一个决策，`index=total` 为终局；`GET /game/replay?gameId=...` 可导出任何已结束的存档。复盘和完整牌谱在进行中返回错误，避免读取未来状态。不接受跨来源浏览器请求。

UI 先用 imagegen 生成概念图，经确认后实现为可交互 HTML/CSS。用户确认的象牙白／绿色底边图片牌面位于 `assets/`，手牌、弃牌、副露、公共记录、策略建议和复盘统一通过 SVG 视口显示图集；对手暗手使用同款无字牌背。原生成图的二条、七条竹条数量有误，这两张保留图集的象牙牌身，以明确数量的 SVG 竹条修正。七条使用“上1、中3、下3”的三行排列，上方为红条，下方六根为绿条；逐根复用原图集竹节，经裁切和颜色透明处理保持同款材质。图集加载或解码失败时显示可操作的文字牌面。资源来源与映射说明见 `assets/README.md`。最初概念图、提示词和浏览器截图存于 `artifacts/ijcai-ui-concept/`；牌图用于组件显示，交互仍由网页实现。

四家牌河标注实际门风和当前弃牌张数，按牌河中的出牌先后显示全部现存弃牌；最近一个公开动作是弃牌时，对应牌以金框和“新”标记强调。复盘切换视角时，标签与玩家座位一起旋转。被吃碰杠或荣和取走的牌沿用环境状态从牌河移除，公共记录可滚动查看全部已发生动作，并标注吃碰杠／荣和的来源席位。进行中的对局不展示未来动作。

`POST /predict` 请求格式：

```json
{
  "rulesetId": "mcr-botzone",
  "seatWind": 0,
  "requests": ["Wind 0", "Deal <13个上游牌代码>", "Draw <摸牌代码>"],
  "legalActions": [{"type": "discard", "tile": 0}]
}
```

尖括号是格式说明，不是有效请求。`requests` 必须是该玩家从开局到当前决策的完整私有观测序列，采用上游 `FeatureAgent` 协议；`legalActions` 由调用方的国标环境提供，API 本身不重建整桌裁判状态。响应包含规范动作、上游动作 ID、集成概率及模型版本；该概率是合法动作分布，不是胡牌胜率。`IJCAIPolicy.requests` 可取得已桥接的请求历史，用于 API／本地推理一致性验证。只有一个合法动作时直接执行，避免无意义的网络前向。

真实权重测试通过环境变量启用：

```sh
OPENBLAS_NUM_THREADS=1 TINGJING_MCR_PYTHON="$PWD/.venv-mcr/bin/python" \
TINGJING_MCR_ORACLE="$PWD/artifacts/mcr-oracle-build/oracle" \
TINGJING_IJCAI_DIR="$PWD/artifacts/ijcai-kdens3" node scripts/validate-all.mjs
```

测试覆盖全部 235 个动作编号、花色映射、原版历史特征更新时机、完整对局／回放、HTTP 推理、错误规则拒绝，以及交互桌的合法动作、隐私观测、暗杠同步、建议缓存、过期请求拒绝、SQLite 事务失败回滚、HTTP 服务重建恢复、真实模型特征／后续决策一致性、损坏存档拒绝、历史切换与逐决策复盘。本地下载的权重测试不自动联网；缺少 `TINGJING_IJCAI_DIR` 时明确跳过。HTTP 测试与服务需要本地端口权限。

一手依据：[赛事规则](https://botzone.org.cn/static/gamecontest2026a.html)、[官方算番库接口](https://github.com/ailab-pku/PyMahjongGB)、[1.3.0 源包与哈希](https://pypi.org/project/PyMahjongGB/1.3.0/)。


## 公开高分参赛者牌谱与针对训练

首批接入（扩容前）雀渣公开存档中 `alaya23`（UID `gaHB4QjF`）所在场次 `c7AWQEJa` 的16局。15局通过严格回放，产生 **181个参考席位的手动弃牌决策**；`B9Pkegn7` 当时因0番和牌请求被隔离；这一归因已在下文逐局修复，不能直接称作玩家错和。所选原场次标题为“岳赛 猪猪alaya宝宝请进”，**不是下述SDU赛事的比赛记录**。

来源与资格证据分别保存：

- [原始解码牌谱归档](https://github.com/tziakcha-stats/tziakcha_records/tree/324968d5f0176597b3d07ff090a3b9146a86c56b/records/history_20260107)：固定提交 `324968d5f0176597b3d07ff090a3b9146a86c56b`，保留每局原平台链接、归档链接与文件SHA256。
- 同提交的[排名快照](https://github.com/tziakcha-stats/tziakcha_records/blob/324968d5f0176597b3d07ff090a3b9146a86c56b/rank/current_elo.csv)及账号档案：归档Elo2631，第12位，5344盘；这是快照成绩，不是当前排名或职业头衔。不是仅按昵称或Elo就推断真人。
- [SDU MCR团队赛公开名册](https://github.com/tziakcha-stats/tziakcha-mahjong-league-content/blob/08dc3b425dfea93e3caa5f4951019eb33e696157/events/sdu-mcr-team-semifinal/teams.json)：`alaya23` 列为“绿小龙”队长；同提交规则为国标赛事，并规定机器人挂机处罚。固定提交 `08dc3b425dfea93e3caa5f4951019eb33e696157`。这里只作稳定昵称的参赛者交叉核验，**不表示实名认证、逐手人工操作认证，也不涵盖其他三家**。
- 独立实体牌读取器参考[公开格式实现](https://github.com/tziakcha-stats/tziakcha_record_miner/tree/3b02ef42f3229963653e44df02866ddf6cf5ee6d)（MIT）。原平台当前网络不可达，实际取得的是固定版本GitHub存档；没有关闭TLS校验。

`human_sources.json` 现固定140份文件的URL和SHA256，覆盖四个账号档案、成绩／名册／规则、四份完整场次索引及128局候选记录。服务启动只读取本地文件；缺失或篡改会明确显示来源不可用，不降级成未经核验的真人标签。重新准备数据：

```sh
.venv-mcr/bin/python research/mcr/human_sources.py --fetch
# 校验已存在的文件；不联网
.venv-mcr/bin/python research/mcr/human_sources.py
```

`--fetch` 只下载缺失文件，不覆盖现有校验失败的数据；核实后将损坏文件移开，再重新下载。所有下载使用正常HTTPS校验。数据目录默认为 `artifacts/mcr-human-source`，可通过服务 `--human-dir` 指定，仍必须满足同一固定清单。

这批记录使用144张实体牌和共享牌墙，含花牌。`tziakcha_replay.py` 独立重放掷骰开墙、起手、墙尾成墩补花／杠后摸牌、吃碰杠和胡；逐动作核对实体牌守恒、摸牌身份与供牌来源，并以锁定算番器核验终局暗手、八番门槛、总番和四家得分。不把共享牌墙强行转换为Botzone的四段私有牌墙，也不交给原无花策略推理。八番解释沿用非花有效番；终局总番包含真实花牌。收录通过这些检查的完整和牌局或严格核验的流局；无法核验的轨迹仍隔离。未结算和牌请求的处理见下文8局修复。

网页入口：`牌谱复盘 → 来源：高分参赛者牌谱`。每局有“回看”和“针对训练”：

- 回看支持逐步前后、进度条、四家视角、补花记录、终局亮牌与番种得分。来源面板提供四个证据链接及核验范围；暗手、他家暗杠牌种和摸牌在非本人视角隐藏。导出的原始JSON移除来源中的遮罩网络地址，不向网页输出这些字段。
- 训练只取参考账号的手动弃牌，排除自动／强制弃牌。按向听、进张、可见余量与八番等主题选择学习局面，既包含值得比较的差异，也包含原谱中做得好的选择；重点不等于高手失误。
- 提交前只给本方当时手牌和公开信息，不给原谱动作、后续动作、牌墙、终局得分或参考弃牌高亮。提交后展示“原谱参赛者选择”，无虚构模型概率；另按本次答案计算牌效反馈。与原谱不同不直接判错，实战动作也不是唯一最优标准答案。
- 原有 `/replays/*` 与 `/coach/*` 路由复用同一视图和训练接口，来源标记 `human-record`、资格类型 `public-roster-handle-match`；对局存档格式不变。练习进度仍写独立 `coach_attempts`，刷新／服务重启后可从同题恢复，不能把只读公开牌谱加载为当前可打对局。

这一批已接入复盘与题库，没有用于更新当前AI权重。后续扩容仍应先固定来源与参考席位，再逐局验证，保留不支持案例的隔离原因。


### 四位参赛者扩容与打法案例（来源清单版本2）

扩容版本2初次验收时共 **4位参考选手、8组完整场次、128局候选**；其中120局通过校验，提供 **1,421个手动弃牌训练决策**，8局隔离。相较首批新增105局、1,240个决策，原有15局的 `human-<recordId>` 编号和参考席位保持不变，旧答题进度继续使用。

| 参考选手 | 归档Elo／排名 | 已核验局数 | 手动弃牌题数 | 有明副露／门清样本 |
| --- | --- | --- | --- | --- |
| alaya23 | 2631／12 | 31 | 383 | 18／13 |
| 吴下阿濛 | 2561／27 | 31 | 366 | 18／13 |
| sdmt | 2452／82 | 28 | 354 | 16／12 |
| zumgze | 2424／116 | 30 | 318 | 16／14 |

四位均有同一固定版本的排名、稳定昵称、UID账号档案，并在上文SDU国标名册中同名出现。扩容选择标准明确为**归档Elo至少2400、累计至少500盘、唯一名册同名、原谱UID及昵称一致**；不是职业认证或逐手人工操作认证。资格只能覆盖参考席位。前三位所选场次没有CHAGA命名席位；zumgze的一组16局含三家CHAGA命名席位，网页标为“含CHAGA对手”，按人机同桌单列；分组依据归档名称，未额外认证这些账号身份，这些对手的动作不出题；其余三家的真人身份也不因此推断成立。

选取每位账号历史中的最近两组完整公开场次，按原场次索引取全16局，再逐局验证，不只选参考选手胜局。`human_sources.py` 要求场次也出现在该账号公开历史里，并核对每局 `belongs`、记录ID、参考UID及昵称。重复收录同一记录会拒绝，以免静默覆盖旧题。成绩与名册的固定提交不变，新增牌谱覆盖2025年9月及2026年1月；这些是普通公开场次，不能改称SDU赛事实战记录。界面将账号最近计分日期与归档排名分开，`lastRatedAt` 是账号最后计分时间；兼容字段 `ratingAsOf` 仍保留同一时刻，并不表示排行榜在该日的历史名次。

当时8个隔离案例为（后续逐局修复见下一节）：`B9Pkegn7`、`P6mV8P08`（当时将0番请求误归类为错和）；`m0wznQ7y`（当前读取器无法对齐实体摸牌）；`RvdpmWXc`（当前读取器无法处理起手补花次序）；`MbUCZLHz`、`1A5RsxtC`（未重建出完整和牌终局）；`T3kcn1hC`（当前读取器的弃牌轮次／张数检查不通过）；`Xu3sX436`（锁定算番器与原谱番数不同）。这些是当时导入器的支持范围，不据此断言原平台或选手错误。该阶段统计仅针对通过的120局。

网页增加“参考选手”和“打法案例”筛选，并显示所选样本的副露、吃碰杠次数及隔离数量。`human_styles.py` 只统计原谱实际动作，不运行模型或给选手贴进攻／防守人格标签：

- **门清取舍**：参考席位整局未明副露；暗杠仍算门清。
- **吃牌衔接／碰牌推进**：参考席位实际执行过吃／碰。
- **杠牌运用**：实际执行过明杠、加杠或暗杠。

一局可以有多个标签。它们是查找整局案例的回顾标签，不是每一步的最优策略，也不直接判断防守或做番是否正确。题库仍按当时可见的向听、有效进张、可见余量、八番等条件组织解释与训练；答题前不传整局打法标签、样本终局分数或原谱后续。`GET /replays` 附加 `humanPlayers` 样本统计与 `humanStyles` 标签字典，原复盘／训练接口保持兼容，无数据库迁移和AI权重变更。


### 8局隔离案例逐局修复（2026-11-06）

当前 **128局全部通过回放／终局校验，隔离0局，1,566个参考席位的手动弃牌决策可练**。新增145个决策；四位选手均为32局：alaya23 398题、吴下阿濛388题、sdmt 436题、zumgze 344题。固定来源清单、140份原文件和校验值不变，没有删除、改写或补造原谱动作。

| 原记录ID | 已查明的情况 | 修复与终局校验 | 新增可练决策 |
| --- | --- | --- | --- |
| B9Pkegn7 | 0番和牌请求后另一席实际结算；此前称“错和”不准确 | 保留未结算请求；最终15番荣和，得分[-8,-23,39,-8] | 15 |
| m0wznQ7y | 正面摸到末墩花牌后，尾部补取同墩最后一张；原游标重读已用位置 | 只在最后一张且游标相遇时改取唯一剩余实体牌，随后零分流局 | 22 |
| RvdpmWXc | 开局有花牌仍在暗手，末尾又有杠后取牌与正面摸牌交会 | 原样保留未补花；修复末墩正面取牌，144张全部用尽、零分流局 | 21 |
| P6mV8P08 | 同席先有0番请求，后有正式29番结算 | 0番行不结束牌局，也不直接判错和；最终29番荣和，得分[-37,-8,-8,53] | 17 |
| MbUCZLHz | 144张实体牌耗尽，原谱无终局动作，结算全0 | 仅在牌墙全尽、四家手牌张数正确、结算详情全空且得分全0时识别流局 | 22 |
| 1A5RsxtC | 同上，属于流局而非缺失和牌 | 相同严格条件；零分流局 | 22 |
| T3kcn1hC | 他家摸到花牌后先弃普通牌、稍后才补花；34种牌计数少一张并非实体牌丢失 | 花牌独立保存／展示，持花时不算牌效；最终8番自摸，得分[48,-16,-16,-16] | 7 |
| Xu3sX436 | 先有7番请求，其后仍继续；本地核验为非花7番＋花1番，不能达到八番门槛 | 该行保留为未结算请求；后续另一席12番荣和，得分[-8,36,-20,-8] | 19 |

动作格式依据[固定版本公开说明](https://github.com/tziakcha-stats/tziakcha_record_miner/blob/3b02ef42f3229963653e44df02866ddf6cf5ee6d/docs/base/record.md)，并逐步以原实体牌墙验证。动作类型6表示和牌相关记录，不能仅凭出现该类型就推断终局；0番行与最终结算必须分开。B9Pkegn7中该请求手牌按锁定算番器可达到14番，但原谱最终由另一席结算，因此界面只称“未结算和牌请求”，不编造请求失败原因或处罚。Xu3sX436的未成立请求番数与非花有效番一致，最终12番则按真实花牌和终局条件核验。对手请求事件不输出隐藏手牌或算番拆解。

末墩修复不按请求牌值搜索或重排牌墙：只在逻辑游标相遇、已用143张、原目标位置已被另一端取走时，选择该墩唯一尚未使用的位置，仍严格核对实体牌ID。截断流局、改错最后摸牌、篡改得分或终局和牌番数都会拒绝。`MbUCZLHz`与`1A5RsxtC`不能在牌墙仍有牌、未完成最后弃牌或有非零结算时被误认成流局。

`concealedFlowers`／`drawnFlower` 只暴露当前视角自己的未补花牌，编号0..7与来源实体牌136..143对应；不猜测来源未明确的花牌中文品种。网页用原有空白牌体显示“花1”等编号，终局仍亮四家手牌。未补花席位没有34种牌的完整分析输入，因此该步只回放、不给模型参考或牌效训练；不把花牌塞进34种常规牌，也不悄悄丢掉。8局的参考席位新增145个训练决策均不持花；非参考席位有1次手动持花弃牌，只作回放。

复盘库可用“流局”“含未结算和牌请求”“含未补花牌”标签定位恢复案例。训练题沿用同一接口和存储，只取核验过的常规手牌弃牌；提交前不发送整局导入说明、终局分数或原谱后续。与改动前的120局逐个对照，全部原决策的编号、动作和当时观测保持一致（新增花牌字段之外），旧答题进度无需迁移。实现集中于 `tziakcha_replay.py`、`human_library.py` 与原页面，未修改四人对局引擎、计分库、模型权重或数据库结构。
