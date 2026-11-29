// Website: auto-scrolling photo carousels.
(function () {
  'use strict'
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  document.querySelectorAll('[data-carousel]').forEach(function (car) {
    var track = car.querySelector('.car-track')
    var slides = track.children, n = slides.length
    var dots = car.querySelectorAll('.car-dots span')
    var every = parseInt(car.getAttribute('data-interval'), 10) || 4500
    var timer = null, paused = false, visible = true
    function index() { return Math.round(track.scrollLeft / track.clientWidth) }
    function go(i) { i = (i + n) % n; track.scrollTo({ left: i * track.clientWidth, behavior: reduce ? 'auto' : 'smooth' }) }
    function mark() { var i = index(); dots.forEach(function (d, k) { d.className = k === i ? 'on' : '' }) }
    function tick() { if (!paused && visible && document.visibilityState === 'visible') go(index() + 1) }
    function start() { if (!reduce && n > 1 && !timer) timer = setInterval(tick, every) }
    car.addEventListener('click', function (e) {
      var a = e.target.getAttribute && e.target.getAttribute('data-car')
      if (a === 'next') go(index() + 1)
      if (a === 'prev') go(index() - 1)
    })
    track.addEventListener('scroll', function () { window.requestAnimationFrame(mark) }, { passive: true })
    track.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowRight') { e.preventDefault(); go(index() + 1) }
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(index() - 1) }
    })
    ;['mouseenter', 'focusin', 'touchstart'].forEach(function (t) { car.addEventListener(t, function () { paused = true }, { passive: true }) })
    ;['mouseleave', 'focusout'].forEach(function (t) { car.addEventListener(t, function () { paused = false }) })
    car.addEventListener('touchend', function () { setTimeout(function () { paused = false }, 6000) }, { passive: true })
    if ('IntersectionObserver' in window) new IntersectionObserver(function (es) { visible = es[0].isIntersecting }).observe(car)
    mark(); start()
  })
})()
