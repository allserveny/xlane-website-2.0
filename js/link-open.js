/* Link opens and steps: when a renter opens their personal link (verify,
   check-in or check-out, made in the Link Maker), log it to the "Link Opens"
   tab, then add each step they complete to the same row (photo taken, unlock
   requested, tapped Submit with things missing, submitted, upload failed).
   Only that a step happened is logged, never the photos. No email is sent.

   - Only personal links (with ?name=) are tracked.
   - One row per visit: refreshing the same tab keeps adding to that row.
   - Skipped on team devices (anyone signed in to the Link Maker) and for the
     Link Maker's "Test the link" button (?t=1).
   - Runs in the page itself, so text-message link previews don't count.

   Pages add their own steps with XLTrack.step('Unlock requested'). */
(function () {
  var URL_ = 'https://script.google.com/macros/s/AKfycby2RFzCYRt9yh5nO04PoR-2SUIfsz-1QD_FQHQr5v4foA0YjcKKFPpXOyoYEc-rAYD1/exec';
  var noop = { step: function () {} };
  window.XLTrack = noop;
  var q, name, page, visitId, isNew = false;
  try {
    q = new URLSearchParams(location.search);
    name = (q.get('name') || '').trim().slice(0, 120);
    if (!name || q.get('t') === '1') return;
    if (localStorage.getItem('xl_team_pin')) return;
    page = (location.pathname.replace(/^\/|\.html$/g, '') || 'home').toLowerCase();
    var key = 'xl_visit_' + page + '_' + location.search;
    visitId = sessionStorage.getItem(key);
    if (!visitId) {
      visitId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
      sessionStorage.setItem(key, visitId);
      isNew = true;
    }
  } catch (e) { return; }

  function post(obj) {
    obj.visitId = visitId; obj.page = page; obj.fullName = name;
    try {
      fetch(URL_, { method: 'POST', mode: 'no-cors', keepalive: true, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(obj) });
    } catch (e) {}
  }

  function device() {
    var ua = navigator.userAgent || '';
    var os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' :
      /Windows/.test(ua) ? 'Windows' : /Macintosh/.test(ua) ? 'Mac' : 'Other';
    var app = /Instagram/.test(ua) ? 'Instagram app' : /FBAN|FBAV/.test(ua) ? 'Facebook app' : /WhatsApp/.test(ua) ? 'WhatsApp' :
      /CriOS|Chrome\//.test(ua) && !/Edg\//.test(ua) ? 'Chrome' : /Edg\//.test(ua) ? 'Edge' :
      /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
    return os + ' · ' + app;
  }

  // Steps are sent one after another, so they arrive in order.
  var chain = Promise.resolve(), last = '', lastAt = 0;
  function step(label) {
    label = String(label || '').slice(0, 160);
    if (!label || (label === last && Date.now() - lastAt < 3000)) return;
    last = label; lastAt = Date.now();
    var at = new Date().toISOString();
    chain = chain.then(function () {
      return new Promise(function (res) {
        post({ formType: 'linkStep', step: label, at: at });
        setTimeout(res, 150);
      });
    });
  }
  window.XLTrack = { step: step };

  if (isNew) {
    var send = function (geo) {
      var place = geo && geo.city ? [geo.city, geo.region].filter(Boolean).join(', ') : '';
      post({
        formType: 'linkOpen',
        car: q.get('car') || '', plate: (q.get('plate') || '').toUpperCase(),
        pickup: q.get('pick') || '', dueBack: q.get('time') || '',
        device: device(), place: place,
        browserId: typeof getBrowserId === 'function' ? getBrowserId() : '',
        link: location.href.slice(0, 500)
      });
    };
    var geoP = typeof ipGeoPromise !== 'undefined' ? ipGeoPromise : Promise.resolve({});
    var done = false;
    var go = function (g) { if (!done) { done = true; send(g || {}); } };
    geoP.then(go, function () { go({}); });
    setTimeout(function () { go({}); }, 2500);
  } else {
    step('Reopened the page');
  }

  // Photos: log each one as it's taken, by its name on the page.
  function photoName(input) {
    var tile = input.closest('.ci-upload');
    var l = tile && tile.querySelector('.ci-upload-label');
    var n = l ? (l.dataset.name || l.dataset.base || '') : '';
    return n || input.id.replace(/^photo/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
  }
  // Remember each tile's label before the page changes it to "Photo taken ✓".
  function rememberLabels() {
    document.querySelectorAll('.ci-upload .ci-upload-label').forEach(function (l) {
      if (!l.dataset.name && !l.dataset.base) l.dataset.base = l.textContent.replace(/\s*✓\s*$/, '').replace(/^Take\s+(Photo:\s*)?/i, '').trim();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', rememberLabels); else rememberLabels();
  var seen = {};
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (!t || t.type !== 'file' || !t.files || !t.files.length) return;
    var n = photoName(t);
    step((seen[t.id] ? 'Retook: ' : 'Photo: ') + n);
    seen[t.id] = true;
  }, true);
})();
