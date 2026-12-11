// Returns the visitor's approximate location from their IP address, using
// the geolocation headers Vercel adds to every request. Used by verify.html
// for fraud prevention. No outside service and no API key involved.
module.exports = function handler(req, res) {
  var h = req.headers || {};
  function header(name) {
    var v = h[name];
    if (!v) return '';
    try { return decodeURIComponent(String(v)); } catch (e) { return String(v); }
  }
  var forwarded = header('x-forwarded-for');
  var ip = header('x-real-ip') || (forwarded ? forwarded.split(',')[0].trim() : '');

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.statusCode = 200;
  res.end(JSON.stringify({
    ip: ip,
    city: header('x-vercel-ip-city'),
    region: header('x-vercel-ip-country-region'),
    country: header('x-vercel-ip-country'),
    postalCode: header('x-vercel-ip-postal-code')
  }));
};
