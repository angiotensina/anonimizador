/**
 * Registro de diagnóstico, solo en desarrollo (servidor local). Nunca se envía
 * contenido del informe: únicamente recuentos, tiempos y resultados de copia.
 */
export function devlog(event: string, data: Record<string, unknown> = {}): void {
  if (location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
  try {
    void fetch('/log', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        event,
        at: new Date().toISOString(),
        focus: typeof document !== 'undefined' && document.hasFocus(),
        activation: (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation?.isActive ?? null,
        ...data,
      }),
    }).catch(() => undefined);
  } catch {
    /* sin servidor de desarrollo */
  }
}
