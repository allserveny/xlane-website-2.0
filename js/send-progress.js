/* Send progress: morphs a submit/unlock button into a progress bar while a
   form is being sent, so renters can see it's still working and don't leave
   or refresh. Used by verify, check-in and check-out.

   var s = XLSend.start(button, { steps: [...], expected: 18000, hint: '...' });
   s.step(1);              // move to the next message (e.g. after photos are prepared)
   s.done().then(next);    // fills the bar, shows a check, then runs next()
   s.fail();               // puts the button back as it was
*/
(function () {
  var css = [
    '.xl-sending{position:relative;overflow:hidden;cursor:progress!important;opacity:1!important;transform:none!important;',
    '  background:radial-gradient(120% 160% at 50% 0%,#1A3A66 0%,#0A1628 80%)!important;color:#fff!important;box-shadow:0 8px 22px rgba(10,22,40,.22),0 0 0 1px rgba(61,191,191,.18) inset!important;',
    '  transition:background .35s ease,box-shadow .35s ease;animation:xlPop .45s cubic-bezier(.2,.9,.3,1.2)}',
    '.xl-sending .xl-fill{position:absolute;left:0;top:0;bottom:0;width:100%;transform-origin:left center;transform:scaleX(var(--xl-p,0));',
    '  background:linear-gradient(90deg,#2FA7A7 0%,#3DBFBF 70%,#6FE3E3 100%);transition:transform .4s ease-out}',
    '.xl-sending .xl-fill::after{content:"";position:absolute;inset:0;',
    '  background:linear-gradient(100deg,transparent 0%,rgba(255,255,255,.35) 45%,transparent 70%);background-size:220px 100%;',
    '  background-repeat:no-repeat;animation:xlShine 1.4s linear infinite}',
    '.xl-sending .xl-row{position:relative;z-index:1;text-shadow:0 1px 3px rgba(10,22,40,.55);display:inline-flex;align-items:center;justify-content:center;gap:10px;width:100%}',
    '.xl-sending .xl-spin{width:18px;height:18px;flex:0 0 18px;border-radius:50%;border:2.5px solid rgba(255,255,255,.35);border-top-color:#fff;animation:xlSpin .8s linear infinite}',
    '.xl-sending .xl-text{display:inline-block;animation:xlIn .35s ease both}',
    '.xl-sending.xl-ok{background:#1E8A5E!important}',
    '.xl-sending.xl-ok .xl-fill{background:#1E8A5E}',
    '.xl-sending.xl-ok .xl-fill::after{animation:none;background:none}',
    '.xl-check{width:20px;height:20px;flex:0 0 20px}',
    '.xl-check path{stroke-dasharray:24;stroke-dashoffset:24;animation:xlDraw .45s .1s ease-out forwards}',
    '.xl-hint{display:block;margin:12px auto 0;font-size:.84rem;line-height:1.45;color:#5C7080;text-align:center;animation:xlIn .35s ease both}',
    '.xl-hint b{color:#0A1628}',
    '.xl-dot{display:inline-block;vertical-align:1px;margin-right:7px;width:8px;height:8px;border-radius:50%;background:#3DBFBF;animation:xlPulse 1.2s ease-in-out infinite}',
    '.xl-shake{animation:xlShake .4s ease}',
    '@keyframes xlSpin{to{transform:rotate(360deg)}}',
    '@keyframes xlShine{from{background-position:-220px 0}to{background-position:calc(100% + 220px) 0}}',
    '@keyframes xlIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}',
    '@keyframes xlPop{0%{transform:scale(1)}40%{transform:scale(.96)}100%{transform:scale(1)}}',
    '@keyframes xlDraw{to{stroke-dashoffset:0}}',
    '@keyframes xlPulse{0%,100%{opacity:.35;transform:scale(.8)}50%{opacity:1;transform:scale(1.15)}}',
    '@keyframes xlShake{0%,100%{transform:translateX(0)}20%,60%{transform:translateX(-6px)}40%,80%{transform:translateX(6px)}}',
    '@media (prefers-reduced-motion:reduce){.xl-sending,.xl-sending *,.xl-hint,.xl-dot{animation:none!important}.xl-check path{stroke-dashoffset:0}}'
  ].join('\n');
  var st = document.createElement('style');
  st.textContent = css;
  document.head.appendChild(st);

  function warnLeave(e) { e.preventDefault(); e.returnValue = ''; return ''; }

  function start(btn, opts) {
    opts = opts || {};
    var steps = opts.steps && opts.steps.length ? opts.steps : ['Sending…'];
    var expected = opts.expected || 15000;
    var saved = { html: btn.innerHTML, disabled: btn.disabled, minHeight: btn.style.minHeight, width: btn.style.width };
    var rect = btn.getBoundingClientRect();
    btn.style.minHeight = rect.height + 'px';
    btn.disabled = true;
    btn.classList.add('xl-sending');
    btn.setAttribute('aria-busy', 'true');
    btn.innerHTML = '<span class="xl-fill" aria-hidden="true"></span>' +
      '<span class="xl-row" role="status" aria-live="polite"><span class="xl-spin" aria-hidden="true"></span><span class="xl-text"></span></span>';
    var textEl = btn.querySelector('.xl-text');
    var hint = null;
    if (opts.hint !== false) {
      hint = document.createElement('p');
      hint.className = 'xl-hint';
      hint.innerHTML = '<span class="xl-dot" aria-hidden="true"></span><span>' +
        (opts.hint || '<b>Keep this page open.</b> This can take up to 30 seconds.') + '</span>';
      btn.insertAdjacentElement('afterend', hint);
    }
    window.addEventListener('beforeunload', warnLeave);

    var idx = -1, t0 = Date.now(), stopped = false, autoTimer = null;
    function setText(t) {
      textEl.textContent = t;
      textEl.style.animation = 'none'; void textEl.offsetWidth; textEl.style.animation = '';
    }
    function step(i) {
      if (stopped) return;
      i = Math.min(i == null ? idx + 1 : i, steps.length - 1);
      if (i <= idx) return;
      idx = i;
      setText(steps[idx]);
      clearTimeout(autoTimer);
      // Later steps move on by themselves, so a slow connection never looks stuck.
      if (idx >= 1 && idx < steps.length - 1) autoTimer = setTimeout(function () { step(); }, opts.stepEvery || 5000);
    }
    step(0);
    // The upload can't report real progress, so the bar eases toward 92%
    // over the expected time and waits there until the server answers.
    (function tick() {
      if (stopped) return;
      var t = Date.now() - t0;
      var p = 0.92 * (1 - Math.exp(-t / (expected / 2.2)));
      btn.style.setProperty('--xl-p', Math.max(0.04, p).toFixed(4));
      setTimeout(tick, 200);
    })();

    function finish() {
      stopped = true;
      clearTimeout(autoTimer);
      window.removeEventListener('beforeunload', warnLeave);
      if (hint && hint.parentNode) hint.parentNode.removeChild(hint);
    }
    return {
      step: step,
      done: function (label) {
        finish();
        btn.style.setProperty('--xl-p', '1');
        return new Promise(function (resolve) {
          setTimeout(function () {
            btn.classList.add('xl-ok');
            btn.querySelector('.xl-row').innerHTML =
              '<svg class="xl-check" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>' +
              '<span class="xl-text">' + (label || 'Sent') + '</span>';
            setTimeout(resolve, 850);
          }, 350);
        });
      },
      fail: function () {
        finish();
        btn.style.width = saved.width; btn.style.borderRadius = ''; btn.style.marginLeft = ''; btn.style.marginRight = '';
        btn.removeAttribute('aria-busy');
        btn.style.removeProperty('--xl-p');
        btn.innerHTML = saved.html;
        btn.style.minHeight = saved.minHeight;
        btn.disabled = false;
        btn.classList.add('xl-shake');
        setTimeout(function () { btn.classList.remove('xl-shake'); }, 450);
      }
    };
  }

  // Something's missing: shake the button (and buzz, where the phone allows it).
  function nudge(btn) {
    btn.classList.remove('xl-shake'); void btn.offsetWidth;
    btn.classList.add('xl-shake');
    setTimeout(function () { btn.classList.remove('xl-shake'); }, 450);
    try { if (navigator.vibrate) navigator.vibrate([60, 40, 60]); } catch (e) {}
  }

  window.XLSend = { start: start, nudge: nudge };
})();
