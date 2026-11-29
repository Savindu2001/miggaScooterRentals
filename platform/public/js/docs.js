/* Guest document upload: drag & drop, camera or file picker, preview, and automatic photo compression. */
(function () {
  var MAX = 1800
  function compress(file) {
    return new Promise(function (resolve) {
      if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 400 * 1024) return resolve(file)
      var img = new Image(), url = URL.createObjectURL(file)
      img.onload = function () {
        var s = Math.min(1, MAX / Math.max(img.width, img.height)), cv = document.createElement('canvas')
        cv.width = Math.round(img.width * s); cv.height = Math.round(img.height * s)
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height)
        cv.toBlob(function (blob) { URL.revokeObjectURL(url); resolve(blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file) }, 'image/jpeg', 0.85)
      }
      img.onerror = function () { URL.revokeObjectURL(url); resolve(file) }
      img.src = url
    })
  }
  function check() {
    var next = document.querySelector('[data-docs-next]'); if (!next) return
    var missing = [].slice.call(document.querySelectorAll('[data-drop][data-required="1"]')).filter(function (d) { return !d.classList.contains('ready') })
    next.textContent = missing.length ? 'Add ' + missing.length + ' more document' + (missing.length > 1 ? 's' : '') : 'Next: sign the agreement'
    next.classList.toggle('dim', missing.length > 0)
  }
  document.querySelectorAll('[data-drop]').forEach(function (d) {
    var input = d.querySelector('[data-file]'), cam = d.querySelector('[data-camfile]'), zone = d.querySelector('.drop-zone'), prev = d.querySelector('.drop-prev'), msg = d.querySelector('.drop-msg')
    function take(file) {
      if (!file) return
      if (file.size > 25 * 1024 * 1024) { msg.innerHTML = '<b style="color:#B42318">That file is too big.</b> Please use a photo.'; return }
      msg.innerHTML = 'Preparing…'
      compress(file).then(function (f) {
        if (f.size > 10 * 1024 * 1024) { msg.innerHTML = '<b style="color:#B42318">Still over 10 MB.</b> Please take a photo instead.'; return }
        var dt = new DataTransfer(); dt.items.add(f); input.files = dt.files
        d.classList.add('ready'); d.classList.remove('err')
        if (/^image\//.test(f.type)) { prev.src = URL.createObjectURL(f); prev.hidden = false } else prev.hidden = true
        msg.innerHTML = '<b>✓ ' + (f.name.length > 28 ? f.name.slice(0, 25) + '…' : f.name) + '</b> · ' + Math.round(f.size / 1024) + ' KB · tap to change'
        check()
      })
    }
    d.querySelector('[data-cam]').addEventListener('click', function () { cam.click() })
    d.querySelector('[data-pick]').addEventListener('click', function () { input.click() })
    zone.addEventListener('click', function () { input.click() })
    zone.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click() } })
    input.addEventListener('change', function () { take(input.files[0]) })
    cam.addEventListener('change', function () { take(cam.files[0]) })
    ;['dragenter', 'dragover'].forEach(function (t) { d.addEventListener(t, function (e) { e.preventDefault(); d.classList.add('over') }) })
    ;['dragleave', 'drop'].forEach(function (t) { d.addEventListener(t, function (e) { e.preventDefault(); d.classList.remove('over') }) })
    d.addEventListener('drop', function (e) { take(e.dataTransfer.files[0]) })
  })
  var form = document.querySelector('[data-docs]')
  if (form) form.addEventListener('submit', function (e) {
    var missing = [].slice.call(document.querySelectorAll('[data-drop][data-required="1"]')).filter(function (d) { return !d.classList.contains('ready') })
    if (missing.length) { e.preventDefault(); missing.forEach(function (d) { d.classList.add('err') }); missing[0].scrollIntoView({ behavior: 'smooth', block: 'center' }); return }
    var b = form.querySelector('[data-docs-next]'); b.textContent = 'Uploading…'; b.disabled = true
  })
  check()
})()
