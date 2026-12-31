/**
 * The server of the real save path: it counts the saves of this user, says with each answer how far it was, and refuses what a page made from an older
 * document. `other`: what another tab or device saves; `between`: right before the page's next save arrives. `down`: a save fails; `held`: it is on its
 * way until this is resolved; `stamps`: off, a proxy drops the header it says so in.
 */
export function countingServer(h, stored) {
  const stamp = () => `b,c.0,u.${server.count}`;
  const whole = body => ({ headers: new Headers(server.stamps ? { 'X-JE-Live': stamp() } : {}), json: async () => structuredClone(body) });
  const server = { stored, count: 0, kinds: [], between: null, down: false, held: null, stamps: true, other(change) { change(server.stored); server.count++; } };
  h.load('enhanced/config.js');
  h.JE.userConfig = { settings: {}, shortcuts: { Shortcuts: [] }, ...h.JE.userConfig };
  h.JE.currentSettings = h.JE.loadSettings();
  h.window.ApiClient.ajax = async req => {
    if (req.type !== 'POST') { server.kinds.push('read'); return req.dataType ? structuredClone(server.stored) : whole(server.stored); }
    await server.held?.promise;
    if (server.down) throw Error('offline');
    const between = server.between;
    server.between = null;
    if (between) server.other(between);
    const from = req.headers?.['X-JE-Live'];
    if (from && from !== stamp()) { server.kinds.push('refused'); throw { status: 409 }; }
    server.kinds.push('saved'); server.stored = JSON.parse(req.data); server.count++;
    return whole({ success: true });
  };
  return server;
}
