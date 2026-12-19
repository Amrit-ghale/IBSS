// IBSS Live Chat — staff side (admin.html).
// Talks to the backend in server/server.js:
//   GET   /api/chat/conversations                 list conversations
//   GET   /api/chat/conversations/:id/messages    read one conversation
//   POST  /api/chat/conversations/:id/reply       staff sends a reply
//   PATCH /api/chat/conversations/:id             close / reopen
// Staff endpoints need the admin login cookie (see login.html).
// Without it the server returns 401 and this page goes back to login.
(function () {
  'use strict';

  var listEl = document.getElementById('adminChatList');
  var boxEl = document.getElementById('adminChatBox');
  if (!listEl || !boxEl) return;

  var titleEl = document.getElementById('adminChatTitle');
  var messagesEl = document.getElementById('adminChatMessages');
  var input = document.getElementById('adminChatInput');
  var sendBtn = document.getElementById('adminChatSend');
  var toggleBtn = document.getElementById('adminChatToggle');
  var deleteBtn = document.getElementById('adminChatDelete');
  var errorEl = document.getElementById('adminChatError');
  var badgeEl = document.getElementById('chatNewCount');

  var conversations = [];
  var activeId = null;
  var activeStatus = 'Open';
  var lastMessageId = 0;
  var sending = false;

  function showError(text) {
    errorEl.textContent = text || '';
    errorEl.classList.toggle('hidden', !text);
  }

  function formatTime(iso) {
    if (!iso) return '';
    var d = new Date(String(iso).replace(' ', 'T') + (String(iso).endsWith('Z') ? '' : 'Z'));
    if (isNaN(d)) return '';
    return d.toLocaleString([], {
      month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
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

  // Delivered / seen ticks under IBSS replies:
  //   ✓ Delivered = saved on the server, visitor has not opened it yet
  //   ✓✓ Seen     = visitor opened the chat panel
  function statusText(msg) {
    if (msg.seenAt) return '✓✓ Seen ' + formatTime(msg.seenAt);
    return '✓ Delivered';
  }

  function addMessage(msg) {
    if (msg.id && msg.id <= lastMessageId) return;
    if (msg.id) lastMessageId = msg.id;
    var bubble = document.createElement('div');
    bubble.className = 'chat-msg ' + (msg.sender === 'staff' ? 'visitor' : 'staff');
    if (msg.id) bubble.setAttribute('data-message-id', String(msg.id));
    // On the staff screen, IBSS replies sit on the right, visitor on the left.
    bubble.textContent = msg.message;
    var time = document.createElement('span');
    time.className = 'chat-time';
    time.textContent = (msg.sender === 'staff' ? 'IBSS (you)' : 'Visitor') +
      (msg.created_at ? ' · ' + formatTime(msg.created_at) : '');
    bubble.appendChild(time);
    if (msg.sender === 'staff' && msg.id) {
      var status = document.createElement('span');
      status.className = 'chat-status' + (msg.seenAt ? ' seen' : '');
      status.textContent = statusText(msg);
      bubble.appendChild(status);
    }
    messagesEl.appendChild(bubble);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function updateStatuses(statuses) {
    (statuses || []).forEach(function (s) {
      var bubble = messagesEl.querySelector('[data-message-id="' + s.id + '"]');
      if (!bubble) return;
      var status = bubble.querySelector('.chat-status');
      if (!status) return;
      status.textContent = statusText(s);
      status.classList.toggle('seen', Boolean(s.seenAt));
    });
  }

  function renderList() {
    listEl.innerHTML = '';
    var unreadTotal = 0;
    if (!conversations.length) {
      var empty = document.createElement('p');
      empty.className = 'chat-empty';
      empty.textContent = 'No live chats yet. When a visitor uses the chat bubble on the website, it will appear here.';
      listEl.appendChild(empty);
    }
    conversations.forEach(function (c) {
      unreadTotal += c.unreadForStaff || 0;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chat-list-item' + (c.id === activeId ? ' active' : '');

      var name = document.createElement('strong');
      name.textContent = c.visitorName;
      btn.appendChild(name);
      if (c.unreadForStaff > 0) {
        var badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = String(c.unreadForStaff);
        btn.appendChild(badge);
      }

      var preview = document.createElement('span');
      preview.className = 'chat-list-preview';
      preview.textContent = c.lastMessage || '';
      btn.appendChild(preview);

      var meta = document.createElement('span');
      meta.className = 'chat-list-meta';
      meta.textContent = c.status + ' · ' + formatTime(c.lastMessageAt || c.createdAt);
      btn.appendChild(meta);

      btn.addEventListener('click', function () { openConversation(c.id); });
      listEl.appendChild(btn);
    });
    if (badgeEl) badgeEl.textContent = unreadTotal > 0 ? String(unreadTotal) : '';
  }

  function loadList() {
    return api('/api/chat/conversations')
      .then(function (rows) {
        conversations = Array.isArray(rows) ? rows : [];
        renderList();
        showError('');
      })
      .catch(function (err) {
        showError('Live chat could not load: ' + err.message +
          '. Is the server running? Start it with "node server/server.js".');
      });
  }

  function loadActiveMessages() {
    if (!activeId) return Promise.resolve();
    return api('/api/chat/conversations/' + activeId + '/messages?after=' + lastMessageId)
      .then(function (data) {
        activeStatus = data.status || activeStatus;
        toggleBtn.textContent = activeStatus === 'Closed' ? 'Reopen Chat' : 'Close Chat';
        (data.messages || []).forEach(addMessage);
        updateStatuses(data.statuses);
      })
      .catch(function () { /* list poll will surface server errors */ });
  }

  function openConversation(id) {
    activeId = id;
    lastMessageId = 0;
    messagesEl.innerHTML = '';
    var convo = conversations.find(function (c) { return c.id === id; });
    titleEl.textContent = convo ? ('Chat with ' + convo.visitorName) : 'Live Chat';
    activeStatus = convo ? convo.status : 'Open';
    toggleBtn.textContent = activeStatus === 'Closed' ? 'Reopen Chat' : 'Close Chat';
    renderList();
    loadActiveMessages().then(loadList);
    input.focus();
  }

  function sendReply() {
    if (sending) return;
    if (!activeId) { showError('Pick a conversation on the left first.'); return; }
    var message = input.value.trim();
    if (!message) return;
    sending = true;
    sendBtn.disabled = true;
    api('/api/chat/conversations/' + activeId + '/reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: message }),
    })
      .then(function (data) {
        input.value = '';
        if (data.message) addMessage(data.message);
        activeStatus = 'Open';
        toggleBtn.textContent = 'Close Chat';
        showError('');
        loadList();
      })
      .catch(function (err) { showError('Reply did not send: ' + err.message); })
      .finally(function () {
        sending = false;
        sendBtn.disabled = false;
        input.focus();
      });
  }

  sendBtn.addEventListener('click', sendReply);
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendReply();
    }
  });

  toggleBtn.addEventListener('click', function () {
    if (!activeId) { showError('Pick a conversation on the left first.'); return; }
    var next = activeStatus === 'Closed' ? 'Open' : 'Closed';
    api('/api/chat/conversations/' + activeId, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: next }),
    })
      .then(function (data) {
        activeStatus = data.status;
        toggleBtn.textContent = activeStatus === 'Closed' ? 'Reopen Chat' : 'Close Chat';
        loadList();
      })
      .catch(function (err) { showError('Could not update chat: ' + err.message); });
  });

  if (deleteBtn) {
    deleteBtn.addEventListener('click', function () {
      if (!activeId) { showError('Pick a conversation on the left first.'); return; }
      if (!confirm('Delete this whole chat conversation? This cannot be undone.')) return;
      deleteBtn.disabled = true;
      api('/api/chat/conversations/' + activeId, { method: 'DELETE' })
        .then(function () {
          activeId = null;
          lastMessageId = 0;
          titleEl.textContent = 'Pick a conversation';
          messagesEl.innerHTML = '<p class="chat-empty">Conversation deleted.</p>';
          loadList();
        })
        .catch(function (err) { showError('Could not delete chat: ' + err.message); })
        .finally(function () { deleteBtn.disabled = false; });
    });
  }

  loadList();
  // Live feel without websockets: check for new chats/messages every 4 seconds.
  setInterval(function () {
    loadList();
    loadActiveMessages();
  }, 4000);
})();
