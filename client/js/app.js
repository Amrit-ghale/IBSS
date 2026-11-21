// IBSS public site — quote form talks to the backend at /api/quotes.
// No framework. Works with the Node server in server/server.js.
(function () {
  var yearEl = document.getElementById('year');
  if (yearEl) yearEl.textContent = new Date().getFullYear();

  var toggle = document.getElementById('navToggle');
  var nav = document.getElementById('mainNav');
  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.textContent = open ? 'Close' : 'Menu';
    });
    nav.addEventListener('click', function (e) {
      if (e.target.tagName === 'A') { nav.classList.remove('open'); toggle.textContent = 'Menu'; }
    });
  }

  // Show the "New" count in the nav, if the backend is running.
  var badge = document.getElementById('newCount');
  if (badge) {
    fetch('/api/quotes?status=New')
      .then(function (r) { return r.ok ? r.json() : []; })
      .then(function (rows) {
        var n = Array.isArray(rows) ? rows.length : 0;
        badge.textContent = n > 0 ? String(n) : '';
      })
      .catch(function () { /* backend not running — badge stays blank, form shows the error below */ });
  }

  var form = document.getElementById('quoteForm');
  if (!form) return;
  var result = document.getElementById('quoteResult');
  var errorBox = document.getElementById('quoteError');
  var submitBtn = document.getElementById('quoteSubmit');

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    result.classList.add('hidden');
    errorBox.classList.add('hidden');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Sending…';

    // FormData carries the optional photo file as well as the text fields.
    var data = new FormData(form);
    fetch('/api/quotes', { method: 'POST', body: data })
      .then(function (r) {
        if (!r.ok) return r.json().then(function (j) { throw new Error(j.error || ('Server error ' + r.status)); });
        return r.json();
      })
      .then(function (saved) {
        result.innerHTML =
          '<strong>Thank you — your request was sent.</strong><br>' +
          'Request #' + saved.id + ' for <strong>' + escapeHtml(saved.name) + '</strong> (' + escapeHtml(saved.service) + '). ' +
          'IBSS will call you back at ' + escapeHtml(saved.phone) + '.' +
          (saved.photoFilename ? '<br>Photo received: ' + escapeHtml(saved.photoFilename) : '');
        result.classList.remove('hidden');
        form.reset();
        result.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (badge) {
          fetch('/api/quotes?status=New').then(function (r) { return r.json(); })
            .then(function (rows) { badge.textContent = rows.length > 0 ? String(rows.length) : ''; })
            .catch(function () {});
        }
      })
      .catch(function (err) {
        errorBox.textContent = 'Sorry, that did not send: ' + err.message +
          '. Is the server running? See README.md — start it with "node server/server.js", then try again. ' +
          'Or call IBSS on 123456789.';
        errorBox.classList.remove('hidden');
      })
      .finally(function () {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Send Quote Request';
      });
  });

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
})();
