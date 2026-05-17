# TingJing 麻将策略教练 v1.0

当前阶段在 v0.9 副露向听与牌效精确化基础上，新增蒙特卡洛模拟与训练用期望评估。系统仍以无花 34 种牌、港式/广东无花基础规则 Beta 为默认口径。

## 主链路

输入暗手 → 录入副露 / 弃牌 / 桌面状态 → 生成未知牌池 → 对候选弃牌做 seeded 随机抽样 → 估算未来自摸胡率、平均成胡摸数、平均番数与风险修正 EV → 对比规则推荐与模拟推荐。

## 已实现

- 无花麻将 34 种牌数据结构，`flowers=false`。
- 标准胡、七对、十三幺。
- 基础番型完成态识别。
- 鸡糊合法性、最低番数判断、听牌合法性分析。
- 牌桌状态、自己 / 三家弃牌、对手明牌与全局可见牌统计。
- 安全牌 / 危险牌判断、现物 / 生张 / 熟张 / 中张 / 字牌风险。
- 对手花色倾向、碰碰胡倾向、字牌倾向。
- 吃 / 碰 / 杠 / 明杠 / 暗杠 / 加杠建模与校验。
- 门清 / 开门判断，暗杠不破坏门清。
- 副露后的标准向听精确计算。
- 0-4 组副露暗手张数校验。
- 副露后的有效进张精确计算。
- 副露后的听牌分析，包括 4 副露单吊。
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

## 蒙特卡洛说明

v1.0 蒙特卡洛模拟是自家牌效抽样，不是完整四家博弈模拟。

模拟从候选弃牌后的状态开始，从未知牌池中随机抽样未来若干次自摸。每次摸牌后先判断是否可合法胡牌；若不能胡，则使用轻量弃牌策略继续模拟。模拟策略可选：

- 鸡糊快攻
- 平衡胡牌
- 做大牌
- 防守优先

训练用 EV 只用于策略比较，不代表真钱收益，也不进行输赢结算。

## 支持边界

- 七对 / 十三幺不支持已声明副露。
- 暗杠不破坏门清，但作为已声明副露不参与七对 / 十三幺。
- 暗手中未声明的四张相同牌，仍可按配置参与七对。
- 当前模拟不包含真实对手策略模型。
- 当前模拟不包含完整四家 AI 博弈。
- 当前不包含机器学习或强化学习。
- 当前不包含真钱收益计算。
- 当前不包含线上牌局接入。

## 未完成

- 尚未实现摄像头识别。
- 尚未实现 OCR。
- 尚未实现真实牌桌自动识别。
- 尚未实现完整地区计分。
- 尚未实现完整包牌规则。
- 尚未实现完整抢杠 / 杠上花规则。
- 尚未实现真实线上牌局接入。

## 验证

```powershell
node tests\mahjongEngine.test.mjs
node tests\strategy.test.mjs
node tests\rules.test.mjs
node tests\tableDefense.test.mjs
node tests\melds.test.mjs
node tests\shantenMelds.test.mjs
node tests\simulation.test.mjs

node --check src\app.mjs
node --check src\mahjong\engine.mjs
node --check src\mahjong\strategy.mjs
node --check src\mahjong\rules.mjs
node --check src\mahjong\patterns.mjs
node --check src\mahjong\scoring.mjs
node --check src\mahjong\tiles.mjs
node --check src\mahjong\table.mjs
node --check src\mahjong\defense.mjs
node --check src\mahjong\melds.mjs
node --check src\mahjong\shanten.mjs
node --check src\mahjong\ukeire.mjs
node --check src\mahjong\random.mjs
node --check src\mahjong\simulation.mjs
node --check src\mahjong\ev.mjs
```

当前项目没有 `package.json` 时，没有 npm typecheck / lint / build 脚本可运行。
