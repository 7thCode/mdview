import { EditorSelection, EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { buildTemplateTransaction, type TemplateId } from '$lib/markdownTemplates';

/** doc に対して [from, to] を選択した状態でテンプレートを適用し、結果の本文と選択文字列を返す */
function apply(doc: string, id: TemplateId, from = 0, to = from) {
  const state = EditorState.create({ doc, selection: EditorSelection.single(from, to) });
  const next = state.update(buildTemplateTransaction(state, id)).state;
  const { main } = next.selection;
  return { text: next.doc.toString(), selected: next.sliceDoc(main.from, main.to), cursor: main.head };
}

describe('インライン装飾', () => {
  it('選択範囲を太字で囲み、元の文字列を選択したままにする', () => {
    expect(apply('abc', 'bold', 0, 3)).toMatchObject({ text: '**abc**', selected: 'abc' });
  });

  it('選択が無ければプレースホルダーを挿入して選択する', () => {
    expect(apply('', 'strikethrough')).toMatchObject({ text: '~~取り消し線~~', selected: '取り消し線' });
    expect(apply('', 'code')).toMatchObject({ text: '`コード`', selected: 'コード' });
  });

  it('コードブロックで選択範囲を囲む', () => {
    expect(apply('x', 'codeblock', 0, 1)).toMatchObject({ text: '```\nx\n```', selected: 'x' });
  });
});

describe('リンク・画像', () => {
  it('選択ありならリンク文字列にして URL 部分を選択する', () => {
    expect(apply('site', 'link', 0, 4)).toMatchObject({ text: '[site](url)', selected: 'url' });
  });

  it('選択なしならラベルのプレースホルダーを選択する', () => {
    expect(apply('', 'link')).toMatchObject({ text: '[リンクテキスト](url)', selected: 'リンクテキスト' });
    expect(apply('', 'image')).toMatchObject({ text: '![代替テキスト](url)', selected: '代替テキスト' });
  });
});

describe('行頭マーカー', () => {
  it('見出しを付け、同じ見出しならトグルで外す', () => {
    expect(apply('title', 'heading1').text).toBe('# title');
    expect(apply('# title', 'heading1').text).toBe('title');
  });

  it('別の種類のマーカーは置き換える', () => {
    expect(apply('## title', 'heading1').text).toBe('# title');
    expect(apply('- item', 'orderedList').text).toBe('1. item');
    expect(apply('- [ ] item', 'bulletList').text).toBe('- item');
  });

  it('選択範囲の全行に適用し、インデントは保つ', () => {
    expect(apply('a\nb', 'bulletList', 0, 3).text).toBe('- a\n- b');
    expect(apply('  - a', 'taskList').text).toBe('  - [ ] a');
  });

  it('引用をトグルで外す', () => {
    expect(apply('> q', 'quote').text).toBe('q');
  });
});

describe('ブロック挿入', () => {
  it('水平線の前後に、独立した段落になるよう空行を補う', () => {
    expect(apply('para', 'hr', 4).text).toBe('para\n\n---');
    expect(apply('a\nb', 'hr', 2).text).toBe('a\n\n---\n\nb');
  });

  it('文書の先頭や既に空行がある位置では空行を足さない', () => {
    expect(apply('', 'hr').text).toBe('---');
    expect(apply('a\n\n\n\nb', 'hr', 3).text).toBe('a\n\n---\n\nb');
  });

  it('選択が無ければ表の雛形を挿入し、最初の見出しを選択する', () => {
    const result = apply('', 'table');

    expect(result.text).toBe('| 見出し1 | 見出し2 |\n| --- | --- |\n| セル | セル |');
    expect(result.selected).toBe('見出し1');
  });

  it('選択した CSV を表に変換し、| をエスケープして足りない列を空セルで埋める', () => {
    const csv = 'name,age\nfoo|bar,3\n\nbaz';
    const result = apply(csv, 'table', 0, csv.length);

    expect(result.text).toBe('| name | age |\n| --- | --- |\n| foo\\|bar | 3 |\n| baz |  |');
    expect(result.cursor).toBe(result.text.length);
  });
});
