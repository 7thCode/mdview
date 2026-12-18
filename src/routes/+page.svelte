<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { invoke } from '@tauri-apps/api/core';
  import { listen } from '@tauri-apps/api/event';
  import { getCurrentWebview } from '@tauri-apps/api/webview';
  import { getCurrentWindow } from '@tauri-apps/api/window';
  import Editor from '$lib/Editor.svelte';
  import MarkdownToolbar from '$lib/MarkdownToolbar.svelte';
  import Preview from '$lib/Preview.svelte';
  import PrintMarginDialog from '$lib/PrintMarginDialog.svelte';
  import { printMargin } from '$lib/printMargin.svelte';
  import { doc } from '$lib/document.svelte';
  import '../app.css';

  let editor: Editor;
  let dragging = $state(false);
  let marginDialogOpen = $state(false);

  const appWindow = getCurrentWindow();

  $effect(() => {
    void appWindow.setTitle(`${doc.dirty ? '● ' : ''}${doc.name} — MDView`);
  });

  function inTextField(): boolean {
    const active = document.activeElement;
    return active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement;
  }

  function showEditor(action: () => void) {
    if (doc.mode !== 'edit') doc.mode = 'edit';
    // 表示切替の反映を待ってから実行する
    queueMicrotask(action);
  }

  // 参照ビューに切り替え、描画の反映を待ってからネイティブの印刷ダイアログを開く
  async function printDocument() {
    doc.mode = 'view';
    // @page の余白は印刷時に参照されるため、設定値を style 要素として差し込む
    let style = document.getElementById('print-page-margin');
    if (!style) {
      style = document.createElement('style');
      style.id = 'print-page-margin';
      document.head.append(style);
    }
    style.textContent = `@page { margin: ${printMargin.mm}mm; }`;
    await tick();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await invoke('print_page');
  }

  async function handleMenu(id: string) {
    if (id.startsWith('recent:')) return doc.openPath(id.slice('recent:'.length));
    switch (id) {
      case 'new': return doc.newDocument();
      case 'open': return doc.openDialog();
      case 'save': return void (await doc.save());
      case 'save-as': return void (await doc.saveAs());
      case 'print-margin': return void (marginDialogOpen = true);
      case 'print': return printDocument();
      case 'toggle-mode': return doc.toggleMode();
      case 'find':
      case 'replace': return showEditor(() => editor.commands.find());
      // 検索欄の入力中は、文書ではなく入力欄側の Undo/Redo を使う
      case 'undo': return inTextField() ? void document.execCommand('undo') : editor.commands.undo();
      case 'redo': return inTextField() ? void document.execCommand('redo') : editor.commands.redo();
      case 'quit': return void (await appWindow.close());
    }
  }

  // OS(アプリアイコンへのドロップ・関連付け起動)から渡されたファイルを取り出して開く。
  // 単一ドキュメントのため先頭の 1 件だけ開く
  async function openPendingFiles() {
    const paths = await invoke<string[]>('take_pending_open');
    if (paths.length > 0) await doc.openPath(paths[0]);
  }

  onMount(() => {
    const cleanups: Array<() => void> = [];
    const track = (pending: Promise<() => void>) => void pending.then((off) => cleanups.push(off));

    track(listen<string>('menu', (event) => void handleMenu(event.payload)));

    // リスナー登録前に届いた分も取りこぼさないよう、登録後に一度取り出す
    const openFileListener = listen('open-file', () => void openPendingFiles());
    track(openFileListener);
    void openFileListener.then(openPendingFiles);

    track(
      appWindow.onCloseRequested(async (event) => {
        event.preventDefault();
        if (await doc.confirmDiscard()) await appWindow.destroy();
      })
    );

    track(
      getCurrentWebview().onDragDropEvent((event) => {
        const { type } = event.payload;
        dragging = type === 'enter' || type === 'over';
        if (type === 'drop' && event.payload.paths.length > 0) {
          void doc.openPath(event.payload.paths[0]);
        }
      })
    );

    return () => cleanups.forEach((off) => off());
  });
</script>

<div class="app" class:dragging>
  <header class="toolbar">
    <span class="filename" title={doc.path ?? ''}>{doc.dirty ? '● ' : ''}{doc.name}</span>
    <div class="modes" role="group" aria-label="モード">
      <button class:active={doc.mode === 'edit'} onclick={() => (doc.mode = 'edit')}>編集</button>
      <button class:active={doc.mode === 'view'} onclick={() => (doc.mode = 'view')}>MD</button>
    </div>
  </header>

  {#if doc.mode === 'edit'}
    <MarkdownToolbar onselect={(id) => editor.commands.applyTemplate(id)} />
  {/if}

  <main>
    <!-- 編集ビューは非表示でも保持し、モード切替後もUndo履歴とカーソル位置を維持する -->
    <section class="pane" hidden={doc.mode !== 'edit'}>
      <Editor
        bind:this={editor}
        value={doc.content}
        revision={doc.revision}
        onchange={(text) => (doc.content = text)}
      />
    </section>
    {#if doc.mode === 'view'}
      <section class="pane scroll">
        <Preview source={doc.content} />
      </section>
    {/if}
  </main>
</div>

{#if marginDialogOpen}
  <PrintMarginDialog onclose={() => (marginDialogOpen = false)} />
{/if}
