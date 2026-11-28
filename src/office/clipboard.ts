export interface CopyAttempt {
  method: 'execCommand' | 'clipboard.write' | 'clipboard.writeText' | 'word.copyToClipboard';
  ok: boolean;
  error?: string;
  /** execCommand: si se pudo fijar también el HTML (evento «copy»). */
  rich?: boolean;
}

function message(e: unknown): string {
  if (e instanceof Error) return `${e.name}: ${e.message}`;
  return String(e);
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`sin respuesta en ${ms} ms`)), ms);
    p.then(
      v => {
        clearTimeout(t);
        resolve(v);
      },
      e => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/** Copia síncrona clásica. En WebKit solo funciona dentro de un gesto del usuario. */
function execCopy(text: string, html: string): CopyAttempt {
  let rich = false;
  const onCopy = (e: ClipboardEvent) => {
    if (!e.clipboardData) return;
    e.clipboardData.setData('text/plain', text);
    if (html) e.clipboardData.setData('text/html', html);
    e.preventDefault();
    rich = true;
  };
  const ta = document.createElement('textarea');
  ta.value = text || ' ';
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0;';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  document.addEventListener('copy', onCopy, true);
  let ok = false;
  let error: string | undefined;
  try {
    ok = document.execCommand('copy');
    if (!ok) error = 'execCommand devolvió false';
  } catch (e) {
    error = message(e);
  } finally {
    document.removeEventListener('copy', onCopy, true);
    ta.remove();
  }
  return { method: 'execCommand', ok, rich, ...(error ? { error } : {}) };
}

/**
 * Copia el informe (texto plano + HTML) con el primer método que funcione.
 * La primera llamada es síncrona, para aprovechar el gesto del usuario si lo hay:
 * llamar a esta función directamente desde el manejador del clic.
 */
export async function copyRich(text: string, html: string): Promise<CopyAttempt[]> {
  const attempts: CopyAttempt[] = [execCopy(text, html)];
  if (attempts[0]!.ok) return attempts;

  if (navigator.clipboard && typeof ClipboardItem !== 'undefined') {
    try {
      const item = new ClipboardItem({
        'text/plain': new Blob([text], { type: 'text/plain' }),
        ...(html ? { 'text/html': new Blob([html], { type: 'text/html' }) } : {}),
      });
      await withTimeout(navigator.clipboard.write([item]), 3000);
      attempts.push({ method: 'clipboard.write', ok: true });
      return attempts;
    } catch (e) {
      attempts.push({ method: 'clipboard.write', ok: false, error: message(e) });
    }
  } else {
    attempts.push({ method: 'clipboard.write', ok: false, error: 'API no disponible' });
  }

  if (navigator.clipboard?.writeText) {
    try {
      await withTimeout(navigator.clipboard.writeText(text), 3000);
      attempts.push({ method: 'clipboard.writeText', ok: true });
      return attempts;
    } catch (e) {
      attempts.push({ method: 'clipboard.writeText', ok: false, error: message(e) });
    }
  }
  return attempts;
}

export const copied = (attempts: CopyAttempt[]) => attempts.some(a => a.ok);
