/* Migga date picker: tap-to-pick calendar for date ranges, single dates, date+time and months.
   Progressive enhancement: without JS the native inputs still work.
   <div data-dp="range" data-min="2026-11-29" data-open="07:00" data-close="20:00"> …input[name=start] input[name=end]… </div>
   <div data-dp="date">     …input[type=date]…           </div>   (min/max read from the input or data-min/data-max)
   <div data-dp="datetime"> …input[type=datetime-local]… </div>
   <div data-dp="month">    …input[type=month]…          </div>
   Extra attributes: data-label="Date of birth", data-dp-submit (submit the form after picking), data-dp-compact (small trigger). */
(function () {
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  var WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  var THIS_YEAR = new Date().getFullYear()
  var CAL = '<svg class="dp-ic" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/></svg>'
  function pad(n) { return (n < 10 ? '0' : '') + n }
  function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) }
  function parse(s) { var p = String(s || '').slice(0, 10).split('-'); return p.length === 3 && p[2] ? new Date(+p[0], +p[1] - 1, +p[2]) : null }
  function nice(s, withYear) {
    var d = parse(s); if (!d) return 'Choose'
    var y = withYear || d.getFullYear() !== THIS_YEAR ? ' ' + d.getFullYear() : ''
    return WD[d.getDay()] + ' ' + d.getDate() + ' ' + MON[d.getMonth()] + y
  }
  function niceMonth(s) { var p = String(s || '').split('-'); return p[1] ? MONTHS[+p[1] - 1] + ' ' + p[0] : 'Choose' }
  function addDays(s, n) { var d = parse(s); d.setDate(d.getDate() + n); return iso(d) }
  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e }
  function toMin(t) { var p = t.split(':'); return +p[0] * 60 + +p[1] }
  function times(open, close) {
    var out = [], a = toMin(open || '00:00'), b = toMin(close || '23:30')
    for (var m = a; m <= b; m += 30) out.push(pad(Math.floor(m / 60)) + ':' + pad(m % 60))
    return out
  }

  function init(root) {
    if (root._dp) return; root._dp = true
    var mode = root.getAttribute('data-dp')
    var inputs = mode === 'range' ? [root.querySelector('input[name=start], input[data-dp-start]'), root.querySelector('input[name=end], input[data-dp-end]')] : [root.querySelector('input')]
    if (!inputs[0] || (mode === 'range' && !inputs[1])) return
    var withTime = mode === 'range' || mode === 'datetime'
    var isMonth = mode === 'month'
    var min = (root.getAttribute('data-min') || inputs[0].getAttribute('min') || '').slice(0, isMonth ? 7 : 10)
    var max = (root.getAttribute('data-max') || inputs[0].getAttribute('max') || '').slice(0, isMonth ? 7 : 10)
    var slots = times(root.getAttribute('data-open'), root.getAttribute('data-close'))
    var v0 = inputs[0].value || ''
    var st = {
      a: isMonth ? v0.slice(0, 7) : v0.slice(0, 10),
      ta: v0.slice(11, 16) || root.getAttribute('data-time') || slots[Math.min(4, slots.length - 1)] || '09:00',
      b: mode === 'range' ? (inputs[1].value || '').slice(0, 10) : '',
      tb: mode === 'range' ? (inputs[1].value || '').slice(11, 16) : '',
    }
    if (!st.tb) st.tb = st.ta
    // far-away dates (birthdays, expiry) show the year; and get month/year menus
    var farDates = mode === 'date' && (!!max && parse(max) && parse(max).getFullYear() < THIS_YEAR - 1 || inputs[0].name === 'dob' || /expiry|valid|birth/i.test(inputs[0].name))
    // hide the native fields (they stay in the form and carry the value)
    inputs.forEach(function (i) { var l = i.closest('label'); (l && root.contains(l) ? l : i).classList.add('dp-native'); i.dataset.dpReq = i.required ? '1' : '0'; i.required = false })
    // required can change later (e.g. IDP becomes optional): other scripts set input.dataset.dpReq
    function isRequired() { return inputs.some(function (i) { return i.dataset.dpReq === '1' }) }
    var required = isRequired()
    var label = root.getAttribute('data-label') || (inputs[0].closest('label') ? inputs[0].closest('label').firstChild.textContent.trim() : '')
    var trig = el('button', 'dp-trigger' + (root.hasAttribute('data-dp-compact') ? ' compact' : '')); trig.type = 'button'
    root.appendChild(trig)
    function nights() { if (!st.a || !st.b) return 0; return Math.max(1, Math.ceil((new Date(st.b + 'T' + st.tb) - new Date(st.a + 'T' + st.ta)) / 864e5)) }
    function paint() {
      trig.classList.remove('dp-err')
      if (mode === 'range') {
        trig.innerHTML = '<span class="dp-cell"><small>Pickup</small><b>' + nice(st.a) + '</b><i>' + (st.a ? st.ta : '') + '</i></span>' +
          '<span class="dp-arrow" aria-hidden="true">→</span><span class="dp-cell"><small>Return</small><b>' + nice(st.b) + '</b><i>' + (st.b ? st.tb : '') + '</i></span>' +
          (nights() ? '<span class="dp-n">' + nights() + (nights() > 1 ? ' days' : ' day') + '</span>' : '')
        trig.setAttribute('aria-label', 'Change dates: pickup ' + nice(st.a) + ' ' + st.ta + ', return ' + nice(st.b) + ' ' + st.tb)
      } else {
        var txt = isMonth ? niceMonth(st.a) : nice(st.a, farDates)
        var small = root.hasAttribute('data-dp-compact') ? '' : '<small>' + (label || (isMonth ? 'Month' : withTime ? 'Date & time' : 'Date')) + '</small>'
        trig.innerHTML = '<span class="dp-cell">' + small + '<b class="' + (st.a ? '' : 'dp-empty') + '">' + (st.a ? txt : (label && root.hasAttribute('data-dp-compact') ? label : 'Choose')) + '</b>' + (withTime && st.a ? '<i>' + st.ta + '</i>' : '') + '</span>' + CAL
        trig.setAttribute('aria-label', (label || 'Date') + ': ' + (st.a ? txt : 'not set') + '. Change')
      }
    }
    function write() {
      inputs[0].value = withTime ? (st.a ? st.a + 'T' + st.ta : '') : st.a
      if (mode === 'range') inputs[1].value = st.b ? st.b + 'T' + st.tb : ''
      inputs.forEach(function (i) { i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })) })
    }
    function finish() { write(); paint(); close(); if (root.hasAttribute('data-dp-submit')) root.closest('form').submit() }
    paint()

    // a required date left empty: stop the form and open the picker
    var form = root.closest('form')
    if (form) form.addEventListener('submit', function (e) {
      if (!isRequired()) return
      if (!st.a || (mode === 'range' && !st.b)) { e.preventDefault(); e.stopImmediatePropagation(); trig.classList.add('dp-err'); trig.scrollIntoView({ behavior: 'smooth', block: 'center' }); open() }
    }, true)

    var sheet, view
    function open() {
      if (sheet) return
      var startStr = isMonth ? (st.a || min || max || iso(new Date()).slice(0, 7)) + '-01' : (st.a || (max && !min && farDates ? max : '') || min || iso(new Date()))
      var start = parse(startStr) || new Date()
      if (max && start > parse(isMonth ? max + '-01' : max)) start = parse(isMonth ? max + '-01' : max)
      view = new Date(start.getFullYear(), isMonth ? 0 : start.getMonth(), 1)
      var title = mode === 'range' ? 'Choose pickup &amp; return' : isMonth ? 'Choose a month' : 'Choose ' + (label ? label.toLowerCase() : 'a date')
      sheet = el('div', 'dp-sheet'); sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-label', title.replace('&amp;', 'and'))
      sheet.innerHTML = '<div class="dp-box"><div class="dp-head"><b>' + title + '</b><span class="dp-hbtns">' + (!isRequired() && mode !== 'range' ? '<button type="button" class="dp-clear">Clear</button>' : '') + '<button type="button" class="dp-x" aria-label="Close">×</button></span></div>' +
        (mode === 'range' ? '<p class="dp-hint"></p>' : '') +
        '<div class="dp-nav"><button type="button" data-m="-1" aria-label="' + (isMonth ? 'Previous year' : 'Previous month') + '">‹</button><button type="button" data-m="1" aria-label="' + (isMonth ? 'Next year' : 'Next month') + '">›</button></div><div class="dp-months"></div>' +
        (withTime ? '<div class="dp-times"></div>' : '') + (withTime ? '<div class="dp-foot"><span class="dp-sum"></span><button type="button" class="btn dark dp-done">Done</button></div>' : '') + '</div>'
      document.body.appendChild(sheet); document.body.classList.add('dp-open')
      sheet.addEventListener('click', function (e) {
        var t = e.target.closest('button') || e.target
        if (e.target === sheet || t.classList.contains('dp-x')) return close()
        if (t.classList.contains('dp-clear')) { st.a = ''; return finish() }
        var m = t.getAttribute('data-m'); if (m) { if (isMonth) view.setFullYear(view.getFullYear() + +m); else view.setMonth(view.getMonth() + +m); return render() }
        var d = t.getAttribute('data-d'); if (d) return pick(d)
        if (t.classList.contains('dp-done')) { if (mode === 'range' && !st.b) return; if (!st.a) return; finish() }
      })
      sheet.addEventListener('change', function (e) {
        var n = e.target.name
        if (n === 'dp-ta') { if (st.tb === st.ta) st.tb = e.target.value; st.ta = e.target.value }
        if (n === 'dp-tb') st.tb = e.target.value
        if (n === 'dp-mo') view.setMonth(+e.target.value)
        if (n === 'dp-yr') view.setFullYear(+e.target.value)
        render()
      })
      document.addEventListener('keydown', esc)
      render()
      var f = sheet.querySelector('.sel') || sheet.querySelector('.dp-day:not([disabled])'); if (f) f.focus()
    }
    function esc(e) { if (e.key === 'Escape') close() }
    function close() { if (!sheet) return; sheet.remove(); sheet = null; document.body.classList.remove('dp-open'); document.removeEventListener('keydown', esc); trig.focus() }
    function pick(d) {
      if (mode !== 'range') { st.a = d; if (!withTime) finish(); else render(); return }
      if (!st.a || st.b || d < st.a) { st.a = d; st.b = '' }
      else if (d === st.a) { st.b = addDays(d, 1) }
      else st.b = d
      render()
    }
    function yearRange() {
      var lo = min ? +min.slice(0, 4) : THIS_YEAR - 100, hi = max ? +max.slice(0, 4) : THIS_YEAR + 15
      var out = []; for (var y = hi; y >= lo; y--) out.push(y); return out
    }
    function menus() {
      var y = view.getFullYear()
      return '<div class="dp-menus"><select name="dp-mo" aria-label="Month">' + MONTHS.map(function (n, i) { return '<option value="' + i + '"' + (i === view.getMonth() ? ' selected' : '') + '>' + n + '</option>' }).join('') + '</select>' +
        '<select name="dp-yr" aria-label="Year">' + yearRange().map(function (yy) { return '<option' + (yy === y ? ' selected' : '') + '>' + yy + '</option>' }).join('') + '</select></div>'
    }
    function month(first, withMenus) {
      var y = first.getFullYear(), m = first.getMonth(), days = new Date(y, m + 1, 0).getDate(), lead = (new Date(y, m, 1).getDay() + 6) % 7
      var h = '<div class="dp-month">' + (withMenus ? menus() : '<div class="dp-title">' + MONTHS[m] + ' ' + y + '</div>') + '<div class="dp-grid">' + ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map(function (w) { return '<span class="dp-wd">' + w + '</span>' }).join('')
      for (var i = 0; i < lead; i++) h += '<span></span>'
      var today = iso(new Date())
      for (var dnum = 1; dnum <= days; dnum++) {
        var d = y + '-' + pad(m + 1) + '-' + pad(dnum), cls = 'dp-day'
        if (d === st.a) cls += ' sel start'
        if (mode === 'range' && d === st.b) cls += ' sel end'
        if (mode === 'range' && st.a && st.b && d > st.a && d < st.b) cls += ' in'
        if (d === today) cls += ' today'
        var off = (min && d < min) || (max && d > max)
        h += '<button type="button" class="' + cls + '" data-d="' + d + '"' + (off ? ' disabled' : '') + ' aria-label="' + nice(d, true) + '"' + (cls.indexOf('sel') > -1 ? ' aria-pressed="true"' : '') + '>' + dnum + '</button>'
      }
      return h + '</div></div>'
    }
    function yearOfMonths() {
      var y = view.getFullYear(), h = '<div class="dp-month"><div class="dp-title">' + y + '</div><div class="dp-mgrid">'
      for (var i = 0; i < 12; i++) {
        var v = y + '-' + pad(i + 1), off = (min && v < min) || (max && v > max)
        h += '<button type="button" class="dp-day dp-mon' + (v === st.a ? ' sel' : '') + (v === iso(new Date()).slice(0, 7) ? ' today' : '') + '" data-d="' + v + '"' + (off ? ' disabled' : '') + ' aria-label="' + MONTHS[i] + ' ' + y + '">' + MON[i] + '</button>'
      }
      return h + '</div></div>'
    }
    function render() {
      if (!sheet) return
      var box = sheet.querySelector('.dp-months')
      if (isMonth) box.innerHTML = yearOfMonths()
      else {
        var two = mode === 'range' && window.innerWidth >= 760
        box.innerHTML = month(view, mode !== 'range') + (two ? month(new Date(view.getFullYear(), view.getMonth() + 1, 1)) : '')
      }
      box.classList.toggle('two', mode === 'range' && window.innerWidth >= 760)
      var prev = sheet.querySelector('[data-m="-1"]'), next = sheet.querySelector('[data-m="1"]')
      prev.disabled = !!min && (isMonth ? String(view.getFullYear() - 1) < min.slice(0, 4) : iso(new Date(view.getFullYear(), view.getMonth(), 0)) < min)
      next.disabled = !!max && (isMonth ? String(view.getFullYear() + 1) > max.slice(0, 4) : iso(new Date(view.getFullYear(), view.getMonth() + 1, 1)) > max)
      var hint = sheet.querySelector('.dp-hint'); if (hint) hint.textContent = !st.a || st.b ? 'Tap your pickup day' : 'Now tap your return day'
      var tbox = sheet.querySelector('.dp-times')
      if (tbox) {
        var opt = function (sel) { var list = slots.indexOf(sel) < 0 && sel ? [sel].concat(slots) : slots; return list.map(function (t) { return '<option' + (t === sel ? ' selected' : '') + '>' + t + '</option>' }).join('') }
        tbox.innerHTML = '<label>' + (mode === 'range' ? 'Pickup time' : 'Time') + '<select name="dp-ta">' + opt(st.ta) + '</select></label>' + (mode === 'range' ? '<label>Return time<select name="dp-tb">' + opt(st.tb) + '</select></label>' : '')
      }
      var sum = sheet.querySelector('.dp-sum')
      if (sum) sum.textContent = mode === 'range' ? (st.b ? nights() + (nights() > 1 ? ' days' : ' day') + ' · ' + nice(st.a) + ' → ' + nice(st.b) : 'Choose a return day') : (st.a ? nice(st.a) + ' ' + st.ta : 'Choose a day')
      var done = sheet.querySelector('.dp-done'); if (done) done.disabled = mode === 'range' ? !st.b : !st.a
    }
    trig.addEventListener('click', open)
  }
  function boot() { document.querySelectorAll('[data-dp]').forEach(init) }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot()
})()
