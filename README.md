# TingJing 麻将策略教练 v0.8

当前阶段在 v0.7 牌桌状态与防守风险基础上，加入副露 / 明牌建模，让吃、碰、杠影响胡牌结构、番型、门清、可见牌、对手倾向、防守风险和四路线策略推荐。

## 主链路

输入暗手 → 录入自己吃 / 碰 / 杠 → 录入对手吃 / 碰 / 杠 → 校验副露合法性 → 计算实际手牌结构 → 判断门清 / 开门 → 修正番型与规则合法性 → 修正可见牌剩余数量 → 修正对手倾向和危险度 → 给出鸡糊快攻 / 平衡胡牌 / 做大牌 / 防守优先四路线建议。

## 已实现

- 无花麻将 34 种牌数据结构，`flowers=false`。
- 13/14 张暗手校验、每种牌最多 4 张、排序与统计。
- 标准胡、七对、十三幺、基础番型完成态识别。
- 鸡糊合法性、最低番数判断、听牌合法性分析。
- 候选弃牌合法听口统计与规则状态。
- 牌桌状态录入：
  - 我的弃牌
  - 上家弃牌
  - 对家弃牌
  - 下家弃牌
- 副露 / 明牌建模：
  - 吃 `chow`
  - 碰 `pong`
  - 杠 `kong`
  - 明杠 `melded`
  - 暗杠 `concealed`
  - 加杠 `added`
- 吃 / 碰 / 杠合法性校验：
  - 吃必须为同花色连续数牌
  - 字牌不能吃
  - 碰必须三张相同
  - 杠必须四张相同
  - owner / fromPlayer / kongType 基础校验
- 自己副露录入与对手副露录入。
- 门清 / 开门判断：
  - 吃、碰、明杠、加杠破坏门清
  - 只有暗杠时仍视为门清
- 带副露的标准胡牌判断：
  - 1 组副露 + 11 张暗手
  - 2 组副露 + 8 张暗手
  - 3 组副露 + 5 张暗手
  - 4 组副露 + 2 张暗手
- 副露参与番型识别：
  - 碰碰胡
  - 混一色
  - 清一色
  - 门清加番
  - 自摸加番
- 副露参与全局可见牌统计。
- 副露影响进张与听牌剩余数量。
- 副露影响对手倾向分析：
  - 花色倾向
  - 碰碰胡倾向
  - 字牌番型倾向
  - 三副露压迫
- 副露影响防守风险评分。
- 四路线策略联动副露状态。

## 支持边界

- 胡牌合法性和听牌合法性已经支持 0 到 4 组副露的暗手张数匹配。
- 向听数本身仍以暗手结构为核心近似计算，副露主要通过合法性、番型、听口、可见牌、风险和路线评分参与策略。
- 本阶段不实现完整抢杠、杠上花概率或地区完整计分。

## 本阶段未包含

- 尚未实现摄像头识别。
- 尚未实现 OCR。
- 尚未实现蒙特卡洛模拟。
- 尚未实现完整地区计分。
- 尚未实现完整包牌规则。
- 尚未实现抢杠完整规则。
- 尚未实现杠上花完整规则。
- 尚未实现真实线上牌局接入。
- 尚未实现真钱输赢结算。

## 验证

```powershell
node tests\mahjongEngine.test.mjs
node tests\strategy.test.mjs
node tests\rules.test.mjs
node tests\tableDefense.test.mjs
node tests\melds.test.mjs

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
```

当前项目没有 `package.json`，所以没有 npm typecheck / lint / build 脚本可运行。
