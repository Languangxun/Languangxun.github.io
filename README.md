# 獨白 · 文档终端

个人主页与公开文档站，已重写为纯静态的终端风格单页应用：纯黑背景、琥珀标签、等宽数据、命令栏、行情带、四键底部导航与高密度文档列表。所有界面图标均为本站原创绘制的 24×24 方形端点线性图标（`assets/img/icons.svg`）。

- 站点地址：<https://languangxun.github.io>
- 头像：直接引用 GitHub 头像 `https://avatars.githubusercontent.com/u/131530195?v=4`
- 资料来源：`Languangxun` 的 GitHub **公开仓库**，共 **11 个仓库 / 82 篇文档**
- 明确排除：`oneos`、`stock-pi-mobile`、`CQshare`（不保留入口、镜像或索引）
- 站点为纯静态输出（含 `.nojekyll`），无需 Jekyll 或服务端运行环境

## 四个主视图

| 键 | 路由 | 内容 |
|---|---|---|
| `1` TOP | `/#/top` | 档案条、收录概览三格、分类键帽、核心文档榜、项目索引、语料分布、收录范围 |
| `2` DOC | `/#/docs` | 11 个项目、82 篇文档；分类键帽 + 项目筛选 + 排序 + 桌面端筛选摘要 |
| `3` ASK | `/#/ask` | 本地全文检索（不请求任何外部搜索服务）：快速检索、项目 × 分类语料热力图、命中摘要与高亮 |
| `4` ME | `/#/me` | 个人档案字段、快捷入口、键位图例 |

其他交互：

- 顶部命令栏可直接输入 `TOP`、`DOC`、`ASK <关键词>`、`ME` 或任意关键词回车检索
- 键盘：`1`–`4` 切页，`/` 聚焦检索，`Esc` 清除/返回，`Enter` 执行
- 文档阅读页：`/docs/<slug>/`，包含静态目录、阅读进度条、代码复制、图片灯箱入口、上下篇导航
- `/docs/` 会跳转到 `/#/docs`；404 页面为 `404.html`
- 顶部行情带在 TOP / DOC / ASK / ME、全部文档页与 404 页面显示

## 顶部全球市场行情带

标题栏下方是固定 28px 高、匀速左滚的全球行情带，包含 **21 个品种 / 5 个市场**：

| 市场 | 品种 |
|---|---|
| A 股 | 上证指数、深证成指、创业板指、沪深300、科创50 |
| 港股 | 恒生指数、恒生科技、国企指数 |
| 美股 | 道琼斯、纳斯达克、标普500 |
| 中国期货 | 沪深300主连、中证500主连、螺纹钢主连、沪金主连、原油主连、沪铜主连 |
| 加密 | BTC/USDT、ETH/USDT、SOL/USDT、BNB/USDT |

- **展示方式**：`市场标签 · 名称 · 最新价 · 涨跌幅 ▲/▼`；绿涨红跌，价格与涨跌幅使用等宽数字；悬停暂停滚动，`prefers-reduced-motion` 下停止动画并可横向滑动
- **数据来源（浏览器端公开行情转发）**：
  - A 股 / 港股 / 美股指数：腾讯行情 `qt.gtimg.cn`（CORS）
  - 中国期货主连：新浪期货 `stock2.finance.sina.com.cn` 分时 JSONP（以首行昨收价计算涨跌幅，休市时保持最近交易时段数据）
  - 加密货币：Gate.io 现货 API（主源，CORS），失败时并行回退 Binance / OKX / CoinGecko
- **刷新与兜底**：`assets/js/market.js` 每 45 秒刷新一次（页面不可见时暂停）；先用 `assets/data/market.json` 快照立即渲染，实时源不可用时继续展示最近快照，并用行情带开头的 `GLOBAL LIVE / SNAPSHOT / OFFLINE` 状态灯区分
- **更新快照**：`python scripts/fetch_market.py` 重新抓取公开行情并写入 `assets/data/market.json`
- 行情仅作展示参考，公开接口可能延迟或休市，不构成投资建议

## 收录范围

| 项目 | 类型 | 文档数 | 说明 |
|---|---|---:|---|
| `sm701` | 量化模型 | 8 | LightGBM + TCN 多周期上涨概率预测及审计/研究报告 |
| `sm702` | 量化模型 | 2 | 个股顶部识别与止损模型 |
| `sm703` | 量化模型 | 5 | DeepSeek-R1-Distill-Qwen-1.5B 五市场 5 日信号模型（已归档） |
| `sm704` | 量化模型 | 4 | K 线图像分析 VLM（暂停归档） |
| `sm705` | 量化模型 | 7 | 加密货币多周期研究：日线 / 1h·5m / 1s |
| `stock-analyzer` | 策略工具 | 33 | 多市场统计研究工具 + 11 篇研究报告 + 18 篇知识库 |
| `market-sniper` | 策略工具 | 2 | 港 / 美 / 加密超短线研究与实时交易 |
| `CQquant-community` | 策略工具 | 3 | 开源量化框架 |
| `stock-strategy-studio` | 策略工具 | 7 | 股票策略工坊（A 股策略研究与回测） |
| `stock-quant` | 策略工具 | 10 | 公开 Fork 的股票量化分析软件文档 |
| `train-data-maker` | 策略工具 | 1 | 训练数据制作器 |

合计：量化模型 9 篇、策略工具 26 篇、研究报告 28 篇、知识库 19 篇（82 篇，约 1755 KB 原始 Markdown，38.8 万字词）。

## 文档内图标重绘

源文档里的彩色 Emoji 与勾选符号在构建阶段统一替换为本站自绘的终端线性图标，不再出现彩色 Emoji：

| 原符号 | 替换为 | 颜色 |
|---|---|---|
| `✅` `✓` `✔` `☑` 及任务列表 `[x]` | `#i-check` | 绿色 |
| `❌` `✖` `✗` | `#i-cross` | 红色 |
| `⚠️` `⚠` | `#i-warn` | 黄色 |
| `★` `⭐` | `#i-star` | 琥珀色 |
| `✎` `✏️` `📝` | `#i-edit` | 琥珀色 |
| `⚙️` `⚙` | `#i-gear` | 琥珀色 |
| `⚡` | `#i-bolt` | 琥珀色 |
| `🛑` `⛔` | `#i-stop` | 琥珀色 |
| 任务列表 `[ ]` | `#i-square` | 琥珀色 |

代码块和行内代码中的符号会改为 `[OK]` / `[WARN]` / `[NO]` 等 ASCII 标记，保持代码可复制。界面上的全部图标（项目、搜索、目录、复制、键位等）同样来自 `assets/img/icons.svg`，不依赖任何图标字体或第三方图标库。

## 目录结构

```text
.
├── index.html                  # 终端单页应用外壳（TOP / DOC / ASK / ME）
├── 404.html                    # SIGNAL LOST 页面
├── docs/
│   ├── index.html              # 跳转到 /#/docs
│   └── <slug>/index.html       # 82 篇静态文档页（由脚本生成）
├── assets/
│   ├── css/style.css           # 终端设计系统与响应式样式
│   ├── js/app.js               # 单页路由、渲染、检索
│   ├── js/market.js            # 全球行情带：快照渲染、实时抓取、回退与刷新
│   ├── js/doc.js               # 阅读进度、目录高亮、代码复制、图片包装
│   ├── img/icons.svg           # 原创线性图标 sprite
│   ├── img/docs/<repo>/...     # 从公开仓库镜像的文档配图（仅被引用图片）
│   └── data/
│       ├── site.json           # 站点元数据、项目、文档清单
│       ├── market.json         # 全球行情快照（兜底数据）
│       └── search-index.json   # 本地全文检索索引
├── scripts/
│   ├── catalog.py              # 文档选目、项目元数据、排除规则
│   ├── fetch_market.py         # 抓取并生成行情快照 market.json
│   └── build_site.py           # 同步/渲染/生成静态站
├── requirements.txt
└── sitemap.xml / robots.txt
```

## 重新构建 / 同步 GitHub 文档

依赖 Python 3.10+：

```sh
python -m pip install -r requirements.txt
```

方式一：自动下载公开仓库归档并构建（需要能访问 GitHub codeload）：

```sh
python scripts/build_site.py --fetch
python scripts/build_site.py --fetch --refresh   # 强制重新下载
```

方式二：从已解压的仓库目录构建（目录下应包含 `sm701/`、`stock-analyzer/` 等子目录，每个子目录保持仓库内的相对路径，如 `stock-analyzer/README.md`）：

```sh
python scripts/build_site.py --sources /path/to/extracted/repos
```

构建脚本会：

1. 按 `scripts/catalog.py` 选目读取 Markdown，去掉源文档自带 H1 与手写目录，保留单一标题和本站自动目录
2. 脱敏家目录、内网 IP、Tailscale 域名、个人邮箱/手机号与常见密钥模式
3. 重写相对图片路径并复制被引用图片到 `assets/img/docs/`；把相对文件链接改写为 GitHub 源文件链接、仓库内互链改写为站内文档链接
4. 将文档内 Emoji/勾选符号替换为 `assets/img/icons.svg` 中的自绘线性图标
5. 渲染全部 `/docs/<slug>/index.html`，生成 `site.json`、`search-index.json`、`sitemap.xml`、`404.html`

同步更新文档：修改 `scripts/catalog.py` 中的 `DOCS` / `KNOWLEDGE_NOTES`（或刷新 `--fetch` 后的源文件），重新运行构建并提交生成结果即可。同步更新行情兜底快照：`python scripts/fetch_market.py`。

> 本项目是文档聚合站，仅收录公开仓库中已公开的内容；请勿提交 API Key、密码、内网地址等敏感信息。文档仅供研究参考，不构成投资建议。
