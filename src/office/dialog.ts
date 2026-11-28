import { copied, copyRich, type CopyAttempt } from './clipboard';
import { devlog } from './devlog';
import { ChunkReceiver, type DialogPayload, type DialogReply } from './protocol';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

let payload: DialogPayload | null = null;
let closeTimer: number | undefined;

function reply(msg: DialogReply): void {
  Office.context.ui.messageParent(JSON.stringify(msg));
}

function close(copiedOk: boolean, attempts?: CopyAttempt[]): void {
  reply({ type: 'close', copied: copiedOk, ...(attempts ? { attempts } : {}) });
}

function renderSummary(p: DialogPayload): void {
  const list = $('summary');
  list.replaceChildren();
  for (const s of p.summary ?? []) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = s.label.charAt(0) + s.label.slice(1).toLowerCase();
    const n = document.createElement('span');
    n.className = 'count';
    n.textContent = String(s.count);
    li.append(name, n);
    list.append(li);
  }
  $('summary-box').hidden = !(p.summary && p.summary.length);
  const warn = $('warnings');
  warn.textContent = (p.warnings ?? []).join(' ');
  warn.hidden = !(p.warnings && p.warnings.length);
  $<HTMLPreElement>('preview').textContent = p.text ?? '';
  $('preview-box').hidden = !p.text;
}

function showDone(auto: boolean): void {
  document.body.dataset.mode = 'done';
  $('title').textContent = 'Copiado al portapapeles';
  $('subtitle').textContent = 'Ya puedes pegarlo (⌘V). El documento original no se ha modificado.';
  $('copy').hidden = true;
  $('close').hidden = false;
  $('close').focus();
  if (auto) closeTimer = window.setTimeout(() => close(true), 3500);
}

function cancelAutoClose(): void {
  if (closeTimer !== undefined) {
    clearTimeout(closeTimer);
    closeTimer = undefined;
  }
}

function render(p: DialogPayload): void {
  payload = p;
  renderSummary(p);
  if (p.mode === 'error') {
    document.body.dataset.mode = 'error';
    $('title').textContent = 'No se ha copiado';
    $('subtitle').textContent = p.message ?? 'Error desconocido.';
    $('copy').hidden = true;
    $('close').hidden = false;
    $('close').focus();
    return;
  }
  if (p.mode === 'done') {
    showDone(true);
    return;
  }
  // mode === 'copy': hace falta un clic (o Intro) para que el sistema permita copiar.
  document.body.dataset.mode = 'copy';
  $('title').textContent = 'Informe anonimizado';
  $('subtitle').textContent = 'Pulsa «Copiar» (o Intro) para llevarlo al portapapeles.';
  $('copy').hidden = false;
  $('close').hidden = false;
  $('copy').focus();
  // Intento sin clic: en algunos sistemas basta con que la ventana tenga el foco.
  void copyRich(p.text ?? '', p.html ?? '').then(attempts => {
    devlog('dialog-autocopy', { attempts });
    if (copied(attempts)) showDone(true);
  });
}

function onCopyClick(): void {
  if (!payload) return;
  // Sin await antes de copyRich: la copia tiene que ocurrir dentro del gesto.
  void copyRich(payload.text ?? '', payload.html ?? '').then(attempts => {
    devlog('dialog-copy', { attempts });
    if (copied(attempts)) {
      showDone(false);
      window.setTimeout(() => close(true, attempts), 900);
    } else {
      $('subtitle').textContent =
        'El sistema no ha permitido copiar. Selecciona el texto de la vista previa y pulsa ⌘C.';
      ($('preview-box') as HTMLDetailsElement).open = true;
    }
  });
}

Office.onReady(() => {
  const receiver = new ChunkReceiver();
  $('copy').addEventListener('click', onCopyClick);
  $('close').addEventListener('click', () => close(document.body.dataset.mode === 'done'));
  $('preview-box').addEventListener('toggle', cancelAutoClose);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') close(document.body.dataset.mode === 'done');
  });
  document.addEventListener('pointerdown', cancelAutoClose);
  Office.context.ui.addHandlerAsync(
    Office.EventType.DialogParentMessageReceived,
    arg => {
      if (!('message' in arg)) return;
      const p = receiver.push(arg.message);
      if (p) render(p);
    },
    () => reply({ type: 'ready' }),
  );
});
