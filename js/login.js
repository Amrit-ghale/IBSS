// IBSS Admin Login — talks to POST /api/auth/login in server/server.js.
// The server sets an HttpOnly session cookie; this page never stores
// the password anywhere.
(function () {
  'use strict';
  var form = document.getElementById('loginForm');
  var errorEl = document.getElementById('loginError');
  var submitBtn = document.getElementById('loginSubmit');
  if (!form) return;

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    errorEl.classList.add('hidden');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Logging in…';

    fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: document.getElementById('loginUsername').value.trim(),
        password: document.getElementById('loginPassword').value,
      }),
    })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok) throw new Error(j.error || ('Server error ' + r.status));
          return j;
        });
      })
      .then(function () {
        window.location.href = 'admin.html';
      })
      .catch(function (err) {
        errorEl.textContent = err.message +
          ' If the server is not running, start it with "node server/server.js" first.';
        errorEl.classList.remove('hidden');
        submitBtn.disabled = false;
        submitBtn.textContent = 'Log In';
      });
  });
})();
