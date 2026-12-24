import { describe, it, expect } from 'vitest';
import { renderMarkdown, slugify, createEngine, looksLikeMath, preprocessGuessMath, normalizeMathDelims } from './engine';

describe('guessing respects parsed Markdown structure',()=>{
  it('preserves custom links, nested/escaped destinations, references, image targets and raw URIs',()=>{
    const source=['[返回原对话](lumen://conversation/c_123?messages=m_1,m_2&project=p_1&board=b_1)','[普通链接](https://example.com/path_with_(round)?x=1&y=2)','[转义](https://example.com/path_with_\\(round\\)?x=1)','[引用][ref]','[ref]: https://example.com/a_b?x=1&y=2','![预览](https://example.com/a_b.png?width=200)','<lumen://conversation/c_123?messages=m_1>','裸链接 lumen://conversation/c_123?messages=m_1&project=p_1&board=b_1'].join('\n\n');
    const plain=renderMarkdown(source,undefined,{guessMath:false}).html;
    expect(renderMarkdown(source,undefined,{guessMath:true}).html).toBe(plain);
    expect(plain).toContain('href="lumen://conversation/c_123?messages=m_1,m_2&amp;project=p_1&amp;board=b_1"');
    expect(plain).toContain('href="https://example.com/path_with_(round)?x=1"');
    expect(renderMarkdown('[相对路径](/docs/path_\\(round\\).md)',undefined,{guessMath:true}).html).toContain('href="/docs/path_(round).md"');
  });
  it('keeps code, escaped literal Markdown, tables and explicit math while guessing plain text',()=>{
    const source='\\*literal\\* 中文 x^2\n\n`x_i`\n\n|标题|内容|\n|---|---|\n|正常|$x_i$|\n\n$$\nx^2+y^2\n$$\n\n```md\n[原文](lumen://conversation/c_1?messages=m_1)\n```';
    const {html}=renderMarkdown(source,undefined,{guessMath:true});
    expect(html).toContain('*literal*');expect(html).not.toContain('<em>literal</em>');
    expect(html).toContain('<code>x_i</code>');expect(html).toContain('<table>');
    expect(html).toContain('data-tex="x^2"');expect(html).toContain('math-block');
    expect(html).toContain('[原文](lumen://conversation/c_1?messages=m_1)');
  });
});

describe('slugify', () => {
  it('英文标题转小写连字符', () => {
    expect(slugify('Hello World')).toBe('hello-world');
  });
  it('保留中文', () => {
    expect(slugify('第一章 引论')).toBe('第一章-引论');
  });
  it('去掉标点符号', () => {
    expect(slugify('What is X? (v2)')).toBe('what-is-x-v2');
  });
  it('空/纯符号回退 section', () => {
    expect(slugify('!!!')).toBe('section');
    expect(slugify('   ')).toBe('section');
  });
});

describe('renderMarkdown - 基础', () => {
  it('在标题内保留荧光标记、强调和公式，行内代码与普通等号照常显示', () => {
    const { html } = renderMarkdown('**=={#82ff6b}起点 $\\nu$==**，`=={#82FF6B}代码==`，a == b');
    expect(html).toContain('<strong><mark class="lumen-highlight" data-lumen-highlight="#82FF6B"');
    expect(html).toContain('data-tex="\\nu"></span></mark></strong>');
    expect(html).toContain('<code>=={#82FF6B}代码==</code>');
    expect(html).toContain('a == b');
    expect(renderMarkdown('=={#bad-color}正文==').html).not.toContain('<mark');
  });

  it('渲染段落与强调', () => {
    const { html } = renderMarkdown('这是 **粗体** 与 *斜体*。');
    expect(html).toContain('<strong>粗体</strong>');
    expect(html).toContain('<em>斜体</em>');
  });

  it('渲染有序/无序列表', () => {
    const { html } = renderMarkdown('- a\n- b\n\n1. x\n2. y');
    expect(html).toContain('<ul>');
    expect(html).toContain('<ol>');
    expect(html).toContain('<li>a</li>');
  });

  it('渲染代码块并转义', () => {
    const { html } = renderMarkdown('```\nconst x = 1 < 2;\n```');
    expect(html).toContain('<pre><code>');
    expect(html).toContain('&lt; 2');
  });

  it('不信任原始 HTML（html:false）', () => {
    const { html } = renderMarkdown('<script>alert(1)</script>');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('linkify 自动识别裸链接', () => {
    const { html } = renderMarkdown('见 https://example.com 说明');
    expect(html).toContain('<a href="https://example.com"');
  });
});

describe('renderMarkdown - 标题锚点与 TOC', () => {
  it('recognizes only valid extended heading blocks and preserves the true heading level', () => {
    const source = [
      '###### 标准标题', '####### 七级 ##', '', `${'#'.repeat(30)} 三十级`, '',
      '#######紧贴文字', '\\####### 转义', '', '    ######## 缩进代码', '',
      '```md', '######## 围栏代码', '```', '', '<!--', '######## 注释', '-->', '',
      '\\begin{align}', '######## 公式', '\\end{align}', '', '> ####### 引用标题',
    ].join('\n');
    const { html, toc } = renderMarkdown(source, undefined, { foldHeadings: true });
    expect(toc.map(({ level, text }) => [level, text])).toEqual([[6, '标准标题'], [7, '七级'], [30, '三十级'], [7, '引用标题']]);
    expect(html).toContain('aria-level="30" data-heading-level="30"');
    expect(html.match(/<details\b/g)).toHaveLength(3);
    expect(html).toContain('#######紧贴文字');
    expect(html).toContain('<div class="math math-block"');
    expect(html).not.toContain('######## 注释');
  });

  it('标题带 id 且收集进 toc', () => {
    const { html, toc } = renderMarkdown('# 标题一\n\n## 小节 A\n\n## 小节 B');
    expect(html).toContain('id="标题一"');
    expect(html).toContain('id="小节-a"');
    expect(toc).toHaveLength(3);
    expect(toc[0]).toMatchObject({ level: 1, text: '标题一', slug: '标题一' });
    expect(toc[1]).toMatchObject({ level: 2, text: '小节 A', slug: '小节-a' });
  });

  it('重复标题 slug 去重', () => {
    const { toc } = renderMarkdown('## 概述\n\n## 概述\n\n## 概述');
    expect(toc.map((t) => t.slug)).toEqual(['概述', '概述-2', '概述-3']);
  });

  it('标题加 md-heading 类', () => {
    const { html } = renderMarkdown('# 标题');
    expect(html).toContain('class="md-heading"');
  });
});

describe('renderMarkdown - 公式两级保护', () => {
  it('行内公式渲染为占位元素并保留源码', () => {
    const { html } = renderMarkdown('质能方程 $E=mc^2$ 很有名');
    expect(html).toContain('class="math math-inline"');
    expect(html).toContain('data-tex="E=mc^2"');
    // 不应把 $ 之间内容当普通文本原样输出
    expect(html).not.toContain('E=mc^2</p>');
  });

  it('块级公式渲染为块级占位元素', () => {
    const { html } = renderMarkdown('$$\n\\int_0^1 x\\,dx = \\frac12\n$$');
    expect(html).toContain('class="math math-block"');
    expect(html).toContain('data-tex="\\int_0^1');
  });

  it('公式源码里的 HTML 特殊字符被转义进 data-tex', () => {
    const { html } = renderMarkdown('$a < b$');
    expect(html).toContain('data-tex="a &lt; b"');
    expect(html).not.toContain('<b'); // 不会被当成标签
  });

  it('货币金额不误判为公式', () => {
    const { html } = renderMarkdown('售价 $100 与 $200 两档');
    expect(html).not.toContain('math-inline');
    expect(html).toContain('$100');
  });

  it('转义的 \\$ 不触发公式', () => {
    const { html } = renderMarkdown('价格是 \\$5 元');
    expect(html).not.toContain('math-inline');
  });

  it('单例引擎可复用（多次渲染互不污染 slug）', () => {
    const eng = createEngine();
    const a = renderMarkdown('## 概述', eng);
    const b = renderMarkdown('## 概述', eng);
    expect(a.toc[0].slug).toBe('概述');
    expect(b.toc[0].slug).toBe('概述'); // 每次 render 独立计数，不跨调用累积
  });
});

describe('looksLikeMath', () => {
  it('识别 LaTeX 命令', () => {
    expect(looksLikeMath('\\varepsilon')).toBe(true);
    expect(looksLikeMath('a \\sim b')).toBe(true);
  });
  it('识别上下标', () => {
    expect(looksLikeMath('x^2')).toBe(true);
    expect(looksLikeMath('a_{ij}')).toBe(true);
    expect(looksLikeMath('|x|^{1/3}')).toBe(true);
  });
  it('普通文本/单词不误判', () => {
    expect(looksLikeMath('hello')).toBe(false);
    expect(looksLikeMath('这是一段中文')).toBe(false);
    expect(looksLikeMath('123')).toBe(false);
  });
});

describe('preprocessGuessMath（猜测渲染）', () => {
  it('把裸数学片段包成 $…$', () => {
    const out = preprocessGuessMath('标度关系 |\\varepsilon|^{1/3}\\sim\\delta 很关键');
    expect(out).toContain('$|\\varepsilon|^{1/3}\\sim\\delta$');
  });
  it('不动已有 $ 公式', () => {
    const out = preprocessGuessMath('已有 $E=mc^2$ 公式');
    expect(out).toBe('已有 $E=mc^2$ 公式');
  });
  it('跳过行内代码', () => {
    const out = preprocessGuessMath('代码 `x^2` 不渲染');
    expect(out).toBe('代码 `x^2` 不渲染');
  });
  it('跳过代码围栏', () => {
    const src = '```\nx^2 = y\n```';
    expect(preprocessGuessMath(src)).toBe(src);
  });
  it('普通句子不被包裹', () => {
    const out = preprocessGuessMath('这是一段普通的中文说明文字');
    expect(out).not.toContain('$');
  });
});

describe('TOC 公式与多行块级公式', () => {
  it('标题里的公式进入 toc.html（占位元素）', () => {
    const { toc } = renderMarkdown('## 标题 $U_s(Y_c)=c_r,$ 后缀');
    expect(toc[0].text).toContain('$'); // 纯文本保留原样
    expect(toc[0].html).toContain('class="math math-inline"');
    expect(toc[0].html).not.toContain('$U_s');
  });
  it('guessMath 不破坏多行 $$ 块（不再往块内塞 $）', () => {
    const src = '前言\n\n$$\nU_s(Y_c)=c_r,\n$$\n\n后记';
    const out = preprocessGuessMath(src);
    // 块内那一行保持原样，不应被包成 $…$
    expect(out).toContain('\nU_s(Y_c)=c_r,\n');
    expect(out).not.toContain('$U_s(Y_c)=c_r,$');
  });
  it('多行 $$ 块渲染为块级公式占位', () => {
    const { html } = renderMarkdown('$$\nU_s(Y_c)=c_r,\n$$', undefined, { guessMath: true });
    expect(html).toContain('class="math math-block"');
    expect(html).not.toContain('math-error');
  });
});

describe('normalizeMathDelims（定界符归一化）', () => {
  it('把 \\(…\\) 转成 $…$', () => {
    expect(normalizeMathDelims('误差 \\(x^2\\) 收敛')).toBe('误差 $x^2$ 收敛');
  });
  it('把 \\[…\\] 转成块级 $$…$$', () => {
    const out = normalizeMathDelims('见 \\[ E=mc^2 \\] 完');
    expect(out).toContain('$$\nE=mc^2\n$$');
  });
  it('不动代码围栏内的反斜杠括号', () => {
    const src = '```\n\\(x\\)\n```';
    expect(normalizeMathDelims(src)).toBe(src);
  });
  it('不动行内代码内的反斜杠括号', () => {
    expect(normalizeMathDelims('代码 `\\(x\\)` 保留')).toBe('代码 `\\(x\\)` 保留');
  });
  it('renderMarkdown 始终归一化（无需 guessMath）', () => {
    const { html } = renderMarkdown('误差 \\(|\\varepsilon|^{1/3}\\sim\\delta\\) 收敛');
    expect(html).toContain('class="math math-inline"');
    expect(html).not.toContain('\\(');
  });
});

describe('looksLikeMath 扩展模式', () => {
  it('识别绝对值/关系/函数记号', () => {
    expect(looksLikeMath('|x|')).toBe(true);
    expect(looksLikeMath('x<y')).toBe(true);
    expect(looksLikeMath("f'(x)")).toBe(true);
  });
  it('普通带连字符英文不误判', () => {
    expect(looksLikeMath('well-known')).toBe(false);
    expect(looksLikeMath('ChatGPT')).toBe(false);
  });
  it('下划线强调/snake_case 不当成公式（下标误判修复）', () => {
    expect(looksLikeMath('_TS_')).toBe(false);
    expect(looksLikeMath('斜向_TS_模态')).toBe(false);
    expect(looksLikeMath('snake_case_name')).toBe(false);
    expect(looksLikeMath('hello_world')).toBe(false);
  });
  it('真正的下标仍识别', () => {
    expect(looksLikeMath('x_1')).toBe(true);
    expect(looksLikeMath('a_{ij}')).toBe(true);
    expect(looksLikeMath('10^{-3}')).toBe(true);
  });
  it('guessMath 不再把 _TS_ 包成公式', () => {
    expect(preprocessGuessMath('斜向_TS_模态很重要')).not.toContain('$');
  });
});

describe('renderMarkdown - guessMath 选项', () => {
  it('开启后裸数学被渲染为公式占位', () => {
    const { html } = renderMarkdown('标度 |\\varepsilon|^{1/3}\\sim\\delta 明显', undefined, { guessMath: true });
    expect(html).toContain('class="math math-inline"');
  });
  it('关闭时裸数学按普通文本', () => {
    const { html } = renderMarkdown('标度 x^2 明显', undefined, { guessMath: false });
    expect(html).not.toContain('math-inline');
  });
});

describe('board note line spacing', () => {
  it('preserves soft line breaks and consecutive empty lines without changing reader defaults', () => {
    const source = '甲\r\n乙\r\n\r\n**丙**\r\n\r\n\r\n丁';
    const md = createEngine();
    const original = renderMarkdown(source, md).html;
    const note = renderMarkdown(source, md, { preserveLines: true }).html;
    expect(note).toContain('甲<br>\n乙');
    expect(note).toContain('<strong>丙</strong>');
    expect(note.match(/<div class="md-blank-lines".*?<\/div>/g)).toEqual([
      '<div class="md-blank-lines" aria-hidden="true"><br></div>',
      '<div class="md-blank-lines" aria-hidden="true"><br><br></div>',
    ]);
    expect(renderMarkdown(source, md).html).toBe(original);
    expect(original).not.toContain('<br>');
  });

  it('does not inject markup into code or equations, or count reference definitions as empty lines', () => {
    const source = ['[链接][x]', '', '[x]: /file', '', '```txt', '甲', '', '乙', '```', '', '$$','x=1','$$'].join('\n');
    const note = renderMarkdown(source, undefined, { preserveLines: true, guessMath: true }).html;
    expect(note).toContain('href="/file"');
    expect(note).toContain('甲\n\n乙');
    expect(note).toContain('math-block');
    expect(note.match(/<br>/g)).toHaveLength(2);
  });
});
