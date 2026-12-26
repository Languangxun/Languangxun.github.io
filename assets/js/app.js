/* 獨白文档终端 · single-page terminal shell
   Vanilla JS, no external dependencies. Data comes from /assets/data/site.json
   and (lazily) /assets/data/search-index.json. */
(function () {
  'use strict';

  var DATA_URL = '/assets/data/site.json';
  var SEARCH_URL = '/assets/data/search-index.json';
  var ICON_SPRITE = '/assets/img/icons.svg';

  var VIEW_META = {
    top: { code: 'TOP', name: '概览' },
    docs: { code: 'DOC', name: '文档库' },
    ask: { code: 'ASK', name: '检索' },
    me: { code: 'ME', name: '档案' }
  };
  var TAB_BY_KEY = { '1': '#/top', '2': '#/docs', '3': '#/ask', '4': '#/me' };
  var SORT_OPTIONS = [
    ['recommended', '推荐排序'],
    ['size', '体量降序'],
    ['project', '按项目'],
    ['title', '按标题']
  ];
  var CAT_SHORT = { models: '模型', tools: '工具', research: '研究', knowledge: '知识' };
  var COMMAND_ROUTES = {
    TOP: 'top', HOME: 'top', '首页': 'top',
    DOC: 'docs', DOCS: 'docs', '文档': 'docs', '文档库': 'docs',
    ASK: 'ask', SEARCH: 'ask', '检索': 'ask', '?': 'ask',
    ME: 'me', PROFILE: 'me', '档案': 'me', ABOUT: 'me'
  };

  var state = {
    data: null,
    route: { name: 'top', params: new URLSearchParams() },
    searchIndex: null,
    searchPromise: null,
    searchError: null,
    askSeq: 0,
    askTimer: 0,
    toastTimer: 0,
    pendingFocusAsk: false
  };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  var ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) { return ESC_MAP[ch]; });
  }
  function escReg(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  function pad2(n) {
    n = Number(n) || 0;
    return n < 10 ? '0' + n : String(n);
  }
  function kfmt(n) {
    n = Number(n) || 0;
    if (n >= 1000000) return (n / 1000000).toFixed(2) + 'M';
    if (n >= 10000) return Math.round(n / 1000) + 'K';
    return String(n);
  }
  function iconSvg(name, cls) {
    return '<svg class="ico' + (cls ? ' ' + cls : '') + '" aria-hidden="true" focusable="false"><use href="' + ICON_SPRITE + '#i-' + name + '"></use></svg>';
  }
  function countOcc(haystack, needle, cap) {
    if (!needle) return 0;
    var count = 0;
    var pos = 0;
    while (count < cap) {
      var found = haystack.indexOf(needle, pos);
      if (found < 0) break;
      count += 1;
      pos = found + needle.length;
    }
    return count;
  }

  /* ------------------------------------------------------------------ */
  /* Routing                                                             */
  /* ------------------------------------------------------------------ */

  function parseHash() {
    var raw = location.hash.replace(/^#\/?/, '');
    var pieces = raw.split('?');
    var path = pieces[0] || '';
    var query = pieces.slice(1).join('?') || '';
    var parts = path.split('/').filter(Boolean);
    var name = (parts[0] || 'top').toLowerCase();
    if (name === 'home') name = 'top';
    if (!VIEW_META[name]) name = 'top';
    return { name: name, params: new URLSearchParams(query) };
  }

  function go(hash) {
    if (location.hash === hash) {
      handleRouteChange({ focusAsk: state.pendingFocusAsk });
    } else {
      location.hash = hash;
    }
  }

  function handleRouteChange(opts) {
    opts = opts || {};
    clearTimeout(state.askTimer);
    if (!state.data) return;
    if (!location.hash || location.hash === '#' || location.hash === '#/') {
      history.replaceState(null, '', '#/top');
    }
    state.route = parseHash();
    var name = state.route.name;
    var meta = VIEW_META[name];
    var data = state.data;

    setActiveTab(name);
    $('#tbRoute').textContent = meta.code;
    $('#tbName').textContent = meta.name;
    $('#tbNote').innerHTML = titleNote(name);
    document.title = titleFor(name);
    $('#tapeWindow').hidden = name !== 'top';

    syncCmdInput();
    if (document.activeElement === $('#cmdInput')) $('#cmdInput').blur();

    if (name === 'top') renderTop();
    else if (name === 'docs') renderDocs(state.route);
    else if (name === 'ask') renderAsk(state.route, opts);
    else renderMe();

    if (!opts.keepScroll) window.scrollTo(0, 0);
  }

  function titleFor(name) {
    if (name === 'top') return '獨白 · 量化研究与开源文档终端';
    var meta = VIEW_META[name];
    return meta.code + ' · ' + meta.name + ' · 獨白文档终端';
  }

  function titleNote(name) {
    var d = state.data;
    if (name === 'top') {
      return '<span class="mono">' + esc(d.generated) + '</span> · <span class="mono">' + d.stats.repos + ' REPOS</span>';
    }
    if (name === 'docs') {
      return '<span class="mono">' + d.stats.docs + ' DOCS</span> · <span class="mono">' + d.stats.repos + ' REPOS</span>';
    }
    if (name === 'ask') {
      return '<span class="mono">LOCAL INDEX</span> · <span class="mono">' + d.stats.docs + ' DOCS</span>';
    }
    return '<span class="mono">' + esc(String(d.generated).slice(0, 4)) + '</span> · QINGDAO';
  }

  function setActiveTab(name) {
    $$('.fnbar .fn-item').forEach(function (item) {
      var active = item.getAttribute('data-tab') === name;
      item.classList.toggle('is-active', active);
      if (active) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    });
  }

  /* ------------------------------------------------------------------ */
  /* Command bar                                                         */
  /* ------------------------------------------------------------------ */

  function syncCmdInput() {
    var input = $('#cmdInput');
    if (!input) return;
    input.value = (VIEW_META[state.route.name] || VIEW_META.top).code;
    syncCmdWidth();
  }

  function syncCmdWidth() {
    var input = $('#cmdInput');
    if (!input) return;
    var value = input.value || '';
    var len = value ? value.length : 12;
    input.style.width = Math.min(Math.max(3, len + 1), 30) + 'ch';
  }

  function resetCmdInput() {
    syncCmdInput();
  }

  function onCmdSubmit(event) {
    event.preventDefault();
    var input = $('#cmdInput');
    var raw = input.value.trim();
    if (!raw) { input.focus(); return; }
    var upper = raw.toUpperCase();
    var prefixMatch = raw.match(/^(?:ASK|SEARCH|FIND|\?|问)\s+(.+)$/i);
    if (prefixMatch) {
      go('#/ask?q=' + encodeURIComponent(prefixMatch[1].trim()));
      return;
    }
    if (Object.prototype.hasOwnProperty.call(COMMAND_ROUTES, upper)) {
      var dest = COMMAND_ROUTES[upper];
      if (dest === state.route.name) {
        syncCmdInput();
        if (dest === 'ask') focusAskInput();
        else window.scrollTo(0, 0);
        return;
      }
      go('#/' + dest);
      return;
    }
    go('#/ask?q=' + encodeURIComponent(raw));
  }

  function focusAskInput() {
    var input = $('#askInput');
    if (!input) return;
    input.focus();
    var value = input.value || '';
    try { input.setSelectionRange(value.length, value.length); } catch (err) { /* noop */ }
  }

  /* ------------------------------------------------------------------ */
  /* Ticker tape                                                         */
  /* ------------------------------------------------------------------ */

  function renderTape() {
    var track = $('#tapeTrack');
    if (!track) return;
    var items = state.data.tape.map(function (item) {
      return '<span class="tape-item">' +
        '<span class="tape-k">' + esc(item.k) + '</span>' +
        '<span class="tape-v">' + esc(item.v) + '</span>' +
        '<span class="tape-tri" aria-hidden="true">▲</span>' +
        '</span>';
    }).join('');
    track.innerHTML = '<div class="tape-group">' + items + '</div><div class="tape-group" aria-hidden="true">' + items + '</div>';
    requestAnimationFrame(function () {
      var group = track.querySelector('.tape-group');
      if (!group) return;
      var width = group.getBoundingClientRect().width || 1200;
      var duration = Math.max(18, width / 36);
      track.style.setProperty('--tape-dur', duration.toFixed(1) + 's');
    });
  }

  /* ------------------------------------------------------------------ */
  /* Shared small renderers                                              */
  /* ------------------------------------------------------------------ */

  function sparkSvg(points) {
    var values = Array.isArray(points) && points.length ? points : [0.5];
    var n = values.length;
    var coords = values.map(function (value, index) {
      var x = 3 + (50 * index / Math.max(1, n - 1));
      var v = Math.max(0, Math.min(1, Number(value) || 0));
      var y = 19 - 16 * v;
      return [x, y];
    });
    var line = coords.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ');
    var last = coords[coords.length - 1];
    return '<svg viewBox="0 0 58 22" preserveAspectRatio="none" aria-hidden="true" focusable="false">' +
      '<line class="spark-base" x1="2" y1="19" x2="54" y2="19"></line>' +
      '<polyline class="spark-line" points="' + line + '"></polyline>' +
      '<rect class="spark-dot" x="' + (last[0] - 1.6).toFixed(1) + '" y="' + (last[1] - 1.6).toFixed(1) + '" width="3.2" height="3.2"></rect>' +
      '</svg>';
  }

  function docRow(doc, num, opts) {
    opts = opts || {};
    var sub;
    if (opts.variant === 'docs') {
      sub = '<span class="pcode">' + esc(doc.projectCode) + '</span>' +
        '<span class="sep">/</span><span class="txt">' + esc(doc.category) + ' · ' + doc.sections + ' 节 · 约 ' + doc.readMin + ' 分钟</span>';
    } else {
      sub = '<span class="pcode">' + esc(doc.projectCode) + '</span>' +
        '<span class="sep">/</span><span class="txt">' + esc(doc.category) + ' · ' + esc(doc.summary) + '</span>';
    }
    return '<li class="rank-row">' +
      '<a class="row-link" href="' + esc(doc.url) + '">' +
      '<span class="row-num" aria-hidden="true">' + pad2(num) + '</span>' +
      '<span class="row-ico">' + iconSvg(doc.icon) + '</span>' +
      '<span class="row-main"><span class="row-title">' + esc(doc.title) + '</span><span class="row-sub">' + sub + '</span></span>' +
      '<span class="row-spark" title="章节体量分布" aria-hidden="true">' + sparkSvg(doc.spark) + '</span>' +
      '<span class="row-metric"><span class="row-val">' + Math.round(doc.sizeKb) + '</span><span class="row-unit">KB</span></span>' +
      '<span class="row-go" aria-hidden="true"><span class="go-hint">&lt;GO&gt;</span>' + iconSvg('arrow-right', 'ico-sm') + '</span>' +
      '</a></li>';
  }

  function barRow(cat, count, total, max, href) {
    var width = max > 0 ? Math.max(2, (count / max) * 100) : 0;
    return '<a class="bar-row" href="' + esc(href) + '">' +
      '<span class="bar-top"><span class="bar-label"><span class="en">' + esc(cat.en) + '</span><span>' + esc(cat.name) + '</span></span>' +
      '<span class="bar-count">' + count + '<span class="u">/ ' + total + '</span></span></span>' +
      '<span class="bar-track"><span class="bar-fill" style="width:' + width.toFixed(1) + '%"></span></span>' +
      '</a>';
  }

  /* ------------------------------------------------------------------ */
  /* TOP                                                                 */
  /* ------------------------------------------------------------------ */

  function renderTop() {
    var d = state.data;
    var stats = d.stats;
    var profile = d.profile;
    var view = $('#view');

    var cats = d.categories.map(function (cat) {
      return '<a class="chip" href="#/docs?cat=' + encodeURIComponent(cat.id) + '">' + esc(cat.name) + ' <span class="c">' + cat.count + '</span></a>';
    }).join('');

    var topDocs = d.docs.slice().sort(function (a, b) {
      return (b.words - a.words) || (a.order - b.order);
    }).slice(0, 8);
    var topRows = topDocs.map(function (doc, index) { return docRow(doc, index + 1, { variant: 'top' }); }).join('');

    var projectRows = d.projects.map(function (project, index) {
      var flag = '';
      if (project.archived) flag = '<span class="proj-flag is-archived">ARCHIVED</span>';
      else if (project.fork) flag = '<span class="proj-flag">FORK</span>';
      return '<li class="rank-row proj-row">' +
        '<a class="row-link" href="#/docs?project=' + encodeURIComponent(project.id) + '">' +
        '<span class="row-num" aria-hidden="true">' + pad2(index + 1) + '</span>' +
        '<span class="row-ico">' + iconSvg(project.icon) + '</span>' +
        '<span class="row-main"><span class="row-title"><span class="pname">' + esc(project.name) + '</span>' + flag + '</span>' +
        '<span class="row-sub"><span class="txt">' + esc(project.desc) + '</span></span></span>' +
        '<span class="row-metric proj-val"><span class="row-val">' + pad2(project.docs) + '</span><span class="row-unit">DOCS</span></span>' +
        '<span class="row-go" aria-hidden="true"><span class="go-hint">&lt;GO&gt;</span>' + iconSvg('arrow-right', 'ico-sm') + '</span>' +
        '</a></li>';
    }).join('');

    var maxCat = Math.max.apply(null, d.categories.map(function (c) { return c.count; }).concat([1]));
    var bars = d.categories.map(function (cat) {
      return barRow(cat, cat.count, stats.docs, maxCat, '#/docs?cat=' + encodeURIComponent(cat.id));
    }).join('');

    var scopeItems = '<div class="scope-item is-in">' + iconSvg('check') + '<span class="zh">' + d.projects.length + ' 个公开仓库已收录</span></div>' +
      d.excluded.map(function (name) {
        return '<div class="scope-item is-out">' + iconSvg('cross') + '<span>' + esc(name) + '</span></div>';
      }).join('');

    view.innerHTML = '<section class="view view-top" aria-label="文档终端概览">' +
      '<div class="profile-strip">' +
        '<span class="avatar-box avatar-box-sm"><span class="avatar-fallback" aria-hidden="true">獨</span><img class="avatar" src="' + esc(profile.avatar) + '" width="40" height="40" alt="Languangxun 的 GitHub 头像" loading="eager" referrerpolicy="no-referrer" onerror="this.remove()"></span>' +
        '<div class="profile-id">' +
          '<div class="profile-top"><h1 class="profile-name">' + esc(profile.name) + '</h1><span class="profile-en">' + esc(profile.en) + '</span><span class="profile-handle">' + esc(profile.handle) + '</span></div>' +
          '<div class="profile-bio">' + esc(profile.bio) + '<span class="amber">/ ' + esc(profile.tagline) + '</span></div>' +
        '</div>' +
        '<a class="profile-link" href="' + esc(profile.github) + '" target="_blank" rel="noopener noreferrer"><span>GITHUB</span>' + iconSvg('arrow-up-right', 'ico-sm') + '</a>' +
      '</div>' +
      '<div class="stat-grid" aria-label="收录概览">' +
        '<div class="stat-cell"><div class="stat-label"><span class="en">REPOS</span><span>收录项目</span></div><div class="stat-value-row"><span class="stat-value">' + stats.repos + '</span><span class="stat-unit">PUBLIC</span></div><div class="stat-sub"><span class="mono">' + d.excluded.length + '</span> 项排除 · 仅公开仓库</div></div>' +
        '<div class="stat-cell"><div class="stat-label"><span class="en">DOCS</span><span>收录文档</span></div><div class="stat-value-row"><span class="stat-value">' + stats.docs + '</span><span class="stat-unit">FILES</span></div><div class="stat-sub"><span class="mono">' + kfmt(stats.words) + '</span> 字词 · <span class="mono">' + stats.sizeMb.toFixed(2) + '</span> MB</div></div>' +
        '<div class="stat-cell"><div class="stat-label"><span class="en">KNOW</span><span>知识条目</span></div><div class="stat-value-row"><span class="stat-value">' + stats.knowledge + '</span><span class="stat-unit">NOTES</span></div><div class="stat-sub"><span class="mono">' + stats.research + '</span> 份研究 · <span class="mono">' + stats.categories + '</span> 类</div></div>' +
      '</div>' +
      '<div class="chips-row" aria-label="文档分类入口">' +
        '<a class="chip" href="#/docs">全部 <span class="c">' + stats.docs + '</span></a>' + cats +
        '<span class="chips-note">SELECT CATEGORY →</span>' +
      '</div>' +
      '<section class="sec" aria-labelledby="core-title">' +
        '<div class="sec-head"><h2 class="sec-title" id="core-title"><span class="sec-en">CORE</span><span>核心文档</span></h2><span class="sec-note">按体量降序 · <span class="mono">TOP 08</span></span></div>' +
        '<ol class="rank-list">' + topRows + '</ol>' +
      '</section>' +
      '<div class="top-grid">' +
        '<section class="sec" aria-labelledby="repos-title">' +
          '<div class="sec-head"><h2 class="sec-title" id="repos-title"><span class="sec-en">REPOS</span><span>项目索引</span></h2><span class="sec-note"><span class="mono">' + stats.repos + '</span> PUBLIC · <span class="mono">' + d.excluded.length + '</span> EXCLUDED</span></div>' +
          '<ol class="rank-list projects-list">' + projectRows + '</ol>' +
        '</section>' +
        '<aside class="side-panel" aria-label="语料分布与收录范围">' +
          '<section class="sec" aria-labelledby="corpus-title">' +
            '<div class="sec-head"><h2 class="sec-title" id="corpus-title"><span class="sec-en">CORPUS</span><span>语料分布</span></h2><span class="sec-note">按文档数</span></div>' +
            '<div class="bars">' + bars + '</div>' +
          '</section>' +
          '<section class="sec side-block" aria-labelledby="scope-title">' +
            '<div class="sec-head"><h2 class="sec-title" id="scope-title"><span class="sec-en">SCOPE</span><span>收录范围</span></h2><span class="sec-note">公开仓库</span></div>' +
            '<div class="scope-list">' + scopeItems + '</div>' +
            '<p class="scope-note">仅收录 GitHub 公开仓库内的金融与技术文档；已排除仓库不保留入口、镜像或索引。</p>' +
          '</section>' +
        '</aside>' +
      '</div>' +
      '</section>';
  }

  /* ------------------------------------------------------------------ */
  /* DOC                                                                 */
  /* ------------------------------------------------------------------ */

  function normCat(value) {
    return state.data.categories.some(function (c) { return c.id === value; }) ? value : 'all';
  }
  function normProject(value) {
    return state.data.projects.some(function (p) { return p.id === value; }) ? value : 'all';
  }
  function normSort(value) {
    return SORT_OPTIONS.some(function (s) { return s[0] === value; }) ? value : 'recommended';
  }
  function buildDocsHash(cat, project, sort) {
    var params = new URLSearchParams();
    if (cat && cat !== 'all') params.set('cat', cat);
    if (project && project !== 'all') params.set('project', project);
    if (sort && sort !== 'recommended') params.set('sort', sort);
    var q = params.toString();
    return '#/docs' + (q ? '?' + q : '');
  }

  function sortDocs(list, sort) {
    var catOrder = {};
    state.data.categories.forEach(function (c, i) { catOrder[c.id] = i; });
    var projOrder = {};
    state.data.projects.forEach(function (p) { projOrder[p.id] = p.order; });
    return list.slice().sort(function (a, b) {
      if (sort === 'size') return (b.sizeKb - a.sizeKb) || (a.order - b.order);
      if (sort === 'title') return a.title.localeCompare(b.title, 'zh-Hans-CN');
      if (sort === 'project') {
        return (projOrder[a.repo] - projOrder[b.repo]) || (catOrder[a.categoryId] - catOrder[b.categoryId]) || (a.order - b.order);
      }
      return (Number(b.featured) - Number(a.featured)) ||
        (catOrder[a.categoryId] - catOrder[b.categoryId]) ||
        (projOrder[a.repo] - projOrder[b.repo]) ||
        (a.order - b.order);
    });
  }

  function renderDocs(route) {
    var d = state.data;
    var params = route.params;
    var catId = normCat(params.get('cat') || 'all');
    var projectId = normProject(params.get('project') || 'all');
    var sort = normSort(params.get('sort') || 'recommended');
    var catMap = {};
    d.categories.forEach(function (c) { catMap[c.id] = c; });
    var projMap = {};
    d.projects.forEach(function (p) { projMap[p.id] = p; });

    var docsByProject = d.docs.filter(function (doc) { return projectId === 'all' || doc.repo === projectId; });
    var docsByCat = d.docs.filter(function (doc) { return catId === 'all' || doc.categoryId === catId; });

    var catCounts = {};
    d.categories.forEach(function (c) { catCounts[c.id] = 0; });
    docsByProject.forEach(function (doc) { catCounts[doc.categoryId] += 1; });
    var projCounts = {};
    d.projects.forEach(function (p) { projCounts[p.id] = 0; });
    docsByCat.forEach(function (doc) { projCounts[doc.repo] += 1; });

    var filtered = d.docs.filter(function (doc) {
      return (catId === 'all' || doc.categoryId === catId) && (projectId === 'all' || doc.repo === projectId);
    });
    var sorted = sortDocs(filtered, sort);

    var catChips = '<a class="chip' + (catId === 'all' ? ' is-active' : '') + '" href="' + buildDocsHash('all', projectId, sort) + '">全部 <span class="c">' + docsByProject.length + '</span></a>' +
      d.categories.map(function (cat) {
        var active = catId === cat.id;
        var disabled = catCounts[cat.id] === 0 && !active;
        var inner = esc(cat.name) + ' <span class="c">' + catCounts[cat.id] + '</span>';
        var href = buildDocsHash(cat.id, projectId, sort);
        if (disabled) return '<span class="chip is-disabled" aria-disabled="true">' + inner + '</span>';
        return '<a class="chip' + (active ? ' is-active' : '') + '" href="' + href + '">' + inner + '</a>';
      }).join('');

    var projChips = '<a class="pchip' + (projectId === 'all' ? ' is-active' : '') + '" href="' + buildDocsHash(catId, 'all', sort) + '">ALL<span class="n">' + docsByCat.length + '</span></a>' +
      d.projects.map(function (project) {
        var active = projectId === project.id;
        var count = projCounts[project.id] || 0;
        var disabled = count === 0 && !active;
        var inner = esc(project.code) + '<span class="n">' + count + '</span>';
        var href = buildDocsHash(catId, project.id, sort);
        var title = esc(project.name + ' · ' + count + ' 篇');
        if (disabled) return '<span class="pchip is-disabled" aria-disabled="true" title="' + title + '">' + inner + '</span>';
        return '<a class="pchip' + (active ? ' is-active' : '') + '" href="' + href + '" title="' + title + '">' + inner + '</a>';
      }).join('');

    var rows = sorted.map(function (doc, index) { return docRow(doc, index + 1, { variant: 'docs' }); }).join('');
    var listHtml = sorted.length
      ? '<ol class="rank-list docs-list">' + rows + '</ol>'
      : '<div class="empty-state"><div class="empty-code">&gt; 0 DOCS</div><p>当前筛选组合下没有文档。</p><a class="btn-line" href="#/docs"><span class="mono">CANCEL</span> 清除筛选 ' + '<span class="keycap keycap-cancel">ESC</span></a></div>';

    var activeCat = catId === 'all' ? null : catMap[catId];
    var activeProj = projectId === 'all' ? null : projMap[projectId];
    var sectionTitle = activeCat
      ? '<span class="sec-en">' + esc(activeCat.en) + '</span><span>' + esc(activeCat.name) + '</span>'
      : '<span class="sec-en">ALL</span><span>全部文档</span>';

    var sortHtml = '<span class="sort-wrap"><label class="sr-only" for="docSort">排序方式</label><select class="sort-select" id="docSort">' +
      SORT_OPTIONS.map(function (opt) {
        return '<option value="' + opt[0] + '"' + (opt[0] === sort ? ' selected' : '') + '>' + opt[1] + '</option>';
      }).join('') + '</select></span>';

    var maxCat = Math.max.apply(null, d.categories.map(function (c) { return catCounts[c.id]; }).concat([1]));
    var catBars = d.categories.map(function (cat) {
      return barRow(cat, catCounts[cat.id], docsByProject.length, maxCat, buildDocsHash(cat.id, projectId, sort));
    }).join('');

    var railProjects = d.projects.map(function (project) {
      var count = projCounts[project.id] || 0;
      var active = projectId === project.id;
      var href = buildDocsHash(catId, project.id, sort);
      var inner = '<span class="code">' + esc(project.code) + '</span><span class="nm">' + esc(project.name) + '</span><span class="n">' + count + '</span>';
      if (count === 0 && !active) return '<span class="rail-proj is-zero">' + inner + '</span>';
      return '<a class="rail-proj' + (active ? ' is-active' : '') + '" href="' + href + '">' + inner + '</a>';
    }).join('');

    var sumRead = sorted.reduce(function (sum, doc) { return sum + doc.readMin; }, 0);
    var sumSize = sorted.reduce(function (sum, doc) { return sum + doc.sizeKb; }, 0);

    var rail = '<aside class="docs-rail" aria-label="筛选摘要">' +
      '<div class="rail-block">' +
        '<div class="rail-sec-head"><span><span class="en">FILTER</span><span class="zh">当前筛选</span></span><span class="mono">LIVE</span></div>' +
        '<div class="rail-big-row"><span class="rail-big">' + sorted.length + '</span><span class="rail-big-label">篇文档</span></div>' +
        '<div class="rail-sub">分类 <span class="mono">' + esc(activeCat ? activeCat.name : '全部') + '</span> / 项目 <span class="mono">' + esc(activeProj ? activeProj.code : 'ALL') + '</span></div>' +
        '<div class="rail-sub">共约 <span class="mono">' + sumRead + ' MIN</span> · <span class="mono">' + sumSize.toFixed(0) + ' KB</span></div>' +
      '</div>' +
      '<div class="rail-block">' +
        '<div class="rail-sec-head"><span><span class="en">CATEGORY</span><span class="zh">分类分布</span></span><span class="mono">' + docsByProject.length + '</span></div>' +
        '<div class="bars rail-bars">' + catBars + '</div>' +
      '</div>' +
      '<div class="rail-block">' +
        '<div class="rail-sec-head"><span><span class="en">REPOS</span><span class="zh">项目索引</span></span><span class="mono">' + d.projects.length + '</span></div>' +
        '<div class="rail-list">' + railProjects + '</div>' +
      '</div>' +
      '</aside>';

    $('#view').innerHTML = '<section class="view view-docs" aria-label="文档库">' +
      '<div class="chips-row" aria-label="文档分类筛选">' + catChips + '</div>' +
      '<div class="filter-row"><span class="filter-label"><span class="en">REPO</span><span>项目</span></span><div class="proj-chips" aria-label="按项目筛选">' + projChips + '</div></div>' +
      '<div class="docs-layout">' +
        '<div class="docs-main">' +
          '<div class="sec-head">' +
            '<h1 class="sec-title">' + sectionTitle + '</h1>' +
            '<div class="sec-tools"><span class="res-count"><span class="mono">' + sorted.length + '</span> / ' + d.stats.docs + '</span>' + sortHtml + '</div>' +
          '</div>' +
          listHtml +
        '</div>' +
        rail +
      '</div>' +
      '</section>';
  }

  /* ------------------------------------------------------------------ */
  /* ASK                                                                 */
  /* ------------------------------------------------------------------ */

  function loadSearchIndex() {
    if (state.searchIndex) return Promise.resolve(state.searchIndex);
    if (state.searchPromise) return state.searchPromise;
    state.searchError = null;
    state.searchPromise = fetch(SEARCH_URL)
      .then(function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      })
      .then(function (index) {
        index.docs.forEach(function (doc) {
          doc._xLower = String(doc.x || '').toLowerCase();
          doc._lower = [doc.t, doc.p, doc.h, doc._xLower].join(' ');
        });
        state.searchIndex = index;
        return index;
      })
      .catch(function (err) {
        state.searchError = err;
        state.searchPromise = null;
        throw err;
      });
    return state.searchPromise;
  }

  function tokenizeQuery(query) {
    var parts = String(query || '').toLowerCase().split(/[\s,，、;；]+/).map(function (part) {
      return part.replace(/^[^\w\u3400-\u9fff]+|[^\w\u3400-\u9fff.+\-]+$/g, '');
    }).filter(Boolean);
    var cleaned = parts.filter(function (part) {
      return !(parts.length > 1 && /^[a-z0-9]$/.test(part));
    });
    var tokens = cleaned.length ? cleaned : parts;
    return tokens.filter(function (token, index, arr) { return arr.indexOf(token) === index; }).slice(0, 8);
  }

  function highlight(text, terms) {
    if (!terms.length) return esc(text);
    var ordered = terms.slice().sort(function (a, b) { return b.length - a.length; });
    var re = new RegExp('(' + ordered.map(escReg).join('|') + ')', 'gi');
    return String(text).split(re).map(function (part, index) {
      return index % 2 === 1 ? '<mark>' + esc(part) + '</mark>' : esc(part);
    }).join('');
  }

  function makeSnippet(doc, terms) {
    var x = doc.x || '';
    var lower = doc._xLower || x.toLowerCase();
    var first = -1;
    terms.forEach(function (term) {
      var found = lower.indexOf(term);
      if (found >= 0 && (first < 0 || found < first)) first = found;
    });
    var start;
    var end;
    if (first < 0) {
      start = 0;
      end = Math.min(x.length, 160);
    } else {
      start = Math.max(0, first - 38);
      end = Math.min(x.length, first + 132);
      if (end - start < 150) end = Math.min(x.length, start + 160);
    }
    var snippet = x.slice(start, end).trim();
    if (start > 0) snippet = '…' + snippet;
    if (end < x.length) snippet += '…';
    return highlight(snippet, terms);
  }

  function searchDocs(query) {
    var t0 = (window.performance && performance.now) ? performance.now() : Date.now();
    var terms = tokenizeQuery(query);
    if (!terms.length) return { terms: [], hits: [], mode: 'all', ms: 0 };
    var allHits = [];
    var anyHits = [];
    state.searchIndex.docs.forEach(function (doc) {
      var every = true;
      var score = 0;
      var anyScore = 0;
      var matched = 0;
      terms.forEach(function (term) {
        var ct = countOcc(doc.t, term, 5);
        var cp = countOcc(doc.p, term, 5);
        var ch = countOcc(doc.h, term, 5);
        var cb = countOcc(doc._xLower, term, 24);
        var hit = ct + cp + ch + cb;
        if (doc._lower.indexOf(term) < 0) every = false;
        if (hit > 0) matched += 1;
        var weighted = ct * 24 + cp * 8 + ch * 6 + Math.min(cb, 24) * 1.5;
        score += weighted;
        anyScore += weighted;
      });
      if (every) {
        allHits.push({ doc: doc, score: score + 10 + terms.length * 2 });
      } else if (matched > 0) {
        anyHits.push({ doc: doc, score: anyScore });
      }
    });
    var mode = 'all';
    var hits = allHits;
    if (!hits.length) {
      mode = 'any';
      hits = anyHits;
    }
    hits.sort(function (a, b) {
      return (b.score - a.score) || (b.doc.readMin - a.doc.readMin) || a.doc.title.localeCompare(b.doc.title, 'zh-Hans-CN');
    });
    var t1 = (window.performance && performance.now) ? performance.now() : Date.now();
    return { terms: terms, hits: hits, mode: mode, ms: Math.max(0.1, t1 - t0) };
  }

  function quickQueriesHtml() {
    var rows = state.data.quick.map(function (item, index) {
      return '<li class="rank-row quick-row">' +
        '<a class="row-link" href="#/ask?q=' + encodeURIComponent(item.q) + '">' +
        '<span class="row-num" aria-hidden="true">' + pad2(index + 1) + '</span>' +
        '<span class="row-ico">' + iconSvg('search') + '</span>' +
        '<span class="row-main"><span class="row-title">' + esc(item.q) + '</span><span class="row-sub"><span class="txt">' + esc(item.sub) + '</span></span></span>' +
        '<span class="row-go" aria-hidden="true"><span class="go-hint">&lt;GO&gt;</span>' + iconSvg('arrow-right', 'ico-sm') + '</span>' +
        '</a></li>';
    }).join('');
    return '<section class="sec" aria-labelledby="quick-title">' +
      '<div class="sec-head"><h2 class="sec-title" id="quick-title"><span class="sec-en">QUICK</span><span>快速检索</span></h2><span class="sec-note">点击直接执行</span></div>' +
      '<ol class="rank-list">' + rows + '</ol>' +
      '</section>';
  }

  function heatLevel(count) {
    if (count <= 0) return 0;
    if (count === 1) return 1;
    if (count <= 3) return 2;
    if (count <= 7) return 3;
    return 4;
  }

  function heatmapHtml() {
    var d = state.data;
    var header = '<span class="heat-corner">项目</span>' +
      d.categories.map(function (cat) {
        return '<span class="heat-col" title="' + esc(cat.name) + '">' + esc(CAT_SHORT[cat.id] || cat.name.slice(0, 2)) + '</span>';
      }).join('') +
      '<span class="heat-corner" style="text-align:right">合计</span>';
    var rows = d.projects.map(function (project) {
      var cells = d.categories.map(function (cat) {
        var count = (project.catCounts && project.catCounts[cat.name]) || 0;
        var level = heatLevel(count);
        var label = project.name + ' × ' + cat.name + '：' + count + ' 篇';
        if (count > 0) {
          return '<a class="heat-cell lv' + level + '" href="' + buildDocsHash(cat.id, project.id, 'recommended') + '" title="' + esc(label) + '" aria-label="' + esc(label) + '">' + count + '</a>';
        }
        return '<span class="heat-cell lv0" title="' + esc(label) + '">0</span>';
      }).join('');
      return '<span class="heat-rowlabel"><span class="code">' + esc(project.code) + '</span><span class="nm">' + esc(project.name) + '</span></span>' +
        cells +
        '<span class="heat-count">' + pad2(project.docs) + '</span>';
    }).join('');

    var legend = '<div class="heat-legend"><span>少</span>' +
      [0, 1, 2, 3, 4].map(function (lv) { return '<span class="heat-swatch lv' + lv + '"></span>'; }).join('') +
      '<span>多</span><span class="heat-note">单元格 = 项目 × 分类的文档数，点击直达文档库。</span></div>';

    return '<section class="sec" aria-labelledby="heat-title">' +
      '<div class="sec-head"><h2 class="sec-title" id="heat-title"><span class="sec-en">HEATMAP</span><span>语料热力</span></h2><span class="sec-note"><span class="mono">' + d.projects.length + '</span> 项目 × <span class="mono">' + d.categories.length + '</span> 分类</span></div>' +
      '<div class="heat-wrap" style="margin-top:12px"><div class="heat-grid">' + header + rows + '</div></div>' +
      legend +
      '</section>';
  }

  function renderAskEmpty(box) {
    box.innerHTML = '<div class="ask-empty-grid">' + quickQueriesHtml() + heatmapHtml() + '</div>';
  }

  function renderAskResults(box, query, result) {
    if (!result.hits.length) {
      box.innerHTML = '<div class="ask-results-head"><div class="left"><span class="en">RESULT</span><span>检索结果</span><span class="meta">「' + esc(query) + '」· <span class="mono">0</span> 篇</span></div></div>' +
        '<div class="no-result">' +
          '<div class="no-result-code">&gt; NO MATCH</div>' +
          '<div class="no-result-title">未找到包含「' + esc(query) + '」的文档</div>' +
          '<p class="no-result-text">可以尝试减少关键词、改用更短的术语，或使用英文模型名与代码名。多词查询默认 AND 匹配，无结果时已自动回退 OR。</p>' +
          '<div class="no-result-actions"><button class="btn-line" type="button" data-ask-clear><span class="mono">CANCEL</span> 清除搜索</button><a class="btn-line" href="#/docs"><span class="mono">GO</span> 浏览全部文档</a></div>' +
        '</div>';
      return;
    }
    var limit = 30;
    var shown = result.hits.slice(0, limit);
    var rows = shown.map(function (hit, index) {
      var doc = hit.doc;
      return '<li class="result-row"><a class="result-link" href="' + esc(doc.url) + '">' +
        '<span class="row-num" aria-hidden="true">' + pad2(index + 1) + '</span>' +
        '<span class="row-ico">' + iconSvg(doc.icon) + '</span>' +
        '<span class="result-main">' +
          '<span class="result-title">' + highlight(doc.title, result.terms) + '</span>' +
          '<span class="result-sub"><span class="pcode">' + esc(doc.projectCode) + '</span><span class="sep">/</span><span>' + esc(doc.category) + '</span><span class="sep">/</span><span>约 ' + doc.readMin + ' 分钟</span><span class="sep">/</span><span>' + Number(doc.sizeKb).toFixed(1) + ' KB</span></span>' +
          '<span class="result-snippet">' + makeSnippet(doc, result.terms) + '</span>' +
        '</span>' +
        '<span class="result-go" aria-hidden="true">' + iconSvg('arrow-right', 'ico-sm') + '</span>' +
        '</a></li>';
    }).join('');
    var metaBits = '「' + esc(query) + '」· <span class="mono">' + result.hits.length + '</span> 篇 · <span class="mono">' + result.ms.toFixed(1) + '</span> ms';
    if (result.mode === 'any') metaBits += ' · OR 回退';
    var more = result.hits.length > limit
      ? '<div class="result-more">仅显示前 ' + limit + ' 篇，共 ' + result.hits.length + ' 篇命中。可补充关键词缩小范围。</div>'
      : '';
    box.innerHTML = '<div class="ask-results-head"><div class="left"><span class="en">' + (result.mode === 'all' ? 'MATCH' : 'PARTIAL') + '</span><span>命中结果</span><span class="meta">' + metaBits + '</span></div></div>' +
      '<ol class="result-list">' + rows + '</ol>' + more;
  }

  function updateAskResults(query) {
    var box = $('#askResults');
    if (!box) return;
    var q = String(query || '').trim();
    var seq = ++state.askSeq;
    if (!q) {
      renderAskEmpty(box);
      return;
    }
    if (state.searchIndex) {
      renderAskResults(box, q, searchDocs(q));
      return;
    }
    box.innerHTML = '<div class="ask-results-head"><div class="left"><span class="en">SEARCH</span><span>正在检索</span><span class="meta">「' + esc(q) + '」</span></div></div>' +
      '<div class="result-more">LOADING INDEX…</div>';
    loadSearchIndex().then(function () {
      if (seq !== state.askSeq) return;
      var currentBox = $('#askResults');
      if (!currentBox) return;
      renderAskResults(currentBox, q, searchDocs(q));
    }).catch(function (err) {
      if (seq !== state.askSeq) return;
      var currentBox = $('#askResults');
      if (!currentBox) return;
      currentBox.innerHTML = '<div class="no-result">' +
        '<div class="no-result-code">&gt; INDEX ERROR</div>' +
        '<div class="no-result-title">检索索引载入失败</div>' +
        '<p class="no-result-text">无法读取全文索引（<span class="mono">' + esc(err && err.message ? err.message : 'network error') + '</span>）。请检查网络后刷新页面。</p>' +
        '<div class="no-result-actions"><button class="btn-line" type="button" data-ask-clear><span class="mono">CANCEL</span> 清除搜索</button><a class="btn-line" href="/"><span class="mono">TOP</span> 返回首页</a></div>' +
        '</div>';
    });
  }

  function renderAsk(route, opts) {
    opts = opts || {};
    var d = state.data;
    var stats = d.stats;
    var query = (route.params.get('q') || '').trim();
    var view = $('#view');

    view.innerHTML = '<section class="view view-ask" aria-label="文档检索">' +
      '<div class="ask-hero">' +
        '<h1 class="ask-title">问一问文档<span class="block-cursor" aria-hidden="true"></span></h1>' +
        '<p class="ask-sub"><span class="zh">本地全文索引</span><span class="dot">·</span><span class="mono">' + stats.docs + ' 篇</span><span class="dot">·</span><span class="mono">' + kfmt(stats.words) + ' 字词</span><span class="dot">·</span><span class="mono">' + stats.sizeMb.toFixed(2) + ' MB</span><span class="dot">·</span><span class="mono">0</span><span class="zh">网络请求</span></p>' +
      '</div>' +
      '<form class="ask-form" id="askForm" role="search" autocomplete="off">' +
        '<span class="ask-prompt mono" aria-hidden="true">&gt;</span>' +
        '<label class="sr-only" for="askInput">搜索全部文档</label>' +
        '<input class="ask-input" id="askInput" type="search" name="q" value="' + esc(query) + '" placeholder="输入关键词，如 LightGBM、回测、加密货币…" maxlength="80" enterkeyhint="search" autocomplete="off" spellcheck="false">' +
        '<button class="keycap keycap-cancel" type="button" id="askClear"' + (query ? '' : ' hidden') + '>CANCEL</button>' +
        '<button class="keycap keycap-go" type="submit">GO</button>' +
      '</form>' +
      '<div class="ask-hint"><span class="k"><span class="kbd">/</span> 聚焦</span><span class="k"><span class="kbd">ENTER</span> 执行</span><span class="k"><span class="kbd">ESC</span> 清除</span><span class="k">多词 AND · 无结果回退 OR</span></div>' +
      '<div id="askResults" aria-live="polite"></div>' +
      '</section>';

    updateAskResults(query);

    var shouldFocus = opts.focusAsk || (!query && window.matchMedia && window.matchMedia('(min-width: 960px) and (hover: hover)').matches);
    if (shouldFocus) {
      requestAnimationFrame(function () { focusAskInput(); });
    }
  }

  function applyAskQuery(raw) {
    var q = String(raw || '').trim();
    var hash = q ? '#/ask?q=' + encodeURIComponent(q) : '#/ask';
    if (location.hash !== hash) history.replaceState(null, '', hash);
    state.route = parseHash();
    var clearBtn = $('#askClear');
    if (clearBtn) clearBtn.hidden = !q;
    updateAskResults(q);
  }

  function submitAsk() {
    var input = $('#askInput');
    if (!input) return;
    clearTimeout(state.askTimer);
    applyAskQuery(input.value);
  }

  function clearAsk(focus) {
    var input = $('#askInput');
    if (input) {
      input.value = '';
      if (focus) input.focus();
    }
    clearTimeout(state.askTimer);
    applyAskQuery('');
  }

  /* ------------------------------------------------------------------ */
  /* ME                                                                  */
  /* ------------------------------------------------------------------ */

  function renderMe() {
    var d = state.data;
    var profile = d.profile;
    var stats = d.stats;
    var excludedText = d.excluded.map(esc).join(' · ');

    var links = [
      {
        icon: 'repo', title: 'GitHub 主页', sub: 'github.com/Languangxun', href: profile.github, external: true
      },
      {
        icon: 'chat', title: 'Telegram', sub: profile.telegram_handle, href: profile.telegram, external: true
      },
      {
        icon: 'terminal', title: '本站源码', sub: 'Languangxun/Languangxun.github.io', href: profile.repo, external: true
      },
      {
        icon: 'doc', title: '公开文档索引', sub: stats.docs + ' DOCS / ' + stats.repos + ' REPOS', href: '#/docs', external: false
      }
    ];

    var linkRows = links.map(function (item, index) {
      var attrs = item.external ? ' target="_blank" rel="noopener noreferrer"' : '';
      return '<li class="rank-row link-row">' +
        '<a class="row-link" href="' + esc(item.href) + '"' + attrs + '>' +
        '<span class="row-num" aria-hidden="true">' + pad2(index + 1) + '</span>' +
        '<span class="row-ico">' + iconSvg(item.icon) + '</span>' +
        '<span class="link-main"><span class="link-title">' + esc(item.title) + '</span><span class="link-sub">' + esc(item.sub) + '</span></span>' +
        '<span class="link-go" aria-hidden="true"><span class="go-hint">&lt;GO&gt;</span>' + iconSvg('arrow-up-right', item.external ? 'ico-sm' : 'ico-sm') + '</span>' +
        '</a></li>';
    }).join('');

    linkRows += '<li class="rank-row link-row">' +
      '<button class="row-link copy-row" type="button" data-copy="' + esc(profile.qq) + '">' +
      '<span class="row-num" aria-hidden="true">' + pad2(links.length + 1) + '</span>' +
      '<span class="row-ico">' + iconSvg('at') + '</span>' +
      '<span class="link-main"><span class="link-title">QQ</span><span class="link-sub">' + esc(profile.qq) + ' · 点击复制</span></span>' +
      '<span class="link-go" aria-hidden="true"><span class="go-hint">COPY</span>' + iconSvg('copy', 'ico-sm') + '</span>' +
      '</button></li>';

    $('#view').innerHTML = '<section class="view view-me" aria-label="个人档案">' +
      '<div class="me-head">' +
        '<span class="avatar-box avatar-box-lg"><span class="avatar-fallback" aria-hidden="true">獨</span><img class="me-avatar" src="' + esc(profile.avatar) + '" width="76" height="76" alt="Languangxun 的 GitHub 头像" loading="eager" referrerpolicy="no-referrer" onerror="this.remove()"></span>' +
        '<div class="me-id">' +
          '<div class="me-handle">' + esc(profile.handle) + '</div>' +
          '<h1 class="me-name">' + esc(profile.name) + '<span class="en">' + esc(profile.en) + '</span></h1>' +
          '<div class="me-bio">' + esc(profile.bio) + '<span class="tag"> / ' + esc(profile.tagline) + '</span></div>' +
        '</div>' +
      '</div>' +
      '<div class="field-table" role="group" aria-label="档案字段">' +
        '<div class="field-row"><div class="field-k">身份</div><div class="field-v"><span class="strong">量化研究者</span> / 独立开发者</div></div>' +
        '<div class="field-row"><div class="field-k">坐标</div><div class="field-v">' + esc(profile.location) + '</div></div>' +
        '<div class="field-row"><div class="field-k">状态</div><div class="field-v"><span class="status-dot" aria-hidden="true"></span><span class="strong">公开收录</span> · 仅 GitHub 公开仓库</div></div>' +
        '<div class="field-row"><div class="field-k">GitHub</div><div class="field-v"><span class="strong">@Languangxun</span> · <span class="mono">' + esc(profile.joined) + '</span> 加入</div></div>' +
        '<div class="field-row"><div class="field-k">文档源</div><div class="field-v"><span class="strong">' + stats.repos + ' 个公开仓库</span><span class="bar-sep">/</span><span class="excluded">排除 ' + excludedText + '</span></div></div>' +
        '<div class="field-row"><div class="field-k">索引更新</div><div class="field-v"><span class="mono">' + esc(d.generated) + '</span> · <span class="mono">' + stats.docs + '</span> 篇 / <span class="mono">' + kfmt(stats.words) + '</span> 字词</div></div>' +
        '<div class="field-row"><div class="field-k">数据口径</div><div class="field-v">GitHub Public Repos · README / 技术文档 / 研究报告</div></div>' +
      '</div>' +
      '<section class="sec" aria-labelledby="links-title">' +
        '<div class="sec-head"><h2 class="sec-title" id="links-title"><span class="sec-en">LINKS</span><span>快捷入口</span></h2><span class="sec-note">OPEN · <span class="mono">GO</span></span></div>' +
        '<ol class="rank-list">' + linkRows + '</ol>' +
      '</section>' +
      '<div class="key-legend" aria-label="键位图例">' +
        '<span class="legend-item"><span class="keycap keycap-yellow keycap-sm">1</span>分区</span>' +
        '<span class="legend-item"><span class="keycap keycap-go keycap-sm">GO</span>执行</span>' +
        '<span class="legend-item"><span class="keycap keycap-cancel keycap-sm">CANCEL</span>返回</span>' +
        '<span class="legend-note">键盘 <span class="mono">1–4</span> 切换页面 · <span class="mono">/</span> 聚焦检索 · <span class="mono">ESC</span> 清除/返回</span>' +
      '</div>' +
      '<div class="me-foot"><span class="me-sig">' + esc(profile.signature) + '</span><span class="me-ver"><span class="v">' + esc(profile.version) + '</span> · OPEN DOCS · ' + esc(d.generated) + '</span></div>' +
      '</section>';
  }

  /* ------------------------------------------------------------------ */
  /* Copy + toast + events                                               */
  /* ------------------------------------------------------------------ */

  function showToast(message) {
    var toast = $('#toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('is-show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { toast.classList.remove('is-show'); }, 1700);
  }

  function fallbackCopy(text, done) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch (err) { /* noop */ }
    document.body.removeChild(ta);
  }

  function copyText(text) {
    var done = function () { showToast('已复制：' + text); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () { fallbackCopy(text, done); });
    } else {
      fallbackCopy(text, done);
    }
  }

  function bindEvents() {
    var cmdForm = $('#cmdForm');
    var cmdInput = $('#cmdInput');
    if (cmdForm) cmdForm.addEventListener('submit', onCmdSubmit);
    if (cmdInput) {
      cmdInput.addEventListener('input', syncCmdWidth);
      cmdInput.addEventListener('focus', function () {
        var current = (VIEW_META[state.route.name] || VIEW_META.top).code;
        if (cmdInput.value === current) {
          try { cmdInput.select(); } catch (err) { /* noop */ }
        }
      });
    }

    var view = $('#view');

    view.addEventListener('submit', function (event) {
      if (event.target && event.target.id === 'askForm') {
        event.preventDefault();
        submitAsk();
      }
    });

    view.addEventListener('input', function (event) {
      if (!event.target || event.target.id !== 'askInput') return;
      var value = event.target.value;
      var clearBtn = $('#askClear');
      if (clearBtn) clearBtn.hidden = !value.trim();
      clearTimeout(state.askTimer);
      state.askTimer = setTimeout(function () { applyAskQuery(value); }, 220);
    });

    view.addEventListener('click', function (event) {
      var target = event.target;
      if (!target || !target.closest) return;
      var clear = target.closest('#askClear, [data-ask-clear]');
      if (clear) {
        event.preventDefault();
        clearAsk(true);
        return;
      }
      var copy = target.closest('[data-copy]');
      if (copy) {
        event.preventDefault();
        copyText(copy.getAttribute('data-copy') || '');
      }
    });

    view.addEventListener('change', function (event) {
      if (!event.target || event.target.id !== 'docSort') return;
      var selected = normSort(event.target.value);
      history.replaceState(null, '', buildDocsHash(normCat(state.route.params.get('cat') || 'all'), normProject(state.route.params.get('project') || 'all'), selected));
      state.route = parseHash();
      renderDocs(state.route);
    });

    window.addEventListener('hashchange', function () { handleRouteChange(); });

    window.addEventListener('keydown', function (event) {
      var target = event.target;
      var tag = target && target.tagName ? target.tagName.toLowerCase() : '';
      var typing = tag === 'input' || tag === 'textarea' || tag === 'select' || (target && target.isContentEditable);
      var key = event.key;
      if (key === 'Escape') {
        if (target && target.id === 'cmdInput') {
          event.preventDefault();
          resetCmdInput();
          target.blur();
          return;
        }
        if (target && target.id === 'askInput') {
          event.preventDefault();
          if (target.value) clearAsk(true);
          else target.blur();
          return;
        }
        return;
      }
      if (typing || event.ctrlKey || event.metaKey || event.altKey) return;
      if (TAB_BY_KEY[key]) {
        event.preventDefault();
        go(TAB_BY_KEY[key]);
        return;
      }
      if (key === '/') {
        event.preventDefault();
        if (state.route.name === 'ask') {
          focusAskInput();
        } else {
          state.pendingFocusAsk = true;
          go('#/ask');
        }
      }
    });
  }

  function init() {
    bindEvents();
    fetch(DATA_URL)
      .then(function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      })
      .then(function (data) {
        state.data = data;
        renderTape();
        handleRouteChange();
        // Warm the local search index once the terminal is idle.
        var warm = function () { loadSearchIndex().catch(function () { /* handled on ASK */ }); };
        if ('requestIdleCallback' in window) requestIdleCallback(warm, { timeout: 1800 });
        else setTimeout(warm, 900);
      })
      .catch(function (err) {
        var view = $('#view');
        if (!view) return;
        view.innerHTML = '<section class="view"><div class="empty-state"><div class="empty-code">&gt; LOAD ERROR</div><p>无法载入站点数据（' + esc(err && err.message ? err.message : 'network error') + '）。</p><a class="btn-line" href="/"><span class="mono">TOP</span> 重新载入 <span class="keycap keycap-go">GO</span></a></div></section>';
      });
  }

  init();
})();
