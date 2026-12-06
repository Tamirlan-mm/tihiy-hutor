// отладочные помощники для проверки (не для коммита)
const wait = ms => new Promise(r => setTimeout(r, ms));
window.T = {
  async ready() { while (!window.__hutor || document.getElementById('mNew').disabled) await wait(200); },
  async shot(name, w = 960, h = 540) {
    const H = __hutor, r = H.renderer, c = H.camera; const ow = innerWidth, oh = innerHeight;
    r.setSize(w, h, false); c.aspect = w / h; c.updateProjectionMatrix();
    const d = H.snap(0.82);
    r.setSize(ow, oh, false); c.aspect = ow / oh; c.updateProjectionMatrix();
    const b = await (await fetch(d)).blob();
    return await (await fetch('http://127.0.0.1:5204/save?name=' + name + '.jpg', { method: 'POST', body: b })).text();
  },
  run(sec, dt = 1 / 30) { __hutor.step(Math.max(1, Math.round(sec / dt)), dt); },
  cam(off, pitch = 0.12, dist = 3.5) { const P = __hutor.P(); __hutor.setCam(P.g.rotation.y + off, pitch, dist); this.run(1.2); },
  async start() {
    await this.ready();
    document.getElementById('mNew').click(); await wait(600); const b = document.getElementById('mStart'); b.click(); if (__hutor.mode !== 'play') b.click();
    await wait(900); document.getElementById('info').classList.remove('show');
  },
  async pose(kind, frac, name, off = -1.0, pitch = 0.12, dist = 3.3) {
    const H = __hutor, CH = H.CH; this.cam(off, pitch, dist);
    const D = CH.playAction(kind, {}); this.run(D * frac); const r = await this.shot(name); CH.stopAction(); this.run(0.4); return r;
  },
};
export default window.T;
