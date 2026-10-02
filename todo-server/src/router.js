export class Router {
  #routes = [];

  add(method, pattern, handler, status = 200) {
    this.#routes.push({
      method,
      segs: pattern.split('/').filter(Boolean),
      handler,
      status,
    });
  }

  find(method, pathname) {
    const parts = pathname.split('/').filter(Boolean);
    outer: for (const r of this.#routes) {
      if (r.method !== method || r.segs.length !== parts.length) continue;
      const params = {};
      for (let i = 0; i < r.segs.length; i++) {
        const s = r.segs[i];
        if (s.startsWith(':')) params[s.slice(1)] = decodeURIComponent(parts[i]);
        else if (s !== parts[i]) continue outer;
      }
      return { handler: r.handler, params, status: r.status };
    }
    return null;
  }
}
