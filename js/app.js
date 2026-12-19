// IBSS public site — services load from /api/services (admin CRUD),
// quote form talks to the backend at /api/quotes.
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



  // Services come from the admin dashboard CRUD (GET /api/services).
  // If the server is not running (e.g. GitHub Pages), the static service
  // cards already written in index.html stay on screen as a fallback.
  function renderServices(gridId, services) {
    var grid = document.getElementById(gridId);
    if (!grid || !services.length) return;
    grid.innerHTML = '';
    services.forEach(function (s) {
      var card = document.createElement('article');
      card.className = 'card';
      if (s.tag) {
        var tag = document.createElement('span');
        tag.className = 'tag' + (/winter/i.test(s.tag) ? ' winter' : /summer/i.test(s.tag) ? ' summer' : '');
        tag.textContent = s.tag;
        card.appendChild(tag);
      }
      if (s.image) {
        var img = document.createElement('img');
        img.src = s.image;
        img.alt = s.title + ' — IBSS, Cochrane, Ontario';
        img.loading = 'lazy';
        card.appendChild(img);
      }
      var title = document.createElement('h3');
      title.textContent = s.title;
      card.appendChild(title);
      var bullets = String(s.description || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
      if (bullets.length) {
        var ul = document.createElement('ul');
        bullets.forEach(function (line) {
          var li = document.createElement('li');
          li.textContent = line;
          ul.appendChild(li);
        });
        card.appendChild(ul);
      }
      grid.appendChild(card);
    });
  }
  fetch('/api/services')
    .then(function (r) { return r.ok ? r.json() : []; })
    .then(function (services) {
      if (!Array.isArray(services) || !services.length) return;
      renderServices('servicesGrid', services.filter(function (s) { return s.category === 'Core'; }));
      renderServices('seasonalGrid', services.filter(function (s) { return s.category === 'Seasonal'; }));
    })
    .catch(function () { /* static fallback cards stay */ });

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

// Preloader: hide it once the page has loaded.
// Minimum show time so the feather animation is seen briefly;
// safety fallback hides it even if something loads slowly.
(function () {
  const preloader = document.getElementById('preloader');
  if (!preloader) return;
  const started = Date.now();
  function hidePreloader() {
    const wait = Math.max(0, 1100 - (Date.now() - started));
    setTimeout(() => {
      preloader.classList.add('done');
      setTimeout(() => preloader.remove(), 700);
    }, wait);
  }
  if (document.readyState === 'complete') hidePreloader();
  else window.addEventListener('load', hidePreloader);
  setTimeout(hidePreloader, 4000);
})();
