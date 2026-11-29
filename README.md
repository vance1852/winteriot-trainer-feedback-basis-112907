# 室内滑雪训练垫的左右脚反馈与课程接续

零基础滑雪课用低速训练垫和穿戴压力片记录重心。本项目是 Node.js（仅标准库）的本地联调工程：
接入合成脚片、姿态参照和教学方案，按动作窗给练习者适时反馈，并把每节进度落盘，支持从下一节继续。

## 资料与原件核对

`fixtures/program.txt` 保存源声明或示例规程。`fixtures/records.json` 保存与之对应的合成工位或业务记录。
`manifest.json` 保存规程和记录原件的 SHA-256，`readInput` 读取前先核对字节，任何未同步改动都会报错。
`fixtures/wire.json` 含两次 TCP 连接的分片，十六进制拼接后为 UTF-8 的换行分隔 JSON，测试只用回环地址重传字节。

## 交换约定

- `marker` 是动作短码，`trial` 与 `stance` 定位实际练习窗；换边后旧脚片回传可能仍带前一套短码，
  归约器要求短码与 trial 声明一致，否则拒收并留痕。
- `samples` 记录脚片身份（佩戴者脚别 L/R）及覆盖窗；tick 一律半开 `[start, end)`。
- `shown` 是教学台显示证据，可带 `received` 表示迟到回传。
- `reset` 是姿态基准实变；每个站姿有独立零点，原始压力先扣所属站姿零点再比较。
- 分片边界没有消息含义，真正的分隔符是换行；`lib/wire.mjs` 的帧切分器跨分片保留半行。

## 两套“左右”不可混用

- 教学台上的“左/右”来自面向雪道的训练方向（雪坡方向 `slope-*`）。
- 脚片上的“左/右”是佩戴者脚别（`L`/`R`）。
- 同一脚别在不同站姿下可能对应相反雪坡方向（`s1` 与 `s2` 参照翻转）。
  `lib/axes.mjs` 负责脚别→雪坡方向翻译、山侧/谷侧脚别定位、站姿零点折算与姿态可比性判定。

## 领域规则落点

| 规则 | 实现 |
| --- | --- |
| 每个动作有允许时长、姿态参照和反馈条件 | `trials.span / axes / band`，`lib/trials.mjs` 管动作窗状态 |
| 两脚压力差须在相容站姿与同一实际动作窗内、且重叠达 `pairMinTicks` 才可比 | `lib/samples.mjs` 的 `paiable / bestPairFor` |
| 一脚丢样时单脚可确认动作开始、保留进度，但禁止双脚力度纠正 | `startBasis: 'single-foot'`，`decideForceCue` 返回 `blocked-single-foot` |
| 一个动作周期最多一条当前提示，连续提示给教练留人工观察时段 | `limitPerTrial`、`manualQuiet`（半开） |
| 反向练习沿用已确认动作须训练意图与姿态可比 | `postureComparable` + `isReversed`，翻转反义不计熟练次数 |
| 按“山侧加压”累计熟练次数，翻转同侧脚反义不能提前解锁 | `lib/course.mjs` 的 `tallyCourse` |
| 反馈终端显示后掉线，补发的重置与原始压力片完善记录但不重弹旧提示 | 迟到样本标 `late/record-only`，已显示提示进 `shown` 桶 |
| 恢复后区分已显示、人工接手、可尝试新提示 | `classifyRecovery` 三向分流 |
| 教练可为下一节换设备及课程动作，并从反馈追查脚别/参照/阶段/缺样 | `planNextSession`、`lib/store.mjs` 原子落盘 |

压力数值是抽象合成值（无真实教学用途）：样本 `value` 取端点均值，扣站姿零点后，
山侧样本减谷侧样本得到带符号压力差；`band` 是反馈条件（越界提示纠正），不是熟练计数门槛。

## 目录结构

```
input.mjs              资料读取入口（SHA-256 核对，接受同结构资料目录参数）
index.mjs              本地联调入口：回环重放 → 帧化 → 幂等归约 → 分流 → 计数 → 落盘
lib/
  axes.mjs             脚别/雪坡方向翻译、山侧脚定位、零点折算、姿态可比性
  samples.mjs          覆盖窗、同窗判定、配对门槛、压力差与 band
  trials.mjs           动作窗状态、提示台账状态、人工观察时段
  course.mjs           反向识别、山侧加压计数、解锁与下一节接续
  feedback.mjs         提示决策优先级、恢复三向分流
  session.mjs          事件指纹、幂等归约器、只读快照
  store.mjs            会话状态原子持久化
  wire.mjs             TCP 帧切分器与回环重放
test/                  node:test 测试（含场景时序与端到端）
```

## 运行

需要 Node.js 24.22.2（见 `.node-version`），无第三方依赖。

```bash
node --test            # 全部测试
node index.mjs         # 联调摘要，状态写入 data/session-state.json
node input.mjs         # 仅查看输入摘要
node index.mjs <资料目录> <状态目录>   # 参数化资料与落盘位置
```

`index.mjs` 会先用回环服务器重放 `wire.json` 的两次连接（模拟掉线重连），
再合并 `records.json`；重复事件靠指纹只计一次，合并结果与仅文件归约互验幂等。
