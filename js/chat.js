// IBSS Live Chat — visitor side (index.html).
// Talks to the backend in server/server.js:
//   POST /api/chat/start            start a conversation
//   POST /api/chat/:id/messages     visitor sends a message (needs token)
//   GET  /api/chat/:id/messages     visitor reads replies (needs token)
// The conversation id + token are kept in this browser's localStorage,
// so closing and reopening the page keeps the same conversation.
(function () {
  'use strict';

  var launcher = document.getElementById('chatLauncher');
  var panel = document.getElementById('chatPanel');
  if (!launcher || !panel) return;

  var closeBtn = document.getElementById('chatClose');
  var messagesEl = document.getElementById('chatMessages');
  var startForm = document.getElementById('chatStartForm');
  var nameInput = document.getElementById('chatName');
  var firstInput = document.getElementById('chatFirstMessage');
  var compose = document.getElementById('chatCompose');
  var input = document.getElementById('chatInput');
  var sendBtn = document.getElementById('chatSend');
  var errorEl = document.getElementById('chatError');
  var unreadEl = document.getElementById('chatUnread');

  var chatId = localStorage.getItem('ibss_chat_id') || '';
  var chatToken = localStorage.getItem('ibss_chat_token') || '';
  var lastMessageId = 0;
  var pollTimer = null;
  var sending = false;

  function showError(text) {
    errorEl.textContent = text || '';
    errorEl.classList.toggle('show', Boolean(text));
  }

  function formatTime(iso) {
    if (!iso) return '';
    // SQLite CURRENT_TIMESTAMP is UTC without a "Z" — add it so the
    // browser shows the visitor's local time.
    var d = new Date(String(iso).replace(' ', 'T') + (String(iso).endsWith('Z') ? '' : 'Z'));
    if (isNaN(d)) return '';
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  // Delivered / seen ticks under YOUR OWN messages:
  //   ✓ Delivered = saved on the server, IBSS has not opened it yet
  //   ✓✓ Seen     = IBSS opened this conversation
  function statusText(msg) {
    if (msg.seenAt) return '✓✓ Seen ' + formatTime(msg.seenAt);
    return '✓ Delivered';
  }

  function addMessage(msg) {
    if (msg.id && msg.id <= lastMessageId) return;
    if (msg.id) lastMessageId = msg.id;
    var bubble = document.createElement('div');
    bubble.className = 'chat-msg ' + (msg.sender === 'visitor' ? 'visitor' : 'staff');
    if (msg.id) bubble.setAttribute('data-message-id', String(msg.id));
    bubble.textContent = msg.message; // textContent = safe, no HTML injection
    var time = document.createElement('span');
    time.className = 'chat-time';
    time.textContent = (msg.sender === 'visitor' ? 'You' : 'IBSS') +
      (msg.created_at ? ' · ' + formatTime(msg.created_at) : '');
    bubble.appendChild(time);
    if (msg.sender === 'visitor' && msg.id) {
      var status = document.createElement('span');
      status.className = 'chat-status' + (msg.seenAt ? ' seen' : '');
      status.textContent = statusText(msg);
      bubble.appendChild(status);
    }
    messagesEl.appendChild(bubble);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  // Server sends the latest delivered/seen status of your messages on
  // every poll, so ✓ Delivered turns into ✓✓ Seen without refreshing.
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

  function addSystem(text) {
    var bubble = document.createElement('div');
    bubble.className = 'chat-msg system';
    bubble.textContent = text;
    messagesEl.appendChild(bubble);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function setUnread(count) {
    unreadEl.textContent = count > 0 ? String(count) : '';
    unreadEl.classList.toggle('show', count > 0);
  }

  function showCompose() {
    startForm.style.display = 'none';
    compose.classList.add('show');
  }

  function api(path, options) {
    return fetch(path, options).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j.error || ('Server error ' + r.status));
        return j;
      });
    });
  }

  function loadMessages() {
    if (!chatId || !chatToken) return Promise.resolve();
    // seen=1 only while the panel is open — background polling for the
    // unread badge must not mark IBSS replies as seen.
    var seenParam = panel.classList.contains('open') ? '&seen=1' : '';
    return api('/api/chat/' + encodeURIComponent(chatId) +
      '/messages?token=' + encodeURIComponent(chatToken) +
      '&after=' + lastMessageId + seenParam)
      .then(function (data) {
        (data.messages || []).forEach(addMessage);
        updateStatuses(data.statuses);
        if (panel.classList.contains('open')) setUnread(0);
        else setUnread(data.unreadForVisitor || 0);
        if (data.status === 'Closed') {
          addSystem('This chat was closed by IBSS. Send a new message to start again, or call 123456789.');
          stopPolling();
        }
      })
      .catch(function () { /* server offline — keep the panel usable, error shows on send */ });
  }

  function startPolling() {
    stopPolling();
    pollTimer = setInterval(loadMessages, 3000);
  }
  function stopPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
  }

  function openPanel() {
    panel.classList.add('open');
    launcher.setAttribute('aria-expanded', 'true');
    setUnread(0);
    if (chatId && chatToken) {
      showCompose();
      loadMessages();
      startPolling();
      setTimeout(function () { input.focus(); }, 50);
    } else {
      setTimeout(function () { nameInput.focus(); }, 50);
    }
  }

  function closePanel() {
    panel.classList.remove('open');
    launcher.setAttribute('aria-expanded', 'false');
    // Keep polling slowly in the background so the unread badge can appear.
    if (chatId && chatToken) startPolling();
  }

  launcher.addEventListener('click', function () {
    if (panel.classList.contains('open')) closePanel();
    else openPanel();
  });
  closeBtn.addEventListener('click', closePanel);

  // Welcome message (shown in the browser only, not saved).
  addMessage({
    sender: 'staff',
    message: 'Hi, this is IBSS in Cochrane. How can we help — a renovation, repair, snow removal or lawn care?',
  });

  if (chatId && chatToken) {
    showCompose();
    loadMessages();
    startPolling();
  }

  startForm.addEventListener('submit', function (e) {
    e.preventDefault();
    if (sending) return;
    var name = nameInput.value.trim();
    var message = firstInput.value.trim();
    if (!name) { showError('Please write your name first.'); nameInput.focus(); return; }
    if (!message) { showError('Please write a message first.'); firstInput.focus(); return; }
    sending = true;
    showError('');
    api('/api/chat/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name, message: message }),
    })
      .then(function (data) {
        chatId = String(data.id);
        chatToken = data.token;
        localStorage.setItem('ibss_chat_id', chatId);
        localStorage.setItem('ibss_chat_token', chatToken);
        (data.messages || []).forEach(addMessage);
        showCompose();
        startPolling();
        input.focus();
      })
      .catch(function (err) {
        showError('Chat did not send: ' + err.message +
          '. The chat server may not be running — please call IBSS on 123456789.');
      })
      .finally(function () { sending = false; });
  });

  function sendMessage() {
    if (sending) return;
    var message = input.value.trim();
    if (!message) return;
    sending = true;
    sendBtn.disabled = true;
    showError('');
    api('/api/chat/' + encodeURIComponent(chatId) + '/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: chatToken, message: message }),
    })
      .then(function (data) {
        input.value = '';
        if (data.message) addMessage(data.message);
        loadMessages();
      })
      .catch(function (err) {
        showError('Message did not send: ' + err.message + '. Please try again or call 123456789.');
      })
      .finally(function () {
        sending = false;
        sendBtn.disabled = false;
        input.focus();
      });
  }

  sendBtn.addEventListener('click', sendMessage);
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });
})();
