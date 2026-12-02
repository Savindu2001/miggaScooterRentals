/* Booking form: card/list view, live total, licence option rules. */
(function () {
  var form = document.getElementById('bk'); if (!form) return
  var days = +form.dataset.days || 1, pick = form.querySelector('[data-vpick]')
  // Card / list view (remembered)
  var view = 'cards'; try { view = localStorage.getItem('migga-vview') || (window.innerWidth < 640 ? 'list' : 'cards') } catch (e) {}
  function setView(v) {
    view = v; pick.classList.toggle('cards', v === 'cards'); pick.classList.toggle('list', v === 'list')
    form.querySelectorAll('[data-view]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.view === v)) })
    try { localStorage.setItem('migga-vview', v) } catch (e) {}
  }
  form.querySelectorAll('[data-view]').forEach(function (b) { b.addEventListener('click', function () { setView(b.dataset.view) }) })
  setView(view)
  function lkr(n) { return 'LKR ' + Math.round(n).toLocaleString('en-US') }
  function total() {
    var v = form.querySelector('input[name=vehicle_id]:checked'), t = 0, what = []
    if (v) { t += +v.dataset.price; what.push(v.dataset.name) }
    what.push(days + (days > 1 ? ' days' : ' day'))
    form.querySelectorAll('input[name=extras]:checked').forEach(function (x) { t += (+x.dataset.price) * (x.dataset.per === 'day' ? days : 1) })
    var pu = form.querySelector('input[name=pickup]:checked'); if (pu && pu.value === 'hotel') t += +form.dataset.deliveryFee || 0
    var pm = form.querySelector('input[name=permit_option]:checked'); if (pm && pm.value === 'arrange') t += +form.dataset.permitFee || 0
    form.querySelector('.bk-total').textContent = v ? lkr(t) : 'Choose a scooter'
    form.querySelector('.bk-what').textContent = what.join(' · ')
    // licence choice: IDP optional when the own licence is valid in Sri Lanka
    var valid = pm && pm.value === 'valid'
    form.querySelectorAll('[data-idp] input').forEach(function (i) { if (i.dataset.dpReq != null) i.dataset.dpReq = valid ? '0' : '1'; else i.required = !valid })
    form.querySelectorAll('[data-idp]').forEach(function (l) { l.classList.toggle('opt-field', valid) })
    var note = form.querySelector('[data-idp-note]'); if (note) note.hidden = !valid
  }
  form.addEventListener('change', total)
  form.addEventListener('submit', function (e) {
    if (!form.querySelector('input[name=vehicle_id]:checked')) { e.preventDefault(); pick.scrollIntoView({ behavior: 'smooth', block: 'center' }); pick.classList.add('shake'); setTimeout(function () { pick.classList.remove('shake') }, 600) }
  })
  total()
})()
