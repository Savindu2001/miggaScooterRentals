/* Migga date picker: tap-to-pick calendar for date ranges, single dates and date+time.
   Progressive enhancement: without JS the native inputs still work.
   <div data-dp="range" data-min="2026-11-29" data-open="07:00" data-close="20:00"> …input[name=start] input[name=end]… </div>
   <div data-dp="date"> …input[type=date]… </div>        <div data-dp="datetime"> …input[type=datetime-local]… </div> */
(function () {
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  var WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  function pad(n) { return (n < 10 ? '0' : '') + n }
  function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) }
  function parse(s) { var p = String(s || '').slice(0, 10).split('-'); return p.length === 3 ? new Date(+p[0], +p[1] - 1, +p[2]) : null }
  function nice(s) { var d = parse(s); return d ? WD[d.getDay()] + ' ' + d.getDate() + ' ' + MON[d.getMonth()] : 'Choose' }
  function addDays(s, n) { var d = parse(s); d.setDate(d.getDate() + n); return iso(d) }
  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e }
  function times(open, close) {
    var out = [], a = toMin(open || '00:00'), b = toMin(close || '23:30')
    for (var m = a; m <= b; m += 30) out.push(pad(Math.floor(m / 60)) + ':' + pad(m % 60))
    return out
  }
  function toMin(t) { var p = t.split(':'); return +p[0] * 60 + +p[1] }

  function init(root) {
    var mode = root.getAttribute('data-dp')
    var inputs = mode === 'range' ? [root.querySelector('input[name=start], input[data-dp-start]'), root.querySelector('input[name=end], input[data-dp-end]')] : [root.querySelector('input')]
    if (!inputs[0] || (mode === 'range' && !inputs[1])) return
    var withTime = mode !== 'date'
    var min = root.getAttribute('data-min') || inputs[0].getAttribute('min') || ''
    min = min.slice(0, 10)
    var slots = times(root.getAttribute('data-open'), root.getAttribute('data-close'))
    var st = {
      a: (inputs[0].value || '').slice(0, 10), ta: (inputs[0].value || '').slice(11, 16) || root.getAttribute('data-time') || slots[Math.min(4, slots.length - 1)] || '09:00',
      b: mode === 'range' ? (inputs[1].value || '').slice(0, 10) : '', tb: mode === 'range' ? (inputs[1].value || '').slice(11, 16) : '',
    }
    if (!st.tb) st.tb = st.ta
    // hide the native fields (keep them in the form)
    inputs.forEach(function (i) { var l = i.closest('label'); (l && root.contains(l) ? l : i).classList.add('dp-native'); i.required = false })
    var label = root.getAttribute('data-label') || ''
    var trig = el('button', 'dp-trigger'); trig.type = 'button'
    root.appendChild(trig)
    function nights() { if (!st.a || !st.b) return 0; return Math.max(1, Math.ceil((new Date(st.b + 'T' + st.tb) - new Date(st.a + 'T' + st.ta)) / 864e5)) }
    function paint() {
      if (mode === 'range') {
        trig.innerHTML = '<span class="dp-cell"><small>Pickup</small><b>' + nice(st.a) + '</b><i>' + (st.a ? st.ta : '') + '</i></span>' +
          '<span class="dp-arrow" aria-hidden="true">→</span><span class="dp-cell"><small>Return</small><b>' + nice(st.b) + '</b><i>' + (st.b ? st.tb : '') + '</i></span>' +
          (nights() ? '<span class="dp-n">' + nights() + (nights() > 1 ? ' days' : ' day') + '</span>' : '')
        trig.setAttribute('aria-label', 'Change dates: pickup ' + nice(st.a) + ' ' + st.ta + ', return ' + nice(st.b) + ' ' + st.tb)
      } else {
        trig.innerHTML = '<span class="dp-cell"><small>' + (label || (withTime ? 'Date & time' : 'Date')) + '</small><b>' + nice(st.a) + '</b>' + (withTime && st.a ? '<i>' + st.ta + '</i>' : '') + '</span><span class="dp-cal" aria-hidden="true">📅</span>'
        trig.setAttribute('aria-label', 'Change date: ' + nice(st.a))
      }
    }
    function write() {
      inputs[0].value = withTime ? (st.a ? st.a + 'T' + st.ta : '') : st.a
      if (mode === 'range') inputs[1].value = st.b ? st.b + 'T' + st.tb : ''
      inputs.forEach(function (i) { i.dispatchEvent(new Event('change', { bubbles: true })) })
    }
    paint()

    var sheet, view
    function open() {
      var start = parse(st.a || min) || new Date()
      view = new Date(start.getFullYear(), start.getMonth(), 1)
      sheet = el('div', 'dp-sheet'); sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true')
      sheet.innerHTML = '<div class="dp-box"><div class="dp-head"><b>' + (mode === 'range' ? 'Choose pickup & return' : 'Choose a date') + '</b><button type="button" class="dp-x" aria-label="Close">×</button></div>' +
        (mode === 'range' ? '<p class="dp-hint"></p>' : '') + '<div class="dp-nav"><button type="button" data-m="-1" aria-label="Previous month">‹</button><button type="button" data-m="1" aria-label="Next month">›</button></div><div class="dp-months"></div>' +
        (withTime ? '<div class="dp-times"></div>' : '') + (mode !== 'date' ? '<div class="dp-foot"><span class="dp-sum"></span><button type="button" class="btn dark dp-done">Done</button></div>' : '') + '</div>'
      document.body.appendChild(sheet); document.body.classList.add('dp-open')
      sheet.addEventListener('click', function (e) {
        var t = e.target
        if (t === sheet || t.classList.contains('dp-x')) return close()
        var m = t.getAttribute('data-m'); if (m) { view.setMonth(view.getMonth() + +m); return render() }
        var d = t.getAttribute('data-d'); if (d) return pick(d)
        if (t.classList.contains('dp-done')) { if (mode === 'range' && !st.b) return; write(); paint(); close(); if (root.hasAttribute('data-dp-submit')) root.closest('form').submit() }
      })
      sheet.addEventListener('change', function (e) { var n = e.target.name; if (n === 'dp-ta') { if (st.tb === st.ta) st.tb = e.target.value; st.ta = e.target.value } if (n === 'dp-tb') st.tb = e.target.value; render() })
      document.addEventListener('keydown', esc)
      render()
      var f = sheet.querySelector('.sel') || sheet.querySelector('.dp-day:not([disabled])'); if (f) f.focus()
    }
    function esc(e) { if (e.key === 'Escape') close() }
    function close() { if (!sheet) return; sheet.remove(); sheet = null; document.body.classList.remove('dp-open'); document.removeEventListener('keydown', esc); trig.focus() }
    function pick(d) {
      if (mode !== 'range') { st.a = d; if (mode === 'date') { write(); paint(); close() } else render(); return }
      if (!st.a || st.b || d < st.a) { st.a = d; st.b = '' }
      else if (d === st.a) { st.b = addDays(d, 1) }
      else st.b = d
      render()
    }
    function month(first) {
      var y = first.getFullYear(), m = first.getMonth(), days = new Date(y, m + 1, 0).getDate(), lead = (new Date(y, m, 1).getDay() + 6) % 7
      var h = '<div class="dp-month"><div class="dp-title">' + MONTHS[m] + ' ' + y + '</div><div class="dp-grid">' + ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map(function (w) { return '<span class="dp-wd">' + w + '</span>' }).join('')
      for (var i = 0; i < lead; i++) h += '<span></span>'
      var today = iso(new Date())
      for (var dnum = 1; dnum <= days; dnum++) {
        var d = y + '-' + pad(m + 1) + '-' + pad(dnum), cls = 'dp-day'
        if (d === st.a) cls += ' sel start'
        if (mode === 'range' && d === st.b) cls += ' sel end'
        if (mode === 'range' && st.a && st.b && d > st.a && d < st.b) cls += ' in'
        if (d === today) cls += ' today'
        var off = min && d < min
        h += '<button type="button" class="' + cls + '" data-d="' + d + '"' + (off ? ' disabled' : '') + ' aria-label="' + nice(d) + '"' + (cls.indexOf('sel') > -1 ? ' aria-pressed="true"' : '') + '>' + dnum + '</button>'
      }
      return h + '</div></div>'
    }
    function render() {
      if (!sheet) return
      var two = window.innerWidth >= 760
      var second = new Date(view.getFullYear(), view.getMonth() + 1, 1)
      sheet.querySelector('.dp-months').innerHTML = month(view) + (two ? month(second) : '')
      var prev = sheet.querySelector('[data-m="-1"]'); prev.disabled = !!min && iso(new Date(view.getFullYear(), view.getMonth(), 0)) < min
      var hint = sheet.querySelector('.dp-hint'); if (hint) hint.textContent = !st.a || st.b ? 'Tap your pickup day' : 'Now tap your return day'
      var tbox = sheet.querySelector('.dp-times')
      if (tbox) {
        var opt = function (sel) { return slots.map(function (t) { return '<option' + (t === sel ? ' selected' : '') + '>' + t + '</option>' }).join('') }
        tbox.innerHTML = '<label>' + (mode === 'range' ? 'Pickup time' : 'Time') + '<select name="dp-ta">' + opt(st.ta) + '</select></label>' + (mode === 'range' ? '<label>Return time<select name="dp-tb">' + opt(st.tb) + '</select></label>' : '')
      }
      var sum = sheet.querySelector('.dp-sum')
      if (sum) sum.textContent = mode === 'range' ? (st.b ? nights() + (nights() > 1 ? ' days' : ' day') + ' · ' + nice(st.a) + ' → ' + nice(st.b) : 'Choose a return day') : (st.a ? nice(st.a) + ' ' + st.ta : '')
      var done = sheet.querySelector('.dp-done'); if (done) done.disabled = mode === 'range' ? !st.b : !st.a
    }
    trig.addEventListener('click', open)
  }
  function boot() { document.querySelectorAll('[data-dp]').forEach(init) }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot()
})()
