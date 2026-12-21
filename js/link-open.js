/* Link opens: when a renter opens their personal link (verify, check-in or
   check-out, made in the Link Maker), log it to the "Link Opens" tab so the
   team can see who opened their link and when. No email is sent.

   - Only personal links (with ?name=) are logged.
   - Logged once per browser tab, so refreshing doesn't add rows.
   - Skipped on team devices (anyone signed in to the Link Maker) and for the
     Link Maker's "Test the link" button (?t=1).
   - Runs in the page itself, so text-message link previews don't count. */
(function () {
  var URL_ = 'https://script.google.com/macros/s/AKfycby2RFzCYRt9yh5nO04PoR-2SUIfsz-1QD_FQHQr5v4foA0YjcKKFPpXOyoYEc-rAYD1/exec';
  try {
    var q = new URLSearchParams(location.search);
    var name = (q.get('name') || '').trim().slice(0, 120);
    if (!name || q.get('t') === '1') return;
    if (localStorage.getItem('xl_team_pin')) return;
    var page = (location.pathname.replace(/^\/|\.html$/g, '') || 'home').toLowerCase();
    var key = 'xl_open_' + page + '_' + location.search;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, '1');
  } catch (e) { return; }

  function device() {
    var ua = navigator.userAgent || '';
    var os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' :
      /Windows/.test(ua) ? 'Windows' : /Macintosh/.test(ua) ? 'Mac' : 'Other';
    var app = /Instagram/.test(ua) ? 'Instagram app' : /FBAN|FBAV/.test(ua) ? 'Facebook app' : /WhatsApp/.test(ua) ? 'WhatsApp' :
      /CriOS|Chrome\//.test(ua) && !/Edg\//.test(ua) ? 'Chrome' : /Edg\//.test(ua) ? 'Edge' :
      /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
    return os + ' · ' + app;
  }

  function send(geo) {
    var place = geo && geo.city ? [geo.city, geo.region].filter(Boolean).join(', ') : '';
    var body = JSON.stringify({
      formType: 'linkOpen',
      page: page,
      fullName: name,
      car: q.get('car') || '',
      plate: (q.get('plate') || '').toUpperCase(),
      pickup: q.get('pick') || '',
      dueBack: q.get('time') || '',
      device: device(),
      place: place,
      browserId: typeof getBrowserId === 'function' ? getBrowserId() : '',
      link: location.href.slice(0, 500)
    });
    try {
      fetch(URL_, { method: 'POST', mode: 'no-cors', keepalive: true, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: body });
    } catch (e) {}
  }

  // Wait briefly for the approximate location (fetched by risk-signals.js).
  var geoP = typeof ipGeoPromise !== 'undefined' ? ipGeoPromise : Promise.resolve({});
  var done = false;
  var go = function (g) { if (!done) { done = true; send(g || {}); } };
  geoP.then(go, function () { go({}); });
  setTimeout(function () { go({}); }, 2500);
})();
