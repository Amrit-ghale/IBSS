// IBSS Requests Inbox — reads from /api/quotes, updates via PATCH /api/quotes/:id
// and sends replies via POST /api/quotes/:id/send-reply.
//
// IMPORTANT, stated in the UI too: saving a reply note alone does NOT reach
// the client. "Send by Text" / "Send by Email" record the reply as sent AND
// either send it automatically (only if Twilio/SMTP is configured — see
// README.md) or open your phone's SMS/email app with the message pre-filled
// so you actually deliver it.
(function () {
  var STATUSES = ['New', 'Contacted', 'Quoted', 'Done'];
  var filter = 'All';
  var listEl = document.getElementById('inboxList');
  var errorEl = document.getElementById('inboxError');
  var badge = document.getElementById('newCount');

  document.querySelectorAll('.filter-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      document.querySelectorAll('.filter-btn').forEach(function (b) { b.classList.remove('active'); });
      btn.classList.add('active');
      filter = btn.getAttribute('data-filter');
      load();
    });
  });
  document.getElementById('refreshBtn').addEventListener('click', load);

  function load() {
    errorEl.classList.add('hidden');
    listEl.innerHTML = '<p class="empty">Loading requests…</p>';
    var url = filter === 'All' ? '/api/quotes' : '/api/quotes?status=' + encodeURIComponent(filter);
    fetch(url)
      .then(function (r) { if (!r.ok) throw new Error('Server error ' + r.status); return r.json(); })
      .then(function (rows) {
        render(rows);
        return fetch('/api/quotes?status=New').then(function (r) { return r.json(); });
      })
      .then(function (newRows) {
        if (badge) badge.textContent = newRows.length > 0 ? String(newRows.length) : '';
      })
      .catch(function (err) {
        listEl.innerHTML = '';
        errorEl.textContent = 'Could not load requests: ' + err.message +
          '. Is the server running? Start it with "node server/server.js" from the project folder, then refresh this page.';
        errorEl.classList.remove('hidden');
      });
  }

  function sentLabel(q) {
    if (!q.replySentAt) return '';
    var when = new Date(q.replySentAt).toLocaleString();
    var how = {
      'twilio-sms': 'sent automatically by text (Twilio)',
      'smtp-email': 'sent automatically by email (SMTP)',
      'sms-app': 'sent via your SMS app',
      'email-app': 'sent via your email app',
      'copy': 'copied to clipboard',
    }[q.replySentVia] || ('sent via ' + q.replySentVia);
    return 'Reply ' + how + ' on ' + when + '.';
  }

  function render(rows) {
    if (!rows.length) {
      listEl.innerHTML = '<p class="empty">No requests here yet' + (filter === 'All' ? '.' : ' with status "' + escapeHtml(filter) + '".') +
        ' New requests from the quote form will appear at the top.</p>';
      return;
    }
    listEl.innerHTML = '';
    rows.forEach(function (q) {
      var card = document.createElement('article');
      card.className = 'request' + (q.status === 'New' ? ' new' : '');
      var when = q.created_at ? new Date(q.created_at).toLocaleString() : '';
      var phoneDigits = String(q.phone).replace(/[^0-9+]/g, '');
      card.innerHTML =
        '<div class="request-head"><h3>#' + q.id + ' — ' + escapeHtml(q.name) + '</h3>' +
        '<span class="status ' + escapeHtml(q.status) + '">' + escapeHtml(q.status) + '</span></div>' +
        '<p class="meta">' + escapeHtml(q.service) + ' · ' + escapeHtml(q.town || '—') + ' · ' + escapeHtml(when) + '</p>' +
        '<p><strong>Phone:</strong> <a href="tel:' + escapeHtml(phoneDigits) + '">' + escapeHtml(q.phone) + '</a>' +
        (q.email ? ' · <strong>Email:</strong> <a href="mailto:' + escapeHtml(q.email) + '">' + escapeHtml(q.email) + '</a>' : ' · <em>No email on file</em>') + '</p>' +
        '<p>' + escapeHtml(q.details) + '</p>' +
        (q.photoFilename ? '<p class="meta">Photo: <a href="/uploads/' + encodeURIComponent(q.photoFilename) + '" target="_blank" rel="noopener">' + escapeHtml(q.photoFilename) + '</a></p>' : '') +
        (q.replyNote ? '<p><strong>Reply note:</strong> ' + escapeHtml(q.replyNote) + '</p>' : '') +
        (q.replySentAt ? '<p class="sent-info"><strong>✓ ' + escapeHtml(sentLabel(q)) + '</strong></p>' : '');
      var noteLabel = document.createElement('label');
      noteLabel.textContent = 'Reply message to the client';
      var note = document.createElement('textarea');
      note.value = q.replyNote || '';
      note.placeholder = 'e.g. Hi, thanks for your request — we can come Tuesday morning to look at the job. Does that work?';
      note.rows = 2;
      card.appendChild(noteLabel);
      card.appendChild(note);

      var actions = document.createElement('div');
      actions.className = 'request-actions';

      // Send by Text — records the reply as sent, then either Twilio sent it
      // automatically, or opens the phone's SMS app with the text pre-filled.
      var smsBtn = document.createElement('button');
      smsBtn.type = 'button';
      smsBtn.className = 'btn small';
      smsBtn.textContent = 'Send by Text (SMS)';
      smsBtn.addEventListener('click', function () {
        if (!note.value.trim()) { alert('Write the reply message first.'); note.focus(); return; }
        sendReply(q, note.value, 'sms', smsBtn, function (saved) {
          if (!saved.autoSent) {
            var body = encodeURIComponent('Hi ' + q.name + ' — IBSS here, re: your quote request #' + q.id + ' (' + q.service + '): ' + note.value.trim());
            window.location.href = 'sms:' + phoneDigits + '?&body=' + body;
          }
        });
      });
      actions.appendChild(smsBtn);

      // Send by Email — same pattern, via mailto: unless SMTP is configured.
      var emailBtn = document.createElement('button');
      emailBtn.type = 'button';
      emailBtn.className = 'btn small secondary';
      emailBtn.textContent = 'Send by Email';
      if (!q.email) { emailBtn.disabled = true; emailBtn.title = 'No email address on this request — reply by text instead.'; }
      emailBtn.addEventListener('click', function () {
        if (!note.value.trim()) { alert('Write the reply message first.'); note.focus(); return; }
        sendReply(q, note.value, 'email', emailBtn, function (saved) {
          if (!saved.autoSent) {
            var subject = encodeURIComponent('Re: Your IBSS quote request #' + q.id);
            var body = encodeURIComponent('Hi ' + q.name + ',\n\n' + note.value.trim() + '\n\n— IBSS, Cochrane, ON · 187B 2nd Ave · Mon–Fri 7 AM–4 PM');
            window.location.href = 'mailto:' + q.email + '?subject=' + subject + '&body=' + body;
          }
        });
      });
      actions.appendChild(emailBtn);

      // Copy message — records the reply as sent via copy, then copies it.
      var copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn small secondary';
      copyBtn.textContent = 'Copy message';
      copyBtn.addEventListener('click', function () {
        if (!note.value.trim()) { alert('Write the reply message first.'); note.focus(); return; }
        var text = 'Hi ' + q.name + ' — IBSS here, re: your quote request #' + q.id + ' (' + q.service + '): ' + note.value.trim();
        var done = function () { sendReply(q, note.value, 'copy', copyBtn, null); };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done).catch(function () { fallbackCopy(text); done(); });
        } else { fallbackCopy(text); done(); }
      });
      actions.appendChild(copyBtn);

      // Save only — does NOT send anything to the client.
      var saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'btn small secondary';
      saveBtn.textContent = 'Save note only (does not send)';
      saveBtn.title = 'Saves the note in the inbox only. The client does NOT get this message.';
      saveBtn.addEventListener('click', function () { save(q.id, q.status, note.value, saveBtn); });
      actions.appendChild(saveBtn);

      card.appendChild(actions);

      var hint = document.createElement('p');
      hint.className = 'reply-hint';
      hint.textContent = '“Send by Text / Email” records the reply as sent. If Twilio / SMTP is not set up (see README), it opens your SMS / email app with the message pre-filled — press Send there to actually deliver it.';
      card.appendChild(hint);

      var statusRow = document.createElement('div');
      statusRow.className = 'request-actions';
      STATUSES.forEach(function (s) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'status-btn' + (q.status === s ? ' active' : '');
        b.textContent = 'Mark: ' + s;
        b.addEventListener('click', function () { save(q.id, s, note.value, b); });
        statusRow.appendChild(b);
      });
      card.appendChild(statusRow);
      listEl.appendChild(card);
    });
  }

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch {}
    document.body.removeChild(ta);
  }

  function sendReply(q, replyNote, via, btn, after) {
    btn.disabled = true;
    var old = btn.textContent; btn.textContent = 'Sending…';
    fetch('/api/quotes/' + q.id + '/send-reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ replyNote: replyNote, via: via })
    })
      .then(function (r) { if (!r.ok) return r.json().then(function (j) { throw new Error(j.error || ('Server error ' + r.status)); }); return r.json(); })
      .then(function (saved) {
        if (after) after(saved);
        load();
      })
      .catch(function (err) {
        errorEl.textContent = 'Could not send reply: ' + err.message;
        errorEl.classList.remove('hidden');
        btn.disabled = false; btn.textContent = old;
      });
  }

  function save(id, status, replyNote, btn) {
    btn.disabled = true;
    var old = btn.textContent; btn.textContent = 'Saving…';
    fetch('/api/quotes/' + id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: status, replyNote: replyNote })
    })
      .then(function (r) { if (!r.ok) return r.json().then(function (j) { throw new Error(j.error || ('Server error ' + r.status)); }); return r.json(); })
      .then(load)
      .catch(function (err) {
        errorEl.textContent = 'Could not save: ' + err.message;
        errorEl.classList.remove('hidden');
        btn.disabled = false; btn.textContent = old;
      });
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  load();
})();
