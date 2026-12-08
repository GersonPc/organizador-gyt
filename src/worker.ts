import { LOT_API } from '../app/lot-data.ts';
import { LotesAlmacen } from './lotes-almacen.ts';

export { LotesAlmacen };

interface Env {
  ALMACEN_LOTES?: DurableObjectNamespace<LotesAlmacen>;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname, origin } = new URL(request.url);
    if (pathname !== LOT_API && !pathname.startsWith(`${LOT_API}/`)) return new Response('Not Found', { status: 404 });
    const noCache = { 'Cache-Control': 'no-store' };
    if (!['GET', 'HEAD'].includes(request.method) && request.headers.get('Origin') !== origin) {
      return Response.json({ message: 'Abre el Organizador para continuar.' }, { status: 403, headers: noCache });
    }
    if (!env.ALMACEN_LOTES) {
      return Response.json({ message: 'El almacenamiento aún no está configurado.' }, { status: 503, headers: noCache });
    }
    try {
      return await env.ALMACEN_LOTES.getByName('organizador-gyt').fetch(request);
    } catch {
      return Response.json({ message: 'No se pudo acceder a los lotes. Intenta nuevamente.' }, { status: 503, headers: noCache });
    }
  },
} satisfies ExportedHandler<Env>;
