# TingJing 麻将策略教练 v0.9

当前阶段在 v0.8 副露 / 明牌建模基础上，补齐副露后的标准向听与牌效计算。吃、碰、杠现在会作为固定面子参与向听、进张、听口、候选弃牌和四路线策略评分。

## 主链路

输入暗手 → 录入自己副露 → 按副露数量校验暗手张数 → 精确计算副露后的标准牌型向听 → 精确计算副露后的有效进张 → 精确分析副露后的听牌合法性 → 只从暗手枚举候选弃牌 → 四路线策略使用副露牌效结果。

## 已实现

- 无花麻将 34 种牌数据结构，`flowers=false`。
- 标准胡、七对、十三幺、基础番型完成态识别。
- 鸡糊合法性、最低番数判断、听牌合法性分析。
- 牌桌状态录入、全局可见牌统计、防守风险评分。
- 副露 / 明牌建模：
  - 吃 `chow`
  - 碰 `pong`
  - 杠 `kong`
  - 明杠 `melded`
  - 暗杠 `concealed`
  - 加杠 `added`
- 门清 / 开门判断：
  - 吃、碰、明杠、加杠破坏门清
  - 只有暗杠时仍视为门清
- 副露后的标准向听精确计算。
- 0-4 组副露暗手张数校验：
  - 0 副露：完整 14 张，听牌 13 张
  - 1 副露：完整 11 张，听牌 10 张
  - 2 副露：完整 8 张，听牌 7 张
  - 3 副露：完整 5 张，听牌 4 张
  - 4 副露：完整 2 张，听牌 1 张
- 副露后的有效进张精确计算。
- 副露后的听牌分析。
- 4 副露单吊听口分析。
- 候选弃牌只从暗手枚举，不会从固定副露里出牌。
- 副露牌效接入四路线策略。
- 副露牌效接入合法听口与风险评分。
- UI 显示副露数量、当前暗手张数、阶段、标准向听和“副露牌效精确”状态。

## 支持边界

- 七对 / 十三幺不支持已声明副露。
- 暗杠不破坏门清，但作为已声明副露，不参与七对 / 十三幺。
- 暗手中未声明的四张相同牌，仍可按配置参与七对。
- 本阶段不实现蒙特卡洛、牌墙随机抽样、胜率估算或放铳率概率模型。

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
node tests\shantenMelds.test.mjs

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
```

当前项目没有 `package.json`，所以没有 npm typecheck / lint / build 脚本可运行。
