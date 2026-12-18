import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '$lib/markdown';

describe('renderMarkdown', () => {
  it('GFM の表を table 要素として描画する', () => {
    const html = renderMarkdown('| a | b |\n| --- | --- |\n| 1 | 2 |');

    expect(html).toContain('<table>');
    expect(html).toContain('<th>a</th>');
    expect(html).toContain('<td>2</td>');
  });

  it('GFM のタスクリストをチェックボックス付きで描画する', () => {
    const html = renderMarkdown('- [x] done\n- [ ] todo');

    expect(html).toMatch(/<input[^>]*checked[^>]*type="checkbox"|<input[^>]*type="checkbox"[^>]*checked/);
    expect(html).toContain('todo');
  });

  it('script 要素を除去し、周囲の本文は残す', () => {
    const html = renderMarkdown('<script>alert(1)</script>\n\nhello');

    expect(html).not.toContain('<script');
    expect(html).not.toContain('alert(1)');
    expect(html).toContain('hello');
  });

  it('イベントハンドラ属性を除去し、要素自体は残す', () => {
    const html = renderMarkdown('<img src="x.png" onerror="alert(1)">');

    expect(html).toContain('<img');
    expect(html).toContain('src="x.png"');
    expect(html).not.toContain('onerror');
  });

  it('javascript: スキームのリンク先を除去し、リンク文字列は残す', () => {
    const html = renderMarkdown('[click](javascript:alert(1))');

    expect(html).not.toContain('javascript:');
    expect(html).toContain('click');
  });

  it('言語指定のあるコードブロックをハイライトする', () => {
    const html = renderMarkdown('```js\nconst a = 1;\n```');

    expect(html).toContain('class="hljs language-js"');
    expect(html).toContain('<span class="hljs-keyword">const</span>');
  });

  it('未知の言語や言語指定なしでも、コードを HTML としてではなく文字列として表示する', () => {
    const unknown = renderMarkdown('```nosuchlang\n<b>x</b>\n```');
    const plain = renderMarkdown('```\n<b>y</b>\n```');

    expect(unknown).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(plain).toContain('class="hljs"');
    expect(plain).toContain('&lt;b&gt;y&lt;/b&gt;');
  });

  it('空文字列は空の HTML になる', () => {
    expect(renderMarkdown('')).toBe('');
  });
});
