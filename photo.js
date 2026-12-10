import * as THREE from 'three';

/* =================================================================
   Фото-режим: интерфейс прячется, камера свободно летает над хутором,
   можно выбрать время суток для кадра и приближение, спрятать героя —
   и сохранить снимок файлом PNG.

   Время на время съёмки стоит целиком (game.js: gdt = 0 — часы, грядки,
   животные, дождь), а в игре вместе идёт как обычно (общее время ведёт
   хозяин). Выбранный для кадра час — только вид: свет, небо, тени
   (game.js: updateLight(CR.viewHour())); игровые часы S.min, события и
   погода его не видят и в сохранение он не попадает. Тени и густота
   травы/деревьев считаются вокруг того места, куда смотрит камера
   (focus), растворение вещей у камеры выключено.

   Управление: WASD — лететь, мышь — смотреть, Q/E — ниже/выше,
   Shift — быстрее, колесо — приближение, Пробел — снимок, H — спрятать
   панель, P или Esc — выйти. На телефоне: левая половина — джойстик,
   правая — смотреть, кнопки ▲▼ — выше/ниже.
   В доме камера не летает (стены), а кружит вокруг героя, как обычно.
   ================================================================= */

let G = null, on = false, inside = false;
const pos = new THREE.Vector3(), vel = new THREE.Vector3(), fwd = new THREE.Vector3(), right = new THREE.Vector3();
const _want = new THREE.Vector3(), focusV = new THREE.Vector3();   // без аллокаций в кадре
let yaw = 0, pitch = 0, fov = 45, fov0 = 45, photoMin = 0, heroHidden = false, panelMin = false;
const held = new Set();
let look = null, joy = null, vert = 0;
let panel, flash, joyEl;
const $ = id => document.getElementById(id);

export const active = () => on;
// [fix:content] час для вида кадра (свет, небо, тени) или null — S.min не трогаем: по нему живут события и погода
export const viewHour = () => (on ? photoMin / 60 : null);
// центр карты теней и густоты травы/деревьев на время съёмки (game.js); в доме — как обычно, от героя
export const focus = () => (on && !inside ? focusV : null);
// куда смотрит камера: точка на земле под взглядом, но не дальше 14 м вперёд (тень мира — ±24 м вокруг неё)
function aim() {
  const gy = G.groundY(pos.x, pos.z), d = pitch < -0.08 ? Math.min(14, Math.max(0, pos.y - gy) / Math.tan(-pitch)) : 14;
  focusV.set(pos.x - Math.sin(yaw) * d, 0, pos.z - Math.cos(yaw) * d);
  focusV.y = G.groundY(focusV.x, focusV.z);
}
export function init(ctx) { G = ctx; buildUI(); bind(); }

export function toggle() { if (on) exit(); else enter(); }
export function enter() {
  if (on || G.mode !== 'play' || !G.P) return;
  if (document.querySelector('.modal.show')) return;
  on = true; inside = !!(G.IN && G.IN.inside);
  G.keys.clear(); G.input.x = G.input.z = 0; held.clear(); vel.set(0, 0, 0); vert = 0;
  const cam = G.camera; pos.copy(cam.position);
  cam.getWorldDirection(fwd); yaw = Math.atan2(-fwd.x, -fwd.z); pitch = Math.asin(THREE.MathUtils.clamp(fwd.y, -1, 1));
  fov0 = cam.fov; fov = cam.fov; if (!inside) aim();
  photoMin = G.S.min;
  G.ui.classList.add('cr-photo'); panel.classList.add('show'); panel.classList.toggle('min', panelMin);
  $('crPhT').value = String(Math.round(Math.min(1410, Math.max(300, photoMin)))); $('crPhZ').value = String(Math.round(fov));
  paintTime(); paintHero();
  $('crPhH').textContent = inside ? 'В доме камера кружит вокруг героя: тяни мышью, колесо — ближе' : (G.isTouch ? 'Слева — лететь, справа — смотреть, ▲▼ — выше и ниже' : 'WASD — лететь · мышь — смотреть · Q/E — ниже/выше · Shift — быстрее · колесо — приближение · Пробел — снимок · H — спрятать панель');
  panel.querySelectorAll('.cr-touch').forEach(b => { b.style.display = G.isTouch && !inside ? '' : 'none'; });
  G.sfx('click', 0.3);
}
export function exit() {
  if (!on) return;
  on = false; held.clear(); look = joy = null; joyEl.style.display = 'none';
  G.camera.fov = fov0; G.camera.updateProjectionMatrix(); G.camera.rotation.order = 'XYZ';
  if (heroHidden && G.P) G.P.g.visible = true;
  G.ui.classList.remove('cr-photo'); panel.classList.remove('show');
  G.updateBar();
}

/* ---------------- кадр ---------------- */
// время стоит (в игре вместе — идёт); свет и небо — по выбранному часу (viewHour), сами часы S.min не трогаем
export function update() {
  if (!on) return;
  if (G.mode !== 'play') { exit(); return; }
  if (heroHidden && G.P) G.P.g.visible = false;
}
// камера (зовётся из game.js вместо обычной); false — пусть рулит game.js (в доме)
export function camera(dt) {
  if (!on || inside) return false;
  const cam = G.camera;
  fwd.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
  right.set(Math.cos(yaw), 0, -Math.sin(yaw));
  let f = 0, s = 0, u = vert;
  if (held.has('KeyW') || held.has('ArrowUp')) f += 1; if (held.has('KeyS') || held.has('ArrowDown')) f -= 1;
  if (held.has('KeyD') || held.has('ArrowRight')) s += 1; if (held.has('KeyA') || held.has('ArrowLeft')) s -= 1;
  if (held.has('KeyE')) u += 1; if (held.has('KeyQ')) u -= 1;
  if (joy) { f += -joy.dy; s += joy.dx; }
  const sp = (held.has('ShiftLeft') || held.has('ShiftRight') ? 11 : 4) * (fov / 45);
  const want = _want.set(0, u, 0).addScaledVector(fwd, f).addScaledVector(right, s);
  if (want.lengthSq() > 1) want.normalize();
  vel.lerp(want.multiplyScalar(sp), 1 - Math.exp(-dt * 6));
  pos.addScaledVector(vel, dt);
  // над землёй, в пределах долины
  const r = Math.hypot(pos.x, pos.z); if (r > 140) { pos.x *= 140 / r; pos.z *= 140 / r; }
  const gy = G.groundY(pos.x, pos.z) + 0.35; if (pos.y < gy) pos.y = gy; if (pos.y > 70) pos.y = 70;
  cam.position.copy(pos); cam.rotation.order = 'YXZ'; cam.rotation.set(pitch, yaw, 0);
  aim();
  if (Math.abs(cam.fov - fov) > 0.01) { cam.fov += (fov - cam.fov) * Math.min(1, dt * 10); cam.updateProjectionMatrix(); }
  return true;
}

/* ---------------- снимок ---------------- */
function snap() {
  // [fix4:perfui] снимок — в повышенном разрешении (pixelRatio до 2): на телефоне адаптация держит экран ниже, снимок был 390×844; потом — как было
  const R = G.renderer, pr0 = R.getPixelRatio(), pr = Math.max(pr0, Math.min(window.devicePixelRatio || 1, 2));
  try {
    if (pr !== pr0) R.setPixelRatio(pr);
    G.post.render(0);
    const url = G.renderer.domElement.toDataURL('image/png');
    const m = Math.floor(photoMin) % 1440, hh = String(Math.floor(m / 60)).padStart(2, '0'), mm = String(m % 60).padStart(2, '0');
    const a = document.createElement('a'); a.href = url; a.download = `Тихий-хутор-день-${G.S.day}-${hh}-${mm}.png`;
    document.body.appendChild(a); a.click(); a.remove();
  } catch (e) { console.warn(e); notice('Не получилось сохранить снимок'); return; }
  finally { if (R.getPixelRatio() !== pr0) R.setPixelRatio(pr0); }   // [fix4:perfui]
  flash.classList.remove('go'); void flash.offsetWidth; flash.classList.add('go');
  shutter(); notice('Снимок сохранён в «Загрузки»');
  const c = G.S.craft; if (c && c.made) c.made.photo = (c.made.photo || 0) + 1;
  G.progress('cr_photo');
}
// щелчок затвора — синтезированный, без файла
function shutter() {
  const A = window.__hutorAudio && window.__hutorAudio.actx;
  const sb = $('bSound'); if (sb && sb.classList.contains('off')) return;
  if (!A) { G.sfx('click', 0.6); return; }
  try {
    const sr = A.sampleRate, len = Math.floor(sr * 0.16), buf = A.createBuffer(1, len, sr), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) { const t = i / sr, a = Math.exp(-t * 90) + (t > 0.07 ? Math.exp(-(t - 0.07) * 120) * 0.7 : 0); d[i] = (Math.random() * 2 - 1) * a; }
    const src = A.createBufferSource(); src.buffer = buf;
    const f = A.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2400; f.Q.value = 0.8;
    const g = A.createGain(); g.gain.value = 0.55;
    src.connect(f); f.connect(g); g.connect(A.destination); src.start();
  } catch (e) { G.sfx('click', 0.6); }
}
let noticeT = 0;
function notice(t) { const n = $('crPhN'); n.textContent = t; n.style.opacity = '1'; clearTimeout(noticeT); noticeT = setTimeout(() => { n.style.opacity = '0'; }, 2200); }

/* ---------------- интерфейс ---------------- */
const clock = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(Math.floor(m % 60 / 10) * 10).padStart(2, '0')}`;
function paintTime() { $('crPhTime').textContent = clock(photoMin) + (Math.abs(photoMin - G.S.min) > 5 ? ' · только для снимка' : ''); }
function paintHero() { panel.querySelector('[data-p=hero]').textContent = heroHidden ? 'Показать героя' : 'Спрятать героя'; }
function buildUI() {
  panel = document.createElement('div'); panel.id = 'crPhoto'; panel.className = 'card cr-panel';
  panel.innerHTML = `<div class="cr-ph"><b>Фото-режим</b><button class="cr-x" data-p="min" title="Свернуть панель (H)">–</button></div>
    <div class="cr-pt" id="crPhH"></div>
    <div class="cr-sl"><span>Время</span><input type="range" id="crPhT" min="300" max="1410" step="10"><b id="crPhTime"></b></div>
    <div class="cr-sl"><span>Приближение</span><input type="range" id="crPhZ" min="18" max="75" step="1" style="direction:rtl"><b></b></div>
    <div class="cr-pb"><button class="btn ghost cr-touch" data-p="dn">▼</button><button class="btn ghost cr-touch" data-p="up">▲</button><button class="btn ghost" data-p="hero">Спрятать героя</button><button class="btn ghost" data-p="exit">Выйти</button><button class="btn honey" data-p="snap">Снимок</button></div>
    <div class="cr-note" id="crPhN"></div>`;
  document.body.appendChild(panel);
  flash = document.createElement('div'); flash.id = 'crFlash'; document.body.appendChild(flash);
  joyEl = document.createElement('div'); joyEl.id = 'crJoy'; joyEl.innerHTML = '<b></b>'; document.body.appendChild(joyEl);
  panel.addEventListener('pointerdown', e => {
    e.stopPropagation();
    const p = e.target.dataset && e.target.dataset.p;
    if (p === 'up' || p === 'dn') { vert = p === 'up' ? 1 : -1; e.target.setPointerCapture && e.target.setPointerCapture(e.pointerId); }
  });
  const stopVert = () => { vert = 0; };
  panel.addEventListener('pointerup', stopVert); panel.addEventListener('pointercancel', stopVert);
  panel.onclick = e => {
    const p = e.target.dataset && e.target.dataset.p;
    if (p === 'snap') snap();
    if (p === 'exit') exit();
    if (p === 'hero') { heroHidden = !heroHidden; if (G.P) G.P.g.visible = !heroHidden; paintHero(); G.sfx('click', 0.25); }
    if (p === 'min') { panelMin = !panelMin; panel.classList.toggle('min', panelMin); }
  };
  $('crPhT').oninput = e => { photoMin = +e.target.value; paintTime(); };
  $('crPhZ').oninput = e => { fov = +e.target.value; };
}

/* ---------------- ввод (перехват до game.js, пока режим включён) ---------------- */
function bind() {
  const canvas = () => G.renderer.domElement;
  addEventListener('keydown', e => {
    if (!on) {
      if (e.code === 'KeyP' && !e.repeat && G.mode === 'play' && !document.querySelector('.modal.show') && !(G.busy > 0) && !(G.yardActive && G.yardActive())) enter();
      return;
    }
    if (document.querySelector('.modal.show')) return;
    if (e.code === 'KeyF') return;   // полный экран — как обычно
    e.stopPropagation();
    if (e.code === 'Escape' || (e.code === 'KeyP' && !e.repeat)) { e.preventDefault(); exit(); return; }
    if (e.code === 'Space' || e.code === 'Enter') { e.preventDefault(); if (!e.repeat) snap(); return; }
    if (e.code === 'KeyH' && !e.repeat) { panelMin = !panelMin; panel.classList.toggle('min', panelMin); return; }
    if (e.code === 'Tab') e.preventDefault();
    held.add(e.code);
  }, true);
  addEventListener('keyup', e => { held.delete(e.code); }, true);
  addEventListener('blur', () => { held.clear(); vert = 0; });
  // мышь и пальцы: свои джойстик и взгляд (вне дома)
  addEventListener('pointerdown', e => {
    if (!on || e.target !== canvas()) return;
    if (inside) { if (G.isTouch && e.clientX < innerWidth * 0.5) e.stopPropagation(); return; }   // в доме — только вращение камеры игры
    e.stopPropagation();
    if (G.isTouch && e.clientX < innerWidth * 0.5 && !joy) { joy = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0 }; joyEl.style.display = 'block'; joyEl.style.left = (e.clientX - 60) + 'px'; joyEl.style.top = (e.clientY - 60) + 'px'; return; }
    look = { id: e.pointerId, x: e.clientX, y: e.clientY };
  }, true);
  addEventListener('pointermove', e => {
    if (!on || inside) return;
    if (joy && e.pointerId === joy.id) { let dx = e.clientX - joy.x, dy = e.clientY - joy.y; const d = Math.hypot(dx, dy); if (d > 50) { dx *= 50 / d; dy *= 50 / d; } joy.dx = dx / 50; joy.dy = dy / 50; joyEl.firstElementChild.style.transform = `translate(${dx}px,${dy}px)`; e.stopPropagation(); return; }
    if (look && e.pointerId === look.id) {
      const k = (G.isTouch ? 0.005 : 0.0035) * (fov / 45);
      yaw -= (e.clientX - look.x) * k; pitch = THREE.MathUtils.clamp(pitch - (e.clientY - look.y) * k, -1.45, 1.45);
      look.x = e.clientX; look.y = e.clientY; e.stopPropagation();
    }
  }, true);
  const end = e => {
    if (joy && e.pointerId === joy.id) { joy = null; joyEl.style.display = 'none'; joyEl.firstElementChild.style.transform = ''; }
    if (look && e.pointerId === look.id) look = null;
  };
  addEventListener('pointerup', end, true); addEventListener('pointercancel', end, true);
  addEventListener('wheel', e => {
    if (!on || inside || e.target !== canvas()) return;
    e.stopPropagation(); fov = THREE.MathUtils.clamp(fov + Math.sign(e.deltaY) * 3, 18, 75); $('crPhZ').value = String(Math.round(fov));
  }, { capture: true, passive: true });
  // сохранение при закрытии вкладки — с настоящим временем (toJSON и так его подставит)
  const pm = $('pMenu'); if (pm) pm.addEventListener('click', () => exit(), true);
}
