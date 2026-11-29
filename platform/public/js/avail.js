/* Availability page: tap pickup day then return day on a scooter's strip → sticky "Book" bar. */
(function () {
  var bar = document.querySelector('.avl-bar'); if (!bar) return
  var sum = bar.querySelector('.avl-sum'), go = bar.querySelector('a'), sel = null
  var WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  function nice(d) { var x = new Date(d + 'T12:00'); return WD[x.getDay()] + ' ' + x.getDate() + ' ' + MON[x.getMonth()] }
  function next(d) { var x = new Date(d + 'T12:00'); x.setDate(x.getDate() + 1); return x.getFullYear() + '-' + ('0' + (x.getMonth() + 1)).slice(-2) + '-' + ('0' + x.getDate()).slice(-2) }
  function paint() {
    document.querySelectorAll('.avl-d').forEach(function (b) { b.classList.remove('pick', 'in', 'end') })
    if (!sel) { bar.hidden = true; return }
    var card = document.querySelector('[data-avl="' + sel.v + '"]')
    card.querySelectorAll('.avl-d').forEach(function (b) {
      var d = b.getAttribute('data-d')
      if (d === sel.a) b.classList.add('pick')
      if (sel.b && d === sel.b) b.classList.add('pick', 'end')
      if (sel.b && d > sel.a && d < sel.b) b.classList.add('in')
    })
    var end = sel.b || next(sel.a), days = Math.round((new Date(end) - new Date(sel.a)) / 864e5)
    var t = card.getAttribute('data-time') || '09:00'
    sum.innerHTML = '<b>' + card.getAttribute('data-name') + '</b><br>' + nice(sel.a) + ' → ' + nice(end) + ' · ' + days + (days > 1 ? ' days' : ' day') + (sel.b ? '' : ' <span>(tap a return day)</span>')
    go.href = '/book/scooter?vehicle=' + sel.v + '&start=' + sel.a + ' ' + t + '&end=' + end + ' ' + t
    bar.hidden = false
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('.avl-d'); if (b && !b.disabled) {
      var v = b.closest('[data-avl]').getAttribute('data-avl'), d = b.getAttribute('data-d')
      if (!sel || sel.v !== v || sel.b || d <= sel.a) sel = { v: v, a: d, b: '' }
      else {
        // refuse a range that crosses a fully booked day
        var blocked = false
        b.closest('[data-avl]').querySelectorAll('.avl-d').forEach(function (x) { var xd = x.getAttribute('data-d'); if (xd > sel.a && xd < d && x.getAttribute('data-s') === 'full') blocked = true })
        if (blocked) sel = { v: v, a: d, b: '' }; else sel.b = d
      }
      paint()
    }
    if (e.target.closest('.avl-clear')) { sel = null; paint() }
  })
})()
