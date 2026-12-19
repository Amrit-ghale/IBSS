// IBSS Admin Dashboard — login check, stats, tabs,
// Quote Requests CRUD and Services CRUD.
// Live chat staff side is in js/admin-chat.js.
//
// CRUD = Create, Read, Update, Delete:
//   Quotes:   Add manually (POST /api/admin/quotes), list/search (GET /api/quotes),
//             edit (PATCH /api/quotes/:id), delete (DELETE /api/admin/quotes/:id)
//   Services: Add (POST /api/services), list (GET /api/services?all=1),
//             edit (PATCH /api/services/:id), delete (DELETE /api/services/:id)
// All of these need the admin login cookie — the server returns 401
// without it, and this page sends you back to login.html.
(function () {
  'use strict';

  var STATUSES = ['New', 'Contacted', 'Quoted', 'Done'];
  var quotes = [];
  var services = [];

  function $(id) { return document.getElementById(id); }
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function api(path, options) {
    return fetch(path, options).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.status === 401) {
          window.location.href = 'login.html';
          throw new Error('Please log in first.');
        }
        if (!r.ok) throw new Error(j.error || ('Server error ' + r.status));
        return j;
      });
    });
  }
  function jsonOptions(method, body) {
    return {
      method: method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    };
  }

  /* ---------- Login check + logout ---------- */
  api('/api/auth/me')
    .then(function (me) { $('adminUsername').textContent = 'Logged in as ' + me.username; })
    .catch(function () { /* api() already redirected to login on 401 */ });

  $('logoutBtn').addEventListener('click', function () {
    api('/api/auth/logout', { method: 'POST' })
      .finally(function () { window.location.href = 'login.html'; });
  });

  /* ---------- Tabs ---------- */
  document.querySelectorAll('.admin-tab').forEach(function (tab) {
    tab.addEventListener('click', function () {
      document.querySelectorAll('.admin-tab').forEach(function (t) { t.classList.remove('active'); });
      document.querySelectorAll('.admin-panel').forEach(function (p) { p.classList.remove('active'); });
      tab.classList.add('active');
      $('panel-' + tab.getAttribute('data-tab')).classList.add('active');
    });
  });

  /* ---------- Modals ---------- */
  function openModal(id) { $(id).classList.add('open'); }
  function closeModal(id) { $(id).classList.remove('open'); }
  document.querySelectorAll('[data-close-modal]').forEach(function (btn) {
    btn.addEventListener('click', function () { closeModal(btn.getAttribute('data-close-modal')); });
  });
  document.querySelectorAll('.modal-backdrop').forEach(function (backdrop) {
    backdrop.addEventListener('click', function (e) {
      if (e.target === backdrop) backdrop.classList.remove('open');
    });
  });

  /* ---------- Dashboard stats ---------- */
  function loadStats() {
    return api('/api/admin/stats').then(function (s) {
      $('statNewQuotes').textContent = s.newQuotes;
      $('statTotalQuotes').textContent = s.totalQuotes;
      $('statOpenChats').textContent = s.openChats;
      $('statServices').textContent = s.activeServices;
      $('newCount').textContent = s.newQuotes > 0 ? String(s.newQuotes) : '';
    }).catch(function () {});
  }

  /* ================= QUOTE REQUESTS CRUD ================= */
  var listEl = $('inboxList');
  var errorEl = $('inboxError');

  function sentLabel(q) {
    if (!q.replySentAt) return '';
    var how = {
      'twilio-sms': 'sent automatically by text (Twilio)',
      'smtp-email': 'sent automatically by email (SMTP)',
      'sms-app': 'sent via your SMS app',
      'email-app': 'sent via your email app',
      'copy': 'copied to clipboard',
    }[q.replySentVia] || ('sent via ' + q.replySentVia);
    return 'Reply ' + how + ' on ' + new Date(q.replySentAt).toLocaleString() + '.';
  }

  function loadQuotes() {
    errorEl.classList.add('hidden');
    var filter = $('quoteFilter').value;
    var url = filter === 'All' ? '/api/quotes' : '/api/quotes?status=' + encodeURIComponent(filter);
    return api(url)
      .then(function (rows) { quotes = rows; renderQuotes(); })
      .catch(function (err) {
        errorEl.textContent = 'Could not load requests: ' + err.message;
        errorEl.classList.remove('hidden');
      });
  }

  function renderQuotes() {
    var search = $('quoteSearch').value.trim().toLowerCase();
    var rows = quotes.filter(function (q) {
      if (!search) return true;
      return [q.name, q.phone, q.email, q.service, q.town, q.details]
        .join(' ').toLowerCase().indexOf(search) !== -1;
    });
    if (!rows.length) {
      listEl.innerHTML = '<p class="empty">No quote requests found. ' +
        'New requests from the website form will appear here, or add one manually above.</p>';
      return;
    }
    listEl.innerHTML = '';
    rows.forEach(function (q) {
      var card = document.createElement('article');
      card.className = 'request' + (q.status === 'New' ? ' new' : '');
      var when = q.created_at
        ? new Date(String(q.created_at).replace(' ', 'T') + 'Z').toLocaleString() : '';
      var phoneDigits = String(q.phone).replace(/[^0-9+]/g, '');
      card.innerHTML =
        '<div class="request-head"><h3>#' + q.id + ' — ' + escapeHtml(q.name) + '</h3>' +
        '<span class="status ' + escapeHtml(q.status) + '">' + escapeHtml(q.status) + '</span></div>' +
        '<p class="meta">' + escapeHtml(q.service) + ' · ' + escapeHtml(q.town || '—') + ' · ' + escapeHtml(when) + '</p>' +
        '<p><strong>Phone:</strong> <a href="tel:' + escapeHtml(phoneDigits) + '">' + escapeHtml(q.phone) + '</a>' +
        (q.email ? ' · <strong>Email:</strong> <a href="mailto:' + escapeHtml(q.email) + '">' + escapeHtml(q.email) + '</a>'
                 : ' · <em>No email on file</em>') + '</p>' +
        '<p>' + escapeHtml(q.details) + '</p>' +
        (q.photoFilename ? '<p class="meta">Photo: <a href="/uploads/' + encodeURIComponent(q.photoFilename) +
          '" target="_blank" rel="noopener">' + escapeHtml(q.photoFilename) + '</a></p>' : '') +
        (q.replyNote ? '<p><strong>Reply note:</strong> ' + escapeHtml(q.replyNote) + '</p>' : '') +
        (q.replySentAt ? '<p class="sent-info"><strong>✓ ' + escapeHtml(sentLabel(q)) + '</strong></p>' : '');

      var noteLabel = document.createElement('label');
      noteLabel.textContent = 'Reply message to the client';
      var note = document.createElement('textarea');
      note.value = q.replyNote || '';
      note.rows = 2;
      note.placeholder = 'e.g. Hi, thanks for your request — we can come Tuesday morning to look at the job. Does that work?';
      card.appendChild(noteLabel);
      card.appendChild(note);

      var actions = document.createElement('div');
      actions.className = 'request-actions';

      function addButton(text, className, onClick, disabled, title) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = className;
        btn.textContent = text;
        if (disabled) btn.disabled = true;
        if (title) btn.title = title;
        btn.addEventListener('click', function () { onClick(btn); });
        actions.appendChild(btn);
        return btn;
      }

      addButton('Send by Text (SMS)', 'btn small', function (btn) {
        if (!note.value.trim()) { alert('Write the reply message first.'); note.focus(); return; }
        sendReply(q, note.value, 'sms', btn, function (saved) {
          if (!saved.autoSent) {
            var body = encodeURIComponent('Hi ' + q.name + ' — IBSS here, re: your quote request #' +
              q.id + ' (' + q.service + '): ' + note.value.trim());
            window.location.href = 'sms:' + phoneDigits + '?&body=' + body;
          }
        });
      });
      addButton('Send by Email', 'btn small secondary', function (btn) {
        if (!note.value.trim()) { alert('Write the reply message first.'); note.focus(); return; }
        sendReply(q, note.value, 'email', btn, function (saved) {
          if (!saved.autoSent) {
            var subject = encodeURIComponent('Re: Your IBSS quote request #' + q.id);
            var body = encodeURIComponent('Hi ' + q.name + ',\n\n' + note.value.trim() +
              '\n\n— IBSS, Cochrane, ON · 187B 2nd Ave · Mon–Fri 7 AM–4 PM');
            window.location.href = 'mailto:' + q.email + '?subject=' + subject + '&body=' + body;
          }
        });
      }, !q.email, q.email ? '' : 'No email on this request — reply by text instead.');
      addButton('Save Note Only', 'btn small secondary', function (btn) {
        btn.disabled = true;
        api('/api/quotes/' + q.id, jsonOptions('PATCH', { replyNote: note.value }))
          .then(function () { loadQuotes(); loadStats(); })
          .catch(function (err) { alert('Could not save: ' + err.message); })
          .finally(function () { btn.disabled = false; });
      });
      addButton('Edit', 'btn small secondary', function () { openQuoteModal(q); });
      addButton('Delete', 'btn small danger', function (btn) {
        if (!confirm('Delete quote request #' + q.id + ' from ' + q.name + '? This cannot be undone.')) return;
        btn.disabled = true;
        api('/api/admin/quotes/' + q.id, { method: 'DELETE' })
          .then(function () { loadQuotes(); loadStats(); })
          .catch(function (err) { alert('Could not delete: ' + err.message); btn.disabled = false; });
      });

      // Status quick buttons: New → Contacted → Quoted → Done
      STATUSES.forEach(function (status) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'status-btn' + (q.status === status ? ' active' : '');
        btn.textContent = status;
        btn.addEventListener('click', function () {
          api('/api/quotes/' + q.id, jsonOptions('PATCH', { status: status }))
            .then(function () { loadQuotes(); loadStats(); })
            .catch(function (err) { alert('Could not update status: ' + err.message); });
        });
        actions.appendChild(btn);
      });

      card.appendChild(actions);
      listEl.appendChild(card);
    });
  }

  function sendReply(q, message, via, btn, after) {
    btn.disabled = true;
    api('/api/quotes/' + q.id + '/send-reply', jsonOptions('POST', { replyNote: message, via: via }))
      .then(function (saved) {
        if (after) after(saved);
        loadQuotes(); loadStats();
      })
      .catch(function (err) { alert('Reply did not send: ' + err.message); })
      .finally(function () { btn.disabled = false; });
  }

  $('quoteFilter').addEventListener('change', loadQuotes);
  $('quoteSearch').addEventListener('input', renderQuotes);
  $('refreshBtn').addEventListener('click', function () { loadQuotes(); loadStats(); });

  /* Quote create / edit modal */
  function openQuoteModal(q) {
    $('quoteModalTitle').textContent = q ? ('Edit Quote Request #' + q.id) : 'Add Quote Request';
    $('quoteModalError').classList.add('hidden');
    $('qAdminId').value = q ? q.id : '';
    $('qAdminName').value = q ? q.name : '';
    $('qAdminPhone').value = q ? q.phone : '';
    $('qAdminEmail').value = q ? (q.email || '') : '';
    $('qAdminTown').value = q ? (q.town || '') : '';
    $('qAdminService').value = q ? q.service : '';
    $('qAdminStatus').value = q ? q.status : 'New';
    $('qAdminDetails').value = q ? q.details : '';
    openModal('quoteModal');
    $('qAdminName').focus();
  }
  $('addQuoteBtn').addEventListener('click', function () { openQuoteModal(null); });

  $('quoteFormAdmin').addEventListener('submit', function (e) {
    e.preventDefault();
    var id = $('qAdminId').value;
    var body = {
      name: $('qAdminName').value.trim(),
      phone: $('qAdminPhone').value.trim(),
      email: $('qAdminEmail').value.trim(),
      town: $('qAdminTown').value.trim(),
      service: $('qAdminService').value.trim(),
      status: $('qAdminStatus').value,
      details: $('qAdminDetails').value.trim(),
    };
    var saveBtn = $('quoteModalSave');
    saveBtn.disabled = true;
    var request = id
      ? api('/api/quotes/' + id, jsonOptions('PATCH', body))
      : api('/api/admin/quotes', jsonOptions('POST', body));
    request
      .then(function () {
        closeModal('quoteModal');
        loadQuotes(); loadStats();
      })
      .catch(function (err) {
        var box = $('quoteModalError');
        box.textContent = err.message;
        box.classList.remove('hidden');
      })
      .finally(function () { saveBtn.disabled = false; });
  });

  /* ================= SERVICES CRUD ================= */
  var servicesList = $('servicesList');
  var servicesError = $('servicesError');

  function loadServices() {
    servicesError.classList.add('hidden');
    return api('/api/services?all=1')
      .then(function (rows) { services = rows; renderServices(); })
      .catch(function (err) {
        servicesError.textContent = 'Could not load services: ' + err.message;
        servicesError.classList.remove('hidden');
      });
  }

  function renderServices() {
    if (!services.length) {
      servicesList.innerHTML = '<p class="empty">No services yet. Click “+ Add Service” to create the first one.</p>';
      return;
    }
    servicesList.innerHTML = '';
    services.forEach(function (s) {
      var card = document.createElement('article');
      card.className = 'crud-card' + (s.active ? '' : ' inactive');
      var bullets = String(s.description || '').split('\n').filter(Boolean)
        .map(function (line) { return '<li>' + escapeHtml(line) + '</li>'; }).join('');
      card.innerHTML =
        '<div class="crud-head"><h3>' + escapeHtml(s.title) + '</h3>' +
        '<span><span class="pill">' + escapeHtml(s.category) + '</span> ' +
        '<span class="pill ' + (s.active ? 'active-pill' : 'inactive-pill') + '">' +
        (s.active ? 'Active — on website' : 'Inactive — hidden') + '</span></span></div>' +
        (s.tag ? '<p class="crud-meta">' + escapeHtml(s.tag) + '</p>' : '') +
        (bullets ? '<ul>' + bullets + '</ul>' : '') +
        '<p class="crud-meta">Image: ' + escapeHtml(s.image || '—') + ' · Order: ' + s.sortOrder + '</p>';

      var actions = document.createElement('div');
      actions.className = 'crud-actions';
      function addBtn(text, className, onClick) {
        var btn = document.createElement('button');
        btn.type = 'button'; btn.className = className; btn.textContent = text;
        btn.addEventListener('click', function () { onClick(btn); });
        actions.appendChild(btn);
      }
      addBtn('Edit', 'btn small secondary', function () { openServiceModal(s); });
      addBtn(s.active ? 'Turn Off' : 'Turn On', 'btn small secondary', function (btn) {
        btn.disabled = true;
        api('/api/services/' + s.id, jsonOptions('PATCH', { active: !s.active }))
          .then(function () { loadServices(); loadStats(); })
          .catch(function (err) { alert('Could not update: ' + err.message); btn.disabled = false; });
      });
      addBtn('Delete', 'btn small danger', function (btn) {
        if (!confirm('Delete service “' + s.title + '”? It will disappear from the website. This cannot be undone.')) return;
        btn.disabled = true;
        api('/api/services/' + s.id, { method: 'DELETE' })
          .then(function () { loadServices(); loadStats(); })
          .catch(function (err) { alert('Could not delete: ' + err.message); btn.disabled = false; });
      });
      card.appendChild(actions);
      servicesList.appendChild(card);
    });
  }

  function openServiceModal(s) {
    $('serviceModalTitle').textContent = s ? ('Edit Service — ' + s.title) : 'Add Service';
    $('serviceModalError').classList.add('hidden');
    $('sAdminId').value = s ? s.id : '';
    $('sAdminTitle').value = s ? s.title : '';
    $('sAdminCategory').value = s ? s.category : 'Core';
    $('sAdminTag').value = s ? (s.tag || '') : '';
    $('sAdminOrder').value = s ? s.sortOrder : 0;
    $('sAdminImage').value = s ? (s.image || '') : '';
    $('sAdminDescription').value = s ? (s.description || '') : '';
    $('sAdminActive').checked = s ? Boolean(s.active) : true;
    openModal('serviceModal');
    $('sAdminTitle').focus();
  }
  $('addServiceBtn').addEventListener('click', function () { openServiceModal(null); });

  $('serviceFormAdmin').addEventListener('submit', function (e) {
    e.preventDefault();
    var id = $('sAdminId').value;
    var body = {
      title: $('sAdminTitle').value.trim(),
      category: $('sAdminCategory').value,
      tag: $('sAdminTag').value.trim(),
      sortOrder: Number($('sAdminOrder').value || 0),
      image: $('sAdminImage').value.trim(),
      description: $('sAdminDescription').value.trim(),
      active: $('sAdminActive').checked,
    };
    var saveBtn = $('serviceModalSave');
    saveBtn.disabled = true;
    var request = id
      ? api('/api/services/' + id, jsonOptions('PATCH', body))
      : api('/api/services', jsonOptions('POST', body));
    request
      .then(function () {
        closeModal('serviceModal');
        loadServices(); loadStats();
      })
      .catch(function (err) {
        var box = $('serviceModalError');
        box.textContent = err.message;
        box.classList.remove('hidden');
      })
      .finally(function () { saveBtn.disabled = false; });
  });

  /* ---------- Start ---------- */
  loadStats();
  loadQuotes();
  loadServices();
  setInterval(loadStats, 15000);
})();
