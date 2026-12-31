const CALLOUT_MAP = {
  abstract: { type: 'abstract', title: '核心判断' },
  summary: { type: 'abstract', title: '核心判断' },
  tldr: { type: 'abstract', title: '核心判断' },
  tip: { type: 'tip', title: '当前决策' },
  hint: { type: 'tip', title: '当前决策' },
  warning: { type: 'warning', title: '事实边界' },
  caution: { type: 'warning', title: '事实边界' },
  attention: { type: 'warning', title: '事实边界' },
  info: { type: 'info', title: '说明' },
  note: { type: 'info', title: '说明' },
  important: { type: 'important', title: '重点' },
};

const CALLOUT_RE = /^\[!(abstract|summary|tldr|tip|hint|warning|caution|attention|info|note|important)\](?:[ \t]+([^\n]*))?/i;

function isWhitespaceText(node) {
  return node?.type === 'text' && !String(node.value ?? '').trim();
}

function classList(props) {
  const cls = props?.className;
  if (Array.isArray(cls)) return cls.map(String);
  if (typeof cls === 'string') return cls.split(/\s+/).filter(Boolean);
  return [];
}

function countTableColumns(tableNode) {
  const findFirstRow = (nodes) => {
    for (const child of nodes ?? []) {
      if (child?.type !== 'element') continue;
      if (child.tagName === 'tr') return child;
      if (child.tagName === 'thead' || child.tagName === 'tbody') {
        const found = findFirstRow(child.children);
        if (found) return found;
      }
    }
    return null;
  };
  const row = findFirstRow(tableNode?.children);
  if (!row) return 0;
  return (row.children ?? []).filter(
    (c) => c?.type === 'element' && (c.tagName === 'th' || c.tagName === 'td'),
  ).length;
}

function splitFirstParagraph(pNode) {
  const kids = pNode.children ?? [];
  if (kids.length === 0) return null;

  const first = kids[0];
  if (first.type !== 'text') return null;

  const raw = String(first.value ?? '');
  const m = raw.match(CALLOUT_RE);
  if (!m) return null;

  const meta = CALLOUT_MAP[m[1].toLowerCase()];
  if (!meta) return null;

  const customTitle = (m[2] ?? '').trim();
  const title = customTitle || meta.title;
  const afterMatch = raw.slice(m[0].length);

  // Shape B1: first text node itself contains a newline right after the callout marker/title.
  if (afterMatch.includes('\n')) {
    const restText = afterMatch.slice(afterMatch.indexOf('\n') + 1);
    const bodyKids = [];
    if (restText.length > 0) bodyKids.push({ type: 'text', value: restText });
    bodyKids.push(...kids.slice(1));
    return {
      type: meta.type,
      title,
      remainder: bodyKids.length > 0 ? { type: 'element', tagName: 'p', properties: {}, children: bodyKids } : null,
    };
  }

  // Shape B2: marker/title followed immediately by a <br> element in the same <p>.
  if (kids.length > 1 && kids[1]?.type === 'element' && kids[1].tagName === 'br') {
    const bodyKids = kids.slice(2);
    if (bodyKids.length > 0 && bodyKids[0].type === 'text') {
      bodyKids[0] = { ...bodyKids[0], value: String(bodyKids[0].value ?? '').replace(/^\r?\n/, '') };
    }
    return {
      type: meta.type,
      title,
      remainder: bodyKids.length > 0 ? { type: 'element', tagName: 'p', properties: {}, children: bodyKids } : null,
    };
  }

  // Shape A: marker/title occupies the whole first <p>; remaining lines live in sibling nodes.
  return {
    type: meta.type,
    title,
    remainder: null,
  };
}

export default function calloutAndMermaid() {
  let inCoreSignals = false;
  let sigIndex = 0;

  return {
    name: 'callout-and-mermaid',
    element: {
      filter: ['h2', 'h3', 'blockquote', 'pre', 'table'],
      visit(node, ctx) {
        if (node.tagName === 'h2') {
          const text = String(ctx.textContent(node) ?? '').trim();
          if (text === '核心信号') {
            inCoreSignals = true;
            sigIndex = 0;
          } else {
            inCoreSignals = false;
          }
          const kids = node.children ?? [];
          const first = kids[0];
          if (first?.type === 'text') {
            const m = String(first.value ?? '').match(/^(\d{2})\.\s+(.+)$/);
            if (m) {
              const existingClasses = classList(node.properties);
              const nextClasses = existingClasses.includes('numbered-h2') ? existingClasses : [...existingClasses, 'numbered-h2'];
              return {
                ...node,
                properties: { ...(node.properties ?? {}), className: nextClasses },
                children: [
                  {
                    type: 'element',
                    tagName: 'span',
                    properties: { className: ['sec-num'] },
                    children: [{ type: 'text', value: m[1] }],
                  },
                  { type: 'text', value: m[2] },
                  ...kids.slice(1),
                ],
              };
            }
          }
          return;
        }

        if (node.tagName === 'h3' && inCoreSignals) {
          sigIndex += 1;
          const existingId = node.properties?.id;
          if (!existingId || !/^sig-\d+$/.test(String(existingId))) {
            return {
              ...node,
              properties: { ...(node.properties ?? {}), id: `sig-${sigIndex}` },
            };
          }
          return;
        }

        if (node.tagName === 'table') {
          if (node.properties?.['data-horizon-table'] !== undefined || node.properties?.dataHorizonTable !== undefined) return;
          const colCount = countTableColumns(node);
          const wrapProps = { className: ['horizon-table-wrap'] };
          if (colCount > 0) wrapProps['data-cols'] = String(colCount);
          return {
            type: 'element',
            tagName: 'div',
            properties: wrapProps,
            children: [
              {
                ...node,
                properties: { ...(node.properties ?? {}), 'data-horizon-table': '' },
              },
            ],
          };
        }

        if (node.tagName === 'pre') {
          const preClasses = classList(node.properties);
          if (preClasses.includes('mermaid-source')) return;
          const codeChild = (node.children ?? []).find(
            (c) => c.type === 'element' && c.tagName === 'code',
          );
          const codeClasses = codeChild ? classList(codeChild.properties) : [];
          const dataLang = String(node.properties?.['data-language'] ?? node.properties?.dataLanguage ?? '').toLowerCase();
          const isMermaid = dataLang === 'mermaid' || codeClasses.includes('language-mermaid') || preClasses.includes('language-mermaid');
          if (!isMermaid) return;

          const rawMermaid = ctx.textContent(codeChild || node).trim();
          if (!rawMermaid) return;
          return {
            type: 'element',
            tagName: 'figure',
            properties: { className: ['horizon-mermaid'] },
            children: [
              {
                type: 'element',
                tagName: 'pre',
                properties: {
                  className: ['mermaid-source'],
                  'data-mermaid-source': '',
                },
                children: [{ type: 'text', value: rawMermaid }],
              },
            ],
          };
        }

        if (node.tagName === 'blockquote') {
          const children = node.children ?? [];
          const firstIdx = children.findIndex((c) => !isWhitespaceText(c));
          if (firstIdx < 0) return;
          const firstEl = children[firstIdx];
          if (firstEl?.type !== 'element' || firstEl.tagName !== 'p') return;

          const parsed = splitFirstParagraph(firstEl);
          if (!parsed) return;

          const bodyChildren = [];
          if (parsed.remainder) bodyChildren.push(parsed.remainder);
          for (const sibling of children.slice(firstIdx + 1)) {
            if (!isWhitespaceText(sibling)) bodyChildren.push(sibling);
          }

          return {
            type: 'element',
            tagName: 'aside',
            properties: {
              className: ['horizon-callout', `horizon-callout-${parsed.type}`],
              'data-callout': parsed.type,
            },
            children: [
              {
                type: 'element',
                tagName: 'p',
                properties: { className: ['horizon-callout-title'] },
                children: [{ type: 'text', value: parsed.title }],
              },
              {
                type: 'element',
                tagName: 'div',
                properties: { className: ['horizon-callout-body'] },
                children: bodyChildren,
              },
            ],
          };
        }
      },
    },
  };
}
