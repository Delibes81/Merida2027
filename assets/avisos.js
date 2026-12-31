// Muro de avisos del grupo.
(function () {
  'use strict';
  var T = window.Trip, $ = T.$, esc = T.esc;
  T.S.posts = [];

  function ago(ts) {
    var s = Math.max(0, (Date.now() - new Date(ts).getTime()) / 1000);
    if (s < 60) return 'ahora';
    if (s < 3600) return 'hace ' + Math.floor(s / 60) + ' min';
    if (s < 86400) return 'hace ' + Math.floor(s / 3600) + ' h';
    if (s < 172800) return 'ayer';
    return T.fmtDate(new Date(ts).toISOString().slice(0, 10));
  }

  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    var b = crypto.getRandomValues(new Uint8Array(16)); b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128;
    return Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join('').replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
  }

  function meta(p, m) {
    return '<p class="post-meta"><b>' + esc(m.name) + '</b><span>' + ago(p.created_at) + '</span></p><p class="post-body">' + esc(p.body) + '</p>';
  }
  function trash(p, what) {
    return p.author === T.me.id ? '<button class="icon-btn" type="button" data-post-del="' + esc(p.id) + '" aria-label="Borrar ' + what + '">' + T.TRASH + '</button>' : '';
  }
  // Solo se toca lo que cambió: si alguien está escribiendo una respuesta, su cuadro no se redibuja.
  function put(el, html) { if (el.html !== html) { el.innerHTML = html; el.html = html; } }

  // Cada aviso con sus respuestas; arriba, el que tuvo movimiento más reciente.
  function threads() {
    var by = {}, list = [];
    T.S.posts.forEach(function (p) { if (!p.reply_to && T.byId[p.author]) { by[p.id] = { p: p, replies: [], last: p.created_at }; list.push(by[p.id]); } });
    T.S.posts.forEach(function (p) {
      var t = p.reply_to && by[p.reply_to];
      if (!t || !T.byId[p.author]) return;
      t.replies.push(p); if (p.created_at > t.last) t.last = p.created_at;
    });
    list.forEach(function (t) { t.replies.sort(function (a, b) { return a.created_at < b.created_at ? -1 : 1; }); });
    return list.sort(function (a, b) { return a.last < b.last ? 1 : -1; });
  }

  function paint() {
    var ul = $('posts'), list = T.me ? threads() : [];
    if (!list.length) {
      ul.innerHTML = T.me ? '<li class="empty">Todavía no hay avisos. Aquí van los cambios de horario, los puntos de encuentro y lo que todos deban saber.</li>' : '';
      return;
    }
    var old = {}, prev = null;
    Array.prototype.slice.call(ul.children).forEach(function (li) {
      var id = li.getAttribute('data-thread');
      if (id && list.some(function (t) { return t.p.id === id; })) old[id] = li; else li.remove();
    });
    list.forEach(function (t) {
      var p = t.p, m = T.byId[p.author], li = old[p.id];
      if (!li) {
        li = document.createElement('li'); li.className = 'card thread'; li.setAttribute('data-thread', p.id);
        li.innerHTML = '<div class="post"></div><ul class="replies"></ul><div class="reply-foot"><button class="reply-btn" type="button" data-reply="' + esc(p.id) + '" aria-expanded="false">Responder</button></div>';
      }
      put(li.querySelector('.post'), T.av(m) + '<div class="post-main">' + meta(p, m) + '</div>' + trash(p, 'aviso'));
      var ru = li.querySelector('.replies');
      ru.hidden = !t.replies.length;
      put(ru, t.replies.map(function (r) {
        var a = T.byId[r.author];
        return '<li class="reply">' + T.av(a) + '<div class="post-main">' + meta(r, a) + '</div>' + trash(r, 'respuesta') + '</li>';
      }).join(''));
      var spot = prev ? prev.nextSibling : ul.firstChild;
      if (li !== spot && !li.contains(document.activeElement)) ul.insertBefore(li, spot);
      prev = li;
    });
  }

  // ── Responder ──
  function closeReply(li) {
    var f = li.querySelector('.reply-form');
    if (f) f.remove();
    li.querySelector('.reply-btn').setAttribute('aria-expanded', 'false');
    li.querySelector('.reply-btn').textContent = 'Responder';
  }
  function openReply(li) {
    T.all('.reply-form', $('posts')).forEach(function (f) { if (!f.querySelector('textarea').value.trim()) closeReply(f.closest('.thread')); });
    var id = li.getAttribute('data-thread'), p = T.S.posts.filter(function (x) { return x.id === id; })[0], name = T.byId[p.author].name;
    var f = document.createElement('form');
    f.className = 'reply-form';
    f.innerHTML = '<label class="sr" for="r-' + esc(id) + '">Tu respuesta</label><textarea id="r-' + esc(id) + '" maxlength="500" rows="1" required placeholder="' +
      (p.author === T.me.id ? 'Escribe una respuesta…' : 'Responder a ' + esc(name) + '…') + '"></textarea><button class="btn hot" type="submit">Enviar</button>';
    li.querySelector('.reply-foot').before(f);
    li.querySelector('.reply-btn').setAttribute('aria-expanded', 'true');
    li.querySelector('.reply-btn').textContent = 'Cancelar';
    f.querySelector('textarea').focus();
  }
  $('posts').addEventListener('click', function (e) {
    var b = e.target.closest('[data-reply]');
    if (!b) return;
    var li = b.closest('.thread');
    if (li.querySelector('.reply-form')) closeReply(li); else openReply(li);
  });
  $('posts').addEventListener('input', function (e) {  // el cuadro crece con el texto
    if (e.target.tagName !== 'TEXTAREA') return;
    e.target.style.height = 'auto'; e.target.style.height = Math.min(e.target.scrollHeight + 2, 160) + 'px';
  });
  $('posts').addEventListener('submit', async function (e) {
    e.preventDefault();
    var f = e.target, li = f.closest('.thread'), body = f.querySelector('textarea').value.trim(), id = uuid();
    if (!body || !T.me) return;
    T.busy(f, true);
    var r = await T.sb.from('posts').insert({ id: id, body: body, author: T.me.id, reply_to: li.getAttribute('data-thread') });
    T.busy(f, false);
    if (r.error) return T.toast(/reply_to/.test(r.error.message || '') ? 'Para responder falta correr el SQL en Supabase.' : 'No se pudo enviar. Intenta de nuevo.');
    closeReply(li);
    await T.load.posts();
    li.scrollIntoView({ block: 'nearest' });
    T.toast('Respuesta enviada.');
    T.notify(id);
  });

  T.load.posts = async function () {
    var r = await T.sb.from('posts').select('*').order('created_at', { ascending: false });
    if (r.error) return;
    T.S.posts = r.data; paint();
  };
  T.painters.push(paint);
  T.resets.push(function () { T.S.posts = []; });

  $('postForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    var body = $('postBody').value.trim();
    if (!body || !T.me) return;
    T.busy(this, true);
    var id = uuid();
    var r = await T.sb.from('posts').insert({ id: id, body: body, author: T.me.id });
    T.busy(this, false);
    if (r.error) return T.toast('No se pudo publicar. Intenta de nuevo.');
    $('postBody').value = ''; T.toast('Aviso publicado.'); T.load.posts();
    var n = await T.notify(id);
    if (n) T.toast('Aviso publicado. Le llegó a ' + n + (n === 1 ? ' dispositivo.' : ' dispositivos.'));
  });

  document.addEventListener('click', async function (e) {
    var b = e.target.closest('[data-post-del]');
    if (!b) return;
    var id = b.getAttribute('data-post-del'), before = T.S.posts;
    var n = before.filter(function (p) { return p.reply_to === id && p.author !== T.me.id; }).length;
    if (n && !confirm(n === 1 ? 'También se borra la respuesta que tiene. ¿Borrar el aviso?' : 'También se borran las ' + n + ' respuestas que tiene. ¿Borrar el aviso?')) return;
    T.S.posts = before.filter(function (p) { return p.id !== id && p.reply_to !== id; }); paint();
    var r = await T.sb.from('posts').delete().eq('id', id);
    if (r.error) { T.S.posts = before; paint(); T.toast('No se pudo borrar. Intenta de nuevo.'); }
  });

  // Refresca los "hace 5 min" sin recargar.
  setInterval(function () { if (T.me && T.S.posts.length) paint(); }, 60000);
})();
