// Floating WhatsApp button (added to every page)
  (function () {
    var wa = document.createElement('a');
    wa.href = 'https://wa.me/19297524123';
    wa.target = '_blank';
    wa.rel = 'noopener';
    wa.className = 'whatsapp-float';
    wa.setAttribute('aria-label', 'Chat with us on WhatsApp');
    wa.innerHTML = '<svg viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg"><path d="M16.001 3C9.382 3 4 8.382 4 15.001c0 2.385.694 4.61 1.99 6.547L4.06 28.93a.6.6 0 0 0 .733.731l7.488-1.92a11.94 11.94 0 0 0 3.72.59c6.619 0 12-5.382 12-12.001C28.001 8.382 22.62 3 16.001 3zm0 21.6a9.55 9.55 0 0 1-4.872-1.337l-.349-.207-4.434 1.137 1.16-4.323-.228-.355A9.566 9.566 0 0 1 6.4 15.001c0-5.302 4.299-9.6 9.601-9.6 5.301 0 9.6 4.298 9.6 9.6 0 5.301-4.299 9.599-9.6 9.599zm5.273-7.187c-.289-.144-1.71-.844-1.975-.94-.265-.096-.458-.144-.65.144-.193.289-.747.94-.916 1.133-.169.193-.337.217-.626.072-.289-.144-1.221-.45-2.326-1.435-.86-.766-1.44-1.713-1.609-2.002-.169-.289-.018-.446.13-.59.144-.144.337-.385.506-.578.169-.193.225-.337.337-.554.112-.217.057-.408-.034-.554-.09-.144-.69-1.659-.946-2.27-.25-.598-.503-.518-.69-.527-.169-.008-.36-.01-.554-.01-.193 0-.506.072-.771.36-.265.289-1.012 1.012-1.012 2.412 0 1.4.97 2.751 1.106 2.943.137.193 1.866 2.97 4.612 4.013 2.745 1.043 2.745.695 3.234.65.49-.046 1.71-.722 1.95-1.42.241-.698.241-1.297.169-1.42-.072-.122-.265-.193-.554-.337z"/></svg>';
    document.body.appendChild(wa);
  })();

  // Hamburger
  function toggleMenu() {
    var open = document.getElementById('navLinks').classList.toggle('open');
    var btn = document.getElementById('hamburger');
    if (btn) { btn.setAttribute('aria-expanded', open ? 'true' : 'false'); btn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu'); }
  }

  // FAQ
  function toggleFAQ(btn) {
    const item = btn.parentElement;
    const wasOpen = item.classList.contains('open');
    document.querySelectorAll('.faq-item').forEach(i => i.classList.remove('open'));
    if (!wasOpen) item.classList.add('open');
  }

  // HQ Rental booking widget is loaded via external script

  function submitContact() {
    document.getElementById('contactForm').style.display = 'none';
    document.getElementById('contactSuccess').style.display = 'block';
  }

  // Meta Pixel: treat clicks on any "Book Now / Reserve a Car" link as a Lead
  function xlLeadSent() { try { return sessionStorage.getItem('xl_lead') === '1'; } catch (e) { return false; } }
  function xlMarkLead() { try { sessionStorage.setItem('xl_lead', '1'); } catch (e) {} }
  document.addEventListener('click', function(e) {
    var link = e.target.closest('a[href="/book"], a[href="book.html"]');
    if (link && typeof fbq !== 'undefined') {
      fbq('track', 'Lead', { value: 0, currency: 'USD' });
      xlMarkLead();
    }
  });

  // Meta Pixel + Google: when a visitor starts using an embedded booking form
  // (home, Book Now, weekly page), count a Lead once per visit, unless a
  // Book Now click already counted one. Added 2026-12-09 because ad visitors
  // now book on the home page without clicking a /book link.
  (function () {
    if (!document.querySelector('.hq-rental-software-integration')) return;
    var done = false, timer;
    function check() {
      if (done) return;
      var el = document.activeElement;
      if (!el || el.tagName !== 'IFRAME' || !el.closest('.hq-rental-software-integration')) return;
      done = true; clearInterval(timer);
      if (typeof gtag === 'function') gtag('event', 'booking_form_start');
      if (xlLeadSent()) return;
      xlMarkLead();
      if (typeof fbq !== 'undefined') fbq('track', 'Lead', { value: 0, currency: 'USD', content_name: 'booking_form_start' });
    }
    window.addEventListener('blur', function () { setTimeout(check, 0); });
    timer = setInterval(check, 700);
  })();

  // Home page reviews carousel arrows
  function scrollReviews(dir) {
    var t = document.getElementById('reviewsTrack');
    if (!t) return;
    var card = t.querySelector('.review-card');
    var step = card ? card.getBoundingClientRect().width + 20 : t.clientWidth;
    t.scrollBy({ left: dir * step, behavior: 'smooth' });
  }

  // How-it-works video popup (home page, phones)
  function openHowVideo() {
    var d = document.getElementById('howVideoDialog'); if (!d) return;
    if (d.showModal) d.showModal(); else d.setAttribute('open', '');
    var v = document.getElementById('howVideoModal'); if (v) { v.play().catch(function(){}); }
  }
  function closeHowVideo() {
    var d = document.getElementById('howVideoDialog'); if (!d) return;
    var v = document.getElementById('howVideoModal'); if (v) v.pause();
    if (d.close) d.close(); else d.removeAttribute('open');
  }

  // Fleet filter tabs (home page)
  function filterFleet(btn) {
    var f = btn.getAttribute('data-filter');
    document.querySelectorAll('.fleet-tab').forEach(function(b){ b.classList.toggle('active', b === btn); });
    document.querySelectorAll('.fleet-grid .fleet-card').forEach(function(card){
      var badge = card.querySelector('.fleet-img-badge');
      var type = badge ? badge.textContent.trim() : '';
      card.style.display = (f === 'all' || type === f) ? '' : 'none';
    });
  }

  // Sticky Reserve bar on phones (shows after the hero, hides near forms and the bottom CTA)
  (function () {
    var p = location.pathname.replace(/\.html$/, '').replace(/\/$/, '') || '/';
    var allow = ['/', '/index', '/how-it-works', '/faq', '/about', '/contact', '/car-rental-near-lga', '/weekly-car-rental-long-island-city', '/car-rental-astoria-sunnyside-queens'];
    if (allow.indexOf(p) === -1) return;
    var form = document.querySelector('.hq-rental-software-integration');
    var bar = document.createElement('div');
    bar.className = 'reserve-bar'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Reserve a car');
    var lga = p === '/car-rental-near-lga';
    bar.innerHTML = '<div class="reserve-bar-text"><strong>' + (lga ? 'Delivered near LGA · $120' : 'Ready when you are') + '</strong>' + (lga ? 'Or pick up in LIC, no fee' : 'Cars parked nearby in LIC') + '</div>' +
      '<a class="btn-primary" href="/book">Reserve a Car →</a>';
    document.body.appendChild(bar);
    var link = bar.querySelector('a');
    if (form) link.addEventListener('click', function (e) { e.preventDefault(); form.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    var hide = [].slice.call(document.querySelectorAll('.cta-card-wrap, .hq-rental-software-integration, footer'));
    var visible = new Set();
    function update() {
      var pastHero = window.scrollY > Math.min(520, window.innerHeight * 0.7);
      var on = pastHero && visible.size === 0;
      bar.classList.toggle('show', on); document.body.classList.toggle('rb-on', on);
    }
    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (es) { es.forEach(function (e) { e.isIntersecting ? visible.add(e.target) : visible.delete(e.target); }); update(); }, { threshold: 0.05 });
      hide.forEach(function (el) { io.observe(el); });
    }
    window.addEventListener('scroll', update, { passive: true }); update();
  })();

  // Phones: hide the header while scrolling down, show it again on any scroll up
  (function () {
    var mq = window.matchMedia('(max-width: 900px)');
    var lastY = window.scrollY, ticking = false;
    function menuOpen() { var n = document.getElementById('navLinks'); return n && n.classList.contains('open'); }
    function onScroll() {
      var y = window.scrollY, dy = y - lastY;
      if (!mq.matches || y < 90 || menuOpen()) { document.body.classList.remove('nav-hidden'); }
      else if (dy > 6) { document.body.classList.add('nav-hidden'); }
      else if (dy < -6) { document.body.classList.remove('nav-hidden'); }
      if (Math.abs(dy) > 6 || y < 90) lastY = y;
      ticking = false;
    }
    window.addEventListener('scroll', function () { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
    mq.addEventListener && mq.addEventListener('change', function () { document.body.classList.remove('nav-hidden'); });
  })();
