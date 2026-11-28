import { processHtml, type ProcessResult } from '../core/html';
import { TAG, type Category } from '../core/types';
import { copied, copyRich, type CopyAttempt } from './clipboard';
import { devlog } from './devlog';
import { sendChunked, type DialogPayload, type DialogReply } from './protocol';

Office.onReady(() => {
  /* el botón se registra abajo */
});

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');

async function readBodyHtml(): Promise<string> {
  return Word.run(async context => {
    const html = context.document.body.getHtml();
    await context.sync();
    return html.value;
  });
}

function summarize(counts: Partial<Record<Category, number>>): Array<{ label: string; count: number }> {
  return (Object.keys(TAG) as Category[])
    .filter(c => (counts[c] ?? 0) > 0)
    .map(c => ({ label: TAG[c], count: counts[c]! }));
}

function errorText(e: unknown): string {
  if (e && typeof e === 'object' && 'code' in e && 'message' in e) return `${String(e.message)} (${String(e.code)})`;
  if (e instanceof Error) return e.message;
  return String(e);
}

/** Abre la ventana y espera a que se cierre. */
function showDialog(payload: DialogPayload): Promise<DialogReply | null> {
  return new Promise(resolve => {
    // Relativo a esta página: en producción el complemento vive en un subdirectorio.
    const url = new URL('dialog.html', location.href).href;
    Office.context.ui.displayDialogAsync(url, { height: 46, width: 32 }, res => {
      if (res.status !== Office.AsyncResultStatus.Succeeded) {
        devlog('dialog-failed', { code: res.error.code, message: res.error.message });
        resolve(null);
        return;
      }
      const dialog = res.value;
      let finished = false;
      const finish = (reply: DialogReply | null) => {
        if (finished) return;
        finished = true;
        try {
          dialog.close();
        } catch {
          /* ya cerrada */
        }
        resolve(reply);
      };
      dialog.addEventHandler(Office.EventType.DialogMessageReceived, arg => {
        if (!('message' in arg)) return;
        let msg: DialogReply;
        try {
          msg = JSON.parse(arg.message) as DialogReply;
        } catch {
          return;
        }
        if (msg.type === 'ready') sendChunked(m => dialog.messageChild(m), payload);
        else if (msg.type === 'close') finish(msg);
      });
      // El usuario cerró la ventana con el botón rojo.
      dialog.addEventHandler(Office.EventType.DialogEventReceived, () => finish(null));
    });
  });
}

class LeakError extends Error {}

/**
 * Copia nativa de Word (WordApiDesktop 1.4): Word copia lo seleccionado, así
 * que el informe anonimizado se inserta un instante al final del documento,
 * se copia y se borra. El cursor vuelve a donde estaba. El control de cambios
 * se desactiva durante la operación para no dejar revisiones.
 */
async function nativeCopy(html: string): Promise<CopyAttempt> {
  if (!Office.context.requirements.isSetSupported('WordApiDesktop', '1.4')) {
    return { method: 'word.copyToClipboard', ok: false, error: 'WordApiDesktop 1.4 no disponible' };
  }
  try {
    return await Word.run(async context => {
      const doc = context.document;
      const body = doc.body;
      const original = doc.getSelection();
      context.trackedObjects.add(original);
      const parasBefore = body.paragraphs;
      parasBefore.load('items');
      body.load('text');
      doc.load('changeTrackingMode');
      await context.sync();
      const countBefore = parasBefore.items.length;
      const textBefore = body.text;
      const mode = doc.changeTrackingMode;
      if (mode !== Word.ChangeTrackingMode.off) doc.changeTrackingMode = Word.ChangeTrackingMode.off;

      let copiedOk = false;
      let error: string | undefined;
      const inserted = body.insertHtml(html, Word.InsertLocation.end);
      try {
        inserted.select();
        await context.sync();
        doc.selection.copyToClipboard();
        await context.sync();
        copiedOk = true;
      } catch (e) {
        error = errorText(e);
      } finally {
        // Quitar siempre lo insertado, haya copiado o no.
        inserted.delete();
        await context.sync();
        // Al insertar al final, Word deja la marca de fin de documento en un
        // párrafo vacío nuevo. Se une el último párrafo original con ella
        // (borrando solo su marca de párrafo), y el documento queda como estaba.
        const after = body.paragraphs;
        after.load('items/text');
        await context.sync();
        const n = after.items.length;
        if (n === countBefore + 1 && after.items[n - 1]!.text === '' && n >= 2) {
          const prev = after.items[n - 2]!;
          const last = after.items[n - 1]!;
          prev.getRange(Word.RangeLocation.content).getRange(Word.RangeLocation.end)
            .expandTo(last.getRange(Word.RangeLocation.start))
            .delete();
          await context.sync();
        }
        if (mode !== Word.ChangeTrackingMode.off) doc.changeTrackingMode = mode;
        try {
          original.select();
        } catch {
          /* la selección original ya no existe */
        }
        context.trackedObjects.remove(original);
        body.load('text');
        const check = body.paragraphs;
        check.load('items');
        await context.sync();
        devlog('native-integrity', {
          textSame: body.text === textBefore,
          parasBefore: countBefore,
          parasAfter: check.items.length,
        });
      }
      return copiedOk
        ? { method: 'word.copyToClipboard' as const, ok: true }
        : { method: 'word.copyToClipboard' as const, ok: false, error: error ?? 'desconocido' };
    });
  } catch (e) {
    return { method: 'word.copyToClipboard', ok: false, error: errorText(e) };
  }
}

/**
 * Inicia la escritura en el portapapeles en el mismo instante del clic, antes
 * de leer el documento: WebKit solo permite copiar mientras dura la
 * «activación» que deja el clic. El contenido llega después, como promesa.
 * Si el control final encuentra fugas, la promesa falla y no se copia nada.
 */
function startEarlyWrite(result: Promise<ProcessResult>): Promise<CopyAttempt> {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    return Promise.resolve({ method: 'clipboard.write', ok: false, error: 'API no disponible' });
  }
  const safe = result.then(r => {
    if (r.leaks.length) throw new LeakError('fugas');
    return r;
  });
  try {
    const item = new ClipboardItem({
      'text/plain': safe.then(r => new Blob([r.text], { type: 'text/plain' })),
      'text/html': safe.then(r => new Blob([r.html], { type: 'text/html' })),
    });
    return navigator.clipboard.write([item]).then(
      () => ({ method: 'clipboard.write', ok: true }),
      (e: unknown) => ({ method: 'clipboard.write', ok: false, error: e instanceof Error ? `${e.name}: ${e.message}` : String(e) }),
    );
  } catch (e) {
    return Promise.resolve({ method: 'clipboard.write', ok: false, error: String(e) });
  }
}

/** Botón «Anonimizar y copiar». */
function anonimizarYCopiar(event: Office.AddinCommands.Event): void {
  const t0 = performance.now();
  const activation = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation?.isActive ?? null;
  const times = { read: 0, process: 0 };
  const result = readBodyHtml().then(html => {
    times.read = Math.round(performance.now() - t0);
    const r = processHtml(html, parse);
    times.process = Math.round(performance.now() - t0) - times.read;
    return r;
  });
  // Síncrono, en el mismo turno del clic.
  const early = startEarlyWrite(result);
  void finish(event, result, early, activation, times);
}

async function finish(
  event: Office.AddinCommands.Event,
  result: Promise<ProcessResult>,
  early: Promise<CopyAttempt>,
  activation: boolean | null,
  times: { read: number; process: number },
): Promise<void> {
  let payload: DialogPayload;
  try {
    const r = await result;
    const summary = summarize(r.counts);
    const first = await early;
    if (r.leaks.length) {
      devlog('leaks', { leaks: r.leaks, stats: r.stats });
      payload = {
        mode: 'error',
        message:
          'No se ha copiado nada: el control final ha encontrado datos sin anonimizar ' +
          `(${r.leaks.map(c => TAG[c]).join(', ')}). Avisa para revisar este informe.`,
        summary,
      };
    } else {
      // 1) escritura temprana (funciona en algunos sistemas); 2) copia nativa de Word;
      // 3) si todo falla, la ventana con el botón «Copiar».
      const attempts: CopyAttempt[] = [first];
      if (!first.ok) attempts.push(await nativeCopy(r.html));
      const ok = copied(attempts);
      devlog('copy', { activation, attempts, stats: r.stats, counts: r.counts, warnings: r.warnings.length, ms: times });
      payload = { mode: ok ? 'done' : 'copy', text: r.text, html: r.html, summary, warnings: r.warnings };
    }
  } catch (e) {
    devlog('error', { message: errorText(e) });
    payload = { mode: 'error', message: `No se ha podido leer el documento: ${errorText(e)}` };
  }
  try {
    const reply = await showDialog(payload);
    devlog('dialog-closed', reply ? { ...reply } : { reply: null });
  } finally {
    event.completed();
  }
}

Office.actions.associate('anonimizarYCopiar', anonimizarYCopiar);
