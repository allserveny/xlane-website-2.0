// XLane risk signals — shared by verify.html, check-in.html and check-out.html.
// ---- Fraud-prevention metadata --------------------------------------
// Collected alongside the photos and saved by the backend: live GPS
// (optional, never blocks submission), approximate IP location from
// /api/geo, device details, and each photo's original camera details,
// which are read here because compression below strips them.

// IP location: fetched as soon as the page loads.
var ipGeoPromise = fetch('/api/geo', { cache: 'no-store' })
  .then(function(r) { return r.ok ? r.json() : {}; })
  .catch(function() { return {}; });

function withTimeout(promise, ms, fallback) {
  return new Promise(function(resolve) {
    var done = false;
    var timer = setTimeout(function() { if (!done) { done = true; resolve(fallback); } }, ms);
    promise.then(function(v) {
      if (!done) { done = true; clearTimeout(timer); resolve(v); }
    }, function() {
      if (!done) { done = true; clearTimeout(timer); resolve(fallback); }
    });
  });
}

// Live GPS: asked for on submit. Declining or not answering is recorded,
// and the verification is still submitted.
function getGpsLocation() {
  if (!navigator.geolocation) return Promise.resolve({ status: 'unsupported' });
  var request = new Promise(function(resolve) {
    navigator.geolocation.getCurrentPosition(function(pos) {
      resolve({
        status: 'ok',
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
        at: new Date(pos.timestamp).toISOString()
      });
    }, function(err) {
      resolve({ status: err && err.code === 1 ? 'denied' : (err && err.code === 3 ? 'timeout' : 'unavailable') });
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 });
  });
  // Covers the case where the renter leaves the permission prompt open.
  return withTimeout(request, 15000, { status: 'timeout' });
}

// Browser ID: a random code saved in this browser the first time the renter
// uses one of the forms, so the same phone can be recognized across
// submissions. Private browsing, clearing site data, or (in Safari) a week
// without visiting the site gives a new ID.
function getBrowserId() {
  var key = 'xlane_browser_id';
  var id = '';
  try { id = localStorage.getItem(key) || ''; } catch (e) {}
  if (!id) {
    var m = document.cookie.match(/(?:^|; )xlane_bid=([A-Za-z0-9-]+)/);
    if (m) id = m[1];
  }
  if (!id) {
    try { id = crypto.randomUUID(); } catch (e) {
      id = 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
    }
  }
  try { localStorage.setItem(key, id); } catch (e) {}
  // Shared by xlanerentals.com and www.xlanerentals.com, so both addresses
  // give the same ID.
  var domain = /(^|\.)xlanerentals\.com$/.test(location.hostname) ? '; domain=.xlanerentals.com' : '';
  try { document.cookie = 'xlane_bid=' + id + '; max-age=31536000; path=/' + domain + '; SameSite=Lax; Secure'; } catch (e) {}
  return id;
}

function getDeviceInfo() {
  var ua = navigator.userAgent || '';
  var os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' :
    /Windows/.test(ua) ? 'Windows' : /Macintosh/.test(ua) ? (navigator.maxTouchPoints > 1 ? 'iPad' : 'Mac') :
    /CrOS/.test(ua) ? 'Chromebook' : /Linux/.test(ua) ? 'Linux' : 'Unknown device';
  var osVer = (ua.match(/OS (\d+[_\d]*) like Mac/) || ua.match(/Android ([\d.]+)/) || [])[1];
  if (osVer) os += ' ' + osVer.replace(/_/g, '.');
  var browser = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' :
    /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' :
    /Safari\//.test(ua) ? 'Safari' : 'Other browser';
  if (/FBAN|FBAV|Instagram/.test(ua)) browser += ' (in Facebook/Instagram app)';
  var screenSize = (window.screen ? screen.width + 'x' + screen.height : '');
  var tz = '';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
  return {
    browserId: getBrowserId(),
    summary: os + ' · ' + browser + (screenSize ? ' · ' + screenSize : ''),
    userAgent: ua,
    timeZone: tz,
    utcOffsetMinutes: -new Date().getTimezoneOffset(),
    language: navigator.language || '',
    screen: screenSize
  };
}

// Reads a photo's original EXIF details (camera, date taken, editing app,
// GPS if present) from the start of a JPEG. Other formats (e.g. PNG
// screenshots) have none, which is itself a signal.
function readPhotoDetails(file) {
  if (!file) return Promise.resolve(null);
  var base = { type: file.type || '', sizeKB: Math.round(file.size / 1024), hasExif: false,
    lastModifiedAgeMinutes: file.lastModified ? Math.round((Date.now() - file.lastModified) / 60000) : null,
    lastModified: file.lastModified ? new Date(file.lastModified).toISOString() : null };
  return new Promise(function(resolve) {
    var reader = new FileReader();
    reader.onload = function() {
      try { resolve(Object.assign(base, parseExif(new DataView(reader.result)))); }
      catch (e) { resolve(base); }
    };
    reader.onerror = function() { resolve(base); };
    reader.readAsArrayBuffer(file.slice(0, 262144));
  });
}

function parseExif(view) {
  var out = {};
  if (view.byteLength < 4 || view.getUint16(0) !== 0xFFD8) return out;
  var offset = 2;
  while (offset + 4 <= view.byteLength) {
    var marker = view.getUint16(offset);
    if ((marker & 0xFF00) !== 0xFF00 || marker === 0xFFDA) break;
    var size = view.getUint16(offset + 2);
    if (marker === 0xFFE1 && offset + 10 <= view.byteLength &&
        view.getUint32(offset + 4) === 0x45786966 && view.getUint16(offset + 8) === 0) {
      return readTiff(view, offset + 10);
    }
    offset += 2 + size;
  }
  return out;
}

function readTiff(view, start) {
  var little = view.getUint16(start) === 0x4949;
  var sizes = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
  function readIfd(dirStart) {
    var tags = {};
    if (dirStart + 2 > view.byteLength) return tags;
    var count = view.getUint16(dirStart, little);
    for (var i = 0; i < count; i++) {
      var entry = dirStart + 2 + i * 12;
      if (entry + 12 > view.byteLength) break;
      var tag = view.getUint16(entry, little);
      var type = view.getUint16(entry + 2, little);
      var n = view.getUint32(entry + 4, little);
      var unit = sizes[type];
      if (!unit) continue;
      var valueAt = unit * n <= 4 ? entry + 8 : start + view.getUint32(entry + 8, little);
      if (valueAt + unit * n > view.byteLength) continue;
      if (type === 2) {
        var s = '';
        for (var j = 0; j < n; j++) { var c = view.getUint8(valueAt + j); if (c === 0) break; s += String.fromCharCode(c); }
        tags[tag] = s.trim();
      } else if (type === 3) {
        tags[tag] = view.getUint16(valueAt, little);
      } else if (type === 4) {
        tags[tag] = view.getUint32(valueAt, little);
      } else if (type === 5) {
        var vals = [];
        for (var k = 0; k < n && k < 4; k++) {
          var den = view.getUint32(valueAt + k * 8 + 4, little);
          vals.push(den ? view.getUint32(valueAt + k * 8, little) / den : 0);
        }
        tags[tag] = vals;
      }
    }
    return tags;
  }

  var ifd0 = readIfd(start + view.getUint32(start + 4, little));
  var exif = ifd0[0x8769] ? readIfd(start + ifd0[0x8769]) : {};
  var gps = ifd0[0x8825] ? readIfd(start + ifd0[0x8825]) : {};

  function tagList(t) { return Object.keys(t).map(function(k) { return '0x' + Number(k).toString(16); }); }
  var out = { hasExif: true, exifTags: { ifd0: tagList(ifd0), exif: tagList(exif), gps: tagList(gps) } };
  if (ifd0[0x010F]) out.make = ifd0[0x010F];
  if (ifd0[0x0110]) out.model = ifd0[0x0110];
  if (ifd0[0x0131]) out.software = ifd0[0x0131];

  var takenRaw = exif[0x9003] || exif[0x9004] || ifd0[0x0132];
  var m = takenRaw && takenRaw.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/);
  if (m) {
    out.taken = m[1] + '-' + m[2] + '-' + m[3] + ' ' + m[4] + ':' + m[5];
    var offsetRaw = exif[0x9011] || exif[0x9010];
    var om = offsetRaw && offsetRaw.match(/^([+-])(\d{2}):(\d{2})$/);
    var takenMs;
    if (om) {
      var offMin = (om[1] === '-' ? -1 : 1) * (Number(om[2]) * 60 + Number(om[3]));
      takenMs = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) - offMin * 60000;
      out.takenOffset = offsetRaw;
    } else {
      takenMs = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
    }
    out.ageMinutes = Math.round((Date.now() - takenMs) / 60000);
  }

  if (gps[2] && gps[4] && gps[2].length === 3 && gps[4].length === 3) {
    var lat = gps[2][0] + gps[2][1] / 60 + gps[2][2] / 3600;
    var lng = gps[4][0] + gps[4][1] / 60 + gps[4][2] / 3600;
    if (gps[1] === 'S') lat = -lat;
    if (gps[3] === 'W') lng = -lng;
    out.photoGps = { lat: lat, lng: lng };
  }
  return out;
}


// Collects every signal for a submission. photoFiles: { key: File or [Files] }.
function collectRiskSignals(photoFiles) {
  var keys = Object.keys(photoFiles);
  var reads = keys.map(function(k) {
    var f = photoFiles[k];
    return Array.isArray(f) ? Promise.all(f.map(readPhotoDetails)) : readPhotoDetails(f);
  });
  return Promise.all([getGpsLocation(), withTimeout(ipGeoPromise, 3000, {})].concat(reads)).then(function(r) {
    var photos = {};
    keys.forEach(function(k, i) { photos[k] = r[2 + i]; });
    return {
      submittedAt: new Date().toISOString(),
      gps: r[0],
      ip: r[1] || {},
      device: getDeviceInfo(),
      photos: photos
    };
  });
}
