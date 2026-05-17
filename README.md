# TingJing 麻将规则合法性 v0.6

当前阶段在 v0.5 三路线策略教练基础上，补强规则合法性与胡牌判定。

## 主链路

输入手牌 → 校验手牌 → 计算向听 → 计算有效进张 → 判定是否可胡 → 识别胡牌类型与完成态番型 → 判断最低番数与鸡糊合法性 → 分析听牌合法性 → 三路线弃牌评分。

## 已实现

- 无花麻将 34 种牌数据结构，`flowers=false`。
- 13/14 张手牌校验、每种牌最多 4 张、排序与统计。
- 标准胡牌判定：4 面子 + 1 雀头，并输出雀头、面子、全顺、全刻、字牌刻子等信息。
- 七对胡牌判定，支持四张相同牌按两个对子计入。
- 十三幺胡牌判定。
- 基础番型完成态识别：
  - 鸡糊
  - 平胡 / 全顺子基础型
  - 碰碰胡
  - 混一色
  - 清一色
  - 七对
  - 十三幺
  - 箭牌刻子
  - 风牌刻子
  - 门清加番规则位
  - 自摸加番规则位
- 最低番数判断：支持 0 / 1 / 3 Fan。
- 鸡糊合法性判断：区分鸡糊允许、鸡糊关闭、最低番不足。
- 听牌合法性分析：
  - 13 张手牌可分析所有胡牌听口。
  - 每个听口显示剩余张数、胡牌类型、番型、总番数、是否合法和原因。
  - 已见 4 张的牌不会作为剩余听口。
- 候选弃牌合法听口统计：
  - 合法听口数量
  - 合法剩余张数
  - 非法听口数量
  - 胡牌类型
  - 规则状态
- 三路线策略继续保留：
  - 鸡糊快攻
  - 平衡胡牌
  - 做大牌

## 本阶段未包含

- 尚未实现对手分析。
- 尚未实现防守点炮风险。
- 尚未实现蒙特卡洛模拟。
- 尚未实现视觉识别。
- 尚未实现完整地区计分系统。
- 尚未实现吃碰杠录入与明牌区完整计分。

## 验证

```powershell
node tests\mahjongEngine.test.mjs
node tests\strategy.test.mjs
node tests\rules.test.mjs

node --check src\app.mjs
node --check src\mahjong\engine.mjs
node --check src\mahjong\strategy.mjs
node --check src\mahjong\rules.mjs
node --check src\mahjong\patterns.mjs
node --check src\mahjong\scoring.mjs
node --check src\mahjong\tiles.mjs
```

当前项目没有 `package.json`，所以没有 npm typecheck / lint / build 脚本。
