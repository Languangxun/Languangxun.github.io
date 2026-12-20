---
layout: default
title: 首页
---
<div class="hero">
  <div class="wrap">
    <div class="hero-art">
      <!-- Spark accent -->
      <div style="width: 60px; height: 60px; margin: 0 auto 2rem; background: #D97757; border-radius: 50%; position: relative; overflow: hidden;">
        <div style="position: absolute; top: 20%; left: 20%; width: 20px; height: 20px; background: #FAF9F5; border-radius: 50%; transform: rotate(45deg);"></div>
        <div style="position: absolute; top: 10%; left: 40%; width: 12px; height: 12px; background: #FAF9F5; border-radius: 50%;"></div>
        <div style="position: absolute; top: 40%; left: 70%; width: 14px; height: 14px; background: #FAF9F5; border-radius: 50%; transform: rotate(-45deg);"></div>
        <div style="position: absolute; bottom: 10%; right: 20%; width: 10px; height: 10px; background: #FAF9F5; border-radius: 50%;"></div>
        <div style="position: absolute; bottom: 20%; right: 40%; width: 11px; height: 11px; background: #FAF9F5; border-radius: 50%;"></div>
        <div style="position: absolute; bottom: 30%; right: 60%; width: 13px; height: 13px; background: #FAF9F5; border-radius: 50%; transform: rotate(45deg);"></div>
      </div>
      <h1 style="font-family: 'Noto Serif SC', serif; font-size: 34px; line-height: 44px; color: #141413; margin: 2rem 0;">量化研究</h1>
      <p style="font-family: 'PingFang SC', sans-serif; font-size: 15px; line-height: 22px; color: #5E5D59; max-width: 600px; margin: 0 auto;">
        收录除 OneOS 之外的开源项目文档，个人定位为量化研究员，专注于 A 股量化策略研究与系统实验。
      </p>
    </div>
    <div class="hero-contacts" style="margin-top: 2rem; flex-direction: column; align-items: center; gap: 1rem;">
      <a href="https://github.com/Languangxun" style="color: #5E5D59; font-size: 14px; text-decoration: none;">GitHub</a>
      <a href="https://t.me/Monologue_101" style="color: #5E5D59; font-size: 14px; text-decoration: none;">Telegram</a>
      <a href="https://blog.csdn.net" style="color: #5E5D59; font-size: 14px; text-decoration: none;">CSDN</a>
    </div>
  </div>
</div>

<section class="section" id="projects">
  <div class="section-head reveal">
    <h2>项目</h2>
    <span class="section-note">SELECTED WORKS</span>
  </div>

  <div class="project-grid">
    <article class="project-card reveal">
      <header class="card-top"><h3>ai-quant</h3><span class="tag">量化</span></header>
      <p>OrangePi 上的 AI 量化研究与模拟交易系统：CLI 选股 + LLM 组合决策 + A 股账本 + 全缓存回测。</p>
      <div class="card-links"><a href="https://github.com/Languangxun/ai-quant">源码</a><a href="/docs/ai-quant/">文档</a><a href="https://orangepizero2w-1.tail6a6cc8.ts.net/quant/">在线演示</a></div>
    </article>

    <article class="project-card reveal">
      <header class="card-top"><h3>stock-analyzer</h3><span class="tag">v6.1.5</span></header>
      <p>基于历史形态相似度匹配 + 多维融合 + 三档组合策略的 A 股短线统计研究工具。</p>
      <div class="card-links"><a href="https://github.com/Languangxun/stock-analyzer">源码</a><a href="/docs/stock-analyzer/">文档</a><a href="/docs/stock-analyzer-architecture/">架构</a><a href="/docs/stock-analyzer-backtest/">回测</a></div>
    </article>

    <article class="project-card reveal">
      <header class="card-top"><h3>stock-pi-mobile</h3><span class="tag">嵌入式</span></header>
      <p>2.4 寸触摸屏随身盯盘终端：自选 / 荐股 / AI 问答 / WiFi 设置，复用 stock-analyzer 后端。</p>
      <div class="card-links"><a href="/docs/stock-pi-mobile/">文档</a></div>
    </article>

    <article class="project-card reveal">
      <header class="card-top"><h3>market-sniper</h3><span class="tag">超短线</span></header>
      <p>港 / 美 / 加密超短线研究与实时交易框架：多市场 K 线、实时引擎、仓位语义信号、港股 LightGBM 买卖点。</p>
      <div class="card-links"><a href="https://github.com/Languangxun/market-sniper">源码</a><a href="/docs/market-sniper/">文档</a></div>
    </article>

    <article class="project-card reveal">
      <header class="card-top"><h3>sm701</h3><span class="tag">机器学习</span></header>
      <p>A 股 T+1 日频上涨概率预测：LightGBM 横截面选股 + TCN 时序形态 + 多周期 + 基本面/资金/事件因子。</p>
      <div class="card-links"><a href="https://github.com/Languangxun/sm701">源码</a><a href="/docs/sm701/">文档</a></div>
    </article>

    <article class="project-card reveal">
      <header class="card-top"><h3>sm702</h3><span class="tag">风控</span></header>
      <p>个股顶部识别与止损模型：LightGBM 学习个股自身顶部特征，输出今日是否需要止损，walk-forward 回测。</p>
      <div class="card-links"><a href="https://github.com/Languangxun/sm702">源码</a><a href="/docs/sm702/">文档</a></div>
    </article>

    <article class="project-card reveal">
      <header class="card-top"><h3>stock-strategy-studio</h3><span class="tag">回测</span></header>
      <p>面向 A 股的本地策略研究与回测工具：自定义策略编辑器、AKShare 行情、Rust 加速、全市场逐股回测。</p>
      <div class="card-links"><a href="https://github.com/Languangxun/stock-strategy-studio">源码</a><a href="/docs/stock-strategy-studio/">文档</a></div>
    </article>

  </div>
</section>