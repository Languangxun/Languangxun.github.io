#!/usr/bin/env python3
"""Build the 獨白 document terminal static site.

The script mirrors selected Markdown documents from public GitHub repositories,
renders them into terminal-styled static pages, and emits the JSON payloads
used by the single-page terminal shell (index.html).

Usage:
    python scripts/build_site.py --sources path/to/extracted/repos
    python scripts/build_site.py --fetch
    python scripts/build_site.py --sources ... --refresh

Dependencies: Python 3.10+, markdown, Pygments.
"""

from __future__ import annotations

import argparse
import datetime as dt
import html
import json
import math
import posixpath
import re
import shutil
import sys
import tarfile
import tempfile
import time
import urllib.parse
import urllib.request
from pathlib import Path

import markdown

sys.path.insert(0, str(Path(__file__).resolve().parent))
import catalog  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "_cache" / "sources"
DOCS_OUT = ROOT / "docs"
DOC_IMG_OUT = ROOT / "assets" / "img" / "docs"
DATA_OUT = ROOT / "assets" / "data"
SITEMAP_OUT = ROOT / "sitemap.xml"
ROBOTS_OUT = ROOT / "robots.txt"
NOT_FOUND_OUT = ROOT / "404.html"

TODAY = dt.date.today().isoformat()
AVATAR = catalog.AVATAR_URL
SITE_URL = catalog.SITE_URL

PROJECT_BY_ID = {p["id"]: p for p in catalog.PROJECTS}
CATEGORY_BY_NAME = {c["name"]: c for c in catalog.CATEGORIES}

# ---------------------------------------------------------------------------
# Source fetching (only needed when the local cache is empty)
# ---------------------------------------------------------------------------

selective_exts = {".md", ".markdown", ".png", ".jpg", ".jpeg", ".svg", ".gif", ".webp"}


def fetch_sources(dest: Path, refresh: bool = False) -> None:
    """Download public repository tarballs through codeload and extract docs."""
    dest.mkdir(parents=True, exist_ok=True)
    for project in catalog.PROJECTS:
        repo = project["repo"]
        branch = project["branch"]
        out = dest / repo
        if out.exists() and any(out.iterdir()) and not refresh:
            print(f"  = cache {repo}")
            continue
        if out.exists():
            shutil.rmtree(out)
        out.mkdir(parents=True, exist_ok=True)
        url = f"https://codeload.github.com/{catalog.GITHUB_USER}/{repo}/tar.gz/refs/heads/{branch}"
        print(f"  ↓ {repo} ({branch})")
        with tempfile.NamedTemporaryFile(suffix=".tar.gz", delete=False) as tmp:
            tmp_path = Path(tmp.name)
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "languangxun-site-builder"})
            with urllib.request.urlopen(req, timeout=180) as resp, open(tmp_path, "wb") as fh:
                shutil.copyfileobj(resp, fh)
            with tarfile.open(tmp_path, "r:gz") as tf:
                for member in tf:
                    if not member.isfile():
                        continue
                    parts = member.name.split("/", 1)
                    rel = parts[1] if len(parts) > 1 else ""
                    low = rel.lower()
                    ext = posixpath.splitext(low)[1]
                    if ext not in selective_exts or member.size > 3_000_000:
                        continue
                    if any(seg in low for seg in ("node_modules/", ".git/", "rag/corpus/")):
                        continue
                    if not (
                        ext in {".md", ".markdown"}
                        or rel.startswith(("docs/", "reports/", "assets/", "doc/", "paper/", "research/", "knowledge/", "figures/"))
                        or "/" not in rel
                    ):
                        continue
                    target = out / rel
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with tf.extractfile(member) as src, open(target, "wb") as fh:
                        shutil.copyfileobj(src, fh)
        finally:
            tmp_path.unlink(missing_ok=True)


# ---------------------------------------------------------------------------
# Text, emoji and icon helpers
# ---------------------------------------------------------------------------

# Every glyph listed here is replaced by one of our own terminal line icons.
EMOJI_TO_ICON = {
    "✅": "check",
    "✔": "check",
    "☑": "check",
    "✓": "check",
    "⚠️": "warn",
    "⚠": "warn",
    "❌": "cross",
    "✖": "cross",
    "✗": "cross",
    "★": "star",
    "⭐": "star",
    "✎": "edit",
    "✏️": "edit",
    "📝": "edit",
    "⚙️": "gear",
    "⚙": "gear",
    "⚡": "bolt",
    "🛑": "stop",
    "⛔": "stop",
    "🔹": "dot",
    "🔸": "dot",
}

ICON_ASCII = {
    "check": "[OK]",
    "warn": "[WARN]",
    "cross": "[NO]",
    "star": "[STAR]",
    "edit": "[EDIT]",
    "gear": "[GEAR]",
    "bolt": "[BOLT]",
    "stop": "[STOP]",
    "square": "[ ]",
    "dot": "[*]",
    "info": "[INFO]",
}

ICON_CLASS = {
    "check": "bi-ok",
    "cross": "bi-no",
    "warn": "bi-warn",
}

EMOJI_SEQ_RE = re.compile(
    "(?:[\U0001f000-\U0001faff\u2600-\u27bf\u2b00-\u2bff\u2300-\u23ff]|\ufe0f|\u200d|\u20e3)+"
)
ICON_TOKEN_RE = re.compile(r"@@icon:([a-z0-9-]+)@@")
TASK_RE = re.compile(r"^(\s*[-*+]\s+)\[([ xX])\]\s+")


def icon_for_glyph(seq: str) -> str:
    if seq in EMOJI_TO_ICON:
        return EMOJI_TO_ICON[seq]
    bare = seq.replace("\ufe0f", "").replace("\u200d", "")
    if bare in EMOJI_TO_ICON:
        return EMOJI_TO_ICON[bare]
    return "info"


def replace_emoji_in_text(text: str, ascii_only: bool) -> str:
    def repl(match: re.Match) -> str:
        icon = icon_for_glyph(match.group(0))
        if ascii_only:
            return ICON_ASCII.get(icon, "[*]")
        return f"@@icon:{icon}@@"

    return EMOJI_SEQ_RE.sub(repl, text)


def preprocess_markdown_icons(raw: str) -> str:
    """Replace colourful emoji with our own line-icon tokens.

    Fenced code and inline code keep ASCII markers so that code stays valid.
    """
    lines = raw.splitlines(keepends=True)
    out: list[str] = []
    fence: str | None = None
    fence_len = 0
    for line in lines:
        bare = line.rstrip("\r\n")
        m = re.match(r"^\s*(`{3,}|~{3,})", bare)
        if m:
            marker = m.group(1)
            if fence is None:
                fence = marker[0]
                fence_len = len(marker)
            elif marker[0] == fence and len(marker) >= fence_len and bare.strip() == marker:
                fence = None
                fence_len = 0
            out.append(replace_emoji_in_text(line, ascii_only=True))
            continue
        if fence is not None:
            out.append(replace_emoji_in_text(line, ascii_only=True))
            continue
        # Task list checkboxes become redrawn line icons as well.
        tm = TASK_RE.match(line)
        if tm:
            icon = "check" if tm.group(2).lower() == "x" else "square"
            line = f"{tm.group(1)}@@icon:{icon}@@ {line[tm.end():]}"
        # Protect inline code spans from SVG injection.
        parts = re.split(r"(`+[^`]*`+)", line)
        for i, part in enumerate(parts):
            if part.startswith("`") and part.endswith("`") and len(part) >= 2:
                parts[i] = replace_emoji_in_text(part, ascii_only=True)
            else:
                parts[i] = replace_emoji_in_text(part, ascii_only=False)
        out.append("".join(parts))
    return "".join(out)


def replace_icon_tokens(rendered: str) -> str:
    """Turn @@icon:name@@ tokens in HTML text nodes into inline SVG icons."""
    def repl(match: re.Match) -> str:
        if match.group(1) is not None:
            return match.group(1)
        name = match.group(2)
        extra = ICON_CLASS.get(name, "")
        cls = f"bi bi-{name}" + (f" {extra}" if extra else "")
        return (
            f'<svg class="{cls}" aria-hidden="true">'
            f'<use href="/assets/img/icons.svg#i-{name}"></use></svg>'
        )

    # HTML tags are passed through untouched; only text nodes are converted.
    return re.sub(r"(<[^>]+>)|@@icon:([a-z0-9-]+)@@", repl, rendered)


def strip_md_inline(text: str) -> str:
    text = re.sub(r"@@icon:[a-z0-9-]+@@", "", text)
    text = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"<[^>]+>", "", text)
    text = text.replace("`", "")
    text = re.sub(r"(\*\*|__)(.*?)\1", r"\2", text)
    text = re.sub(r"(?<!\w)(\*|_)(.*?)\1(?!\w)", r"\2", text)
    text = html.unescape(text)
    text = EMOJI_SEQ_RE.sub("", text)
    return re.sub(r"\s+", " ", text).strip()


def strip_tags(value: str) -> str:
    value = re.sub(r"<script\b.*?</script>", " ", value, flags=re.S | re.I)
    value = re.sub(r"<style\b.*?</style>", " ", value, flags=re.S | re.I)
    value = re.sub(r"<[^>]+>", " ", value)
    value = html.unescape(value)
    value = value.replace("\u200b", "").replace("\ufeff", "")
    return re.sub(r"\s+", " ", value).strip()


EMAIL_RE = re.compile(r"(?i)[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.(?:com|cn|net|org|io|me|top|xyz|tech|dev|app|edu|gov|co)\b")
SAFE_EMAIL_DOMAINS = (
    "example.com", "example.org", "example.net", "test.com", "github.com",
    "users.noreply.github.com", "localhost", "email.com",
)


def sanitize(text: str) -> str:
    """Remove private paths, hosts, contact data and token-like secrets."""
    text = re.sub(r"(?<![\w.])/home/[A-Za-z0-9_.\-]+/", "~/", text)
    text = re.sub(
        r"\b(?:10|192\.168|172\.(?:1[6-9]|2\d|3[01]))(?:\.\d{1,3}){2,3}\b",
        "<内网IP>",
        text,
    )
    text = re.sub(
        r"\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])(?:\.\d{1,3}){2}\b",
        "<内网IP>",
        text,
    )
    text = re.sub(
        r"\b[a-zA-Z0-9][a-zA-Z0-9-]*(?:\.[a-zA-Z0-9-]+)*\.ts\.net\b",
        "<Tailscale域名>",
        text,
    )

    def email_repl(match: re.Match) -> str:
        addr = match.group(0)
        domain = addr.rsplit("@", 1)[-1].lower()
        if any(domain == d or domain.endswith("." + d) for d in SAFE_EMAIL_DOMAINS):
            return addr
        return "<邮箱>"

    text = EMAIL_RE.sub(email_repl, text)
    text = re.sub(r"(?<!\d)1[3-9]\d{9}(?!\d)", "<手机号>", text)
    text = re.sub(r"((?:密码|口令)\s*)`[^`\n]+`", r"\1***", text)
    text = re.sub(
        r"(?im)^([ \t]*(?:password|passwd|token|api[_-]?key|secret)[ \t]*[:=])[ \t]*\S+.*$",
        r"\1 ***",
        text,
    )
    text = re.sub(r"\b(?:sk|gho|ghp|ghu|ghs|ghr)_[A-Za-z0-9_\-]{16,}\b", "***", text)
    return text


def extract_title_and_body(raw: str, keep_lead_h1: bool = False) -> tuple[str | None, str]:
    """Find the first real H1 (outside code fences), remove it when it is the
    document title, and demote any remaining H1 headings to H2."""
    lines = raw.splitlines(keepends=True)
    fence: str | None = None
    fence_len = 0
    first_idx: int | None = None
    first_text: str | None = None
    for i, line in enumerate(lines):
        bare = line.rstrip("\r\n")
        m = re.match(r"^\s*(`{3,}|~{3,})", bare)
        if m:
            marker = m.group(1)
            if fence is None:
                fence = marker[0]
                fence_len = len(marker)
            elif marker[0] == fence and len(marker) >= fence_len and bare.strip() == marker:
                fence = None
                fence_len = 0
            continue
        if fence is not None:
            continue
        hm = re.match(r"^#\s+(.+?)\s*#*\s*$", bare)
        if hm:
            first_idx = i
            first_text = strip_md_inline(hm.group(1))
            break
    if first_idx is not None and not keep_lead_h1:
        lines.pop(first_idx)
    # Demote remaining real H1s to H2.
    out: list[str] = []
    fence = None
    fence_len = 0
    for line in lines:
        bare = line.rstrip("\r\n")
        m = re.match(r"^\s*(`{3,}|~{3,})", bare)
        if m:
            marker = m.group(1)
            if fence is None:
                fence = marker[0]
                fence_len = len(marker)
            elif marker[0] == fence and len(marker) >= fence_len and bare.strip() == marker:
                fence = None
                fence_len = 0
            out.append(line)
            continue
        if fence is None and re.match(r"^#\s+\S", line):
            line = "#" + line
        out.append(line)
    return first_text, "".join(out)


TOC_HEADING_RE = re.compile(r"^#{2,3}\s+(?:目录|目錄|Table of Contents|TOC)\s*#*\s*$", re.I)
TOC_ITEM_RE = re.compile(r"^(?:[-*+]|\d+[.)])\s+")


def strip_manual_toc(raw: str) -> str:
    """Drop an in-document '目录' block: the terminal supplies its own TOC."""
    lines = raw.splitlines(keepends=True)
    out: list[str] = []
    i = 0
    fence: str | None = None
    fence_len = 0
    while i < len(lines):
        line = lines[i]
        bare = line.rstrip("\r\n")
        m = re.match(r"^\s*(`{3,}|~{3,})", bare)
        if m:
            marker = m.group(1)
            if fence is None:
                fence, fence_len = marker[0], len(marker)
            elif marker[0] == fence and len(marker) >= fence_len and bare.strip() == marker:
                fence, fence_len = None, 0
            out.append(line)
            i += 1
            continue
        if fence is None and TOC_HEADING_RE.match(bare.strip()):
            j = i + 1
            consumed = 0
            while j < len(lines):
                s = lines[j].strip()
                if s == "" or TOC_ITEM_RE.match(s) or s in ("---", "***", "___"):
                    j += 1
                    consumed += 1
                    continue
                break
            if consumed:
                i = j
                continue
        out.append(line)
        i += 1
    return "".join(out)


def auto_summary(raw: str, plain: str, max_len: int = 92) -> str:
    lines = raw.splitlines()
    fence = False
    para: list[str] = []
    meta_re = re.compile(r"^(?:生成时间|日期|版本|审计对象|范围|口径|数据区间|更新时间|项目)[：:]")
    for line in lines:
        stripped = line.strip()
        if re.match(r"^\s*(```|~~~)", line):
            fence = not fence
            if para:
                break
            continue
        if fence:
            continue
        if not stripped:
            if para:
                break
            continue
        if not para and (meta_re.match(stripped) or stripped.startswith("`#")):
            continue
        if not para and (
            stripped.startswith(("#", "![", "[![", "<", ">", "|", "---", "===", "```"))
            or stripped.startswith(("- ", "* ", "1. "))
        ):
            if stripped.startswith(("- ", "* ")) and not stripped.startswith("- ["):
                # Accept a leading bullet only if it looks like plain prose.
                para.append(stripped[2:])
                continue
            continue
        if stripped.startswith("|") or stripped.startswith("#"):
            if para:
                break
            continue
        para.append(stripped.lstrip("> ").strip())
        if sum(len(x) for x in para) > max_len * 2:
            break
    text = strip_md_inline(" ".join(para))
    if not text:
        text = strip_md_inline(plain)
    if len(text) > max_len:
        cut = text[:max_len]
        # Prefer cutting at a sensible boundary.
        for sep in ("。", "；", "，", ". ", "！", "？"):
            pos = cut.rfind(sep)
            if pos >= max_len * 0.55:
                cut = cut[: pos + (1 if sep not in (". ",) else 0)]
                break
        text = cut.rstrip("，、；：,;: ") + "…"
    return text


def count_words(text: str) -> int:
    cjk = len(re.findall(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]", text))
    latin = len(re.findall(r"[A-Za-z0-9_]+(?:['’\-][A-Za-z0-9_]+)*", text))
    return cjk + latin


def format_kb(num_bytes: int) -> float:
    return round(num_bytes / 1024.0, 1)


# ---------------------------------------------------------------------------
# Markdown rendering
# ---------------------------------------------------------------------------


def github_slugify(value: str, separator: str) -> str:
    """GitHub-like anchor slugs that keep CJK characters.

    Example: "1. 总体流程" -> "1-总体流程"; "2. 数据层" -> "2-数据层".
    """
    value = re.sub(r"<[^>]+>", "", value)
    value = html.unescape(value)
    value = value.strip().lower()
    value = re.sub(r"[^\w\u3400-\u4dbf\u4e00-\u9fff\s\-]", "", value)
    value = re.sub(r"\s+", separator, value)
    value = re.sub(r"-{2,}", separator, value)
    return value.strip(separator) or "section"


def make_markdown() -> markdown.Markdown:
    return markdown.Markdown(
        extensions=[
            "extra",
            "sane_lists",
            "toc",
            "codehilite",
        ],
        extension_configs={
            "toc": {
                "slugify": github_slugify,
                "toc_depth": "2-4",
                "permalink": False,
                "title": "目录",
            },
            "codehilite": {
                "css_class": "hl",
                "guess_lang": False,
                "linenums": False,
                "use_pygments": True,
                "pygments_style": "monokai",
                "noclasses": False,
            },
        },
        output_format="html5",
    )


def clean_toc_name(name: str) -> str:
    name = re.sub(r"@@icon:[a-z0-9-]+@@", "", name)
    name = re.sub(
        r'<svg\b[^>]*>.*?</svg>', "", name, flags=re.S
    )
    name = strip_tags(name)
    name = re.sub(r"\s+", " ", name).strip()
    return name or "章节"


def _toc_entries(tokens: list[dict], out: list[dict]) -> list[dict]:
    for token in tokens:
        level = token.get("level")
        if level in (2, 3, 4):
            out.append({"level": level, "id": token.get("id", ""), "name": clean_toc_name(token.get("name", ""))})
        children = token.get("children") or []
        if children:
            _toc_entries(children, out)
    return out


def _select_toc(items: list[dict]) -> list[dict]:
    has_l2 = any(item["level"] == 2 for item in items)
    l3_count = sum(1 for item in items if item["level"] == 3)
    # Reports that start at H3 and use H4 for sections (e.g. backtest reports)
    # get a useful TOC; long documents with H2/H3 keep H4 out of the outline.
    if not has_l2 and l3_count <= 3:
        return [item for item in items if item["level"] in (3, 4)]
    return [item for item in items if item["level"] in (2, 3)]


def flatten_toc(tokens: list[dict]) -> list[dict]:
    return _select_toc(_toc_entries(tokens, []))


def fallback_toc_from_html(rendered: str) -> list[dict]:
    items: list[dict] = []
    for m in re.finditer(r'<(h[234])\b[^>]*\bid="([^"]+)"[^>]*>(.*?)</\1>', rendered, flags=re.S | re.I):
        items.append(
            {
                "level": int(m.group(1)[1]),
                "id": html.unescape(m.group(2)),
                "name": clean_toc_name(m.group(3)),
            }
        )
    return _select_toc(items)


# ---------------------------------------------------------------------------
# Link and image rewriting
# ---------------------------------------------------------------------------


def is_external(url: str) -> bool:
    return bool(re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*:", url)) or url.startswith("//")


def resolve_source_file(src_dir: Path, repo: str, rel: str) -> Path | None:
    rel = rel.replace("\\", "/")
    if rel.startswith("/"):
        rel = rel.lstrip("/")
    norm = posixpath.normpath(rel)
    if norm.startswith("../") or norm == "..":
        return None
    cand = (src_dir / repo / norm).resolve()
    base = (src_dir / repo).resolve()
    try:
        cand.relative_to(base)
    except ValueError:
        return None
    return cand if cand.is_file() else None


def rewrite_images(rendered: str, doc: dict, src_dir: Path, image_cache: dict[str, str], warnings: list[str]) -> str:
    repo = doc["repo"]
    base = posixpath.dirname(doc["sourcePath"])
    src_root = (src_dir / repo).resolve()

    def repl_tag(match: re.Match) -> str:
        tag = match.group(0)
        sm = re.search(r"""\bsrc\s*=\s*(["'])(.*?)\1""", tag, flags=re.I | re.S)
        if not sm:
            return tag
        src = html.unescape(sm.group(2)).strip()
        new_src = src
        if not is_external(src) and not src.startswith("data:") and not src.startswith("#"):
            path_part, _, query = src.partition("?")
            path_only, _, frag = path_part.partition("#")
            rel = urllib.parse.unquote(path_only).replace("\\", "/")
            candidates = []
            if rel.startswith("/"):
                candidates.append(rel.lstrip("/"))
            else:
                candidates.append(posixpath.normpath(posixpath.join(base, rel)))
                candidates.append(posixpath.normpath(rel))
            found_rel: str | None = None
            for cand in candidates:
                if cand.startswith("../") or cand == "..":
                    continue
                src_file = (src_root / cand).resolve()
                try:
                    src_file.relative_to(src_root)
                except ValueError:
                    continue
                if src_file.is_file():
                    found_rel = cand
                    break
            if found_rel:
                key = f"{repo}/{found_rel}"
                if key not in image_cache:
                    target = (DOC_IMG_OUT / repo / found_rel).resolve()
                    try:
                        target.relative_to(DOC_IMG_OUT.resolve())
                    except ValueError:
                        warnings.append(f"skip unsafe image path {key}")
                        key = None
                    if key is not None:
                        target.parent.mkdir(parents=True, exist_ok=True)
                        shutil.copy2((src_root / found_rel), target)
                        image_cache[key] = "/assets/img/docs/" + urllib.parse.quote(key, safe="/")
                if key in image_cache:
                    new_src = image_cache[key]
                    if query:
                        new_src += "?" + query
                    if frag:
                        new_src += "#" + frag
            else:
                warnings.append(f"{doc['slug']}: image not found: {src}")
        if new_src != src:
            q = sm.group(1)
            tag = tag[: sm.start(0)] + f'src={q}{html.escape(new_src, quote=True)}{q}' + tag[sm.end(0):]
        tag = add_attr(tag, "loading", "lazy")
        tag = add_attr(tag, "decoding", "async")
        return tag

    return re.sub(r"<img\b[^>]*>", repl_tag, rendered, flags=re.I | re.S)


def add_attr(tag: str, attr: str, value: str) -> str:
    if re.search(rf"\b{re.escape(attr)}\s*=", tag, flags=re.I):
        return tag
    stripped = tag.rstrip()
    if stripped.endswith("/>"):
        return stripped[:-2].rstrip() + f' {attr}="{value}">'
    if stripped.endswith(">"):
        return stripped[:-1].rstrip() + f' {attr}="{value}">'
    return tag


def rewrite_links(rendered: str, doc: dict, doc_lookup: dict[tuple[str, str], dict], slug_lookup: dict[str, dict], src_dir: Path) -> str:
    repo = doc["repo"]
    branch = PROJECT_BY_ID[repo]["branch"]
    base = posixpath.dirname(doc["sourcePath"])
    src_root = src_dir / repo

    def repl_tag(match: re.Match) -> str:
        tag = match.group(0)
        hm = re.search(r"""\bhref\s*=\s*(["'])(.*?)\1""", tag, flags=re.I | re.S)
        if not hm:
            return tag
        href = html.unescape(hm.group(2)).strip()
        new_href = href
        internal = False
        if href and not is_external(href) and not href.startswith("#"):
            path_part, _, anchor = href.partition("#")
            path_only, _, query = path_part.partition("?")
            rel = urllib.parse.unquote(path_only).replace("\\", "/")
            if not rel:
                new_href = href
            elif rel.startswith("/docs/"):
                slug = rel.strip("/").split("/", 1)[1] if rel.strip("/").startswith("docs/") else ""
                if slug in slug_lookup:
                    new_href = f"/docs/{slug}/" + (f"#{anchor}" if anchor else "")
                    internal = True
                else:
                    new_href = href
            else:
                if rel.startswith("/"):
                    cand = posixpath.normpath(rel.lstrip("/"))
                else:
                    cand = posixpath.normpath(posixpath.join(base, rel))
                target_doc = doc_lookup.get((repo, cand))
                if target_doc:
                    new_href = f"/docs/{target_doc['slug']}/" + (f"#{anchor}" if anchor else "")
                    internal = True
                elif cand.startswith("../") or cand == "..":
                    new_href = href
                else:
                    kind = "tree" if (src_root / cand).is_dir() else "blob"
                    new_href = (
                        f"https://github.com/{catalog.GITHUB_USER}/{repo}/{kind}/{branch}/"
                        + urllib.parse.quote(cand, safe="/")
                    )
                    if anchor:
                        new_href += "#" + urllib.parse.quote(anchor, safe="-_")
                    if query:
                        new_href += "?" + query
        if new_href != href:
            q = hm.group(1)
            tag = tag[: hm.start(0)] + f'href={q}{html.escape(new_href, quote=True)}{q}' + tag[hm.end(0):]
        if not internal and re.match(r"^https?://", new_href):
            tag = add_attr(tag, "target", "_blank")
            rel_attr = re.search(r'\brel\s*=\s*"([^"]*)"', tag)
            if rel_attr:
                vals = rel_attr.group(1).split()
                if "noopener" not in vals:
                    vals.append("noopener")
                if "noreferrer" not in vals:
                    vals.append("noreferrer")
                tag = tag[: rel_attr.start(1)] + " ".join(vals) + tag[rel_attr.end(1):]
            else:
                tag = add_attr(tag, "rel", "noopener noreferrer")
        return tag

    return re.sub(r"<a\b[^>]*>", repl_tag, rendered, flags=re.I | re.S)


def wrap_tables(rendered: str) -> str:
    rendered = re.sub(r"<table(\s[^>]*)?>", lambda m: f'<div class="table-wrap"><table{m.group(1) or ""}>', rendered, flags=re.I)
    rendered = re.sub(r"</table>", "</table></div>", rendered, flags=re.I)
    return rendered


# ---------------------------------------------------------------------------
# Navigation and page templates
# ---------------------------------------------------------------------------

FN_ITEMS = [
    ("top", "TOP", "首页", "/#/top"),
    ("docs", "DOC", "文档", "/#/docs"),
    ("ask", "ASK", "检索", "/#/ask"),
    ("me", "ME", "档案", "/#/me"),
]

SPRITE = "/assets/img/icons.svg"


def icon(name: str, cls: str = "") -> str:
    c = f"ico {cls}".strip()
    return f'<svg class="{c}" aria-hidden="true"><use href="{SPRITE}#i-{name}"></use></svg>'


def fnbar(active: str) -> str:
    items = []
    for i, (key, code, zh, href) in enumerate(FN_ITEMS, 1):
        cls = "fn-item is-active" if key == active else "fn-item"
        aria = ' aria-current="page"' if key == active else ""
        items.append(
            f'<a class="{cls}" href="{href}"{aria}>'
            f'<span class="fn-top"><span class="fn-num mono">{i}</span><span class="fn-code mono">{code}</span></span>'
            f'<span class="fn-zh">{zh}</span></a>'
        )
    return (
        '<nav class="fnbar" aria-label="功能键导航"><div class="fnbar-inner">'
        + "".join(items)
        + "</div></nav>"
    )


def market_tape() -> str:
    return (
        '<div class="tape-window market-tape" id="tapeWindow" aria-label="全球市场行情">\n'
        '  <div class="tape-track" id="tapeTrack">\n'
        '    <div class="tape-group"><span class="tape-item tape-loading"><span class="mono">MARKET DATA</span> · 行情载入中…</span></div>\n'
        '  </div>\n'
        '</div>'
    )


def render_toc_list(toc: list[dict]) -> str:
    if not toc:
        return '<p class="toc-empty">本文没有二级标题。</p>'
    n = 0
    parts: list[str] = ['<ol class="toc-list">']
    for item in toc:
        if item["level"] == 2:
            n += 1
            num = f"{n:02d}"
            cls = "toc-l2"
        elif item["level"] == 3:
            num = "·"
            cls = "toc-l3"
        else:
            num = "·"
            cls = "toc-l4"
        parts.append(
            f'<li class="{cls}"><a href="#{html.escape(item["id"], quote=True)}" data-toc="{html.escape(item["id"], quote=True)}">'
            f'<span class="toc-n mono">{num}</span><span class="toc-t">{html.escape(item["name"])}</span></a></li>'
        )
    parts.append("</ol>")
    return "".join(parts)


def render_spark_points(spark: list[float]) -> str:
    if not spark:
        spark = [0.5]
    n = len(spark)
    pts = []
    for i, v in enumerate(spark):
        x = 3 + (50 * i / max(1, n - 1))
        y = 19 - 16 * max(0.0, min(1.0, v))
        pts.append(f"{x:.1f},{y:.1f}")
    return " ".join(pts)


def html_page(
    *,
    title: str,
    description: str,
    body: str,
    body_class: str,
    head_extra: str = "",
    scripts: str = "",
) -> str:
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>{html.escape(title)}</title>
<meta name="description" content="{html.escape(description, quote=True)}">
<meta name="theme-color" content="#000000">
<meta name="color-scheme" content="dark">
<link rel="icon" type="image/jpeg" href="{AVATAR}">
<link rel="apple-touch-icon" href="{AVATAR}">
<link rel="stylesheet" href="/assets/css/style.css">
{head_extra}
</head>
<body class="{body_class}">
<a class="skip-link" href="#main-content">跳到主要内容</a>
{body}
{scripts}
</body>
</html>
"""


def render_doc_page(doc: dict, prev_doc: dict | None, next_doc: dict | None) -> str:
    project = PROJECT_BY_ID[doc["repo"]]
    category = CATEGORY_BY_NAME[doc["category"]]
    toc_desktop = render_toc_list(doc["toc"])
    toc_mobile = render_toc_list(doc["toc"])
    canonical = f"{SITE_URL}/docs/{doc['slug']}/"
    title = f"{doc['title']} · 獨白文档终端"
    description = doc["summary"]
    head_extra = (
        f'<link rel="canonical" href="{canonical}">\n'
        f'<meta property="og:type" content="article">\n'
        f'<meta property="og:title" content="{html.escape(doc["title"], quote=True)}">\n'
        f'<meta property="og:description" content="{html.escape(description, quote=True)}">\n'
        f'<meta property="og:url" content="{canonical}">\n'
        f'<meta property="og:image" content="{AVATAR}">\n'
        f'<meta name="twitter:card" content="summary">\n'
    )

    prev_html = (
        f'<a class="pn-link pn-prev" href="/docs/{prev_doc["slug"]}/">'
        f'<span class="pn-kicker"><span class="mono">PREV</span> 上一篇</span>'
        f'<span class="pn-title">{html.escape(prev_doc["title"])}</span></a>'
        if prev_doc
        else '<span class="pn-link pn-empty"><span class="pn-kicker"><span class="mono">PREV</span> 上一篇</span><span class="pn-title">已是第一篇</span></span>'
    )
    next_html = (
        f'<a class="pn-link pn-next" href="/docs/{next_doc["slug"]}/">'
        f'<span class="pn-kicker"><span class="mono">NEXT</span> 下一篇</span>'
        f'<span class="pn-title">{html.escape(next_doc["title"])}</span></a>'
        if next_doc
        else '<span class="pn-link pn-empty pn-next"><span class="pn-kicker"><span class="mono">NEXT</span> 下一篇</span><span class="pn-title">已是最后一篇</span></span>'
    )

    header = f"""
<header class="site-head">
  <div class="cmdbar cmdbar-static">
    <a class="cmdbar-link" href="/#/docs" aria-label="&gt; DOC &lt;GO&gt; GO 返回文档库">
      <span class="cmd-prompt mono" aria-hidden="true">&gt;</span>
      <span class="cmd-text mono">DOC</span>
      <span class="block-cursor" aria-hidden="true"></span>
      <span class="cmd-spacer"></span>
      <span class="cmd-go-hint mono" aria-hidden="true">&lt;GO&gt;</span>
      <span class="keycap keycap-go">GO</span>
    </a>
  </div>
  <div class="titlebar">
    <div class="tb-left">
      <span class="tb-code mono">DOC</span>
      <span class="tb-sep">/</span>
      <span class="tb-name">{html.escape(project["code"])} · {html.escape(doc["category"])}</span>
    </div>
    <div class="tb-right"><span class="mono">{html.escape(doc["updated"])}</span> · <span class="mono">{doc["readMin"]} MIN</span></div>
  </div>
  <div class="read-progress" aria-hidden="true"><span id="readProgress"></span></div>
</header>
"""

    article_head = f"""
      <header class="doc-head">
        <div class="doc-kicker">
          <span class="mono">DOC</span><span class="slash">/</span><span class="mono">{html.escape(project["code"])}</span><span class="slash">/</span><span class="zh">{html.escape(category["en"])} · {html.escape(doc["category"])}</span>
        </div>
        <h1 class="doc-title">{html.escape(doc["title"])}</h1>
        <div class="doc-meta">
          <span class="meta-item">{icon(project["icon"])}<span class="mono">{html.escape(project["code"])}</span><span class="meta-zh">{html.escape(project["name"])}</span></span>
          <span class="meta-sep">/</span>
          <span class="meta-item"><span class="mono">{html.escape(doc["updated"])}</span> 仓库更新</span>
          <span class="meta-sep">/</span>
          <span class="meta-item">约 <span class="mono">{doc["readMin"]}</span> 分钟</span>
          <span class="meta-sep">/</span>
          <span class="meta-item"><span class="mono">{doc["sizeKb"]:.1f}</span> KB</span>
          <span class="meta-sep">/</span>
          <span class="meta-item"><span class="mono">{doc["sections"]:02d}</span> 节</span>
        </div>
      </header>
      <details class="toc-collapse">
        <summary><span class="mono">TOC</span> 目录 <span class="toc-count">· <span class="mono">{len(doc["toc"]):02d}</span> 节</span></summary>
        {toc_mobile}
      </details>
"""

    sidebar = f"""
    <aside class="doc-side" aria-label="文档导航">
      <a class="back-link" href="/#/docs"><span class="keycap keycap-cancel">CANCEL</span><span>返回文档库</span></a>
      <div class="side-block">
        <div class="side-sec-head"><span class="mono">TOC</span><span class="zh">目录</span><span class="side-count mono">{len(doc["toc"]):02d}</span></div>
        {toc_desktop}
      </div>
      <div class="side-block side-help">
        <div class="side-sec-head"><span class="mono">KEYS</span><span class="zh">键位</span></div>
        <div class="side-keys">
          <span class="side-key"><span class="keycap keycap-go">GO</span> 打开原文</span>
          <span class="side-key"><span class="keycap keycap-cancel">CANCEL</span> 返回文档库</span>
        </div>
      </div>
    </aside>
"""

    source_bar = f"""
      <div class="source-bar">
        <div class="source-info">
          <div class="source-label"><span class="mono">SOURCE</span> 来源</div>
          <div class="source-text">同步自 GitHub 公开仓库 <a href="https://github.com/{catalog.GITHUB_USER}/{html.escape(project["repo"])}" target="_blank" rel="noopener noreferrer">{html.escape(project["repo"])}</a>，原始文件 <code>{html.escape(doc["sourcePath"])}</code>。</div>
        </div>
        <a class="source-go" href="{doc["sourceUrl"]}" target="_blank" rel="noopener noreferrer"><span>查看原文</span><span class="cmd-go-hint mono" aria-hidden="true">&lt;GO&gt;</span><span class="keycap keycap-go">GO</span></a>
      </div>
      <p class="doc-disclaimer">文档内容来自公开仓库，仅供量化研究与技术交流参考，不构成任何投资建议。市场有风险，决策需独立判断。</p>
      <nav class="pn-grid" aria-label="上下篇导航">
        {prev_html}
        {next_html}
      </nav>
"""

    main = f"""
<main class="doc-wrap" id="main-content">
  {sidebar}
  <article class="doc-article">
    {article_head}
    <div class="prose" id="doc-content">
      {doc["html"]}
    </div>
    <footer class="doc-foot">
      {source_bar}
    </footer>
  </article>
</main>
{fnbar("docs")}
"""

    body = header + market_tape() + "\n" + main
    scripts = '<script src="/assets/js/market.js" defer></script>\n<script src="/assets/js/doc.js" defer></script>'
    return html_page(
        title=title,
        description=description,
        body=body,
        body_class="doc-page",
        head_extra=head_extra,
        scripts=scripts,
    )


def render_redirect_page() -> str:
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>文档库 · 獨白文档终端</title>
<meta name="description" content="獨白文档终端：来自公开 GitHub 仓库的金融与技术文档。">
<meta name="theme-color" content="#000000">
<link rel="icon" type="image/jpeg" href="{AVATAR}">
<link rel="canonical" href="{SITE_URL}/#/docs">
<meta http-equiv="refresh" content="0; url=/#/docs">
<script>location.replace('/#/docs');</script>
<style>html,body{{margin:0;background:#000;color:#FB8B1E;font:14px/1.6 ui-monospace,Menlo,Consolas,monospace}}main{{padding:40px 20px}}a{{color:#FB8B1E}}</style>
</head>
<body>
<main>
<p>&gt; DOC <span style="display:inline-block;width:.55em;height:1em;background:#FB8B1E;vertical-align:-2px"></span></p>
<p>正在进入文档终端… <a href="/#/docs">/docs/ → 文档库</a></p>
</main>
</body>
</html>
"""


def render_404_page() -> str:
    body = f"""
<header class="site-head">
  <div class="cmdbar cmdbar-static">
    <a class="cmdbar-link" href="/" aria-label="&gt; 404 &lt;GO&gt; GO 返回首页">
      <span class="cmd-prompt mono" aria-hidden="true">&gt;</span>
      <span class="cmd-text mono">404</span>
      <span class="block-cursor" aria-hidden="true"></span>
      <span class="cmd-spacer"></span>
      <span class="cmd-go-hint mono" aria-hidden="true">&lt;GO&gt;</span>
      <span class="keycap keycap-go">GO</span>
    </a>
  </div>
  <div class="titlebar">
    <div class="tb-left"><span class="tb-code mono">ERR</span><span class="tb-sep">/</span><span class="tb-name">SIGNAL LOST</span></div>
    <div class="tb-right"><span class="mono">404</span> · NOT FOUND</div>
  </div>
</header>
{market_tape()}
<main class="lost-wrap" id="main-content">
  <div class="lost-kicker"><span class="mono">ERR 404</span> · 页面不存在</div>
  <h1 class="lost-title">SIGNAL LOST<span class="block-cursor" aria-hidden="true"></span></h1>
  <p class="lost-text">这条路由没有对应的文档。可能是旧链接已下线，或地址输入有误。</p>
  <div class="lost-actions">
    <a class="btn-line" href="/"><span class="mono">TOP</span> 返回首页 <span class="keycap keycap-go">GO</span></a>
    <a class="btn-line" href="/#/docs"><span class="mono">DOC</span> 浏览文档库 <span class="keycap keycap-yellow">1–4</span></a>
    <a class="btn-line" href="/#/ask"><span class="mono">ASK</span> 全文检索 <span class="keycap keycap-go">/</span></a>
  </div>
</main>
{fnbar("")}
"""
    return html_page(
        title="404 · SIGNAL LOST · 獨白文档终端",
        description="页面不存在 · 返回獨白文档终端。",
        body=body,
        body_class="lost-page",
        scripts='<script src="/assets/js/market.js" defer></script>',
    )


# ---------------------------------------------------------------------------
# Build pipeline
# ---------------------------------------------------------------------------


def build(sources: Path) -> None:
    started = time.time()
    docs = catalog.DOCS
    slugs = [d["slug"] for d in docs]
    if len(set(slugs)) != len(slugs):
        raise SystemExit("duplicate document slug in catalog")
    if any(p["repo"].lower() in {x.lower() for x in catalog.EXCLUDED_REPOS} for p in catalog.PROJECTS):
        raise SystemExit("excluded repository found in catalog")
    if any(d["repo"].lower() in {x.lower() for x in catalog.EXCLUDED_REPOS} for d in docs):
        raise SystemExit("excluded repository found in document catalog")

    # Clean generated outputs.
    if DOCS_OUT.exists():
        shutil.rmtree(DOCS_OUT)
    DOCS_OUT.mkdir(parents=True, exist_ok=True)
    if DOC_IMG_OUT.exists():
        shutil.rmtree(DOC_IMG_OUT)
    DOC_IMG_OUT.mkdir(parents=True, exist_ok=True)
    DATA_OUT.mkdir(parents=True, exist_ok=True)

    slug_lookup = {d["slug"]: d for d in docs}
    doc_lookup = {(d["repo"], d["path"]): d for d in docs}
    warnings: list[str] = []
    image_cache: dict[str, str] = {}
    built_docs: list[dict] = []
    search_docs: list[dict] = []

    print(f"Building {len(docs)} documents from {len(catalog.PROJECTS)} repositories…")
    for order, spec in enumerate(docs, 1):
        repo = spec["repo"]
        project = PROJECT_BY_ID[repo]
        src_file = sources / repo / spec["path"]
        if not src_file.is_file():
            raise SystemExit(f"missing source document: {src_file}")
        raw_original = src_file.read_text(encoding="utf-8")
        raw_bytes = len(raw_original.encode("utf-8"))
        source_title, body = extract_title_and_body(
            raw_original, keep_lead_h1=bool(spec.get("keep_lead_h1"))
        )
        body = strip_manual_toc(body)
        body = sanitize(body)
        body = preprocess_markdown_icons(body)

        md = make_markdown()
        rendered = md.convert(body)
        toc = flatten_toc(md.toc_tokens)
        if not toc:
            toc = fallback_toc_from_html(rendered)

        doc_ctx = {**spec, "source_path": spec["path"], "sourcePath": spec["path"]}
        rendered = replace_icon_tokens(rendered)
        rendered = rewrite_images(rendered, doc_ctx, sources, image_cache, warnings)
        rendered = rewrite_links(rendered, doc_ctx, doc_lookup, slug_lookup, sources)
        rendered = wrap_tables(rendered)

        plain = strip_tags(rendered)
        # Collapse excessive whitespace created by tags.
        plain = re.sub(r"[ \t]+", " ", plain)
        plain = re.sub(r"\s*\n\s*", " ", plain).strip()
        plain = EMOJI_SEQ_RE.sub("", plain).strip()
        if "@@icon:" in rendered or "@@icon:" in plain:
            warnings.append(f"{spec['slug']}: unresolved icon token")
        leftover_emoji = EMOJI_SEQ_RE.findall(rendered)
        if leftover_emoji:
            warnings.append(f"{spec['slug']}: leftover emoji {set(leftover_emoji)}")

        title = spec["title"] or source_title or spec["slug"]
        summary = spec["summary"] or auto_summary(
            extract_title_and_body(raw_original, keep_lead_h1=True)[1], plain
        )
        words = count_words(plain)
        read_min = max(1, int(round(words / 300)))
        h2_count = len(re.findall(r"<h2\b", rendered, flags=re.I))
        sections = h2_count if h2_count > 0 else len(toc)
        if sections == 0:
            sections = len(re.findall(r"<h[1-6]\b", rendered, flags=re.I)) or 1
        code_blocks = len(re.findall(r'<div class="hl">', rendered, flags=re.I)) + len(
            re.findall(r"<pre\b", rendered, flags=re.I)
        )

        # Section-size profile for row sparklines (real data from the document).
        if h2_count > 0:
            chunks = re.split(r"<h2\b", rendered, flags=re.I)
        else:
            chunks = re.split(r"<h[34]\b", rendered, flags=re.I)
        sizes = [count_words(strip_tags(c)) for c in chunks]
        sizes = [s for s in sizes if s > 0] or [words]
        if len(sizes) > 12:
            idx = [round(i * (len(sizes) - 1) / 11) for i in range(12)]
            sizes = [sizes[i] for i in idx]
        if len(sizes) == 1:
            spark = [0.62, 0.62]
        else:
            scaled = [math.sqrt(max(s, 1)) for s in sizes]
            lo, hi = min(scaled), max(scaled)
            if hi - lo < 1e-9:
                spark = [0.62] * len(scaled)
            else:
                spark = [round(0.12 + 0.88 * (v - lo) / (hi - lo), 3) for v in scaled]

        updated = (project["pushed_at"] or "")[:10] or TODAY
        source_url = (
            f"https://github.com/{catalog.GITHUB_USER}/{repo}/blob/{project['branch']}/"
            + urllib.parse.quote(spec["path"], safe="/")
        )
        category = CATEGORY_BY_NAME[spec["category"]]
        built = {
            "slug": spec["slug"],
            "title": title,
            "summary": summary,
            "repo": repo,
            "project": project["name"],
            "projectCode": project["code"],
            "projectTitle": project["title"],
            "category": spec["category"],
            "categoryId": category["id"],
            "categoryEn": category["en"],
            "icon": project["icon"],
            "tags": spec["tags"],
            "featured": bool(spec["featured"]),
            "order": order,
            "url": f"/docs/{spec['slug']}/",
            "sourcePath": spec["path"],
            "sourceUrl": source_url,
            "github": f"https://github.com/{catalog.GITHUB_USER}/{project['repo']}",
            "updated": updated,
            "sizeKb": format_kb(raw_bytes),
            "readMin": read_min,
            "words": words,
            "sections": sections,
            "toc": toc,
            "spark": spark,
            "html": rendered,
        }
        built_docs.append(built)
        search_docs.append(
            {
                "slug": spec["slug"],
                "title": title,
                "project": project["name"],
                "projectCode": project["code"],
                "projectTitle": project["title"],
                "category": spec["category"],
                "icon": project["icon"],
                "tags": spec["tags"],
                "url": f"/docs/{spec['slug']}/",
                "readMin": read_min,
                "sizeKb": format_kb(raw_bytes),
                "featured": bool(spec["featured"]),
                "t": title.lower(),
                "p": " ".join([project["name"], project["code"], project["title"], spec["category"], *spec["tags"]]).lower(),
                "h": " ".join(item["name"] for item in toc).lower(),
                "x": plain,
            }
        )

    # Render individual pages.
    for i, doc in enumerate(built_docs):
        prev_doc = built_docs[i - 1] if i > 0 else None
        next_doc = built_docs[i + 1] if i + 1 < len(built_docs) else None
        page = render_doc_page(doc, prev_doc, next_doc)
        page = re.sub(r"[ \t]+(?=\n)", "", page)
        out_dir = DOCS_OUT / doc["slug"]
        out_dir.mkdir(parents=True, exist_ok=True)
        (out_dir / "index.html").write_text(page, encoding="utf-8", newline="\n")

    (DOCS_OUT / "index.html").write_text(
        re.sub(r"[ \t]+(?=\n)", "", render_redirect_page()), encoding="utf-8", newline="\n"
    )
    NOT_FOUND_OUT.write_text(
        re.sub(r"[ \t]+(?=\n)", "", render_404_page()), encoding="utf-8", newline="\n"
    )

    # Metadata for the terminal shell.
    project_payload = []
    order_index = {p["id"]: i for i, p in enumerate(catalog.PROJECTS)}
    for project in catalog.PROJECTS:
        p_docs = [d for d in built_docs if d["repo"] == project["id"]]
        cat_counts = {c["name"]: 0 for c in catalog.CATEGORIES}
        for d in p_docs:
            cat_counts[d["category"]] += 1
        project_payload.append(
            {
                "id": project["id"],
                "repo": project["repo"],
                "code": project["code"],
                "name": project["name"],
                "title": project["title"],
                "desc": project["desc"],
                "category": project["category"],
                "icon": project["icon"],
                "branch": project["branch"],
                "language": project["language"],
                "stars": project["stars"],
                "pushedAt": project["pushed_at"],
                "updated": (project["pushed_at"] or "")[:10],
                "archived": project["archived"],
                "fork": project["fork"],
                "github": f"https://github.com/{catalog.GITHUB_USER}/{project['repo']}",
                "docs": len(p_docs),
                "catCounts": cat_counts,
                "order": order_index[project["id"]],
            }
        )

    cat_payload = []
    for c in catalog.CATEGORIES:
        n = sum(1 for d in built_docs if d["category"] == c["name"])
        cat_payload.append({**c, "count": n})

    total_bytes = sum(d["sizeKb"] for d in built_docs)
    stats = {
        "repos": len(project_payload),
        "docs": len(built_docs),
        "categories": len(cat_payload),
        "knowledge": sum(1 for d in built_docs if d["category"] == "知识库"),
        "research": sum(1 for d in built_docs if d["category"] == "研究报告"),
        "models": sum(1 for d in built_docs if d["category"] == "量化模型"),
        "tools": sum(1 for d in built_docs if d["category"] == "策略工具"),
        "sizeKb": round(total_bytes, 1),
        "sizeMb": round(total_bytes / 1024.0, 2),
        "words": sum(d["words"] for d in built_docs),
    }

    site_payload = {
        "generated": TODAY,
        "siteUrl": SITE_URL,
        "profile": catalog.PROFILE,
        "categories": cat_payload,
        "projects": project_payload,
        "docs": built_docs,
        "stats": stats,
        "quick": catalog.QUICK_QUERIES,
        "excluded": list(catalog.EXCLUDED_REPOS),
        "version": catalog.PROFILE["version"],
    }
    # The shell does not need the rendered HTML / TOC objects; keep payload light.
    def strip_doc(d: dict) -> dict:
        return {k: v for k, v in d.items() if k not in {"html", "toc"}}

    site_payload["docs"] = [strip_doc(d) for d in built_docs]
    (DATA_OUT / "site.json").write_text(
        json.dumps(site_payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    (DATA_OUT / "search-index.json").write_text(
        json.dumps({"generated": TODAY, "docs": search_docs}, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    # Sitemap + robots.
    urls = [
        (f"{SITE_URL}/", "1.0"),
        (f"{SITE_URL}/docs/", "0.7"),
        *[(f"{SITE_URL}/docs/{d['slug']}/", "0.8" if d["featured"] else "0.6") for d in built_docs],
    ]
    url_xml = "\n".join(
        f"  <url><loc>{html.escape(u)}</loc><lastmod>{TODAY}</lastmod><priority>{p}</priority></url>"
        for u, p in urls
    )
    SITEMAP_OUT.write_text(
        f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n{url_xml}\n</urlset>\n',
        encoding="utf-8",
        newline="\n",
    )
    ROBOTS_OUT.write_text(f"User-agent: *\nAllow: /\nSitemap: {SITE_URL}/sitemap.xml\n", encoding="utf-8", newline="\n")

    # Report.
    print(
        f"Built {len(built_docs)} docs / {len(project_payload)} repos · "
        f"categories: " + ", ".join(f"{c['name']}={c['count']}" for c in cat_payload)
    )
    print(
        f"Corpus: {stats['words']:,} words · {stats['sizeKb']:.1f} KB raw · "
        f"site.json {(DATA_OUT / 'site.json').stat().st_size / 1024:.1f} KB · "
        f"search-index.json {(DATA_OUT / 'search-index.json').stat().st_size / 1024:.1f} KB"
    )
    print(f"Images copied: {len(image_cache)} · warnings: {len(warnings)} · {time.time() - started:.1f}s")
    for warning in warnings[:30]:
        print("  !", warning)
    if len(warnings) > 30:
        print(f"  … {len(warnings) - 30} more warnings")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sources", type=Path, default=None, help="directory containing extracted repo folders")
    parser.add_argument("--fetch", action="store_true", help="download/update public repo archives from GitHub")
    parser.add_argument("--refresh", action="store_true", help="re-download sources even if cached")
    args = parser.parse_args()

    sources = args.sources.resolve() if args.sources else CACHE
    if args.fetch:
        fetch_sources(sources, refresh=args.refresh)
    elif not sources.exists() or not any(sources.iterdir()):
        print(f"Sources not found at {sources}; downloading from GitHub…")
        fetch_sources(sources)
    build(sources)


if __name__ == "__main__":
    main()
