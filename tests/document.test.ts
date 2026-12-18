import { beforeEach, describe, expect, it, vi } from 'vitest';

// Tauri のバックエンドとダイアログはモックに置き換える
const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  message: vi.fn(),
  open: vi.fn(),
  save: vi.fn()
}));

vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
vi.mock('@tauri-apps/plugin-dialog', () => ({
  message: mocks.message,
  open: mocks.open,
  save: mocks.save
}));

/** バックエンド側のファイル(パス → 保存されている文字列) */
let files: Map<string, string>;
/** add_recent に渡されたパス */
let recent: string[];
/** true の間は write_file が失敗する */
let failWrites: boolean;

function errorDialogs(): string[] {
  return mocks.message.mock.calls
    .filter(([, options]) => options?.kind === 'error')
    .map(([text]) => String(text));
}

/** 毎回まっさらな DocumentState を得るため、モジュールを読み込み直す */
async function freshDoc() {
  vi.resetModules();
  return (await import('$lib/document.svelte')).doc;
}

beforeEach(() => {
  files = new Map();
  recent = [];
  failWrites = false;
  vi.clearAllMocks();
  mocks.message.mockResolvedValue(undefined);
  mocks.invoke.mockImplementation(async (command: string, args: Record<string, string>) => {
    switch (command) {
      case 'read_file': {
        const text = files.get(args.path);
        if (text === undefined) throw `${args.path}: No such file or directory`;
        return text;
      }
      case 'write_file':
        if (failWrites) throw `${args.path}: Permission denied`;
        files.set(args.path, args.content);
        return;
      case 'add_recent':
        recent.push(args.path);
        return;
      default:
        throw new Error(`unexpected command: ${command}`);
    }
  });
});

describe('読み込みと保存', () => {
  it('CRLF のファイルは LF に正規化して編集し、保存時に CRLF へ戻す', async () => {
    files.set('/notes/a.md', '# title\r\nline\r\n');
    const doc = await freshDoc();

    await doc.openPath('/notes/a.md');
    expect(doc.content).toBe('# title\nline\n');
    doc.content += 'added\n';
    const saved = await doc.save();

    expect(saved).toBe(true);
    expect(files.get('/notes/a.md')).toBe('# title\r\nline\r\nadded\r\n');
    expect(doc.dirty).toBe(false);
  });

  it('LF のファイルは LF のまま保存する', async () => {
    files.set('/notes/b.md', 'a\nb\n');
    const doc = await freshDoc();

    await doc.openPath('/notes/b.md');
    doc.content += 'c\n';
    await doc.save();

    expect(files.get('/notes/b.md')).toBe('a\nb\nc\n');
  });

  it('開いたファイルと保存したファイルを最近使ったファイルに登録する', async () => {
    files.set('/notes/a.md', 'x');
    const doc = await freshDoc();

    await doc.openPath('/notes/a.md');
    await doc.save();

    expect(recent).toEqual(['/notes/a.md', '/notes/a.md']);
  });

  it('読み込みに失敗したらエラーを表示し、開いていた文書はそのまま残す', async () => {
    files.set('/notes/a.md', 'keep');
    const doc = await freshDoc();
    await doc.openPath('/notes/a.md');

    await doc.openPath('/notes/missing.md');

    expect(errorDialogs()).toEqual(['/notes/missing.md: No such file or directory']);
    expect(doc.path).toBe('/notes/a.md');
    expect(doc.content).toBe('keep');
  });

  it('書き込みに失敗したらエラーを表示し、未保存のままにする', async () => {
    files.set('/notes/a.md', 'x');
    const doc = await freshDoc();
    await doc.openPath('/notes/a.md');
    doc.content = 'changed';
    failWrites = true;

    const saved = await doc.save();

    expect(saved).toBe(false);
    expect(errorDialogs()).toEqual(['/notes/a.md: Permission denied']);
    expect(doc.dirty).toBe(true);
    expect(files.get('/notes/a.md')).toBe('x');
  });

  it('パスの無い文書は保存先を尋ね、キャンセルされたら何も書かない', async () => {
    const doc = await freshDoc();
    doc.content = 'draft';
    mocks.save.mockResolvedValueOnce(null);

    const saved = await doc.save();

    expect(saved).toBe(false);
    expect(files.size).toBe(0);
    expect(doc.dirty).toBe(true);
  });

  it('パスの無い文書は選ばれた保存先に書き、その名前になる', async () => {
    const doc = await freshDoc();
    doc.content = 'draft';
    mocks.save.mockResolvedValueOnce('C:\\docs\\new.md');

    const saved = await doc.save();

    expect(saved).toBe(true);
    expect(files.get('C:\\docs\\new.md')).toBe('draft');
    expect(doc.name).toBe('new.md');
    expect(doc.dirty).toBe(false);
  });
});

describe('dirty と name', () => {
  it('新規文書は「無題」で未変更', async () => {
    const doc = await freshDoc();

    expect(doc.name).toBe('無題');
    expect(doc.dirty).toBe(false);
  });

  it('編集すると dirty になり、保存時の内容に戻すと dirty でなくなる', async () => {
    files.set('/notes/a.md', 'same');
    const doc = await freshDoc();
    await doc.openPath('/notes/a.md');

    doc.content = 'other';
    expect(doc.dirty).toBe(true);
    doc.content = 'same';
    expect(doc.dirty).toBe(false);
  });
});

describe('confirmDiscard', () => {
  async function dirtyDoc() {
    files.set('/notes/a.md', 'original');
    const doc = await freshDoc();
    await doc.openPath('/notes/a.md');
    doc.content = 'edited';
    mocks.message.mockClear();
    return doc;
  }

  it('未変更なら確認せずに続行する', async () => {
    const doc = await freshDoc();

    expect(await doc.confirmDiscard()).toBe(true);
    expect(mocks.message).not.toHaveBeenCalled();
  });

  it.each(['保存', 'Yes'])('「%s」なら保存してから続行する', async (answer) => {
    const doc = await dirtyDoc();
    mocks.message.mockResolvedValueOnce(answer);

    expect(await doc.confirmDiscard()).toBe(true);
    expect(files.get('/notes/a.md')).toBe('edited');
  });

  it.each(['保存しない', 'No'])('「%s」なら保存せずに続行する', async (answer) => {
    const doc = await dirtyDoc();
    mocks.message.mockResolvedValueOnce(answer);

    expect(await doc.confirmDiscard()).toBe(true);
    expect(files.get('/notes/a.md')).toBe('original');
  });

  it('キャンセルなら続行せず、別のファイルも開かない', async () => {
    const doc = await dirtyDoc();
    files.set('/notes/other.md', 'other');
    mocks.message.mockResolvedValueOnce('キャンセル');

    await doc.openPath('/notes/other.md');

    expect(doc.path).toBe('/notes/a.md');
    expect(doc.content).toBe('edited');
    expect(files.get('/notes/a.md')).toBe('original');
  });

  it('保存を選んでも保存に失敗したら続行しない', async () => {
    const doc = await dirtyDoc();
    failWrites = true;
    mocks.message.mockResolvedValueOnce('保存');

    expect(await doc.confirmDiscard()).toBe(false);
  });

  it('保存しないを選んで新規作成すると、空の無題文書になる', async () => {
    const doc = await dirtyDoc();
    mocks.message.mockResolvedValueOnce('保存しない');

    await doc.newDocument();

    expect(doc.path).toBeNull();
    expect(doc.content).toBe('');
    expect(doc.dirty).toBe(false);
  });
});
