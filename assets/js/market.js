/* 独白文档终端 · 全球市场行情带 (market tape)
   Relays public quotes from Tencent (A/HK/US indices), Sina (China futures
   main continuous) and Gate.io (crypto, with Binance/OKX/CoinGecko fallbacks).
   A local snapshot at /assets/data/market.json renders instantly and remains
   as a fallback when live endpoints are unreachable. All data is indicative
   and may be delayed. */
(function () {
  'use strict';

  if (window.DocTerminalMarket) return;

  var MARKET_URL = '/assets/data/market.json';
  var REFRESH_MS = 45000;
  var TAPE_SPEED = 52; // horizontal px per second
  var REQUEST_TIMEOUT = 5000;

  // Order matters: first five items give one headline quote per market.
  var INSTRUMENTS = [
    { id: 'sh000001', code: 'sh000001', region: 'A股', name: '上证指数', kind: 'index', decimals: 2 },
    { id: 'hkHSI', code: 'hkHSI', region: '港股', name: '恒生指数', kind: 'index', decimals: 2 },
    { id: 'usDJI', code: 'usDJI', region: '美股', name: '道琼斯', kind: 'index', decimals: 2 },
    { id: 'nf_IF0', code: 'IF0', region: '期货', name: '沪深300主连', kind: 'future', decimals: 2 },
    { id: 'BTCUSDT', code: 'BTC_USDT', region: '加密', name: 'BTC/USDT', kind: 'crypto', decimals: 2 },
    { id: 'sz399001', code: 'sz399001', region: 'A股', name: '深证成指', kind: 'index', decimals: 2 },
    { id: 'sz399006', code: 'sz399006', region: 'A股', name: '创业板指', kind: 'index', decimals: 2 },
    { id: 'sh000300', code: 'sh000300', region: 'A股', name: '沪深300', kind: 'index', decimals: 2 },
    { id: 'sh000688', code: 'sh000688', region: 'A股', name: '科创50', kind: 'index', decimals: 2 },
    { id: 'hkHSTECH', code: 'hkHSTECH', region: '港股', name: '恒生科技', kind: 'index', decimals: 2 },
    { id: 'hkHSCEI', code: 'hkHSCEI', region: '港股', name: '国企指数', kind: 'index', decimals: 2 },
    { id: 'usIXIC', code: 'usIXIC', region: '美股', name: '纳斯达克', kind: 'index', decimals: 2 },
    { id: 'usINX', code: 'usINX', region: '美股', name: '标普500', kind: 'index', decimals: 2 },
    { id: 'nf_IC0', code: 'IC0', region: '期货', name: '中证500主连', kind: 'future', decimals: 2 },
    { id: 'nf_RB0', code: 'RB0', region: '期货', name: '螺纹钢主连', kind: 'future', decimals: 2 },
    { id: 'nf_AU0', code: 'AU0', region: '期货', name: '沪金主连', kind: 'future', decimals: 2 },
    { id: 'nf_SC0', code: 'SC0', region: '期货', name: '原油主连', kind: 'future', decimals: 2 },
    { id: 'nf_CU0', code: 'CU0', region: '期货', name: '沪铜主连', kind: 'future', decimals: 2 },
    { id: 'ETHUSDT', code: 'ETH_USDT', region: '加密', name: 'ETH/USDT', kind: 'crypto', decimals: 2 },
    { id: 'SOLUSDT', code: 'SOL_USDT', region: '加密', name: 'SOL/USDT', kind: 'crypto', decimals: 2 },
    { id: 'BNBUSDT', code: 'BNB_USDT', region: '加密', name: 'BNB/USDT', kind: 'crypto', decimals: 2 }
  ];

  var INSTRUMENT_BY_ID = {};
  INSTRUMENTS.forEach(function (inst) { INSTRUMENT_BY_ID[inst.id] = inst; });

  var state = {
    track: null,
    windowEl: null,
    quotes: {},
    snapshotUpdated: null,
    lastLiveAt: null,
    status: 'loading',
    busy: false,
    built: false,
    timer: 0,
    tuneTimer: 0
  };

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function localDate(date) {
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }
  function localClock(date) {
    return pad2(date.getHours()) + ':' + pad2(date.getMinutes()) + ':' + pad2(date.getSeconds());
  }
  function localDateTime(date) {
    return localDate(date) + ' ' + localClock(date);
  }

  function formatPrice(value, decimals) {
    var n = Number(value);
    if (!isFinite(n)) return '—';
    return n.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    });
  }

  function formatPct(value) {
    var n = Number(value);
    if (!isFinite(n)) return '—';
    if (Math.abs(n) < 0.0005) return '0.00%';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }

  function directionOf(pct) {
    var n = Number(pct);
    if (!isFinite(n)) return 'flat';
    var rounded = Math.round(n * 100) / 100;
    if (rounded > 0) return 'up';
    if (rounded < 0) return 'down';
    return 'flat';
  }

  function normalizeIndexAsof(value) {
    var s = String(value || '').trim();
    if (/^\d{14}$/.test(s)) {
      return s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8) + ' ' +
        s.slice(8, 10) + ':' + s.slice(10, 12) + ':' + s.slice(12, 14);
    }
    if (/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) return s.replace(/\//g, '-');
    return s;
  }

  function decodeGbk(buffer) {
    try {
      return new TextDecoder('gbk').decode(buffer);
    } catch (err) {
      return new TextDecoder('utf-8').decode(buffer);
    }
  }

  function fetchWithTimeout(url, options, timeoutMs) {
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var opts = Object.assign({ cache: 'no-store' }, options || {});
    if (ctrl) opts.signal = ctrl.signal;
    return new Promise(function (resolve, reject) {
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        if (ctrl) ctrl.abort();
        reject(new Error('timeout'));
      }, timeoutMs);
      fetch(url, opts).then(function (res) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(res);
      }, function (err) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* Live sources                                                        */
  /* ------------------------------------------------------------------ */

  // A-shares / HK / US indices: Tencent quote API (CORS enabled, GBK text).
  function fetchIndices() {
    var codes = INSTRUMENTS.filter(function (i) { return i.kind === 'index'; }).map(function (i) { return i.code; });
    var url = 'https://qt.gtimg.cn/q=' + codes.join(',');
    return fetchWithTimeout(url, { mode: 'cors', credentials: 'omit' }, REQUEST_TIMEOUT)
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.arrayBuffer();
      })
      .then(function (buffer) {
        var text = decodeGbk(buffer);
        var out = {};
        var re = /v_([A-Za-z0-9_]+)="([^"]*)";/g;
        var match;
        while ((match = re.exec(text))) {
          var code = match[1];
          if (!INSTRUMENT_BY_ID[code] || INSTRUMENT_BY_ID[code].kind !== 'index') continue;
          var parts = match[2].split('~');
          if (parts.length < 33) continue;
          var price = parseFloat(parts[3]);
          var prev = parseFloat(parts[4]);
          var pct = parseFloat(parts[32]);
          var chg = parseFloat(parts[31]);
          if (!isFinite(price) || price <= 0) continue;
          if (!isFinite(pct)) pct = (isFinite(prev) && prev > 0) ? ((price - prev) / prev * 100) : 0;
          if (!isFinite(chg)) chg = isFinite(prev) ? price - prev : 0;
          out[code] = {
            id: code,
            value: price,
            change: chg,
            changePct: pct,
            asof: normalizeIndexAsof(parts[30]),
            source: '腾讯行情'
          };
        }
        if (!Object.keys(out).length) throw new Error('empty index quotes');
        return out;
      });
  }

  // China futures main continuous: Sina JSONP minute line. The first row
  // carries the previous close and trading date.
  function loadFutureJsonp(symbol, varName, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      var done = false;
      var timer = 0;
      script.async = true;
      script.charset = 'utf-8';
      script.src = 'https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20' +
        varName + '=/InnerFuturesNewService.getMinLine?symbol=' + encodeURIComponent(symbol) +
        '&_=' + Date.now();

      function cleanup() {
        if (timer) clearTimeout(timer);
        if (script.parentNode) script.parentNode.removeChild(script);
        try { delete window[varName]; } catch (err) { /* non-configurable global */ }
        try { window[varName] = undefined; } catch (err) { /* noop */ }
      }

      timer = setTimeout(function () {
        if (done) return;
        done = true;
        cleanup();
        reject(new Error('jsonp timeout'));
      }, timeoutMs);

      script.onload = function () {
        if (done) return;
        done = true;
        var rows = window[varName];
        cleanup();
        if (Array.isArray(rows) && rows.length) resolve(rows);
        else reject(new Error('empty future data'));
      };
      script.onerror = function () {
        if (done) return;
        done = true;
        cleanup();
        reject(new Error('jsonp error'));
      };
      document.head.appendChild(script);
    });
  }

  function fetchFutures() {
    var futures = INSTRUMENTS.filter(function (i) { return i.kind === 'future'; });
    var jobs = futures.map(function (inst) {
      return loadFutureJsonp(inst.code, 'fut_' + inst.code, REQUEST_TIMEOUT + 800)
        .then(function (rows) {
          var first = rows[0];
          var last = rows[rows.length - 1];
          var prev = parseFloat(first[5]);
          var price = parseFloat(last[1]);
          if (!isFinite(price) || !isFinite(prev) || price <= 0 || prev <= 0) {
            throw new Error('bad future quote');
          }
          var asof = [first[6] || '', last[0] || ''].filter(Boolean).join(' ');
          return {
            id: inst.id,
            value: price,
            change: price - prev,
            changePct: (price - prev) / prev * 100,
            asof: asof,
            source: '新浪期货'
          };
        })
        .catch(function () { return null; });
    });
    return Promise.all(jobs).then(function (results) {
      var out = {};
      results.forEach(function (quote) { if (quote) out[quote.id] = quote; });
      if (!Object.keys(out).length) throw new Error('futures unavailable');
      return out;
    });
  }

  // Crypto: Gate.io first, then Binance / OKX / CoinGecko in parallel.
  function fetchCryptoGate() {
    var list = INSTRUMENTS.filter(function (i) { return i.kind === 'crypto'; });
    var jobs = list.map(function (inst) {
      var url = 'https://api.gateio.ws/api/v4/spot/tickers?currency_pair=' + encodeURIComponent(inst.code);
      return fetchWithTimeout(url, { mode: 'cors', credentials: 'omit' }, 3600)
        .then(function (res) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.json();
        })
        .then(function (data) {
          var row = Array.isArray(data) && data[0];
          if (!row) throw new Error('empty gate quote');
          var value = parseFloat(row.last);
          var pct = parseFloat(row.change_percentage);
          if (!isFinite(value) || !isFinite(pct)) throw new Error('bad gate quote');
          return {
            id: inst.id,
            value: value,
            changePct: pct,
            asof: localDateTime(new Date()),
            source: 'Gate.io'
          };
        });
    });
    return Promise.all(jobs).then(function (quotes) {
      var out = {};
      quotes.forEach(function (quote) { out[quote.id] = quote; });
      if (Object.keys(out).length !== list.length) throw new Error('incomplete gate quotes');
      return out;
    });
  }

  function fetchCryptoBinance() {
    var symbols = INSTRUMENTS.filter(function (i) { return i.kind === 'crypto'; }).map(function (i) { return i.id; });
    var url = 'https://api.binance.com/api/v3/ticker/24hr?symbols=' + encodeURIComponent(JSON.stringify(symbols));
    return fetchWithTimeout(url, { mode: 'cors', credentials: 'omit' }, 4200)
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (rows) {
        var out = {};
        (Array.isArray(rows) ? rows : []).forEach(function (row) {
          if (!INSTRUMENT_BY_ID[row.symbol] || INSTRUMENT_BY_ID[row.symbol].kind !== 'crypto') return;
          var value = parseFloat(row.lastPrice);
          var pct = parseFloat(row.priceChangePercent);
          if (!isFinite(value) || !isFinite(pct)) return;
          out[row.symbol] = {
            id: row.symbol,
            value: value,
            changePct: pct,
            asof: localDateTime(new Date()),
            source: 'Binance'
          };
        });
        if (Object.keys(out).length !== symbols.length) throw new Error('incomplete binance quotes');
        return out;
      });
  }

  function fetchCryptoOkx() {
    var list = INSTRUMENTS.filter(function (i) { return i.kind === 'crypto'; });
    var jobs = list.map(function (inst) {
      var instId = inst.id.replace('USDT', '-USDT');
      var url = 'https://www.okx.com/api/v5/market/ticker?instId=' + encodeURIComponent(instId);
      return fetchWithTimeout(url, { mode: 'cors', credentials: 'omit' }, 4200)
        .then(function (res) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.json();
        })
        .then(function (json) {
          var row = json && Array.isArray(json.data) && json.data[0];
          if (!row) throw new Error('empty okx quote');
          var value = parseFloat(row.last);
          var open = parseFloat(row.open24h);
          if (!isFinite(value) || !isFinite(open) || open <= 0) throw new Error('bad okx quote');
          return {
            id: inst.id,
            value: value,
            changePct: (value - open) / open * 100,
            asof: localDateTime(new Date()),
            source: 'OKX'
          };
        });
    });
    return Promise.all(jobs).then(function (quotes) {
      var out = {};
      quotes.forEach(function (quote) { out[quote.id] = quote; });
      return out;
    });
  }

  function fetchCryptoGecko() {
    var map = { BTCUSDT: ['bitcoin', 'BTC'], ETHUSDT: ['ethereum', 'ETH'], SOLUSDT: ['solana', 'SOL'], BNBUSDT: ['binancecoin', 'BNB'] };
    var ids = Object.keys(map).map(function (k) { return map[k][0]; }).join(',');
    var url = 'https://api.coingecko.com/api/v3/simple/price?ids=' + ids + '&vs_currencies=usd&include_24hr_change=true';
    return fetchWithTimeout(url, { mode: 'cors', credentials: 'omit' }, 4200)
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (json) {
        var out = {};
        Object.keys(map).forEach(function (id) {
          var row = json && json[map[id][0]];
          if (!row) return;
          var value = parseFloat(row.usd);
          var pct = parseFloat(row.usd_24h_change);
          if (!isFinite(value) || !isFinite(pct)) return;
          out[id] = {
            id: id,
            value: value,
            changePct: pct,
            asof: localDateTime(new Date()),
            source: 'CoinGecko'
          };
        });
        if (Object.keys(out).length !== 4) throw new Error('incomplete coingecko quotes');
        return out;
      });
  }

  function fetchCrypto() {
    return fetchCryptoGate().catch(function () {
      return new Promise(function (resolve, reject) {
        var settled = 0;
        var done = false;
        function finish(map) {
          if (done) return;
          done = true;
          resolve(map);
        }
        function fail() {
          settled += 1;
          if (settled === 3 && !done) reject(new Error('crypto unavailable'));
        }
        fetchCryptoBinance().then(finish, fail);
        fetchCryptoOkx().then(finish, fail);
        fetchCryptoGecko().then(finish, fail);
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* Rendering                                                           */
  /* ------------------------------------------------------------------ */

  function makeEl(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }

  function createStatusEl() {
    var el = makeEl('span', 'tape-item tape-status is-loading');
    el.setAttribute('data-tape-status', '');
    el.appendChild(makeEl('span', 'tape-dot'));
    el.firstChild.setAttribute('aria-hidden', 'true');
    el.appendChild(makeEl('span', 'tape-status-label mono', 'GLOBAL'));
    el.appendChild(makeEl('span', 'tape-status-kind mono', 'LOADING'));
    return el;
  }

  function createQuoteEl(inst) {
    var el = makeEl('span', 'tape-item tape-quote');
    el.setAttribute('data-quote-id', inst.id);
    el.appendChild(makeEl('span', 'tape-region', inst.region));
    el.appendChild(makeEl('span', 'tape-name', inst.name));
    el.appendChild(makeEl('span', 'tape-price mono', '—'));
    var chg = makeEl('span', 'tape-chg flat');
    chg.appendChild(makeEl('span', 'tape-pct mono', '—'));
    chg.appendChild(makeEl('span', 'tape-tri', '—'));
    chg.lastChild.setAttribute('aria-hidden', 'true');
    el.appendChild(chg);
    return el;
  }

  function patchQuoteEl(el, inst, quote) {
    var priceEl = el.querySelector('.tape-price');
    var pctEl = el.querySelector('.tape-pct');
    var chgEl = el.querySelector('.tape-chg');
    var triEl = el.querySelector('.tape-tri');
    if (!priceEl || !pctEl || !chgEl || !triEl) return;
    if (!quote || !isFinite(Number(quote.value))) {
      priceEl.textContent = '—';
      pctEl.textContent = '—';
      chgEl.className = 'tape-chg flat';
      triEl.textContent = '—';
      el.title = inst.name + ' · ' + inst.region + ' · 行情暂不可用';
      return;
    }
    var pct = Number(quote.changePct);
    if (!isFinite(pct)) pct = 0;
    var dir = directionOf(pct);
    priceEl.textContent = formatPrice(quote.value, inst.decimals);
    pctEl.textContent = formatPct(pct);
    chgEl.className = 'tape-chg ' + dir;
    triEl.textContent = dir === 'up' ? '▲' : (dir === 'down' ? '▼' : '—');
    var source = quote.source || (inst.kind === 'index' ? '腾讯行情' : (inst.kind === 'future' ? '新浪期货' : 'Gate.io'));
    var tip = inst.name + '（' + inst.region + '） · ' + formatPrice(quote.value, inst.decimals) +
      ' · ' + formatPct(pct) + ' · ' + source;
    if (quote.asof) tip += (inst.kind === 'future' ? ' · 交易日 ' : ' · 行情时间 ') + quote.asof;
    el.title = tip;
  }

  function applyAllQuotes() {
    if (!state.track) return;
    Array.prototype.slice.call(state.track.querySelectorAll('.tape-quote')).forEach(function (el) {
      var id = el.getAttribute('data-quote-id');
      var inst = INSTRUMENT_BY_ID[id];
      if (inst) patchQuoteEl(el, inst, state.quotes[id]);
    });
  }

  function setStatus(kind, label, title) {
    if (!state.track) return;
    Array.prototype.slice.call(state.track.querySelectorAll('.tape-status')).forEach(function (el) {
      el.className = 'tape-item tape-status is-' + kind;
      var kindEl = el.querySelector('.tape-status-kind');
      if (kindEl) kindEl.textContent = label;
      el.title = title || '';
    });
  }

  function tuneSpeed() {
    if (!state.track) return;
    var group = state.track.querySelector('.tape-group');
    if (!group) return;
    var width = group.getBoundingClientRect().width || 4200;
    var duration = Math.max(28, width / TAPE_SPEED);
    state.track.style.setProperty('--tape-dur', duration.toFixed(1) + 's');
  }

  function scheduleTune() {
    clearTimeout(state.tuneTimer);
    state.tuneTimer = setTimeout(tuneSpeed, 120);
  }

  function buildTape() {
    if (!state.track) return;
    state.track.textContent = '';
    for (var copy = 0; copy < 2; copy += 1) {
      var group = makeEl('div', 'tape-group');
      if (copy === 1) group.setAttribute('aria-hidden', 'true');
      group.appendChild(createStatusEl());
      INSTRUMENTS.forEach(function (inst) { group.appendChild(createQuoteEl(inst)); });
      state.track.appendChild(group);
    }
    state.built = true;
    applyAllQuotes();
    if (state.snapshotUpdated) {
      var snapDate = new Date(state.snapshotUpdated);
      var snapTime = isNaN(snapDate.getTime()) ? state.snapshotUpdated : localDateTime(snapDate);
      setStatus('snapshot', 'SNAPSHOT', '全球市场行情 · 最近快照 ' + snapTime + ' · 公开行情源，可能延迟，仅供参考');
      state.status = 'snapshot';
    }
    requestAnimationFrame(tuneSpeed);
    setTimeout(tuneSpeed, 350);
  }

  function hasAnyQuote() {
    return Object.keys(state.quotes).some(function (id) {
      return state.quotes[id] && isFinite(Number(state.quotes[id].value));
    });
  }

  /* ------------------------------------------------------------------ */
  /* Snapshot + live refresh                                             */
  /* ------------------------------------------------------------------ */

  function loadSnapshot() {
    return fetchWithTimeout(MARKET_URL, { cache: 'no-store' }, 4500)
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        state.snapshotUpdated = data.updated || null;
        var any = false;
        (data.quotes || []).forEach(function (row) {
          if (!row || !INSTRUMENT_BY_ID[row.id]) return;
          var value = Number(row.value);
          if (!isFinite(value)) return;
          state.quotes[row.id] = {
            id: row.id,
            value: value,
            changePct: Number(row.changePct) || 0,
            change: isFinite(Number(row.change)) ? Number(row.change) : null,
            asof: row.asof || '',
            source: row.source || '快照'
          };
          any = true;
        });
        return any;
      })
      .catch(function () { return false; });
  }

  function refreshLive() {
    if (state.busy) return Promise.resolve(state.status);
    state.busy = true;
    return Promise.allSettled([fetchIndices(), fetchFutures(), fetchCrypto()])
      .then(function (results) {
        var got = {};
        var groupsOk = 0;
        var groupsTouched = 0;
        var expected = [
          INSTRUMENTS.filter(function (i) { return i.kind === 'index'; }).length,
          INSTRUMENTS.filter(function (i) { return i.kind === 'future'; }).length,
          INSTRUMENTS.filter(function (i) { return i.kind === 'crypto'; }).length
        ];
        results.forEach(function (result, idx) {
          if (result.status === 'fulfilled') {
            var keys = Object.keys(result.value);
            groupsTouched += 1;
            if (keys.length >= expected[idx]) groupsOk += 1;
            keys.forEach(function (id) { got[id] = result.value[id]; });
          }
        });
        if (groupsTouched > 0) {
          Object.keys(got).forEach(function (id) { state.quotes[id] = got[id]; });
          state.lastLiveAt = new Date();
          var allPresent = INSTRUMENTS.every(function (inst) {
            return state.quotes[inst.id] && isFinite(Number(state.quotes[inst.id].value));
          });
          var kind = (groupsOk === 3 && allPresent) ? 'live' : 'partial';
          var tip = '全球市场行情 · 实时抓取 ' + localClock(state.lastLiveAt) +
            (kind === 'partial' ? ' · 部分品种沿用最近快照' : '') +
            ' · 公开行情源，可能延迟，仅供参考';
          state.status = kind;
          applyAllQuotes();
          setStatus(kind, 'LIVE', tip);
        } else {
          var snap = hasAnyQuote();
          var snapKind = snap ? 'snapshot' : 'offline';
          var snapLabel = snap ? 'SNAPSHOT' : 'OFFLINE';
          var snapDate = state.snapshotUpdated ? new Date(state.snapshotUpdated) : null;
          var snapTime = snapDate && !isNaN(snapDate.getTime()) ? localDateTime(snapDate) : '';
          var snapTip = snap
            ? ('全球市场行情 · 最近快照' + (snapTime ? ' ' + snapTime : '') + ' · 实时源暂不可用，仅供参考')
            : '全球市场行情 · 行情源暂不可用';
          state.status = snapKind;
          setStatus(snapKind, snapLabel, snapTip);
          applyAllQuotes();
        }
        state.busy = false;
        return state.status;
      })
      .catch(function () {
        state.busy = false;
        return state.status;
      });
  }

  function init() {
    state.track = document.getElementById('tapeTrack');
    state.windowEl = document.getElementById('tapeWindow');
    if (!state.track || !state.windowEl) return;

    loadSnapshot().then(function () {
      buildTape();
      refreshLive();
      state.timer = setInterval(function () {
        if (!document.hidden) refreshLive();
      }, REFRESH_MS);
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) return;
        if (!state.lastLiveAt || (Date.now() - state.lastLiveAt.getTime() > REFRESH_MS)) refreshLive();
      });
      window.addEventListener('resize', scheduleTune);
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(scheduleTune).catch(function () {});
    });
  }

  window.DocTerminalMarket = {
    refresh: refreshLive,
    getQuotes: function () { return JSON.parse(JSON.stringify(state.quotes)); },
    getStatus: function () { return state.status; },
    instruments: INSTRUMENTS
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
