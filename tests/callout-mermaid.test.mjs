import assert from 'node:assert/strict';
import test from 'node:test';
import { createSatteriMarkdownProcessor } from '@astrojs/markdown-satteri';
import calloutAndMermaid from '../scripts/markdown/callout-mermaid.mjs';

test('transforms both callout shapes and mermaid fenced code blocks', async () => {
  const processor = await createSatteriMarkdownProcessor({
    hastPlugins: [calloutAndMermaid],
  });

  const md = [
    '> [!abstract] 核心判断（TL;DR）',
    '> - **核心变化**：第一条',
    '> - **为什么重要**：第二条',
    '',
    '> [!warning] 事实边界与未确认项',
    '> 这里是单段换行说明，需要保留完整文本。',
    '',
    '> [!tip]',
    '> 默认标题应为当前决策。',
    '',
    '```mermaid',
    'flowchart LR',
    '  A["开始 (Start)"] --> B["结束"]',
    '```',
    '',
    '| A | B |',
    '| --- | --- |',
    '| 1 | 2 |',
  ].join('\n');

  const { code } = await processor.render(md);
  assert.match(code, /class="horizon-callout horizon-callout-abstract"/);
  assert.match(code, /<p class="horizon-callout-title">核心判断（TL;DR）<\/p>/);
  assert.match(code, /<li><strong>核心变化<\/strong>：第一条<\/li>/);

  assert.match(code, /class="horizon-callout horizon-callout-warning"/);
  assert.match(code, /<p class="horizon-callout-title">事实边界与未确认项<\/p>/);
  assert.match(code, /这里是单段换行说明，需要保留完整文本。/);

  assert.match(code, /class="horizon-callout horizon-callout-tip"/);
  assert.match(code, /<p class="horizon-callout-title">当前决策<\/p>/);
  assert.match(code, /默认标题应为当前决策。/);

  assert.match(code, /<figure class="horizon-mermaid"><pre class="mermaid-source" data-mermaid-source=""/);
  assert.match(code, /flowchart LR/);
  assert.match(code, /<div class="horizon-table-wrap"><table data-horizon-table="">[\s\S]*?<\/table><\/div>/);
});

test('assigns sig-N anchors to h3 headings inside 核心信号 section only', async () => {
  const processor = await createSatteriMarkdownProcessor({
    hastPlugins: [calloutAndMermaid],
  });
  const md = [
    '## 核心信号',
    '',
    '### 1. 第一条信号',
    '内容一',
    '',
    '### 2. 第二条信号',
    '内容二',
    '',
    '## 快讯速览',
    '',
    '### 不应编号的标题',
  ].join('\n');
  const { code } = await processor.render(md);
  assert.match(code, /<h3[^>]*id="sig-1"[^>]*>1\. 第一条信号<\/h3>/);
  assert.match(code, /<h3[^>]*id="sig-2"[^>]*>2\. 第二条信号<\/h3>/);
  assert.doesNotMatch(code, /id="sig-3"/);
});
