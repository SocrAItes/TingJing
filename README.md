# TingJing 麻将牌桌防守 v0.7

当前阶段在 v0.6 规则合法性基础上，加入牌桌状态、全局可见牌统计和确定性防守风险模型。

## 主链路

输入手牌 → 输入自己 / 三家弃牌 → 统计可见牌 → 修正有效进张剩余数量 → 计算候选弃牌危险度 → 给出鸡糊快攻 / 平衡胡牌 / 做大牌 / 防守优先四路线建议。

## 已实现

- 无花麻将 34 种牌数据结构，`flowers=false`。
- 13/14 张手牌校验、每种牌最多 4 张、排序与统计。
- 标准胡牌、七对、十三幺、基础番型完成态识别。
- 鸡糊合法性、最低番数判断、听牌合法性分析。
- 候选弃牌合法听口统计与规则状态。
- 牌桌状态录入：
  - 我的弃牌
  - 上家弃牌
  - 对家弃牌
  - 下家弃牌
- 对手明牌结构预留，核心函数支持 `chow` / `pong` / `kong`。
- 全局可见牌统计：
  - 当前手牌
  - 自己弃牌
  - 三家弃牌
  - 对手明牌
- 基于可见牌修正实际进张剩余数量。
- 桌面状态合法性校验：
  - 可见牌不能超过 4 张
  - 顺子必须同花色连续数字
  - 字牌不能组成顺子
  - 碰必须三张相同
  - 杠必须四张相同
- 安全牌 / 危险牌判断：
  - 生张
  - 熟张
  - 现物
  - 中张危险度
  - 字牌危险度
- 对手基础倾向：
  - 花色混一色 / 清一色倾向
  - 碰碰胡倾向
  - 字牌番型倾向
- 防守优先路线。
- 候选弃牌风险评分、风险等级、风险标签和防守解释。

## 本阶段未包含

- 尚未实现摄像头识别。
- 尚未实现 OCR。
- 尚未实现蒙特卡洛模拟。
- 尚未实现完整地区计分。
- 尚未实现完整吃碰杠计分。
- 尚未实现真实线上牌局接入。
- 尚未实现深度学习对手模型。

## 验证

```powershell
node tests\mahjongEngine.test.mjs
node tests\strategy.test.mjs
node tests\rules.test.mjs
node tests\tableDefense.test.mjs

node --check src\app.mjs
node --check src\mahjong\engine.mjs
node --check src\mahjong\strategy.mjs
node --check src\mahjong\rules.mjs
node --check src\mahjong\patterns.mjs
node --check src\mahjong\scoring.mjs
node --check src\mahjong\tiles.mjs
node --check src\mahjong\table.mjs
node --check src\mahjong\defense.mjs
```

当前项目没有 `package.json`，所以没有 npm typecheck / lint / build 脚本。
