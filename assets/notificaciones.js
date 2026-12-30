// Notificaciones de los avisos: cada quien las activa en su celular desde la sección Avisos.
// Las manda /api/avisar; quién las recibe se guarda en Supabase (push_on y push_off).
(function () {
  'use strict';
  var T = window.Trip, $ = T.$, esc = T.esc, box = $('notif');
  var key = null, sub = null, working = false, synced = false;
  var ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  var installed = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  var able = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

  function paint() {
    if (!T.me || !key) { box.hidden = true; return; }
    var title = 'Que te lleguen al celular', text, btn = '';
    if (!able) {
      text = ios && !installed
        ? 'En iPhone primero agrega la página a tu inicio: toca Compartir y luego "Agregar a inicio". Ábrela desde ese ícono, entra con tu nombre y actívalas aquí.'
        : ios ? 'Tu iPhone necesita iOS 16.4 o más reciente. Actualízalo y vuelve a intentar.'
          : 'Este navegador no recibe notificaciones. Abre la página en Chrome y actívalas desde ahí.';
    } else if (Notification.permission === 'denied') {
      text = 'Las notificaciones de esta página están bloqueadas. Permítelas en los ajustes de tu celular y vuelve a abrirla.';
    } else if (sub) {
      title = 'Notificaciones activas'; text = 'Los avisos de los demás te llegan a este dispositivo.';
      btn = '<button class="btn" type="button" data-notif="off">Desactivar</button>';
    } else {
      text = 'Te avisamos cuando alguien publique, aunque tengas la página cerrada.';
      btn = '<button class="btn hot" type="button" data-notif="on">Activar</button>';
    }
    box.innerHTML = '<div><b>' + esc(title) + '</b><p>' + esc(text) + '</p></div>' + btn;
    box.hidden = false;
    var b = box.querySelector('button');
    if (b && working) { b.disabled = true; b.setAttribute('aria-busy', 'true'); }
  }

  function bytes(s) {
    var raw = atob(s.replace(/-/g, '+').replace(/_/g, '/')), out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  function sameKey(s) {
    var k = s.options && s.options.applicationServerKey;
    if (!k) return true;
    var a = new Uint8Array(k), b = bytes(key);
    return a.length === b.length && a.every(function (x, i) { return x === b[i]; });
  }
  async function save(s) {
    var j = s.toJSON(), r = await T.sb.rpc('push_on', { p_endpoint: s.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
    return !r.error && r.data === true;
  }

  // Al abrir: si este dispositivo ya las tenía activas, se renueva su registro.
  async function sync() {
    try {
      var r = await fetch('/api/avisar', { cache: 'no-store' });
      if (!r.ok) return;
      key = (await r.json()).key;
      if (able && Notification.permission === 'granted') {
        var reg = await navigator.serviceWorker.ready, s = await reg.pushManager.getSubscription();
        if (s && !sameKey(s)) { await s.unsubscribe(); s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) }); }
        if (s && await save(s)) sub = s;
      }
    } catch (e) { /* sin señal o sin configurar: no se ofrece nada */ }
    paint();
  }

  async function on() {
    if (await Notification.requestPermission() !== 'granted') return;
    var reg = await navigator.serviceWorker.ready;
    var s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
    if (!await save(s)) { await s.unsubscribe(); throw new Error('push_on'); }
    sub = s;
    reg.showNotification('Listo, ' + T.me.name, { body: 'Aquí te van a llegar los avisos del viaje.', icon: '/icons/icon-192.png', badge: '/icons/badge-96.png', tag: 'listo', data: { url: '/#avisos' } });
  }
  async function off() {
    var s = sub; sub = null;
    await T.sb.rpc('push_off', { p_endpoint: s.endpoint });
    await s.unsubscribe();
    T.toast('Ya no te llegan avisos a este dispositivo.');
  }
  box.addEventListener('click', async function (e) {
    var b = e.target.closest('[data-notif]');
    if (!b || working) return;
    var turnOn = b.getAttribute('data-notif') === 'on';
    working = true; paint();
    try { await (turnOn ? on() : off()); }
    catch (err) { T.toast(turnOn ? 'No se pudieron activar. Revisa tu conexión e intenta de nuevo.' : 'No se pudo desactivar. Intenta de nuevo.'); }
    working = false; paint();
  });

  // Después de publicar: pide que se mande a los demás. Si falla, el aviso ya quedó en la página.
  T.notify = async function (postId) {
    if (!key) return 0;
    try {
      var s = (await T.sb.auth.getSession()).data.session;
      var r = await fetch('/api/avisar', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + s.access_token }, body: JSON.stringify({ post: postId }) });
      return r.ok ? (await r.json()).sent : 0;
    } catch (e) { return 0; }
  };

  // Tocar la notificación lleva a Avisos, esté la página abierta o no.
  var pending = location.hash === '#avisos';
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', function (e) {
    if (!e.data || e.data.go !== 'avisos') return;
    if (!T.me) { pending = true; return; }
    T.load.posts(); T.goTo('avisos');
  });

  T.painters.push(function () {
    paint();
    if (!T.me) return;
    if (!synced) { synced = true; sync(); }
    if (pending) { pending = false; setTimeout(function () { T.goTo('avisos'); }, 500); }
  });
  T.resets.push(function () {  // al salir, este dispositivo deja de recibir
    synced = false;
    if (sub) { sub.unsubscribe().catch(function () {}); sub = null; }
  });
})();
