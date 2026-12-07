import { notFound } from './http.js';

// Rutas declaradas como [método, '/ruta/:id', handler]. Los parámetros son ids numéricos.
export function createRouter() {
  const routes = [];
  return {
    mount(prefix, defs, guard) {
      for (const [method, path, fn] of defs) {
        const keys = [];
        const re = new RegExp('^' + prefix + path.replace(/:(\w+)/g, (_, k) => (keys.push(k), '(\\d+)')) + '$');
        routes.push({ method, re, keys, fn, guard });
      }
    },
    async handle(ctx) {
      for (const r of routes) {
        if (r.method !== ctx.method) continue;
        const m = r.re.exec(ctx.path);
        if (!m) continue;
        ctx.params = Object.fromEntries(r.keys.map((k, i) => [k, Number(m[i + 1])]));
        r.guard?.(ctx);
        return r.fn(ctx);
      }
      throw notFound();
    },
  };
}
