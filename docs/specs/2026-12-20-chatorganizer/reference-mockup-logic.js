(function () {
  var D = window.WTM_DATA;
  var NOW = new Date('2026-12-20T13:00:00');
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var BY = {}; D.chars.forEach(function (c) { BY[c.name] = c; });
  var st = {
    tab: 'welcome', theme: 'weyland', av: 'theme', sl: 'off', borrow: true,
    grouped: false, chatSort: 'date', chatDir: 'desc', gSort: 'name', gDir: 'asc', closed: {},
    view: 'grid', cSort: 'name', cDir: 'asc', q: '', editing: false, draft: null, order: null
  };
  var TOP = {
    off: ['fa-sliders', 'fa-plug', 'fa-font', 'fa-book-atlas', 'fa-user-gear', 'fa-image', 'fa-cubes', 'fa-face-smile', 'fa-address-card'],
    on: ['fa-gear', 'fa-cloud-arrow-down', 'fa-book-atlas', 'fa-address-card', 'fa-list-ul']
  };
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  // ---------------- theme, the way core's applyTheme does it ----------------
  function rgbaOf(s) { var m = String(s).match(/rgba?\(([^)]+)\)/); if (!m) return [0, 0, 0, 1]; var p = m[1].split(',').map(function (x) { return parseFloat(x); }); if (p.length < 4) p.push(1); return p; }
  function lum(c) { var f = function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); }
  function applyTheme() {
    var t = D.themes[st.theme], r = document.documentElement.style, c = t.colors;
    var map = { main: '--SmartThemeBodyColor', italics: '--SmartThemeEmColor', underline: '--SmartThemeUnderlineColor', quote: '--SmartThemeQuoteColor', blurTint: '--SmartThemeBlurTintColor', chatTint: '--SmartThemeChatTintColor', userMes: '--SmartThemeUserMesBlurTintColor', botMes: '--SmartThemeBotMesBlurTintColor', shadow: '--SmartThemeShadowColor', border: '--SmartThemeBorderColor' };
    Object.keys(map).forEach(function (key) { if (c[key]) r.setProperty(map[key], c[key]); });
    var rgb = c.main.split('(')[1].split(')')[0].split(',');   // as power-user.js applyThemeColor('main')
    r.setProperty('--SmartThemeCheckboxBgColorR', rgb[0]); r.setProperty('--SmartThemeCheckboxBgColorG', rgb[1]); r.setProperty('--SmartThemeCheckboxBgColorB', rgb[2]); r.setProperty('--SmartThemeCheckboxBgColorA', rgb[3]);
    r.setProperty('--blurStrength', String(t.blur)); r.setProperty('--shadowWidth', String(t.shadowWidth)); r.setProperty('--fontScale', String(t.fontScale));
    $('custom-style').textContent = t.css;
    document.body.classList.toggle('no-blur', t.fastUi);
    applyAvatarStyle(); markLight();
  }
  function applyAvatarStyle() {
    var s = st.av === 'theme' ? D.themes[st.theme].avatar : +st.av;
    document.body.classList.toggle('big-avatars', s === 1); document.body.classList.toggle('square-avatars', s === 2); document.body.classList.toggle('rounded-avatars', s === 3);
  }
  // The extension's one piece of theme logic: is text darker than the surface? Then use the darker accent variants.
  function markLight() {
    var cs = getComputedStyle(document.documentElement);
    var text = rgbaOf(cs.getPropertyValue('--SmartThemeBodyColor')), tint = rgbaOf(cs.getPropertyValue('--SmartThemeBlurTintColor'));
    var under = [0, 1, 2].map(function (i) { return tint[i] * tint[3] + 128 * (1 - tint[3]); });
    var light = lum(text) < lum(under);
    document.querySelectorAll('.wco-root').forEach(function (el) { el.classList.toggle('wco-light', light); });
  }

  // ---------------- shared bits ----------------
  function say(t) {
    var el = $(st.tab === 'welcome' ? 'welcomeScreen' : 'charsScreen').querySelector('.toast');
    el.textContent = t; el.classList.add('show'); clearTimeout(el._t); el._t = setTimeout(function () { el.classList.remove('show'); }, 1900);
  }
  function rel(iso) {
    var d = new Date(iso), days = Math.round((new Date(NOW.toDateString()) - new Date(d.toDateString())) / 864e5);
    if (days === 0) return Math.max(1, Math.round((NOW - d) / 36e5)) + 'h ago';
    if (days === 1) return 'Yesterday';
    if (days < 7) return days + ' days ago';
    return MON[d.getMonth()] + ' ' + d.getDate();
  }
  function sortPill(id, icon, title, opts, val, dir) {
    return '<div class="wco-sort" title="' + title + '"><span class="wco-selw"><i class="fa-solid ' + icon + ' wco-si"></i><select class="text_pole wco-sel" data-sort="' + id + '" aria-label="' + title + '">' +
      opts.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === val ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') +
      '</select></span><span class="menu_button interactable wco-dir" data-dir="' + id + '" title="' + (dir === 'asc' ? 'Ascending' : 'Descending') + '"><i class="fa-solid ' + (dir === 'asc' ? 'fa-arrow-up' : 'fa-arrow-down') + '"></i></span></div>';
  }
  var CHAR_OPTS = [['name', 'Name'], ['updated', 'Updated'], ['tokens', 'Tokens']];
  function charCmp(field, dir) {
    return function (a, b) {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      var d = field === 'updated' ? a.updated - b.updated : field === 'tokens' ? a.tokens - b.tokens : a.name.localeCompare(b.name);
      return dir === 'asc' ? d : -d;
    };
  }

  // ---------------- chat panel ----------------
  var HEADER = /^(?:\s*(?:¦¦|\|\||││)[^\n]*?(?:¦¦|\|\||││)[ \t]*(?:\r?\n|$))+/;   // one or more ¦¦ scene ~ header ¦¦ lines
  var LEGACY_HEADER = /^\s*~[^~\n]+(?:~[^~\n]+)+~[ \t]*(?:\r?\n|$)/;               // older ~scene~header~ style
  var FOOTER = /\s*(?:\[[^\[\]\n]{1,40}\][ \t]*){2,4}\s*$/;                         // [Expression] [Code] [n] footer
  function cleanPreview(s) { return String(s).replace(HEADER, '').replace(LEGACY_HEADER, '').replace(FOOTER, '').trim(); }
  function chatName(chat) {
    var m = chat.file.match(/ - (\d{4})-(\d{2})-(\d{2})@(\d{2})h(\d{2})m(\d{2})s$/);
    if (m) { var h = +m[4], ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return 'Started ' + MON[+m[2] - 1] + ' ' + (+m[3]) + ', ' + h + ':' + m[5] + ' ' + ap; }
    return chat.file.replace(chat.c + ' - ', '');
  }
  function chatCmp(a, b) { var d = st.chatSort === 'length' ? a.n - b.n : new Date(a.last) - new Date(b.last); return st.chatDir === 'asc' ? d : -d; }
  function chatRow(chat, flat) {
    var nm = chatName(chat);
    var title = flat ? '<b>' + esc(chat.c) + '</b><span class="wco-sep">–</span>' + esc(nm) : esc(nm);
    return '<div class="wco-chat' + (flat && st.borrow ? ' recentChat' : '') + '" data-open="' + esc(chat.c + ' – ' + nm) + '">' + (flat ? '<img class="wco-av" src="' + BY[chat.c].img + '" alt="">' : '') + '<div class="wco-info">' +
      '<div class="wco-r1"><span class="wco-cn">' + title + '</span><span class="wco-dt">' + rel(chat.last) + '</span></div>' +
      '<div class="wco-msg">' + esc(cleanPreview(chat.mes)) + '</div>' +
      '<div class="wco-r3"><span class="wco-mc"><i class="fa-solid fa-comment"></i>' + chat.n + '</span>' +
      '<span class="menu_button interactable" data-act="Rename: core\'s rename dialog" title="Rename chat"><i class="fa-solid fa-pen-to-square"></i></span>' +
      '<span class="menu_button interactable" data-act="Delete: core\'s confirmation" title="Delete chat"><i class="fa-solid fa-trash-can"></i></span></div></div></div>';
  }
  function renderChats() {
    $('chatSorts').innerHTML = (st.grouped ? sortPill('g', 'fa-user', 'Sort characters', CHAR_OPTS, st.gSort, st.gDir) : '') +
      sortPill('chat', 'fa-comment', 'Sort chats', [['date', 'Date'], ['length', 'Length']], st.chatSort, st.chatDir);
    var html = '';
    if (st.grouped) {
      D.chars.filter(function (c) { return D.chats.some(function (x) { return x.c === c.name; }); }).sort(charCmp(st.gSort, st.gDir)).forEach(function (c) {
        var chats = D.chats.filter(function (x) { return x.c === c.name; }).sort(chatCmp);
        html += '<div class="wco-group' + (st.borrow ? ' recentChat' : '') + (st.closed[c.name] ? ' wco-closed' : '') + '" data-key="' + esc(c.name) + '"><div class="wco-gh"><img class="wco-av" src="' + c.img + '" alt="">' +
          '<span class="wco-gn' + (c.pinned ? ' wco-pinned-name' : '') + '">' + esc(c.name) + '</span>' + (c.pinned ? '<i class="fa-solid fa-thumbtack wco-pinmark" title="Pinned"></i>' : '') +
          '<span class="wco-cnt">' + chats.length + (chats.length === 1 ? ' chat' : ' chats') + '</span><i class="fa-solid fa-chevron-down wco-chev"></i></div><div class="wco-rows">' +
          chats.map(function (x) { return chatRow(x, false); }).join('') + '</div></div>';
      });
    } else {
      html = D.chats.slice().sort(chatCmp).map(function (x) { return chatRow(x, true); }).join('');
    }
    $('chatList').innerHTML = html;
  }

  // ---------------- character panel ----------------
  function isPinned(c) { return st.editing ? !!st.draft[c.name] : c.pinned; }
  function matches(c) { return !st.q || c.name.toLowerCase().indexOf(st.q) >= 0 || c.tags.some(function (t) { return t.toLowerCase().indexOf(st.q) >= 0; }); }
  function orderedChars() { return st.editing && st.order ? st.order.map(function (n) { return BY[n]; }) : D.chars.slice().sort(charCmp(st.cSort, st.cDir)); }
  var PINB = '<span class="wco-pinb"><i class="fa-solid fa-thumbtack"></i></span>';
  function renderGrid() {
    var list = orderedChars().filter(matches), html = '', sepDone = false, anyPinned = list.some(function (c) { return c.pinned; });
    list.forEach(function (c) {
      if (anyPinned && !sepDone && !c.pinned) { html += '<div class="wco-gsep"></div>'; sepDone = true; }
      html += '<div class="wco-ct' + (isPinned(c) ? ' wco-pinned' : '') + '" data-char="' + esc(c.name) + '"><img class="wco-av wco-portrait" src="' + c.img + '" alt="">' + PINB + '<div class="wco-n">' + esc(c.name) + '</div></div>';
    });
    $('cpGrid').className = 'wco-grid' + (st.editing ? ' wco-editing' : '');
    $('cpGrid').innerHTML = html || '<div class="wco-msg">No characters match.</div>';
  }
  function renderList() {
    var html = '';
    orderedChars().filter(matches).forEach(function (c) {
      var starts = (D.starts[c.name] || []).map(function (s) {
        if (s.plain) return '<span class="wco-plain">' + esc(s.what) + '</span>';
        return '<span class="wco-when' + (s.sameDate ? ' wco-same' : '') + (s.mirror ? ' wco-mirror' : '') + '">' + esc(s.when) + '</span><span class="wco-what">' + (s.or ? '<span class="wco-or">or</span>' : '') + esc(s.what) + '</span>';
      }).join('');
      html += '<div class="wco-lr' + (isPinned(c) ? ' wco-pinned' : '') + '" data-char="' + esc(c.name) + '"><img class="wco-av wco-portrait" src="' + c.img + '" alt="">' + PINB +
        '<div class="wco-lr-body"><div class="wco-lr-name">' + esc(c.name) + (isPinned(c) ? ' <i class="fa-solid fa-thumbtack wco-pinmark"></i>' : '') + '</div><div class="wco-starts">' + starts + '</div></div></div>';
    });
    $('cpList').classList.toggle('wco-editing', st.editing);
    $('cpList').innerHTML = html || '<div class="wco-msg">No characters match.</div>';
  }
  function filterTimeline() {
    var tl = $('cpTimeline'), q = st.q;
    tl.querySelectorAll('.wco-tile').forEach(function (t) { var n = t.querySelector('.wco-tile-n').textContent; t.style.display = !q || matches(BY[n] || { name: n, tags: [] }) ? '' : 'none'; });
    tl.querySelectorAll('.wco-ybody').forEach(function (yb) {
      var anyYear = false, month = null, anyMonth = false;
      Array.prototype.forEach.call(yb.children, function (el) {
        if (el.classList.contains('wco-month')) { if (month) month.style.display = anyMonth ? '' : 'none'; month = el; anyMonth = false; return; }
        var n = el.getAttribute('data-name'), c = D.chars.find(function (x) { return x.name.toLowerCase() === n; });
        var ok = !q || (c ? matches(c) : n.indexOf(q) >= 0); el.style.display = ok ? '' : 'none'; if (ok) { anyMonth = true; anyYear = true; }
      });
      if (month) month.style.display = anyMonth ? '' : 'none';
      yb.style.display = anyYear ? '' : 'none'; yb.previousElementSibling.style.display = anyYear ? '' : 'none';
    });
  }
  function renderChars() {
    var tl = st.view === 'timeline', pe = document.querySelector('[data-pinedit]');
    if (!tl) $('charSorts').innerHTML = sortPill('c', 'fa-user', 'Sort characters', CHAR_OPTS, st.cSort, st.cDir);
    pe.style.display = tl ? 'none' : ''; pe.classList.toggle('active', st.editing);
    $('editBar').classList.toggle('wco-hide', !st.editing);
    document.querySelectorAll('.wco-views .menu_button').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-view') === st.view); });
    $('cpGrid').classList.toggle('wco-hide', st.view !== 'grid'); $('cpList').classList.toggle('wco-hide', st.view !== 'list'); $('cpTimeline').classList.toggle('wco-hide', !tl);
    if (st.view === 'grid') renderGrid(); else if (st.view === 'list') renderList(); else { filterTimeline(); lineTails(); $('charSorts').innerHTML = yearPill(); syncYear(); }
  }
  // Timeline toolbar: a year pill in the sort pill's slot. It follows the scroll (the year whose heading was passed last) and jumps on change.
  function shownYears() { return Array.prototype.filter.call(document.querySelectorAll('#cpTimeline .wco-yhead'), function (h) { return h.style.display !== 'none'; }); }
  function yearPill() {
    var ys = shownYears(); if (!ys.length) return '';
    return '<div class="wco-sort wco-yearpill" title="Jump to year"><span class="wco-selw"><i class="fa-solid fa-graduation-cap wco-si"></i><select class="text_pole wco-sel" data-year aria-label="Jump to year">' +
      ys.map(function (h) { var y = h.id.slice(2); return '<option value="' + y + '">' + y + ' Year</option>'; }).join('') + '</select></span></div>';
  }
  function syncYear() {
    var sel = document.querySelector('[data-year]'); if (!sel || st.view !== 'timeline') return;
    var sc = $('cpBody'), ys = shownYears(), cur = ys[0];
    ys.forEach(function (h) { if (topIn(h, sc) <= sc.scrollTop + 24) cur = h; });
    if (cur && sel.value !== cur.id.slice(2)) sel.value = cur.id.slice(2);
  }
  // End each year's line at the centre of its last visible avatar (the avatar sits on top, so the line seems to stop there).
  function lineTails() {
    document.querySelectorAll('#cpTimeline .wco-ybody').forEach(function (yb) {
      var last = null; Array.prototype.forEach.call(yb.children, function (el) { if (!el.classList.contains('wco-month') && el.style.display !== 'none') last = el; });
      if (!last) return; var av = last.querySelector('.wco-av'); var y = last.offsetTop + (av ? av.offsetTop + av.offsetHeight / 2 : 0);
      yb.style.setProperty('--wco-tail', Math.max(0, Math.round(yb.clientHeight - y)) + 'px');
    });
  }
  new ResizeObserver(function () { if (st.view === 'timeline') lineTails(); }).observe($('cpTimeline'));
  var spyFrame = 0;
  $('cpBody').addEventListener('scroll', function () { if (!spyFrame) spyFrame = requestAnimationFrame(function () { spyFrame = 0; syncYear(); }); }, { passive: true });
  function startEditing() { st.editing = true; st.draft = {}; D.chars.forEach(function (c) { st.draft[c.name] = c.pinned; }); st.order = orderedChars().map(function (c) { return c.name; }); }
  function finishEditing() { D.chars.forEach(function (c) { c.pinned = !!st.draft[c.name]; }); st.editing = false; st.draft = null; st.order = null; renderChats(); }

  // ---------------- frame ----------------
  function renderTopbars() {
    document.querySelectorAll('.topbar').forEach(function (tb) {
      var inChars = tb.parentNode.id === 'charsScreen';
      tb.innerHTML = TOP[st.sl].map(function (ic) { return '<i class="fa-solid drawer-icon ' + ic + (inChars && ic === 'fa-address-card' ? ' openIcon' : '') + '"></i>'; }).join('');
    });
  }
  function setWidth(screen, w) {
    var el = $(screen), desktop = screen === 'welcomeScreen' ? w > 600 : w !== 390;
    el.style.width = w + 'px'; el.classList.toggle('desktop', desktop);
    if (screen === 'charsScreen') el.querySelector('.topbar').style.display = desktop ? 'none' : '';
  }
  function pick(el) { Array.prototype.forEach.call(el.parentNode.children, function (s) { if (!s.classList.contains('lbl')) s.classList.remove('on'); }); el.classList.add('on'); }
  function topIn(el, sc) { var y = 0; while (el && el !== sc) { y += el.offsetTop; el = el.offsetParent; } return y; }
  function jump(id) {
    var sc = $('cpBody'), el = document.getElementById(id); if (!el) return;
    sc.scrollTo({ top: topIn(el, sc) - 12, behavior: 'smooth' }); el.classList.add('wco-flash'); setTimeout(function () { el.classList.remove('wco-flash'); }, 1500);
  }

  document.addEventListener('click', function (ev) {
    var t = ev.target, el;
    if ((el = t.closest('[data-tab]'))) { st.tab = el.getAttribute('data-tab'); pick(el); $('welcomeScreen').classList.toggle('hide', st.tab !== 'welcome'); $('charsScreen').classList.toggle('hide', st.tab !== 'chars');
      document.querySelector('[data-for="welcome"]').classList.toggle('hide', st.tab !== 'welcome'); document.querySelector('[data-for="chars"]').classList.toggle('hide', st.tab !== 'chars'); return; }
    if ((el = t.closest('[data-theme]'))) { st.theme = el.getAttribute('data-theme'); pick(el); applyTheme(); return; }
    if ((el = t.closest('[data-av]'))) { st.av = el.getAttribute('data-av'); pick(el); applyAvatarStyle(); return; }
    if ((el = t.closest('[data-sl]'))) { st.sl = el.getAttribute('data-sl'); pick(el); document.body.classList.toggle('streamlined-ui', st.sl === 'on'); $('streamlined-css').media = st.sl === 'on' ? 'all' : 'not all'; renderTopbars(); return; }
    if ((el = t.closest('[data-borrow]'))) { st.borrow = el.getAttribute('data-borrow') === 'on'; pick(el); renderChats(); return; }
    if ((el = t.closest('[data-w]'))) { setWidth(el.closest('[data-for]').getAttribute('data-for') === 'welcome' ? 'welcomeScreen' : 'charsScreen', +el.getAttribute('data-w')); pick(el); return; }
    if ((el = t.closest('[data-dir]'))) { var kd = el.getAttribute('data-dir'), key = kd === 'chat' ? 'chatDir' : kd === 'g' ? 'gDir' : 'cDir'; st[key] = st[key] === 'asc' ? 'desc' : 'asc'; if (kd === 'c') renderChars(); else renderChats(); return; }
    if (t.closest('[data-backups]')) { say('Opens the Backup Browser'); return; }
    if ((el = t.closest('[data-act]'))) { say(el.getAttribute('data-act')); return; }
    if (t.closest('.hideRecentChats')) { $('chatPanel').classList.toggle('wco-hide'); return; }
    if ((el = t.closest('.wco-gh'))) { var g = el.parentNode, gk = g.getAttribute('data-key'); st.closed[gk] = !st.closed[gk]; g.classList.toggle('wco-closed', st.closed[gk]); return; }
    if ((el = t.closest('.wco-chat'))) { say('Open chat: ' + el.getAttribute('data-open')); return; }
    if (t.closest('[data-dl]')) { say('Opens the Character Downloader'); return; }
    if ((el = t.closest('[data-view]'))) { if (st.editing) finishEditing(); var nv = el.getAttribute('data-view'); if (nv !== st.view) $('cpBody').scrollTop = 0; st.view = nv; renderChars(); return; }
    if (t.closest('[data-pinedit]')) { if (st.editing) finishEditing(); else startEditing(); renderChars(); return; }
    if (t.closest('[data-pindone]')) { finishEditing(); renderChars(); return; }
    if ((el = t.closest('[data-char]'))) { var name = el.getAttribute('data-char'); if (st.editing) { st.draft[name] = !st.draft[name]; renderChars(); } else say('Opens ' + name + '\'s latest chat, or starts one'); return; }
    if ((el = t.closest('[data-jump]'))) { jump(el.getAttribute('data-jump')); return; }
    if ((el = t.closest('[data-y]'))) { $('cpBody').scrollTo({ top: topIn($('y-' + el.getAttribute('data-y')), $('cpBody')), behavior: 'smooth' }); return; }
    if ((el = t.closest('[data-start]'))) { say('New chat: ' + el.getAttribute('data-start')); }
  });
  document.addEventListener('change', function (ev) {
    var t = ev.target;
    if (t.id === 'groupedBox') { st.grouped = t.checked; renderChats(); return; }
    if (t.hasAttribute('data-year')) { var yh = $('y-' + t.value); if (yh) $('cpBody').scrollTo({ top: topIn(yh, $('cpBody')) - 6, behavior: 'smooth' }); return; }
    var ks = t.getAttribute('data-sort'); if (!ks) return;
    if (ks === 'chat') st.chatSort = t.value; else if (ks === 'g') st.gSort = t.value; else st.cSort = t.value;
    if (ks === 'c') renderChars(); else renderChats();
  });
  $('charSearch').addEventListener('input', function (ev) { st.q = ev.target.value.trim().toLowerCase(); renderChars(); });

  window.WTM = { cleanPreview: cleanPreview, state: st };
  applyTheme(); renderTopbars(); renderChats(); renderChars();
})();
