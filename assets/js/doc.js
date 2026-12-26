/* Document reader enhancements: progress bar, TOC scroll-spy, code copy,
   image figures, and keyboard shortcuts. Progressive enhancement only. */
(function () {
  'use strict';

  var article = document.querySelector('.doc-article');
  if (!article) return;
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var progress = document.getElementById('readProgress');
  var tocLinks = Array.prototype.slice.call(document.querySelectorAll('[data-toc]'));
  var headings = tocLinks.map(function (link) {
    return document.getElementById(link.getAttribute('data-toc'));
  }).filter(Boolean);
  var ticking = false;

  /* Wrap every content image in a terminal figure with a caption and a
     link to the full-size original. */
  Array.prototype.slice.call(article.querySelectorAll('.prose img')).forEach(function (img) {
    if (img.closest('figure')) return;
    var src = img.getAttribute('src');
    if (!src) return;
    var alt = (img.getAttribute('alt') || '').trim();
    var parent = img.parentElement;
    var host = img;
    if (parent && parent.tagName === 'A') {
      var grand = parent.parentElement;
      host = (grand && grand.tagName === 'P' && grand.children.length === 1) ? grand : parent;
    } else if (parent && parent.tagName === 'P' && parent.children.length === 1) {
      host = parent;
    }

    var figure = document.createElement('figure');
    var link = document.createElement('a');
    link.href = src;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.setAttribute('aria-label', alt ? '查看原图：' + alt : '查看原图');

    // Insert the empty figure before moving the image into it, otherwise
    // replacing an image with an ancestor figure would re-parent the host.
    if (host.parentNode) {
      host.parentNode.insertBefore(figure, host);
      link.appendChild(img);
      figure.appendChild(link);
      if (alt) {
        var caption = document.createElement('figcaption');
        caption.textContent = alt;
        figure.appendChild(caption);
      }
      if (host !== img) host.parentNode.removeChild(host);
    }
  });

  /* Copy buttons for fenced code blocks. */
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

  Array.prototype.slice.call(article.querySelectorAll('.prose .hl')).forEach(function (block) {
    var code = block.querySelector('pre code') || block.querySelector('pre');
    if (!code) return;
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'code-copy';
    button.textContent = 'COPY';
    button.title = '复制代码';
    button.addEventListener('click', function () {
      var text = code.innerText || code.textContent || '';
      var done = function () {
        button.textContent = 'COPIED';
        button.classList.add('is-copied');
        setTimeout(function () {
          button.textContent = 'COPY';
          button.classList.remove('is-copied');
        }, 1400);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(function () { fallbackCopy(text, done); });
      } else {
        fallbackCopy(text, done);
      }
    });
    block.appendChild(button);
  });

  /* TOC links: smooth scroll and collapse the mobile drawer. */
  tocLinks.forEach(function (link) {
    link.addEventListener('click', function (event) {
      var id = link.getAttribute('data-toc');
      var target = id ? document.getElementById(id) : null;
      if (!target) return;
      event.preventDefault();
      target.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
      var details = link.closest('.toc-collapse');
      if (details) details.removeAttribute('open');
      if (history.replaceState) history.replaceState(null, '', '#' + encodeURIComponent(id));
    });
  });

  function update() {
    ticking = false;
    var scrollY = window.scrollY || window.pageYOffset || 0;
    if (progress) {
      var start = article.offsetTop - 90;
      var span = Math.max(1, article.offsetHeight - window.innerHeight + 90);
      var ratio = Math.max(0, Math.min(1, (scrollY - start) / span));
      progress.style.width = (ratio * 100).toFixed(2) + '%';
    }
    if (headings.length) {
      var activeId = headings[0].id;
      for (var i = 0; i < headings.length; i += 1) {
        if (headings[i].getBoundingClientRect().top <= 128) activeId = headings[i].id;
        else break;
      }
      tocLinks.forEach(function (link) {
        var active = link.getAttribute('data-toc') === activeId;
        link.classList.toggle('is-active', active);
        if (active) link.setAttribute('aria-current', 'location');
        else link.removeAttribute('aria-current');
      });
    }
  }

  function requestUpdate() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(update);
  }

  window.addEventListener('scroll', requestUpdate, { passive: true });
  window.addEventListener('resize', requestUpdate);
  update();

  /* Keyboard: "/" jumps to local search, Escape returns to the library. */
  window.addEventListener('keydown', function (event) {
    var target = event.target;
    var tag = target && target.tagName ? target.tagName.toLowerCase() : '';
    var typing = tag === 'input' || tag === 'textarea' || tag === 'select' || (target && target.isContentEditable);
    if (typing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === '/') {
      event.preventDefault();
      window.location.href = '/#/ask';
    } else if (event.key === 'Escape') {
      event.preventDefault();
      window.location.href = '/#/docs';
    }
  });
})();
