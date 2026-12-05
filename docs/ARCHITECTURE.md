# 当前架构

更新：2026-12-05。Vite 构建的原生 JavaScript 静态网站，没有服务端业务进程。旧函数位置见 [迁移映射](MIGRATION_MAP.md)，统一数据约定见 [DATA_SCHEMA](DATA_SCHEMA.md)。

```text
手动录入 / Cannon 物理投掷 + 日期
                 ↓
core 排盘 → Canonical 卦盘 → cast-store
                 ↓                 ↓
     确定性规则标注（18+25类）   左盘右断与长图/链接分享
                 ↓
       统一会话 + 问题 + 可选公开背景
                 ↓
       流式 API / 导出自然语言提示词并贴回
                 ↓
       静默事实核对（checkReadingFacts）
                 ↓
       正文 + 爻位联动 → 本地卦簿、备份与复盘登记
```

## 模块职责

| 目录 | 职责 |
| --- | --- |
| `src/app/` | 初始化、事件、共享状态、卦盘快照及重置流程 |
| `src/core/` | 历法、纳甲排盘、Canonical 归一化、物理投掷 |
| `src/rules/` | 从统一事实计算局部关系，独立输出规则结果，不决定吉凶 |
| `src/ai/` | 统一流式解读（`unified.js`）、多服务商适配、费用及可选背景查询 |
| `src/ai/output/` | 历史结构化协议、上下文与依据呈现（保留用于旧历史兼容与离线研究） |
| `src/pwa/` | Service Worker 离线缓存、更新提示与连通性状态 |
| `src/storage/` | 设置、历史、迁移、卦簿备份、主观反馈及判断登记 |
| `src/ui/` | 页面组件、投掷窗口、左盘右断、长图分享、历史及表单交互 |
| `src/styles/` | 布局、五套主题色和响应式样式 |
| `public/vendor/cannon.js` | 独立加载的 Cannon 0.6.2 物理引擎及许可 |

程序卦盘是事实来源；规则结果不写回或另造一套卦盘。模型解释不会修改原始爻位、六亲和日期记录。可选公开背景与个人问题、卦盘事实分别传入，背景不是预测证据。

## 当前统一解读路径

`src/ui/reading.js` 接收 API／导出／贴回／追问操作，底层统一由 `src/ai/unified.js` 组织排盘事实、局部规则与实战要求；兼容 DeepSeek 官方接口与 OpenAI 兼容接口流式输出，支持外部 AI 自然语言回复直接贴回，并在后台运行 `checkReadingFacts` 静默核对盘面硬事实、标注「第X爻」联动左盘。`src/ai/output/` 保留用于读取和兼容早期的结构化历史记录与离线研究，协议细节见 [STRUCTURED_OUTPUT](STRUCTURED_OUTPUT.md)。

## 运行与发布边界

- API Key 和历史只在用户浏览器本机存储；服务商请求由浏览器发出，本站不代持统一 Key。
- 刷新、重新进入或长时间返回清空当前工作区；不自动恢复旧的活动解读。保存的历史可单独查看。
- `experiments/`、`knowledge/`、测试及验收记录不随生产包发布。
- Vite 使用相对资源路径与 ES2020 目标；`release:check` 检查实际打包模块及发布文件清单。
- 原始单文件基线在 `tests/regression/baseline/index.html`，对应导入提交 `1964881`；它用于兼容对比，不代表当前产品界面或默认策略。
