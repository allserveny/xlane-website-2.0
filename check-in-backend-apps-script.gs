/**
 * XLane Rentals — Renter Verification, Check-In & Check-Out Form Backend
 * ----------------------------------------------------------------------
 * Receives submissions from three pages, saves the photos to Google Drive,
 * and logs each submission as a row in this spreadsheet:
 *   - verify.html    (ID & card)        -> "Verifications" tab, photos in "XLane Verification Photos"
 *   - check-in.html  (vehicle, pickup)  -> "Check-Ins" tab,     photos in "XLane Vehicle Check-In Photos"
 *   - check-out.html (vehicle, return)  -> "Check-Outs" tab,    photos in "XLane Check-Out Photos"
 *
 * One-time migration (automatic): the identity data used to live in a tab
 * called "Check-Ins" and a Drive folder called "XLane Check-In Photos".
 * On the first submission after this version is deployed, that tab is
 * renamed to "Verifications" and that folder to "XLane Verification
 * Photos", so the name "Check-Ins" is free for vehicle check-ins.
 *
 * Paste into the Apps Script editor of this Google Sheet (Extensions >
 * Apps Script), replacing the old code, then redeploy as a NEW VERSION of
 * the existing Web App deployment (Deploy > Manage deployments > pencil
 * icon > Version: New version > Deploy) so the Web App URL stays the same.
 */

var VERIFY_FOLDER_NAME = 'XLane Verification Photos';
var VERIFY_SHEET_NAME = 'Verifications';
var VERIFY_HEADERS = [
  'Timestamp', 'Full Name', 'Selfie (License)', 'Card Front', 'Card Back', 'Folder Link',
  'GPS Location', 'GPS Accuracy (m)', 'IP Address', 'IP Location',
  'Selfie Taken', 'Card Front Taken', 'Card Back Taken', 'Camera / Phone',
  'Device', 'Time Zone', 'Language', 'Risk Flags', 'Browser ID'
];
// Approximate location of the LIC office (30-10 41st Ave), used only to
// show a rough "mi from office" next to the renter's GPS location.
var OFFICE_LAT = 40.7522;
var OFFICE_LNG = -73.9361;
// Photos edited in these apps get a risk flag.
var EDITING_APPS = /photoshop|lightroom|snapseed|picsart|canva|gimp|facetune|pixelmator|fotor|vsco/i;
var OLD_VERIFY_SHEET_NAME = 'Check-Ins';
var OLD_VERIFY_FOLDER_NAME = 'XLane Check-In Photos';

var CHECKIN_FOLDER_NAME = 'XLane Vehicle Check-In Photos';
var CHECKIN_SHEET_NAME = 'Check-Ins';
var CHECKIN_HEADERS = [
  'Timestamp', 'Full Name', 'Front', 'Back', 'Driver Side', 'Passenger Side',
  'Dashboard (Mileage & Fuel)', 'Extra Photos', 'Folder Link',
  'GPS Location', 'GPS Accuracy (m)', 'IP Address', 'IP Location',
  'Photo Dates', 'Device', 'Time Zone', 'Language', 'Risk Flags', 'Browser ID',
  'Car', 'Unlock Requested', 'Pickup Selfie', 'Status', 'Completed At',
  'Interior Front', 'Interior Back'
];
var CHECKIN_STATUS_WAITING = 'Unlock requested: waiting for dashboard photo';
var CHECKIN_STATUS_DONE = 'Complete';

var CHECKOUT_FOLDER_NAME = 'XLane Check-Out Photos';
var CHECKOUT_SHEET_NAME = 'Check-Outs';
var CHECKOUT_HEADERS = [
  'Timestamp', 'Full Name', 'Front', 'Back', 'Driver Side', 'Passenger Side', 'Folder Link',
  'Dashboard (Mileage & Fuel)',
  'GPS Location', 'GPS Accuracy (m)', 'IP Address', 'IP Location',
  'Photo Dates', 'Device', 'Time Zone', 'Language', 'Risk Flags', 'Browser ID',
  'Parking Spot', 'Lock Requested', 'Interior Front', 'Interior Back', 'Extra Photos'
];
// Drop-off: the renter's "I've left the car, lock it" alert is emailed here.
var ADMIN_EMAIL = 'admin@xlanerentals.com';
// Check-in/check-out photos should be taken at the car, right before
// submitting: older photos get a risk flag.
var VEHICLE_PHOTO_MAX_AGE_MINUTES = 60;

// Renames the old identity tab/folder the first time this version runs.
function migrateOldNames() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss.getSheetByName(VERIFY_SHEET_NAME)) {
    var old = ss.getSheetByName(OLD_VERIFY_SHEET_NAME);
    if (old && old.getRange(1, 3).getValue() === 'Selfie (License)') {
      old.setName(VERIFY_SHEET_NAME);
    }
  }
  if (!DriveApp.getFoldersByName(VERIFY_FOLDER_NAME).hasNext()) {
    var folders = DriveApp.getFoldersByName(OLD_VERIFY_FOLDER_NAME);
    if (folders.hasNext()) folders.next().setName(VERIFY_FOLDER_NAME);
  }
}

// ── Link Maker (/link-maker), team only ──
// "Team" tab: Name | PIN. Each team member signs in with their own PIN
// (6+ digits). PINs live only in this private sheet, never on the website.
// "Fleet" tab: Car (e.g. White Toyota Corolla) | Plate | Active (leave
// blank or "Yes"; type "No" to hide a car that's sold or in the shop).
var TEAM_SHEET_NAME = 'Team';
var TEAM_HEADERS = ['Name', 'PIN'];
var TEAM_MEMBERS = ['Giovanni Naranjo', 'Karina Zhuang'];
// Link opens: one row per visit to a renter's personal verify, check-in or
// check-out link (sent by js/link-open.js), with each step they complete added
// to the same row, so you can see where someone stopped. No email.
var OPENS_SHEET_NAME = 'Link Opens';
var OPENS_HEADERS = ['Opened At', 'Page', 'Name', 'Car', 'Plate', 'Pickup', 'Due Back', 'Device', 'Approx. Location', 'Browser ID', 'Link',
  'Visit ID', 'Last Step', 'Last Step At', 'Steps'];
var OPENS_COL = { visit: 12, lastStep: 13, lastAt: 14, steps: 15 };
var FLEET_SHEET_NAME = 'Fleet';
var FLEET_HEADERS = ['Car', 'Plate', 'Active', 'Photo'];

function doGet(e) {
  var p = (e && e.parameter) || {};
  // Public: the renter's check-in page shows the car's Fleet photo by plate.
  if (p.action === 'carPhoto') return jsonResponse(fleetPhoto(p.plate, p.i, p.w));
  if (p.action !== 'fleet' && p.action !== 'resolve') return jsonResponse({ status: 'ok' });
  var auth = checkTeamPin(p.pin);
  if (auth.status !== 'ok') return jsonResponse(auth);
  if (p.action === 'resolve') return jsonResponse(resolveMapsLink(p.url));

  var sheet = getOrCreateSheet(FLEET_SHEET_NAME, FLEET_HEADERS);
  ensureHeaders(sheet, FLEET_HEADERS);
  var values = sheet.getDataRange().getValues();
  var fleet = [];
  for (var r = 1; r < values.length; r++) {
    var car = String(values[r][0] || '').trim(), plate = String(values[r][1] || '').replace(/\s+/g, '').toUpperCase();
    var active = String(values[r][2] || '').trim().toLowerCase();
    if (!car || !plate || active === 'no') continue;
    fleet.push({ car: car, plate: plate, photos: driveIdsFromCell(values[r][3]).length });
  }
  fleet.sort(function(a, b) { return a.car.localeCompare(b.car) || a.plate.localeCompare(b.plate); });
  return jsonResponse({ status: 'ok', member: auth.member, fleet: fleet });
}

// Fleet tab "Photo" column: a Google Drive folder link, or links to photos of that car, one
// per line (first = main photo; front three-quarter works best, then side,
// back, interior). Returns photo number i as a phone-sized data URL plus
// the total count; each photo is cached for 6 hours.
// The cell can hold a Drive folder link (every photo in the folder, in
// file-name order) or photo links, one per line.
function driveIdsFromCell(cell) {
  var text = String(cell || '');
  var folder = text.match(/\/folders\/([A-Za-z0-9_-]{10,})/);
  if (folder) {
    var cache = CacheService.getScriptCache(), key = 'fleet_folder_' + folder[1];
    var cached = cache.get(key);
    if (cached) { try { return JSON.parse(cached); } catch (e) {} }
    var files = [];
    try {
      var it = DriveApp.getFolderById(folder[1]).getFiles();
      while (it.hasNext()) {
        var f = it.next();
        if (/^image\//.test(f.getMimeType())) files.push({ id: f.getId(), name: f.getName() });
      }
    } catch (e2) { return []; }
    files.sort(function(a, b) { return a.name.localeCompare(b.name, undefined, { numeric: true }); });
    var fromFolder = files.slice(0, 8).map(function(f) { return f.id; });
    try { cache.put(key, JSON.stringify(fromFolder), 21600); } catch (e3) {}
    return fromFolder;
  }
  var ids = [], re = /(?:\/d\/|[?&]id=)([A-Za-z0-9_-]{10,})/g, m;
  while ((m = re.exec(text)) && ids.length < 8) { if (ids.indexOf(m[1]) === -1) ids.push(m[1]); }
  return ids;
}
function fleetPhoto(plate, index, width) {
  plate = String(plate || '').replace(/\s+/g, '').toUpperCase();
  var i = Math.max(0, Math.min(7, parseInt(index, 10) || 0));
  // Phones get a 900px copy; computers ask for 1600px.
  var w = String(width) === '1600' ? 1600 : 900;
  if (!/^[A-Z0-9-]{2,10}$/.test(plate)) return { status: 'none' };
  var key = 'fleet_jpg_' + plate + '_' + i + '_' + w;
  var cached = cacheGetBig(key);
  if (cached) { try { return JSON.parse(cached); } catch (e) {} }
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(FLEET_SHEET_NAME);
  if (!sheet) return { status: 'none' };
  var values = sheet.getDataRange().getValues();
  var head = values[0].map(function(h) { return String(h).trim(); });
  var plateCol = head.indexOf('Plate'), photoCol = head.indexOf('Photo');
  if (plateCol < 0 || photoCol < 0) return { status: 'none' };
  for (var r = 1; r < values.length; r++) {
    if (String(values[r][plateCol] || '').replace(/\s+/g, '').toUpperCase() !== plate) continue;
    var ids = driveIdsFromCell(values[r][photoCol]);
    if (!ids[i]) return { status: 'none', count: ids.length };
    var blob = null;
    try {
      // A resized copy, then JPEG, keeps each photo small.
      var res = UrlFetchApp.fetch('https://drive.google.com/thumbnail?id=' + ids[i] + '&sz=w' + w, {
        headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true
      });
      if (res.getResponseCode() === 200 && /^image\//.test(String(res.getHeaders()['Content-Type'] || ''))) blob = res.getBlob();
    } catch (e1) {}
    if (!blob) { try { blob = DriveApp.getFileById(ids[i]).getBlob(); } catch (e2) { return { status: 'none', count: ids.length }; } }
    if (!/jpe?g/i.test(blob.getContentType() || '')) { try { blob = blob.getAs('image/jpeg'); } catch (e4) {} }
    var out = { status: 'ok', count: ids.length, image: 'data:' + (blob.getContentType() || 'image/jpeg') + ';base64,' + Utilities.base64Encode(blob.getBytes()) };
    var json = JSON.stringify(out);
    cachePutBig(key, json, 21600);
    return out;
  }
  return { status: 'none' };
}

// CacheService holds at most 100 KB per entry: split bigger values (a
// photo is about 200-600 KB) into pieces. Up to 10 pieces; larger values aren't cached.
function cachePutBig(key, value, seconds) {
  var size = 90000, n = Math.ceil(value.length / size);
  if (n > 10) return;
  var parts = {};
  for (var k = 0; k < n; k++) parts[key + '_p' + k] = value.substr(k * size, size);
  parts[key + '_n'] = String(n);
  try { CacheService.getScriptCache().putAll(parts, seconds); } catch (e) {}
}
function cacheGetBig(key) {
  var cache = CacheService.getScriptCache();
  var n = parseInt(cache.get(key + '_n'), 10);
  if (!n) return null;
  var keys = [];
  for (var k = 0; k < n; k++) keys.push(key + '_p' + k);
  var got = cache.getAll(keys), out = '';
  for (var j = 0; j < n; j++) { if (got[keys[j]] == null) return null; out += got[keys[j]]; }
  return out;
}

// After 10 wrong PINs in 10 minutes, all sign-ins pause for 10 minutes.
function checkTeamPin(pin) {
  var cache = CacheService.getScriptCache();
  var fails = Number(cache.get('team_pin_fails') || 0);
  if (fails >= 10) return { status: 'locked', message: 'Too many wrong PINs. Try again in 10 minutes.' };
  pin = String(pin || '').trim();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(TEAM_SHEET_NAME);
  if (!sheet) {
    sheet = getOrCreateSheet(TEAM_SHEET_NAME, TEAM_HEADERS);
    TEAM_MEMBERS.forEach(function(n) { sheet.appendRow([n, '']); });
    sheet.getRange('B:B').setNumberFormat('@');
  }
  var values = sheet.getDataRange().getValues();
  if (/^\d{6,}$/.test(pin)) {
    for (var r = 1; r < values.length; r++) {
      var name = String(values[r][0] || '').trim(), code = String(values[r][1] || '').trim();
      if (name && /^\d{6,}$/.test(code) && code === pin) {
        cache.remove('team_pin_fails');
        return { status: 'ok', member: name };
      }
    }
  }
  cache.put('team_pin_fails', String(fails + 1), 600);
  return { status: 'denied', message: 'Wrong PIN.' };
}

// Reads the pin's coordinates from a Google Maps link (short
// maps.app.goo.gl links included) and looks up the nearest address.
function resolveMapsLink(url) {
  url = String(url || '').trim();
  if (!isGoogleMapsUrl(url)) return { status: 'invalid', message: 'That is not a Google Maps link.' };
  var current = url, coords = null;
  for (var i = 0; i < 6 && current && !coords; i++) {
    coords = coordsFromText(current);
    if (coords) break;
    var res;
    try { res = UrlFetchApp.fetch(current, { followRedirects: false, muteHttpExceptions: true }); }
    catch (err) { break; }
    var headers = res.getHeaders();
    var next = headers.Location || headers.location || '';
    if (!next) {
      var body = res.getContentText().slice(0, 300000);
      coords = coordsFromText(body, true);
      break;
    }
    current = next;
  }
  if (!coords) return { status: 'unresolved', message: "Couldn't read the pin's location from that link." };
  var address = '';
  try {
    var g = Maps.newGeocoder().reverseGeocode(coords.lat, coords.lng);
    if (g && g.results && g.results.length) {
      address = String(g.results[0].formatted_address || '').replace(/,\s*USA$/, '').replace(/\s+\d{5}(-\d{4})?$/, '');
    }
  } catch (geoErr) {}
  return { status: 'ok', lat: coords.lat, lng: coords.lng, address: address };
}

function isGoogleMapsUrl(url) {
  return /^https:\/\/(maps\.app\.goo\.gl\/|goo\.gl\/maps\/|(www\.)?google\.com\/maps|maps\.google\.com\/)/i.test(url);
}

function coordsFromText(text, bodyOnly) {
  var t = String(text || '');
  try { t = decodeURIComponent(t); } catch (e) {}
  var patterns = bodyOnly
    ? [/!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/]
    : [/!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/,
       /[?&](?:q|query|ll|destination|center)=(-?\d{1,2}\.\d+)\s*,\s*\+?(-?\d{1,3}\.\d+)/,
       /\/maps\/(?:search|place|dir)\/(?:[^\/]*\/)?(-?\d{1,2}\.\d+)\s*,\s*\+?(-?\d{1,3}\.\d+)/,
       /@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/];
  for (var i = 0; i < patterns.length; i++) {
    var m = t.match(patterns[i]);
    if (m) {
      var lat = Number(m[1]), lng = Number(m[2]);
      if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat: lat, lng: lng };
    }
  }
  return null;
}

function doPost(e) {
  try {
    var data = JSON.parse(e.postData.contents);

    if (data.formType === 'linkOpen' || data.formType === 'linkStep') {
      if (!data.visitId || ['verify', 'check-in', 'check-out'].indexOf(String(data.page)) < 0) {
        return jsonResponse({ status: 'error', message: 'Invalid request.' });
      }
      return data.formType === 'linkOpen' ? handleLinkOpen(data) : handleLinkStep(data);
    }

    if (!data.fullName || String(data.fullName).trim().length < 2) {
      return jsonResponse({ status: 'error', message: 'Missing full name.' });
    }

    // Turn away incomplete or made-up requests (e.g. someone posting to this
    // address directly) before anything is saved.
    var invalid = submissionProblem(data);
    if (invalid) {
      return jsonResponse({ status: 'error', message: invalid });
    }

    migrateOldNames();

    if (data.formType === 'checkout') {
      return handleCheckout(data);
    }
    if (data.formType === 'lockRequest') {
      return handleLockRequest(data);
    }
    if (data.formType === 'unlockRequest') {
      return handleUnlockRequest(data);
    }
    if (data.formType === 'pickup') {
      return handleVehicleCheckin(data);
    }
    return handleVerification(data);
  } catch (err) {
    return jsonResponse({ status: 'error', message: err.message });
  }
}

function opensClip(v, n) { return String(v || '').slice(0, n || 120); }
function opensPage(p) {
  p = opensClip(p, 20);
  return { verify: 'Verify', 'check-in': 'Check-In', 'check-out': 'Check-Out' }[p] || p;
}
function opensSheet() {
  var sheet = getOrCreateSheet(OPENS_SHEET_NAME, OPENS_HEADERS);
  ensureHeaders(sheet, OPENS_HEADERS);
  return sheet;
}
// Row number of a visit, or 0.
function opensFindVisit(sheet, visitId) {
  var last = sheet.getLastRow();
  if (!visitId || last < 2) return 0;
  var hit = sheet.getRange(2, OPENS_COL.visit, last - 1, 1).createTextFinder(visitId).matchEntireCell(true).findNext();
  return hit ? hit.getRow() : 0;
}

function handleLinkOpen(data) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var sheet = opensSheet();
    var vals = [new Date(), opensPage(data.page), opensClip(data.fullName), opensClip(data.car), opensClip(data.plate, 12),
      opensClip(data.pickup), opensClip(data.dueBack), opensClip(data.device, 60), opensClip(data.place, 80),
      opensClip(data.browserId, 60), opensClip(data.link, 500), opensClip(data.visitId, 40)];
    var row = opensFindVisit(sheet, data.visitId);
    if (row) {
      // A step got here first: keep its time as "opened", fill in the rest.
      vals[0] = sheet.getRange(row, 1).getValue() || vals[0];
      sheet.getRange(row, 1, 1, vals.length).setValues([vals]);
    } else {
      sheet.appendRow(vals);
    }
  } finally {
    lock.releaseLock();
  }
  return jsonResponse({ status: 'ok' });
}

function handleLinkStep(data) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var sheet = opensSheet();
    var when = data.at ? new Date(data.at) : new Date();
    if (isNaN(when.getTime())) when = new Date();
    var label = opensClip(data.step, 160);
    var row = opensFindVisit(sheet, data.visitId);
    if (!row) {
      sheet.appendRow([when, opensPage(data.page), opensClip(data.fullName), '', '', '', '', '', '', '', '', opensClip(data.visitId, 40)]);
      row = sheet.getLastRow();
    }
    var line = Utilities.formatDate(when, 'America/New_York', 'h:mm:ss a') + '  ' + label;
    var stepsCell = sheet.getRange(row, OPENS_COL.steps);
    var prev = String(stepsCell.getValue() || '');
    stepsCell.setValue(prev ? prev + '\n' + line : line);
    sheet.getRange(row, OPENS_COL.lastStep, 1, 2).setValues([[label, when]]);
  } finally {
    lock.releaseLock();
  }
  return jsonResponse({ status: 'ok' });
}

// Each form must include the photos its page requires. Returns a message
// for anything missing, or '' if the submission is complete.
var KNOWN_FORM_TYPES = ['verification', 'unlockRequest', 'pickup', 'checkout', 'lockRequest'];
function isPhoto(v) {
  return typeof v === 'string' && /^data:image\/[a-z0-9.+-]+;base64,/i.test(v) && v.length > 2000;
}
function submissionProblem(data) {
  var type = data.formType || 'verification';
  if (KNOWN_FORM_TYPES.indexOf(type) < 0) return 'Unknown form.';
  var need = {
    verification: ['selfiePhoto', 'cardFront', 'cardBack'],
    unlockRequest: ['photoFront', 'photoBack', 'photoDriver', 'photoPassenger', 'photoSelfie'],
    pickup: ['photoDashboard', 'photoInteriorFront', 'photoInteriorBack']
      .concat(data.pickupFolderId ? [] : ['photoFront', 'photoBack', 'photoDriver', 'photoPassenger']),
    checkout: ['photoFront', 'photoBack', 'photoDriver', 'photoPassenger', 'photoDashboard',
      'photoParking', 'photoInteriorFront', 'photoInteriorBack'],
    lockRequest: []
  }[type];
  var missing = need.filter(function (k) { return !isPhoto(data[k]); });
  return missing.length ? 'Missing required photos: ' + missing.join(', ') : '';
}

// Every real submission from the website carries device details. Anything
// without them was sent some other way, so it's flagged in Risk Flags.
function notFromWebsiteFlag(meta, flags) {
  if (!meta || (!meta.browserId && !meta.device)) flags.unshift('NOT SENT FROM THE WEBSITE (no device details)');
}

function handleVerification(data) {
  var rootFolder = getOrCreateFolder(VERIFY_FOLDER_NAME);
  var timestamp = new Date();
  var submissionFolder = rootFolder.createFolder(
    data.fullName + ' — ' + timestamp.toISOString()
  );

  var selfieUrl = saveFile(submissionFolder, data.selfiePhoto, 'selfie-with-license');
  var cardFrontUrl = saveFile(submissionFolder, data.cardFront, 'card-front');
  var cardBackUrl = saveFile(submissionFolder, data.cardBack, 'card-back');

  // Fraud-prevention metadata (location, device, photo details): saved in
  // full as metadata.json and summarized in the extra sheet columns.
  var meta = saveMetadataFile(submissionFolder, timestamp, data);

  var sheet = getOrCreateSheet(VERIFY_SHEET_NAME, VERIFY_HEADERS);
  ensureHeaders(sheet, VERIFY_HEADERS);
  sheet.appendRow([
    timestamp,
    data.fullName,
    selfieUrl,
    cardFrontUrl,
    cardBackUrl,
    submissionFolder.getUrl()
  ].concat(verificationMetaCells(meta, data.fullName)));

  // Email alert; never blocks the submission if it fails.
  try {
    var row = sheet.getRange(sheet.getLastRow(), 1, 1, VERIFY_HEADERS.length).getValues()[0];
    sendVerificationEmail(data, timestamp, row, submissionFolder.getUrl(), sheet);
  } catch (mailErr) {}

  return jsonResponse({ status: 'ok' });
}

// Emails the team a summary of a new verification with the 3 photos shown
// in the email, the risk flags, location and links to the photos and sheet.
function sendVerificationEmail(data, timestamp, row, folderUrl, sheet) {
  var col = function(name) { var i = VERIFY_HEADERS.indexOf(name); return i > -1 ? String(row[i] || '') : ''; };
  var esc = function(t) { return String(t || '').replace(/[&<>"]/g, function(c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var name = String(data.fullName || '').trim() || 'Unknown name';
  var whenText = Utilities.formatDate(timestamp, 'America/New_York', 'EEE MMM d, h:mm a');
  var flags = col('Risk Flags');
  var hasFlags = flags && flags !== 'None';

  var images = {}, imgHtml = [];
  [['selfie', data.selfiePhoto, 'Selfie with license'], ['cardFront', data.cardFront, 'Card front'], ['cardBack', data.cardBack, 'Card back']].forEach(function(p) {
    var blob = blobFromDataUrl(p[1], p[0]);
    if (!blob) return;
    images[p[0]] = blob;
    imgHtml.push('<td style="padding:4px;vertical-align:top;text-align:center;font-size:12px;color:#5B6B7F;">' +
      '<img src="cid:' + p[0] + '" style="width:180px;max-width:100%;border-radius:8px;display:block;margin-bottom:4px;">' + p[2] + '</td>');
  });

  var gps = col('GPS Location');
  var gpsLink = /^-?\d+\.\d+,\s*-?\d+\.\d+/.test(gps) ? '<a href="https://www.google.com/maps?q=' + encodeURIComponent(gps.split(' ')[0]) + '">' + esc(gps) + '</a>' : esc(gps || 'not shared');

  var html = [
    '<div style="font-family:Arial,sans-serif;font-size:14px;color:#0A1628;line-height:1.5;">',
    '<p style="font-size:16px;margin:0 0 8px;"><b>' + esc(name) + '</b> submitted the Renter Verification form.</p>',
    '<p style="margin:0 0 12px;color:#5B6B7F;">' + esc(whenText) + '</p>',
    hasFlags
      ? '<p style="background:#FDF0EC;border:1px solid #F0C2B5;color:#8a3320;border-radius:8px;padding:10px;margin:0 0 12px;"><b>⚠ Risk flags:</b> ' + esc(flags) + '</p>'
      : '<p style="background:#EEF8F1;border:1px solid #BFE3CB;color:#1a6644;border-radius:8px;padding:10px;margin:0 0 12px;"><b>No risk flags</b></p>',
    imgHtml.length ? '<table style="border-collapse:collapse;margin:0 0 12px;"><tr>' + imgHtml.join('') + '</tr></table>' : '',
    '<p style="margin:0 0 4px;">GPS: ' + gpsLink + '</p>',
    '<p style="margin:0 0 4px;">IP location: ' + esc(col('IP Location') || 'unknown') + '</p>',
    '<p style="margin:0 0 4px;">Device: ' + esc(col('Device') || 'unknown') + '</p>',
    '<p style="margin:12px 0 0;"><a href="' + esc(folderUrl) + '">Open the photos folder</a> · ' +
      '<a href="' + esc(sheet.getParent().getUrl() + '#gid=' + sheet.getSheetId()) + '">Open the Verifications sheet</a></p>',
    '</div>'
  ].join('');

  MailApp.sendEmail({
    to: ADMIN_EMAIL,
    subject: (hasFlags ? '⚠ ' : '') + 'New verification: ' + name + ' · ' + whenText,
    htmlBody: html,
    inlineImages: images
  });
}

// Builds the 12 metadata cells (GPS Location ... Risk Flags) for a
// verification row.
function verificationMetaCells(meta, fullName) {
  var flags = browserIdMatchFlags(meta, fullName);
  notFromWebsiteFlag(meta, flags);
  var device = meta.device || {};
  var photos = meta.photos || {};
  var gps = gpsCells(meta, flags);
  var ipLoc = ipLocationText(meta, flags);

  var labels = { selfie: 'Selfie', cardFront: 'Card front', cardBack: 'Card back' };
  var takenCells = [], cameras = [];
  ['selfie', 'cardFront', 'cardBack'].forEach(function(key) {
    var p = photos[key];
    if (!p) { takenCells.push(''); return; }
    var camera = [p.make, p.model].filter(function(x) { return x; }).join(' ').trim();
    if (camera && cameras.indexOf(camera) === -1) cameras.push(camera);
    takenCells.push(photoDateText(p, labels[key], 72 * 60, flags));
  });
  if (cameras.length > 1) flags.push('Photos from different devices');

  return [
    gps[0],
    gps[1],
    safeCell((meta.ip || {}).ip),
    safeCell(ipLoc),
    safeCell(takenCells[0]),
    safeCell(takenCells[1]),
    safeCell(takenCells[2]),
    safeCell(cameras.join(' / ')),
    safeCell(device.summary),
    safeCell(device.timeZone),
    safeCell(device.language),
    safeCell(flags.length ? flags.join('; ') : (meta.gps ? 'None' : '')),
    safeCell((meta.device || {}).browserId)
  ];
}

// Saves the full risk-signal record as metadata.json in the submission
// folder and returns the meta object (empty for older page versions).
function saveMetadataFile(folder, timestamp, data, fileName) {
  var meta = (data.meta && typeof data.meta === 'object') ? data.meta : {};
  try {
    var record = { receivedAt: timestamp.toISOString(), fullName: data.fullName, formType: data.formType || 'verification', meta: meta };
    folder.createFile(fileName || 'metadata.json', JSON.stringify(record, null, 2), 'application/json');
  } catch (metaErr) { /* never block a submission over the metadata file */ }
  return meta;
}

// GPS cell, accuracy cell and GPS flags, shared by all three forms.
function gpsCells(meta, flags) {
  var gps = meta.gps || {};
  var lat = Number(gps.lat), lng = Number(gps.lng), acc = Number(gps.accuracy);
  if (gps.status === 'ok' && isFinite(lat) && isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
    var miles = distanceMiles(lat, lng, OFFICE_LAT, OFFICE_LNG);
    var cell = '=HYPERLINK("https://www.google.com/maps?q=' + lat.toFixed(6) + ',' + lng.toFixed(6) + '","' +
      lat.toFixed(5) + ', ' + lng.toFixed(5) + ' (≈' + miles.toFixed(1) + ' mi from office)")';
    var accCell = '';
    if (isFinite(acc)) {
      accCell = Math.round(acc);
      if (acc > 1000) flags.push('Low GPS accuracy (' + Math.round(acc) + ' m)');
    }
    return [cell, accCell];
  }
  if (meta.gps) {
    var gpsLabels = { denied: 'Denied', unavailable: 'Unavailable', timeout: 'No response', unsupported: 'Not supported' };
    var label = gpsLabels[gps.status] || 'Unavailable';
    flags.push('Location ' + label.toLowerCase());
    return [label, ''];
  }
  return ['', ''];
}

// IP location text and IP flags, shared by all three forms.
function ipLocationText(meta, flags) {
  var ip = meta.ip || {};
  if (ip.country && ip.country !== 'US') {
    flags.push('IP outside US (' + ip.country + ')');
  } else if (ip.region && ip.region !== 'NY' && ip.region !== 'NJ') {
    flags.push('IP outside NY/NJ (' + ip.region + ')');
  }
  return [ip.city, ip.region, ip.country].filter(function(x) { return x; }).join(', ');
}

// One photo's date text, adding flags for screenshots, edits and old photos.
function photoDateText(p, label, maxAgeMinutes, flags) {
  var isPng = /png/i.test(p.type || '');
  if (isPng) {
    flags.push(label + ': PNG file (possible screenshot)');
  } else if (p.hasExif === false) {
    flags.push(label + ': no photo metadata (possible screenshot or downloaded image)');
  }
  if (p.software && EDITING_APPS.test(p.software)) {
    flags.push(label + ': edited in ' + p.software);
  }
  var age = Number(p.ageMinutes);
  if (p.taken && isFinite(age)) {
    if (age > maxAgeMinutes) flags.push(label + ': taken ' + formatAge(age) + ' before submission');
    if (age < -60) flags.push(label + ': photo date is in the future');
    return p.taken + ' · ' + (age >= 0 ? formatAge(age) + ' before submit' : 'future date');
  }
  var fileAge = Number(p.lastModifiedAgeMinutes);
  var parts = [];
  if (p.lastModifiedAgeMinutes !== null && p.lastModifiedAgeMinutes !== undefined && isFinite(fileAge)) {
    var created = p.lastModified ? new Date(p.lastModified) : null;
    if (created && !isNaN(created.getTime())) {
      parts.push(Utilities.formatDate(created, 'America/New_York', 'MMM d, yyyy h:mm:ss a'));
    }
    parts.push(fileAge >= 0 ? formatAge(fileAge) + ' before submit' : 'future date');
    if (fileAge > maxAgeMinutes) flags.push(label + ': photo dated ' + formatAge(fileAge) + ' before submission');
  } else {
    parts.push('No date available');
  }
  if (isPng) parts.push('PNG file');
  else if (p.hasExif === false) parts.push('no photo metadata');
  return parts.join(' · ');
}

// Builds the 9 metadata cells (GPS Location ... Risk Flags) for a
// check-in or check-out row.
function vehicleMetaCells(meta, fullName) {
  var flags = browserIdMatchFlags(meta, fullName);
  notFromWebsiteFlag(meta, flags);
  var device = meta.device || {};
  var photos = meta.photos || {};
  var gps = gpsCells(meta, flags);
  var ipLoc = ipLocationText(meta, flags);

  var labels = { selfie: 'Selfie', front: 'Front', back: 'Back', driverSide: 'Driver side', passengerSide: 'Passenger side', dashboard: 'Dashboard', parking: 'Parking spot' };
  var lines = [], cameras = [];
  function addPhoto(p, label) {
    if (!p) return;
    var camera = [p.make, p.model].filter(function(x) { return x; }).join(' ').trim();
    if (camera && cameras.indexOf(camera) === -1) cameras.push(camera);
    lines.push(label + ': ' + photoDateText(p, label, VEHICLE_PHOTO_MAX_AGE_MINUTES, flags));
  }
  Object.keys(labels).forEach(function(k) { addPhoto(photos[k], labels[k]); });
  (Array.isArray(photos.damage) ? photos.damage : []).forEach(function(p, i) { addPhoto(p, 'Damage ' + (i + 1)); });
  if (cameras.length > 1) flags.push('Photos from different devices');

  return [
    gps[0],
    gps[1],
    safeCell((meta.ip || {}).ip),
    safeCell(ipLoc),
    safeCell(lines.join('\n')),
    safeCell(device.summary),
    safeCell(device.timeZone),
    safeCell(device.language),
    safeCell(flags.length ? flags.join('; ') : (meta.gps ? 'None' : '')),
    safeCell((meta.device || {}).browserId)
  ];
}

// Repeat-device matching: looks through the last 90 days of all three tabs
// for the same browser ID submitted under a different name.
var MATCH_LOOKBACK_DAYS = 90;
function browserIdMatchFlags(meta, fullName) {
  var id = String(((meta || {}).device || {}).browserId || '').trim();
  if (!id) return [];
  var me = normalizeName(fullName);
  var cutoff = Date.now() - MATCH_LOOKBACK_DAYS * 86400000;
  var tabs = [[VERIFY_SHEET_NAME, 'Verification'], [CHECKIN_SHEET_NAME, 'Check-in'], [CHECKOUT_SHEET_NAME, 'Check-out']];
  var matches = [], seen = {};
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    tabs.forEach(function(t) {
      var sheet = ss.getSheetByName(t[0]);
      if (!sheet || sheet.getLastRow() < 2) return;
      var values = sheet.getDataRange().getValues();
      var head = values[0];
      var idCol = head.indexOf('Browser ID'), nameCol = head.indexOf('Full Name'), timeCol = head.indexOf('Timestamp');
      if (idCol < 0 || nameCol < 0) return;
      for (var r = 1; r < values.length; r++) {
        if (String(values[r][idCol]).trim() !== id) continue;
        var when = values[r][timeCol];
        if (when instanceof Date && when.getTime() < cutoff) continue;
        var name = String(values[r][nameCol] || '').trim();
        if (!name || sameName(me, normalizeName(name))) continue;
        var key = normalizeName(name);
        if (seen[key]) continue;
        seen[key] = true;
        var date = when instanceof Date ? ', ' + Utilities.formatDate(when, 'America/New_York', 'MMM d') : '';
        matches.push(name + ' (' + t[1] + date + ')');
      }
    });
  } catch (err) { return []; }
  if (!matches.length) return [];
  return ['SAME BROWSER as ' + matches.slice(0, 3).join(', ') + (matches.length > 3 ? ' and ' + (matches.length - 3) + ' more' : '')];
}

function normalizeName(name) {
  return String(name || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
}

// "Giovanni Naranjo" and "giovanni naranjo jr" or "Giovanni" count as the
// same person; only clearly different names are flagged.
function sameName(a, b) {
  if (!a || !b) return true;
  return a === b || a.indexOf(b) === 0 || b.indexOf(a) === 0;
}

// Text values come from the renter's browser: never let them become formulas.
function safeCell(value) {
  var s = value === undefined || value === null ? '' : String(value).slice(0, 500);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function formatAge(minutes) {
  if (minutes < 60) return Math.round(minutes) + ' min';
  if (minutes < 48 * 60) return Math.round(minutes / 60) + ' hr';
  return Math.round(minutes / 1440) + ' days';
}

function distanceMiles(lat1, lng1, lat2, lng2) {
  var toRad = Math.PI / 180;
  var dLat = (lat2 - lat1) * toRad, dLng = (lng2 - lng1) * toRad;
  var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 3958.8 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function handleVehicleCheckin(data) {
  var rootFolder = getOrCreateFolder(CHECKIN_FOLDER_NAME);
  var timestamp = new Date();
  // The selfie and outside photos are normally uploaded at unlock time into
  // a folder under the check-in root; the final submission reuses it.
  var submissionFolder = pickupFolder(rootFolder, data.pickupFolderId) ||
    rootFolder.createFolder(data.fullName + ' — ' + timestamp.toISOString());

  var frontUrl = saveFile(submissionFolder, data.photoFront, 'front') || fileUrlByName(submissionFolder, 'front');
  var backUrl = saveFile(submissionFolder, data.photoBack, 'back') || fileUrlByName(submissionFolder, 'back');
  var driverUrl = saveFile(submissionFolder, data.photoDriver, 'driver-side') || fileUrlByName(submissionFolder, 'driver-side');
  var passengerUrl = saveFile(submissionFolder, data.photoPassenger, 'passenger-side') || fileUrlByName(submissionFolder, 'passenger-side');
  var selfieUrl = saveFile(submissionFolder, data.photoSelfie, 'pickup-selfie') || fileUrlByName(submissionFolder, 'pickup-selfie');
  var dashboardUrl = saveFile(submissionFolder, data.photoDashboard, 'dashboard-mileage-fuel');
  var interiorFrontUrl = saveFile(submissionFolder, data.photoInteriorFront, 'interior-front-seats');
  var interiorBackUrl = saveFile(submissionFolder, data.photoInteriorBack, 'interior-back-seats');
  var damageUrls = (data.damagePhotos || []).slice(0, 6).map(function(img, i) {
    return saveFile(submissionFolder, img, 'damage-' + (i + 1));
  }).filter(function(u) { return u; });

  var meta = saveMetadataFile(submissionFolder, timestamp, data);
  var sheet = getOrCreateSheet(CHECKIN_SHEET_NAME, CHECKIN_HEADERS);
  ensureHeaders(sheet, CHECKIN_HEADERS);
  var row = [
    timestamp,
    data.fullName,
    frontUrl,
    backUrl,
    driverUrl,
    passengerUrl,
    dashboardUrl,
    damageUrls.length ? damageUrls.join('\n') : 'None',
    submissionFolder.getUrl()
  ].concat(vehicleMetaCells(meta, data.fullName)).concat([
    safeCell(data.car),
    data.unlockRequestedAt && !isNaN(new Date(data.unlockRequestedAt)) ? new Date(data.unlockRequestedAt) : '',
    selfieUrl,
    CHECKIN_STATUS_DONE,
    timestamp,
    interiorFrontUrl,
    interiorBackUrl
  ]);

  // The row was already written at unlock time: fill in the rest of it,
  // keeping its original timestamp and unlock time.
  var existing = findRowByFolderUrl(sheet, submissionFolder.getUrl());
  if (existing) {
    var current = sheet.getRange(existing, 1, 1, CHECKIN_HEADERS.length).getValues()[0];
    row[0] = current[0] || timestamp;
    var unlockCol = CHECKIN_HEADERS.indexOf('Unlock Requested');
    if (current[unlockCol]) row[unlockCol] = current[unlockCol];
    sheet.getRange(existing, 1, 1, row.length).setValues([row]);
  } else {
    sheet.appendRow(row);
  }

  return jsonResponse({ status: 'ok' });
}

function handleCheckout(data) {
  var rootFolder = getOrCreateFolder(CHECKOUT_FOLDER_NAME);
  var timestamp = new Date();
  var submissionFolder = rootFolder.createFolder(
    data.fullName + ' — ' + timestamp.toISOString()
  );

  var frontUrl = saveFile(submissionFolder, data.photoFront, 'front');
  var backUrl = saveFile(submissionFolder, data.photoBack, 'back');
  var driverUrl = saveFile(submissionFolder, data.photoDriver, 'driver-side');
  var passengerUrl = saveFile(submissionFolder, data.photoPassenger, 'passenger-side');
  var dashboardUrl = saveFile(submissionFolder, data.photoDashboard, 'dashboard-mileage-fuel');
  var parkingUrl = saveFile(submissionFolder, data.photoParking, 'parking-spot');
  var interiorFrontUrl = saveFile(submissionFolder, data.photoInteriorFront, 'interior-front-seats');
  var interiorBackUrl = saveFile(submissionFolder, data.photoInteriorBack, 'interior-back-seats');
  var extraUrls = (data.extraPhotos || []).slice(0, 6).map(function(img, i) {
    return saveFile(submissionFolder, img, 'extra-' + (i + 1));
  }).filter(function(u) { return u; });

  var meta = saveMetadataFile(submissionFolder, timestamp, data);
  var sheet = getOrCreateSheet(CHECKOUT_SHEET_NAME, CHECKOUT_HEADERS);
  ensureHeaders(sheet, CHECKOUT_HEADERS);
  sheet.appendRow([
    timestamp,
    data.fullName,
    frontUrl,
    backUrl,
    driverUrl,
    passengerUrl,
    submissionFolder.getUrl(),
    dashboardUrl
  ].concat(vehicleMetaCells(meta, data.fullName)).concat([
    parkingUrl,
    '',
    interiorFrontUrl,
    interiorBackUrl,
    extraUrls.length ? extraUrls.join('\n') : 'None'
  ]));

  return jsonResponse({ status: 'ok' });
}

// Drop-off: the renter tapped "I've left the car, lock it" after submitting
// their return photos. Emails the team and stamps the matching Check-Outs row.
function handleLockRequest(data) {
  var now = new Date();
  var name = String(data.fullName || '').trim();
  var folderLink = '', rowFound = false;
  try {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CHECKOUT_SHEET_NAME);
    if (sheet && sheet.getLastRow() > 1) {
      ensureHeaders(sheet, CHECKOUT_HEADERS);
      var values = sheet.getDataRange().getValues();
      var head = values[0];
      var nameCol = head.indexOf('Full Name'), timeCol = head.indexOf('Timestamp');
      var folderCol = head.indexOf('Folder Link'), lockCol = head.indexOf('Lock Requested');
      var me = normalizeName(name);
      for (var r = values.length - 1; r >= 1; r--) {
        var when = values[r][timeCol];
        if (!(when instanceof Date) || now.getTime() - when.getTime() > 12 * 3600000) continue;
        if (!sameName(me, normalizeName(values[r][nameCol]))) continue;
        folderLink = String(values[r][folderCol] || '');
        if (lockCol >= 0) sheet.getRange(r + 1, lockCol + 1).setValue(now);
        rowFound = true;
        break;
      }
    }
  } catch (sheetErr) { /* the email below still goes out */ }

  var gps = data.gps || {};
  var lat = Number(gps.lat), lng = Number(gps.lng);
  var mapLink = (gps.status === 'ok' && isFinite(lat) && isFinite(lng))
    ? 'https://www.google.com/maps?q=' + lat.toFixed(6) + ',' + lng.toFixed(6) : '';
  var whenText = Utilities.formatDate(now, 'America/New_York', 'EEE MMM d, h:mm a');
  var esc = function(t) { return String(t || '').replace(/[&<>"]/g, function(c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var lines = [
    '<b>' + esc(name || 'A renter') + '</b> has left the car and asked us to lock it.',
    'Requested: ' + esc(whenText),
    mapLink ? 'Phone location when tapping: <a href="' + mapLink + '">open map</a>' : 'Phone location: not shared',
    folderLink ? 'Return photos: <a href="' + esc(folderLink) + '">open folder</a>' : (rowFound ? '' : 'No matching check-out found in the last 12 hours: check the Check-Outs tab.')
  ].filter(function(x) { return x; });
  try {
    MailApp.sendEmail({
      to: ADMIN_EMAIL,
      subject: 'Lock request: ' + (name || 'renter') + ' · ' + whenText,
      htmlBody: lines.join('<br>')
    });
  } catch (mailErr) {
    return jsonResponse({ status: 'error', message: 'Email failed: ' + mailErr.message });
  }
  return jsonResponse({ status: 'ok' });
}

// Pickup: the renter took the 4 outside photos and tapped "Unlock my car".
// Emails the team the car, the renter's location (and distance from the
// car's pin, if the link had one), whether a verification is on file under
// that name, and any same-browser match.
function handleUnlockRequest(data) {
  var now = new Date();
  var name = String(data.fullName || '').trim();
  var esc = function(t) { return String(t || '').replace(/[&<>"]/g, function(c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var whenText = Utilities.formatDate(now, 'America/New_York', 'EEE MMM d, h:mm a');
  var car = [data.car, data.plate].filter(function(x) { return x; }).join(' · ');

  var gps = data.gps || {};
  var lat = Number(gps.lat), lng = Number(gps.lng);
  var hasGps = gps.status === 'ok' && isFinite(lat) && isFinite(lng);
  var locLine = 'Phone location: not shared';
  if (hasGps) {
    locLine = 'Phone location: <a href="https://www.google.com/maps?q=' + lat.toFixed(6) + ',' + lng.toFixed(6) + '">open map</a>';
    var pin = String(data.pin || '').split(',');
    var pLat = Number(pin[0]), pLng = Number(pin[1]);
    if (pin.length === 2 && isFinite(pLat) && isFinite(pLng)) {
      var miles = distanceMiles(lat, lng, pLat, pLng);
      locLine += ' · <b>' + (miles < 0.1 ? Math.round(miles * 5280) + ' ft' : miles.toFixed(1) + ' mi') + ' from the car</b>' +
        (miles > 0.25 ? ' ⚠ not at the car' : '');
    }
  }

  // Save the pickup selfie and outside photos now, before anyone unlocks.
  var folder = null, selfieBlob = null;
  if (data.photoSelfie) {
    folder = getOrCreateFolder(CHECKIN_FOLDER_NAME).createFolder((name || 'Renter') + ' — ' + now.toISOString());
    var urls = {
      selfie: saveFile(folder, data.photoSelfie, 'pickup-selfie'),
      front: saveFile(folder, data.photoFront, 'front'),
      back: saveFile(folder, data.photoBack, 'back'),
      driver: saveFile(folder, data.photoDriver, 'driver-side'),
      passenger: saveFile(folder, data.photoPassenger, 'passenger-side')
    };
    var unlockMeta = saveMetadataFile(folder, now, { fullName: name, formType: 'unlockRequest', meta: data.meta }, 'metadata-unlock.json');
    selfieBlob = blobFromDataUrl(data.photoSelfie, 'pickup-selfie');
    // Write the Check-Ins row now (selfie, outside photos, metadata); the
    // dashboard and damage photos fill in when the renter finishes.
    try {
      var sheet = getOrCreateSheet(CHECKIN_SHEET_NAME, CHECKIN_HEADERS);
      ensureHeaders(sheet, CHECKIN_HEADERS);
      sheet.appendRow([
        now,
        name,
        urls.front,
        urls.back,
        urls.driver,
        urls.passenger,
        'Pending',
        'Pending',
        folder.getUrl()
      ].concat(vehicleMetaCells(unlockMeta || {}, name)).concat([
        safeCell(car),
        now,
        urls.selfie,
        CHECKIN_STATUS_WAITING,
        '',
        'Pending',
        'Pending'
      ]));
    } catch (rowErr) {}
  }

  // Latest verification under the same name (last 30 days).
  var verifyLine = '⚠ No verification found under this name in the last 30 days';
  var verifySelfieUrl = '';
  try {
    var vs = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(VERIFY_SHEET_NAME);
    if (vs && vs.getLastRow() > 1) {
      var values = vs.getDataRange().getValues(), head = values[0];
      var nameCol = head.indexOf('Full Name'), timeCol = head.indexOf('Timestamp'), flagCol = head.indexOf('Risk Flags');
      var selfieCol = head.indexOf('Selfie (License)');
      var me = normalizeName(name);
      for (var r = values.length - 1; r >= 1; r--) {
        var when = values[r][timeCol];
        if (!(when instanceof Date) || now.getTime() - when.getTime() > 30 * 86400000) continue;
        if (!sameName(me, normalizeName(values[r][nameCol]))) continue;
        var vFlags = flagCol >= 0 ? String(values[r][flagCol] || '') : '';
        verifySelfieUrl = selfieCol >= 0 ? String(values[r][selfieCol] || '') : '';
        verifyLine = 'Verification on file: ' + Utilities.formatDate(when, 'America/New_York', 'MMM d, h:mm a') +
          (vFlags && vFlags !== 'None' ? ' · flags: ' + esc(vFlags) : '');
        break;
      }
    }
  } catch (vErr) { verifyLine = ''; }

  var browserFlags = browserIdMatchFlags({ device: data.device || {} }, name);

  // Pickup selfie next to the verification selfie, for a face check.
  var inlineImages = {}, faceHtml = '';
  var verifyBlob = verifySelfieUrl ? blobFromDriveUrl(verifySelfieUrl) : null;
  if (selfieBlob) inlineImages.pickupSelfie = selfieBlob;
  if (verifyBlob) inlineImages.verifySelfie = verifyBlob;
  if (selfieBlob || verifyBlob) {
    var cell = function(cid, title) {
      return '<td style="padding:0 8px 0 0;vertical-align:top;font:13px Arial,sans-serif;color:#0A1628">' +
        '<b>' + title + '</b><br>' +
        (inlineImages[cid] ? '<img src="cid:' + cid + '" width="240" style="width:240px;max-width:100%;border-radius:8px">' : '<i>Not available</i>') + '</td>';
    };
    faceHtml = '<table cellpadding="0" cellspacing="0"><tr>' + cell('pickupSelfie', 'Selfie at the car (now)') +
      cell('verifySelfie', 'Renter Verification selfie') + '</tr></table>' +
      '<p style="font:13px Arial,sans-serif;color:#0A1628"><b>Same person? Only then unlock.</b>' +
      (folder ? ' · <a href="' + folder.getUrl() + '">Check-in photos</a>' : '') + '</p>';
  }
  var faceWarning = !data.photoSelfie ? '⚠ No selfie was sent with this request (old version of the page)'
    : (!verifyBlob ? '⚠ No Renter Verification selfie found to compare against' : '');

  var lines = [
    '<b>' + esc(name || 'A renter') + '</b> is at the car, took the outside photos' + (data.photoSelfie ? ' and a selfie' : '') + ', and asked us to unlock it.',
    car ? 'Car: <b>' + esc(car) + '</b>' : '',
    data.loc ? 'Parked at: ' + esc(data.loc) : '',
    'Requested: ' + esc(whenText),
    locLine,
    verifyLine,
    browserFlags.length ? '⚠ ' + esc(browserFlags.join('; ')) : '',
    faceWarning
  ].filter(function(x) { return x; });
  try {
    MailApp.sendEmail({
      to: ADMIN_EMAIL,
      subject: 'Unlock request: ' + (name || 'renter') + (car ? ' · ' + car : '') + ' · ' + whenText,
      htmlBody: faceHtml + lines.join('<br>'),
      inlineImages: inlineImages
    });
  } catch (mailErr) {
    // Photos are saved; the renter's text still reaches the team.
    if (!folder) return jsonResponse({ status: 'error', message: 'Email failed: ' + mailErr.message });
    return jsonResponse({ status: 'ok', folderId: folder.getId(), warning: 'Email failed' });
  }
  return jsonResponse({ status: 'ok', folderId: folder ? folder.getId() : '' });
}

// Row number (1-based) in the sheet whose Folder Link matches, or 0.
function findRowByFolderUrl(sheet, url) {
  var col = CHECKIN_HEADERS.indexOf('Folder Link') + 1;
  var last = sheet.getLastRow();
  if (!col || last < 2 || !url) return 0;
  var values = sheet.getRange(2, col, last - 1, 1).getValues();
  for (var i = values.length - 1; i >= 0; i--) {
    if (String(values[i][0]) === url) return i + 2;
  }
  return 0;
}

// Returns the pickup folder created at unlock time, only if it really is a
// folder inside the check-in photos folder.
function pickupFolder(rootFolder, folderId) {
  if (!folderId || !/^[A-Za-z0-9_-]{10,}$/.test(String(folderId))) return null;
  try {
    var f = DriveApp.getFolderById(folderId);
    var parents = f.getParents();
    while (parents.hasNext()) { if (parents.next().getId() === rootFolder.getId()) return f; }
  } catch (e) {}
  return null;
}

function fileUrlByName(folder, label) {
  var names = [label + '.jpg', label + '.png'];
  for (var i = 0; i < names.length; i++) {
    var it = folder.getFilesByName(names[i]);
    if (it.hasNext()) return it.next().getUrl();
  }
  return '';
}

function blobFromDataUrl(base64Data, label) {
  var m = String(base64Data || '').match(/^data:(.+);base64,(.*)$/);
  if (!m) return null;
  try { return Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], label + (m[1].indexOf('png') > -1 ? '.png' : '.jpg')); }
  catch (e) { return null; }
}

function blobFromDriveUrl(url) {
  var m = String(url || '').match(/\/d\/([A-Za-z0-9_-]+)/) || String(url || '').match(/[?&]id=([A-Za-z0-9_-]+)/);
  if (!m) return null;
  try { return DriveApp.getFileById(m[1]).getBlob(); } catch (e) { return null; }
}

function saveFile(folder, base64Data, label) {
  if (!base64Data) return '';
  var matches = base64Data.match(/^data:(.+);base64,(.*)$/);
  if (!matches) return '';
  var contentType = matches[1];
  var bytes = Utilities.base64Decode(matches[2]);
  var extension = contentType.indexOf('png') > -1 ? '.png' : '.jpg';
  var blob = Utilities.newBlob(bytes, contentType, label + extension);
  var file = folder.createFile(blob);
  // Files are private by default — viewable only by people with access to
  // this Drive (you / your team). No public sharing link is created.
  return file.getUrl();
}

function getOrCreateFolder(name) {
  var folders = DriveApp.getFoldersByName(name);
  return folders.hasNext() ? folders.next() : DriveApp.createFolder(name);
}

function getOrCreateSheet(name, headers) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

// Adds any header cells that are missing (e.g. the Dashboard column added
// after the Check-Outs tab was first created). Existing rows are untouched.
function ensureHeaders(sheet, headers) {
  var current = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
  for (var i = 0; i < headers.length; i++) {
    if (current[i] !== headers[i]) {
      sheet.getRange(1, i + 1).setValue(headers[i]);
    }
  }
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
