// Live price on safari / tour booking forms: guests → jeeps → total.
(function () {
  var box = document.getElementById('exp-total'); if (!box) return
  var form = box.closest('form'), pax = form.querySelector('[name=pax]')
  var d = box.dataset, price = +d.price, extra = +d.extra, jeep = +d.jeep, usd = d.usd === '1', rate = +d.rate
  var fmt = function (n) { return usd ? '$' + Math.round(n).toLocaleString('en-US') : 'LKR ' + Math.round(n).toLocaleString('en-US') }
  function calc() {
    var n = Math.max(1, Math.min(+pax.max || 99, parseInt(pax.value, 10) || 1))
    var jeeps = jeep ? Math.ceil(n / jeep) : 0
    var t = extra > 0 ? price + extra * (n - 1) : d.per === 'person' ? price * n : jeep ? price * jeeps : price
    box.querySelector('.et-guests').textContent = n + (n === 1 ? ' guest' : ' guests') + (jeep ? ' · ' + jeeps + (jeeps === 1 ? ' jeep' : ' jeeps') : '')
    box.querySelector('.et-sum').textContent = fmt(t)
    var l = box.querySelector('.et-lkr'); if (l) l.textContent = '≈ LKR ' + Math.round(t * rate).toLocaleString('en-US') + ' · pay in USD or LKR'
  }
  pax.addEventListener('input', calc); calc()
})()
