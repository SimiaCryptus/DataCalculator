/**
 * Safe, zero-dependency Markdown Documentation Reader for DataCalculator.
 * Renders docs/*.md with headings, tables, code blocks (with copy buttons),
 * lists, blockquotes, horizontal rules, and cross-document navigation.
 */

interface DocEntry {
  id: string;
  title: string;
  subtitle: string;
  file: string;
}

const DOCS_CATALOG: readonly DocEntry[] = [
  {
    id: 'onboarding',
    title: 'Agent Onboarding',
    subtitle: 'Quick start & verification loop',
    file: './docs/onboarding.md',
  },
  { id: 'language', title: 'Language & Stdlib', subtitle: 'Syntax, types & 41 functions', file: './docs/language.md' },
  {
    id: 'optimization',
    title: 'Optimization & Solvers',
    subtitle: 'Goal seek, LP, MILP, NLP & Black-Box',
    file: './docs/optimization.md',
  },
  {
    id: 'constraint-solving',
    title: 'CP & Sequencing',
    subtitle: 'CP-FD, scheduling & 2-opt routing',
    file: './docs/constraint-solving.md',
  },
  { id: 'cli', title: 'Node.js CLI', subtitle: 'datacalc.mjs commands & API', file: './docs/cli.md' },
  { id: 'format', title: 'DSL & JSON Format', subtitle: 'EBNF grammar & Canonical JSON', file: './docs/format.md' },
  { id: 'model', title: 'Reactive Model', subtitle: 'Evaluation & error semantics', file: './docs/model.md' },
  { id: 'embedding', title: 'Embedding Guide', subtitle: 'HTML forms, views & iframes', file: './docs/embedding.md' },
];

const DOC_IDS = new Set(DOCS_CATALOG.map((d) => d.id));
const THEME_KEY = 'datacalc-harness:theme';
const CURL_CMD = 'curl -fsSL https://calc.cognotik.com/datacalc.mjs -o datacalc.mjs';

let toastTimer = 0;
function toast(msg: string): void {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    el.classList.remove('show');
  }, 1800);
}

function copyText(text: string, label: string): void {
  try {
    void navigator.clipboard.writeText(text).then(
      () => {
        toast(`${label} copied`);
      },
      () => {
        toast('Clipboard unavailable');
      },
    );
  } catch {
    toast('Clipboard unavailable');
  }
}

function resolveDocHref(href: string): string {
  const m = /^(?:\.\/)?([a-z0-9-]+)\.md(#.*)?$/i.exec(href);
  if (m && DOC_IDS.has(m[1]!.toLowerCase())) {
    return `/docs/${m[1]!.toLowerCase()}/${m[2] ?? ''}`;
  }
  return href;
}

function renderInline(text: string): DocumentFragment {
  const frag = document.createDocumentFragment();
  const re = /(\*\*[^*]+\*\*|`[^`]+`|_[^_]+_|\*[^*]+\*|\[([^\]]+)\]\(([^)\s]+)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
    const tok = m[0];
    if (tok.startsWith('**')) {
      const el = document.createElement('strong');
      el.appendChild(renderInline(tok.slice(2, -2)));
      frag.appendChild(el);
    } else if (tok.startsWith('`')) {
      const el = document.createElement('code');
      el.textContent = tok.slice(1, -1);
      frag.appendChild(el);
    } else if (tok.startsWith('*') || tok.startsWith('_')) {
      const el = document.createElement('em');
      el.textContent = tok.slice(1, -1);
      frag.appendChild(el);
    } else if (m[2] && m[3]) {
      const rawHref = m[3];
      if (!/^javascript:/i.test(rawHref)) {
        const a = document.createElement('a');
        a.appendChild(renderInline(m[2]));
        const resolved = resolveDocHref(rawHref);
        a.href = resolved;
        if (/^https?:\/\//i.test(resolved)) {
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
        }
        frag.appendChild(a);
      } else {
        frag.appendChild(document.createTextNode(m[2]));
      }
    }
    last = re.lastIndex;
  }
  if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
  return frag;
}

function parseTableRow(row: string): string[] {
  const trimmed = row.trim().replace(/^\||\|$/g, '');
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      cur += '|';
      i += 1;
    } else if (trimmed[i] === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += trimmed[i]!;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function renderDocMarkdown(md: string): DocumentFragment {
  const frag = document.createDocumentFragment();
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (/^---+$/.test(trimmed)) {
      frag.appendChild(document.createElement('hr'));
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i]!.trim().startsWith('```')) {
        codeLines.push(lines[i]!);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const codeText = codeLines.join('\n');
      const wrap = document.createElement('div');
      wrap.className = 'doc-code-wrap';
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = codeText;
      pre.appendChild(code);

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn doc-copy-btn';
      copyBtn.textContent = 'Copy';
      copyBtn.addEventListener('click', () => {
        copyText(codeText, 'Code');
        copyBtn.textContent = 'Copied!';
        window.setTimeout(() => {
          copyBtn.textContent = 'Copy';
        }, 1500);
      });

      wrap.append(pre, copyBtn);
      frag.appendChild(wrap);
      continue;
    }

    // Headings
    const hMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      const level = hMatch[1]!.length;
      const heading = document.createElement(`h${level}`);
      heading.id = hMatch[2]!
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      heading.appendChild(renderInline(hMatch[2]!));
      frag.appendChild(heading);
      i += 1;
      continue;
    }

    // Pipe table
    const nextLine = lines[i + 1];
    if (trimmed.startsWith('|') && nextLine?.trim().startsWith('|') && nextLine.includes('---')) {
      const headers = parseTableRow(line);
      i += 2;
      const wrap = document.createElement('div');
      wrap.className = 'doc-table-wrap';
      const table = document.createElement('table');
      const thead = document.createElement('thead');
      const trH = document.createElement('tr');
      for (const h of headers) {
        const th = document.createElement('th');
        th.appendChild(renderInline(h));
        trH.appendChild(th);
      }
      thead.appendChild(trH);
      table.appendChild(thead);

      const tbody = document.createElement('tbody');
      while (i < lines.length && lines[i]!.trim().startsWith('|')) {
        const tr = document.createElement('tr');
        for (const cell of parseTableRow(lines[i]!)) {
          const td = document.createElement('td');
          td.appendChild(renderInline(cell));
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
        i += 1;
      }
      table.appendChild(tbody);
      wrap.appendChild(table);
      frag.appendChild(wrap);
      continue;
    }

    // Unordered list
    if (/^\s*[-*]\s+/.test(line)) {
      const ul = document.createElement('ul');
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i]!)) {
        const li = document.createElement('li');
        li.appendChild(renderInline(lines[i]!.replace(/^\s*[-*]\s+/, '')));
        ul.appendChild(li);
        i += 1;
      }
      frag.appendChild(ul);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const ol = document.createElement('ol');
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i]!)) {
        const li = document.createElement('li');
        li.appendChild(renderInline(lines[i]!.replace(/^\s*\d+\.\s+/, '')));
        ol.appendChild(li);
        i += 1;
      }
      frag.appendChild(ol);
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const bq = document.createElement('blockquote');
      const bqLines: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith('>')) {
        bqLines.push(lines[i]!.trim().replace(/^>\s?/, ''));
        i += 1;
      }
      bq.appendChild(renderInline(bqLines.join(' ')));
      frag.appendChild(bq);
      continue;
    }

    // Paragraph (always consume at least the current line so malformed markers cannot infinite-loop)
    const para: string[] = [trimmed];
    i += 1;
    while (
      i < lines.length &&
      lines[i]!.trim() !== '' &&
      !lines[i]!.trim().startsWith('#') &&
      !lines[i]!.trim().startsWith('```') &&
      !lines[i]!.trim().startsWith('|') &&
      !lines[i]!.trim().startsWith('>') &&
      !/^---+$/.test(lines[i]!.trim()) &&
      !/^\s*[-*]\s+/.test(lines[i]!) &&
      !/^\s*\d+\.\s+/.test(lines[i]!)
    ) {
      para.push(lines[i]!.trim());
      i += 1;
    }
    const p = document.createElement('p');
    p.appendChild(renderInline(para.join(' ')));
    frag.appendChild(p);
  }

  return frag;
}

// Theme toggle synced with workbench
const themeBtn = document.getElementById('theme');
if (themeBtn) {
  themeBtn.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      /* storage unavailable */
    }
  });
}

const copyCurlBtn = document.getElementById('copy-curl-btn');
if (copyCurlBtn) {
  copyCurlBtn.addEventListener('click', () => {
    copyText(CURL_CMD, 'curl command');
  });
}

let currentMarkdown = '';

const copyMdBtn = document.getElementById('copy-md-btn');
if (copyMdBtn) {
  copyMdBtn.addEventListener('click', () => {
    if (currentMarkdown) copyText(currentMarkdown, 'Markdown');
  });
}

async function loadDoc(): Promise<void> {
  const pathMatch = /^\/docs\/([^/]+)\/?$/.exec(location.pathname);
  const params = new URLSearchParams(location.search);
  const requested = ((pathMatch?.[1]) ?? params.get('doc') ?? 'onboarding').toLowerCase();
  const entry = DOCS_CATALOG.find((d) => d.id === requested) ?? DOCS_CATALOG[0]!;

  const nav = document.getElementById('docs-nav');
  if (nav) {
    nav.textContent = '';
    const hdr = document.createElement('div');
    hdr.className = 'docs-sidebar-title';
    hdr.textContent = 'Documentation';
    nav.appendChild(hdr);
    for (const item of DOCS_CATALOG) {
      const a = document.createElement('a');
      a.className = `docs-nav-link ${item.id === entry.id ? 'active' : ''}`.trim();
      a.href = `/docs/${item.id}/`;
      const titleSpan = document.createElement('span');
      titleSpan.textContent = item.title;
      const subSpan = document.createElement('small');
      subSpan.textContent = item.subtitle;
      a.append(titleSpan, subSpan);
      nav.appendChild(a);
    }
  }

  const rawLink = document.getElementById('raw-md-link');
  if (rawLink instanceof HTMLAnchorElement) rawLink.href = entry.file;

  const badge = document.getElementById('doc-file-badge');
  if (badge) badge.textContent = entry.file.replace('./', '');

  document.title = `${entry.title} · DataCalculator Docs`;

  const body = document.getElementById('doc-body');
  if (!body) return;
  try {
    const res = await fetch(entry.file);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const md = await res.text();
    currentMarkdown = md;
    body.textContent = '';
    body.appendChild(renderDocMarkdown(md));
  } catch (err) {
    body.textContent = `Could not load ${entry.file}: ${err instanceof Error ? err.message : String(err)}`;
  }
}

void loadDoc();
