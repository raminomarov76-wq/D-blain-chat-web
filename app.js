const SUPABASE_URL = 'https://' + 'pcgbfqlvsyrwzhvivzrp' + '.supabase.co';
const SUPABASE_KEY = 'sb_publishable_VwEjr9RpBK1pgGbIfEaC5A_rZUFkfHc';
const OWNER_EMAIL = 'raminomarov76@gmail.com';
let db = null;

let currentUser = null, currentProfile = null, activeChat = null, currentEditingBot = null;
let viewingUser = null, storiesList = [], currentStoryIdx = 0;
let botStarState = { step: null, tempName: '' }, botStarHistory = [];
let mediaRecorder = null, audioChunks = [], isRecording = false, isRegisterMode = false;
let newRoomType = 'group', newRoomPrivate = false;

function initDb() {
  if (!db && window.supabase) db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  return db;
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

function openModal(id) {
  const el = document.getElementById(id);
  if (el) el.style.display = 'flex';
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.style.display = 'none';
}

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

function nowTime() {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

async function initApp() {
  if (!initDb()) return alert('Ошибка загрузки базы данных. Обновите страницу.');
  const { data: { session } } = await db.auth.getSession();
  if (session) {
    currentUser = session.user;
    await loadUserProfile();
    const isOwner = (currentUser.email || '').trim().toLowerCase() === OWNER_EMAIL;
    if (currentProfile && currentProfile.is_banned && !isOwner) {
      document.getElementById('auth-screen').style.display = 'none';
      document.getElementById('banned-screen').style.display = 'flex';
      return;
    }
    document.getElementById('auth-screen').style.display = 'none';
    document.getElementById('app').style.display = 'flex';
    if (isOwner) document.getElementById('owner-panel-btn').style.display = 'flex';
    setupRealtime();
    loadStories();
    loadChatList();
    if (typeof updateMuteUI === 'function') updateMuteUI();
  }
}

function toggleAuthMode() {
  isRegisterMode = !isRegisterMode;
  document.getElementById('privacy-wrap').style.display = isRegisterMode ? 'flex' : 'none';
  document.getElementById('auth-submit-btn').innerText = isRegisterMode ? 'Зарегистрироваться' : 'Войти';
  document.getElementById('auth-toggle-link').innerText = isRegisterMode ? 'Уже есть аккаунт? Войти' : 'Нет аккаунта? Зарегистрироваться';
}

async function handleAuthSubmit() {
  if (!initDb()) return alert('База загружается, нажмите снова через 2 секунды.');
  const email = document.getElementById('auth-email').value.trim();
  const password = document.getElementById('auth-pass').value.trim();
  if (!email || password.length < 6) return alert('Введите Email и пароль (минимум 6 символов)!');
  const btn = document.getElementById('auth-submit-btn');
  btn.disabled = true;

  if (isRegisterMode) {
    if (!document.getElementById('privacy-check').checked) {
      btn.disabled = false;
      return alert('Примите Условия конфиденциальности!');
    }
    btn.innerText = 'Регистрация...';
    const { data, error } = await db.auth.signUp({ email, password });
    btn.disabled = false; btn.innerText = 'Зарегистрироваться';
    if (error) return alert('Ошибка: ' + error.message);
    if (data.session) initApp();
    else { alert('Проверьте почту или войдите, если подтверждение отключено.'); toggleAuthMode(); }
  } else {
    btn.innerText = 'Вход...';
    const { error } = await db.auth.signInWithPassword({ email, password });
    btn.disabled = false; btn.innerText = 'Войти';
    if (error) return alert('Ошибка входа: ' + error.message);
    initApp();
  }
}

async function logout() { await db.auth.signOut(); location.reload(); }

async function loadUserProfile() {
  const { data } = await db.from('profiles').select('*').eq('id', currentUser.id).maybeSingle();
  if (data) {
    currentProfile = data;
  } else {
    const fallback = {
      id: currentUser.id,
      email: currentUser.email,
      username: (currentUser.email || 'user').split('@')[0],
      is_banned: false,
      is_moderator: false,
      star_coins: 0,
      msg_count: 0,
      birthday: ''
    };
    await db.from('profiles').upsert(fallback).catch(() => {});
    currentProfile = fallback;
  }
}

async function requestPushPermission() {
  if (!('Notification' in window)) return alert('Уведомления не поддерживаются.');
  const p = await Notification.requestPermission();
  if (p === 'granted') showSystemNotification('D-BLAIN CHAT WEB', 'Уведомления включены!');
}

function showSystemNotification(title, body) {
  if ('Notification' in window && Notification.permission === 'granted') {
    if (navigator.serviceWorker && navigator.serviceWorker.controller) {
      navigator.serviceWorker.ready.then(r => r.showNotification(title, { body, tag: 'dblain' }));
    } else new Notification(title, { body });
  }
}

async function loadStories() {
  const bar = document.getElementById('stories-bar');
  bar.innerHTML = '<div class="story-item" onclick="openModal(\'modal-add-story\')"><div class="story-ring add">➕</div><div class="story-name">Моя</div></div>';
  const { data } = await db.from('stories').select('*, profiles(username, avatar_url)').gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false });
  storiesList = data || [];
  storiesList.forEach((st, idx) => {
    const u = st.profiles || { username: 'Юзер', avatar_url: null };
    const av = u.avatar_url ? '<img src="' + u.avatar_url + '">' : u.username.charAt(0).toUpperCase();
    bar.innerHTML += '<div class="story-item" onclick="viewStory(' + idx + ')"><div class="story-ring">' + av + '</div><div class="story-name">' + escapeHtml(u.username) + '</div></div>';
  });
}

async function publishStory() {
  const file = document.getElementById('story-file').files[0];
  const caption = document.getElementById('story-caption').value.trim();
  if (!file) return alert('Выберите фото или видео для истории!');
  const btn = document.getElementById('publish-story-btn');
  btn.disabled = true; btn.innerText = 'Загрузка...';

  const type = file.type.startsWith('video') ? 'video' : 'image';
  const ext = file.name.split('.').pop() || 'jpg';
  const path = 'stories/' + currentUser.id + '_' + Date.now() + '.' + ext;
  const { error } = await db.storage.from('chat-media').upload(path, file, { upsert: true });
  if (error) { btn.disabled = false; btn.innerText = 'Опубликовать историю'; return alert('Ошибка: ' + error.message); }

  const { data: { publicUrl } } = db.storage.from('chat-media').getPublicUrl(path);
  await db.from('stories').insert({ user_id: currentUser.id, media_url: publicUrl, media_type: type, caption });
  btn.disabled = false; btn.innerText = 'Опубликовать историю';
  document.getElementById('story-file').value = '';
  document.getElementById('story-caption').value = '';
  closeModal('modal-add-story');
  loadStories();
}

function viewStory(idx) {
  const st = storiesList[idx];
  if (!st) return;
  currentStoryIdx = idx;
  document.getElementById('sv-author').innerText = st.profiles?.username || 'История';
  document.getElementById('sv-caption').innerText = st.caption || '';
  document.getElementById('sv-media-box').innerHTML = st.media_type === 'video'
    ? '<video class="story-viewer-media" src="' + st.media_url + '" controls autoplay></video>'
    : '<img class="story-viewer-media" src="' + st.media_url + '">';
  const canDel = st.user_id === currentUser.id || (currentUser.email || '').toLowerCase() === OWNER_EMAIL;
  document.getElementById('sv-del-btn').style.display = canDel ? 'block' : 'none';
  openModal('modal-view-story');
}

function nextStory() { if (currentStoryIdx + 1 < storiesList.length) viewStory(currentStoryIdx + 1); else closeModal('modal-view-story'); }
function prevStory() { if (currentStoryIdx > 0) viewStory(currentStoryIdx - 1); }

async function deleteCurrentStory() {
  const st = storiesList[currentStoryIdx];
  if (!st) return;
  await db.from('stories').delete().eq('id', st.id);
  closeModal('modal-view-story');
  loadStories();
}

async function loadChatList() {
  const list = document.getElementById('chat-list');
  list.innerHTML = renderChatRow('bot_star', 'Bot Star', 'Создать Python-бота', '⭐', 'BOT', true);

  const isStaff = (currentUser.email || '').toLowerCase() === OWNER_EMAIL || currentProfile?.is_moderator;

  if (isStaff) {
    const { data: sup } = await db.from('chats').select('*, profiles!chats_user1_id_fkey(username, email)').eq('is_support', true);
    if (sup) sup.forEach(c => {
      const u = c.profiles || { username: 'Юзер', email: '' };
      list.innerHTML += renderChatRow('db_' + c.id, 'Тикет: ' + u.username, u.email, '🛟', 'SUPPORT', false);
    });
  } else {
    list.innerHTML += renderChatRow('support_user', 'Служба поддержки', 'Чат с модератором', '🛟', 'HELP', true);
  }

  const { data: chats } = await db.from('chats').select('*, u1:profiles!chats_user1_id_fkey(id,username,avatar_url), u2:profiles!chats_user2_id_fkey(id,username,avatar_url), bots(*)').eq('is_support', false).eq('chat_type', 'direct').or('user1_id.eq.' + currentUser.id + ',user2_id.eq.' + currentUser.id);
  if (chats) chats.forEach(c => {
    if (c.bot_id && c.bots) {
      list.innerHTML += renderChatRow('db_' + c.id, c.bots.name, '@' + c.bots.username, c.bots.avatar_url || '🤖', 'BOT', c.bots.is_verified);
    } else if (c.u1 && c.u2) {
      const o = c.u1.id === currentUser.id ? c.u2 : c.u1;
      if (o) list.innerHTML += renderChatRow('db_' + c.id, o.username, 'Личный чат', o.avatar_url || o.username.charAt(0).toUpperCase(), '', false);
    }
  });

  const { data: members } = await db.from('chat_members').select('chats(*)').eq('user_id', currentUser.id);
  if (members) members.forEach(m => {
    const c = m.chats;
    if (c) {
      const isCh = c.chat_type === 'channel';
      const lock = c.is_private ? '🔒 ' : '';
      list.innerHTML += renderChatRow('db_' + c.id, lock + c.title, '@' + c.username, c.avatar_url || (isCh ? '📢' : '👥'), isCh ? 'КАНАЛ' : 'ГРУППА', c.is_verified);
    }
  });
}

function renderChatRow(key, title, sub, avatar, badge, verified) {
  const av = (avatar || '').startsWith('http') ? '<img src="' + avatar + '">' : avatar;
  const v = verified ? '<span class="v-check">✔</span>' : '';
  const bg = badge ? '<span class="badge">' + badge + '</span>' : '';
  return '<div class="chat-item" onclick="selectChat(\'' + key + '\')"><div class="avatar">' + av + '</div><div class="chat-info"><div class="chat-name">' + escapeHtml(title) + v + ' ' + bg + '</div><div class="chat-sub">' + escapeHtml(sub) + '</div></div></div>';
}

async function handleSearch(q) {
  const raw = q.trim();
  if (!raw) return loadChatList();
  const list = document.getElementById('chat-list');
  list.innerHTML = '';
  const cleanQ = raw.toLowerCase().replace('@', '');

  const { data: privRoom } = await db.from('chats').select('*').eq('invite_code', raw).maybeSingle();
  if (privRoom) {
    list.innerHTML += '<div class="chat-item" onclick="joinRoom(\'' + privRoom.id + '\')"><div class="avatar">🔒</div><div class="chat-info"><div class="chat-name">' + escapeHtml(privRoom.title) + ' <span class="badge">ЧАСТНЫЙ</span></div><div class="chat-sub">Вход по коду приглашения</div></div></div>';
  }

  const { data: users } = await db.from('profiles').select('*').ilike('username', '%' + cleanQ + '%').neq('id', currentUser.id).limit(8);
  if (users) users.forEach(u => {
    const av = u.avatar_url ? '<img src="' + u.avatar_url + '">' : u.username.charAt(0).toUpperCase();
    list.innerHTML += '<div class="chat-item" onclick="startDirectChat(\'' + u.id + '\')"><div class="avatar">' + av + '</div><div class="chat-info"><div class="chat-name">' + escapeHtml(u.username) + '</div><div class="chat-sub">Личный чат</div></div></div>';
  });

  const { data: rooms } = await db.from('chats').select('*').in('chat_type', ['group', 'channel']).eq('is_private', false).or('title.ilike.%' + cleanQ + '%,username.ilike.%' + cleanQ + '%').limit(8);
  if (rooms) rooms.forEach(r => {
    const isCh = r.chat_type === 'channel';
    const v = r.is_verified ? '<span class="v-check">✔</span>' : '';
    const av = r.avatar_url ? '<img src="' + r.avatar_url + '">' : (isCh ? '📢' : '👥');
    list.innerHTML += '<div class="chat-item" onclick="joinRoom(\'' + r.id + '\')"><div class="avatar">' + av + '</div><div class="chat-info"><div class="chat-name">' + escapeHtml(r.title) + v + ' <span class="badge">' + (isCh ? 'КАНАЛ' : 'ГРУППА') + '</span></div><div class="chat-sub">@' + escapeHtml(r.username) + '</div></div></div>';
  });

  const { data: bots } = await db.from('bots').select('*').or('username.ilike.%' + cleanQ + '%,name.ilike.%' + cleanQ + '%').limit(8);
  if (bots) bots.forEach(b => {
    const v = b.is_verified ? '<span class="v-check">✔</span>' : '';
    const av = b.avatar_url ? '<img src="' + b.avatar_url + '">' : '🤖';
    list.innerHTML += '<div class="chat-item" onclick="startBotChat(\'' + b.id + '\')"><div class="avatar">' + av + '</div><div class="chat-info"><div class="chat-name">' + escapeHtml(b.name) + v + ' <span class="badge">BOT</span></div><div class="chat-sub">@' + escapeHtml(b.username) + '</div></div></div>';
  });
}

function updateHeader() {
  if (!activeChat) return;
  const avEl = document.getElementById('header-avatar');
  const av = activeChat.avatar || 'D';
  avEl.innerHTML = av.startsWith('http') ? '<img src="' + av + '">' : av;
  const v = activeChat.verified ? '<span class="v-check">✔</span>' : '';
  document.getElementById('header-title').innerHTML = escapeHtml(activeChat.title) + v;
  document.getElementById('header-sub').innerText = activeChat.sub || '';
}

async function selectChat(key) {
  document.getElementById('chat-header').style.display = 'flex';
  document.getElementById('input-bar').style.display = 'flex';
  document.getElementById('header-bot-btn').style.display = 'none';
  document.getElementById('header-verify-btn').style.display = 'none';
  document.getElementById('header-invite-btn').style.display = 'none';
  const mBtn = document.getElementById('header-members-btn');
  const rBtn = document.getElementById('header-react-toggle-btn');
  if (mBtn) mBtn.style.display = 'none';
  if (rBtn) rBtn.style.display = 'none';
  document.getElementById('chat-area').classList.add('open');

  if (key === 'bot_star') {
    activeChat = { type: 'bot_star', title: 'Bot Star', sub: 'Конструктор ботов', avatar: '⭐', verified: true };
    updateHeader();
    if (botStarHistory.length === 0) botStarHistory.push({ out: false, text: 'Привет! Я Bot Star.\nКоманды:\n/newbot — создать бота\n/mybots — ваши боты', time: nowTime() });
    return renderBotStarMessages();
  }
  if (key === 'support_user') return openSupportChat();

  if (key.startsWith('db_')) {
    const id = key.replace('db_', '');
    const { data: c } = await db.from('chats').select('*, u1:profiles!chats_user1_id_fkey(*), u2:profiles!chats_user2_id_fkey(*), bots(*)').eq('id', id).single();
    if (!c) return;

    if (c.chat_type === 'group' || c.chat_type === 'channel') {
      const isCh = c.chat_type === 'channel';
      const { count } = await db.from('chat_members').select('*', { count: 'exact', head: true }).eq('chat_id', c.id);
      const { data: mem } = await db.from('chat_members').select('role').eq('chat_id', c.id).eq('user_id', currentUser.id).maybeSingle();
      const isRoomAdmin = c.user1_id === currentUser.id || (mem && mem.role === 'admin') || (currentUser.email || '').toLowerCase() === OWNER_EMAIL;

      activeChat = {
        type: c.chat_type,
        id: c.id,
        ownerId: c.user1_id,
        title: c.title,
        sub: '@' + c.username + ' • ' + (count || 1) + ' участн.',
        avatar: c.avatar_url || (isCh ? '📢' : '👥'),
        verified: c.is_verified,
        inviteCode: c.invite_code,
        reactionsEnabled: c.reactions_enabled !== false,
        isRoomAdmin
      };
      if (isCh && !isRoomAdmin) document.getElementById('input-bar').style.display = 'none';
      if (c.is_private && c.invite_code) document.getElementById('header-invite-btn').style.display = 'inline-flex';
      if (mBtn) mBtn.style.display = 'inline-flex';
      if (rBtn && isRoomAdmin) {
        rBtn.style.display = 'inline-flex';
        rBtn.innerText = activeChat.reactionsEnabled ? '👍 Вкл' : '👍 Выкл';
      }
      if ((currentUser.email || '').toLowerCase() === OWNER_EMAIL) showVerifyBtn(c.is_verified);
    } else if (c.is_support) {
      activeChat = { type: 'support', id: c.id, title: 'Тикет: ' + (c.u1?.username || 'Юзер'), sub: c.u1?.email || '', avatar: '🛟', verified: false, otherUser: c.u1 };
    } else if (c.bot_id && c.bots) {
      activeChat = { type: 'bot', id: c.id, title: c.bots.name, sub: '@' + c.bots.username, avatar: c.bots.avatar_url || '🤖', botData: c.bots, verified: c.bots.is_verified };
      if (c.bots.owner_id === currentUser.id) { document.getElementById('header-bot-btn').style.display = 'inline-flex'; currentEditingBot = c.bots; }
      if ((currentUser.email || '').toLowerCase() === OWNER_EMAIL) showVerifyBtn(c.bots.is_verified);
    } else {
      const o = c.u1.id === currentUser.id ? c.u2 : c.u1;
      activeChat = { type: 'direct', id: c.id, title: o.username, sub: 'Нажмите, чтобы открыть профиль', avatar: o.avatar_url || o.username.charAt(0).toUpperCase(), verified: false, otherUser: o };
    }
    updateHeader();
    loadDbMessages(c.id);
    if (typeof updateMuteUI === 'function') updateMuteUI();
  }
}

async function openSupportChat() {
  let { data: c } = await db.from('chats').select('*').eq('is_support', true).eq('user1_id', currentUser.id).maybeSingle();
  if (!c) {
    const res = await db.from('chats').insert({ user1_id: currentUser.id, is_support: true, chat_type: 'direct' }).select().single();
    c = res.data;
  }
  if (c) selectChat('db_' + c.id);
}

async function startDirectChat(otherId) {
  const { data: existing } = await db.from('chats').select('*').eq('chat_type', 'direct').eq('is_support', false).is('bot_id', null)
    .or('and(user1_id.eq.' + currentUser.id + ',user2_id.eq.' + otherId + '),and(user1_id.eq.' + otherId + ',user2_id.eq.' + currentUser.id + ')').maybeSingle();
  if (existing) return selectChat('db_' + existing.id);
  const { data: created } = await db.from('chats').insert({ user1_id: currentUser.id, user2_id: otherId, chat_type: 'direct', is_support: false }).select().single();
  if (created) { loadChatList(); selectChat('db_' + created.id); }
}

async function startBotChat(botId) {
  const { data: existing } = await db.from('chats').select('*').eq('user1_id', currentUser.id).eq('bot_id', botId).maybeSingle();
  if (existing) return selectChat('db_' + existing.id);
  const { data: created } = await db.from('chats').insert({ user1_id: currentUser.id, bot_id: botId, chat_type: 'direct', is_support: false }).select().single();
  if (created) { loadChatList(); selectChat('db_' + created.id); }
}

async function joinRoom(chatId) {
  await db.from('chat_members').upsert({ chat_id: chatId, user_id: currentUser.id, role: 'member' }).catch(() => {});
  loadChatList();
  selectChat('db_' + chatId);
}

function setRoomType(t) {
  newRoomType = t;
  document.getElementById('type-group-btn').className = t === 'group' ? 'btn' : 'btn-outline';
  document.getElementById('type-channel-btn').className = t === 'channel' ? 'btn' : 'btn-outline';
}

function setRoomPrivacy(p) {
  newRoomPrivate = p;
  document.getElementById('priv-pub-btn').className = !p ? 'btn' : 'btn-outline';
  document.getElementById('priv-priv-btn').className = p ? 'btn' : 'btn-outline';
}

async function createRoom() {
  const title = document.getElementById('room-title').value.trim();
  const username = document.getElementById('room-username').value.trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
  if (!title || !username) return alert('Введите название и юзернейм!');
  const btn = document.getElementById('create-room-btn');
  btn.disabled = true; btn.innerText = 'Создание...';

  let avatar_url = null;
  const file = document.getElementById('room-avatar-file').files[0];
  if (file) {
    const path = 'rooms/' + currentUser.id + '_' + Date.now() + '.jpg';
    const { error } = await db.storage.from('chat-media').upload(path, file, { upsert: true });
    if (!error) avatar_url = db.storage.from('chat-media').getPublicUrl(path).data.publicUrl;
  }

  const invite_code = newRoomPrivate ? 'DB-' + Math.random().toString(36).substring(2, 8).toUpperCase() : null;
  const { data: room, error } = await db.from('chats').insert({
    user1_id: currentUser.id,
    chat_type: newRoomType,
    title,
    username,
    avatar_url,
    is_private: newRoomPrivate,
    invite_code,
    reactions_enabled: true
  }).select().single();

  btn.disabled = false; btn.innerText = 'Создать';
  if (error) return alert('Ошибка: ' + error.message);

  await db.from('chat_members').insert({ chat_id: room.id, user_id: currentUser.id, role: 'admin' });
  closeModal('modal-new-room');
  loadChatList();
  selectChat('db_' + room.id);
}

async function loadDbMessages(chatId) {
  const box = document.getElementById('messages-box');
  const { data: msgs } = await db.from('messages').select('*, profiles(username)').eq('chat_id', chatId).order('created_at', { ascending: true });
  box.innerHTML = '';
  (msgs || []).forEach(m => {
    const out = m.sender_id === currentUser.id && !m.is_bot;
    const sender = m.is_bot ? (activeChat?.title || 'Бот') : (m.profiles?.username || 'Юзер');
    const time = new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    let contentHtml = '';
    if (m.media_type === 'image') contentHtml = '<img class="msg-media" src="' + m.media_url + '">';
    else if (m.media_type === 'video') contentHtml = '<video class="msg-media" src="' + m.media_url + '" controls></video>';
    else if (m.media_type === 'audio') contentHtml = '<audio controls src="' + m.media_url + '" style="max-width:220px;"></audio>';
    else contentHtml = '<div>' + escapeHtml(m.content) + '</div>';

    const reactionsHtml = typeof renderReactionsHtml === 'function' ? renderReactionsHtml(m) : '';
    const senderHtml = !out && (activeChat?.type === 'group' || activeChat?.type === 'channel')
      ? '<div style="font-size:11px;font-weight:700;color:var(--accent);margin-bottom:2px;">' + escapeHtml(sender) + '</div>' : '';

    box.innerHTML += '<div class="msg ' + (out ? 'out' : 'in') + '" onclick="openReactionPicker(\'' + m.id + '\')">' +
      senderHtml + contentHtml + reactionsHtml +
      '<div class="msg-time">' + time + '</div></div>';
  });
  box.scrollTop = box.scrollHeight;
}

async function sendMessage() {
  const inp = document.getElementById('msg-input');
  const text = inp.value.trim();
  if (!text || !activeChat) return;

  if (typeof isUserCurrentlyMuted === 'function' && isUserCurrentlyMuted()) {
    return alert('Вы временно замучены и не можете отправлять сообщения!');
  }

  inp.value = '';
  if (activeChat.type === 'bot_star') return handleBotStarCommand(text);

  if (activeChat.type === 'direct' && activeChat.otherUser) {
    const { data: blk } = await db.from('blocked_users').select('*').eq('blocker_id', activeChat.otherUser.id).eq('blocked_id', currentUser.id).maybeSingle();
    if (blk) return alert('Пользователь ограничил круг лиц, которые могут ему писать.');
  }

  const { error } = await db.from('messages').insert({ chat_id: activeChat.id, sender_id: currentUser.id, content: text, is_bot: false });
  if (error) return alert('Не удалось отправить: ' + error.message);

  if (typeof incrementStarCoinsProgress === 'function') await incrementStarCoinsProgress();
  loadDbMessages(activeChat.id);

  if (activeChat.type === 'bot' && activeChat.botData) {
    runPythonBot(activeChat.botData.code, text, activeChat.id);
  }
}

async function handleMediaUpload(file) {
  if (!file || !activeChat || !activeChat.id) return;
  if (typeof isUserCurrentlyMuted === 'function' && isUserCurrentlyMuted()) return alert('Вы временно замучены!');
  const type = file.type.startsWith('video') ? 'video' : (file.type.startsWith('image') ? 'image' : 'file');
  const ext = file.name.split('.').pop() || 'bin';
  const path = 'chat/' + currentUser.id + '_' + Date.now() + '.' + ext;
  const { error } = await db.storage.from('chat-media').upload(path, file, { upsert: true });
  if (error) return alert('Ошибка загрузки файла: ' + error.message);
  const { data: { publicUrl } } = db.storage.from('chat-media').getPublicUrl(path);
  await db.from('messages').insert({ chat_id: activeChat.id, sender_id: currentUser.id, content: file.name, media_url: publicUrl, media_type: type });
  if (typeof incrementStarCoinsProgress === 'function') await incrementStarCoinsProgress();
  loadDbMessages(activeChat.id);
}

async function toggleVoiceRecord() {
  if (!activeChat || !activeChat.id) return;
  const btn = document.getElementById('voice-btn');
  if (!isRecording) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaRecorder = new MediaRecorder(stream);
      audioChunks = [];
      mediaRecorder.ondataavailable = e => audioChunks.push(e.data);
      mediaRecorder.onstop = async () => {
        const blob = new Blob(audioChunks, { type: 'audio/webm' });
        const path = 'voice/' + currentUser.id + '_' + Date.now() + '.webm';
        const { error } = await db.storage.from('chat-media').upload(path, blob, { upsert: true });
        if (!error) {
          const { data: { publicUrl } } = db.storage.from('chat-media').getPublicUrl(path);
          await db.from('messages').insert({ chat_id: activeChat.id, sender_id: currentUser.id, content: 'Голосовое сообщение', media_url: publicUrl, media_type: 'audio' });
          loadDbMessages(activeChat.id);
        }
      };
      mediaRecorder.start();
      isRecording = true;
      btn.style.color = 'var(--danger)';
    } catch (e) { alert('Нет доступа к микрофону.'); }
  } else {
    mediaRecorder.stop();
    isRecording = false;
    btn.style.color = '';
  }
}

function renderBotStarMessages() {
  const box = document.getElementById('messages-box');
  box.innerHTML = '';
  botStarHistory.forEach(m => {
    box.innerHTML += '<div class="msg ' + (m.out ? 'out' : 'in') + '"><div>' + escapeHtml(m.text).replace(/\n/g, '<br>') + '</div><div class="msg-time">' + m.time + '</div></div>';
  });
  box.scrollTop = box.scrollHeight;
}

async function handleBotStarCommand(text) {
  botStarHistory.push({ out: true, text, time: nowTime() });
  if (text === '/newbot') {
    botStarState.step = 'name';
    botStarHistory.push({ out: false, text: 'Введите имя для нового бота (например: Помощник):', time: nowTime() });
  } else if (text === '/mybots') {
    const { data: bots } = await db.from('bots').select('*').eq('owner_id', currentUser.id);
    const list = (bots && bots.length) ? bots.map(b => '• ' + b.name + ' (@' + b.username + ')').join('\n') : 'У вас пока нет ботов.';
    botStarHistory.push({ out: false, text: 'Ваши боты:\n' + list, time: nowTime() });
  } else if (botStarState.step === 'name') {
    botStarState.tempName = text;
    botStarState.step = 'username';
    botStarHistory.push({ out: false, text: 'Отлично! Теперь введите юзернейм бота (латиницей, должен заканчиваться на bot, например: helper_bot):', time: nowTime() });
  } else if (botStarState.step === 'username') {
    const uname = text.toLowerCase().replace(/[^a-z0-9_]/g, '');
    if (!uname.endsWith('bot')) {
      botStarHistory.push({ out: false, text: 'Юзернейм должен заканчиваться на bot. Попробуйте ещё раз:', time: nowTime() });
    } else {
      const defCode = 'def on_message(text):\n    if text == "/start":\n        return "Привет! Я бот " + ' + JSON.stringify(botStarState.tempName) + '\n    return "Вы написали: " + text';
      const { error } = await db.from('bots').insert({ owner_id: currentUser.id, name: botStarState.tempName, username: uname, code: defCode });
      botStarState.step = null;
      if (error) botStarHistory.push({ out: false, text: 'Ошибка: ' + error.message, time: nowTime() });
      else botStarHistory.push({ out: false, text: 'Бот @' + uname + ' создан! Найдите его через поиск, чтобы открыть чат и настроить код.', time: nowTime() });
    }
  } else {
    botStarHistory.push({ out: false, text: 'Используйте /newbot или /mybots.', time: nowTime() });
  }
  renderBotStarMessages();
}

function openBotEditor() {
  if (!currentEditingBot) return;
  document.getElementById('bot-editor-title').innerText = 'Код: ' + currentEditingBot.name;
  document.getElementById('bot-code-area').value = currentEditingBot.code || '';
  openModal('modal-bot-editor');
}

async function saveBotCode() {
  if (!currentEditingBot) return;
  const code = document.getElementById('bot-code-area').value;
  let avatar_url = currentEditingBot.avatar_url;
  const file = document.getElementById('bot-avatar-file').files[0];
  if (file) {
    const path = 'bots/' + currentEditingBot.id + '_' + Date.now() + '.jpg';
    const { error } = await db.storage.from('chat-media').upload(path, file, { upsert: true });
    if (!error) avatar_url = db.storage.from('chat-media').getPublicUrl(path).data.publicUrl;
  }
  await db.from('bots').update({ code, avatar_url }).eq('id', currentEditingBot.id);
  currentEditingBot.code = code;
  currentEditingBot.avatar_url = avatar_url;
  closeModal('modal-bot-editor');
  alert('Код бота сохранён!');
}

function runPythonBot(botCode, userText, chatId) {
  if (!window.Sk) return;
  const fullCode = botCode + '\nprint(on_message(' + JSON.stringify(userText) + '))';
  let output = '';
  Sk.configure({ output: txt => { output += txt; }, read: x => Sk.builtinFiles["files"][x] });
  Sk.misceval.asyncToPromise(() => Sk.importMainWithBody("<stdin>", false, fullCode, true)).then(async () => {
    const reply = output.trim();
    if (reply) {
      await db.from('messages').insert({ chat_id: chatId, sender_id: currentUser.id, content: reply, is_bot: true });
      if (activeChat && activeChat.id === chatId) loadDbMessages(chatId);
    }
  }).catch(() => {});
}

function openOwnerPanel() {
  if ((currentUser.email || '').toLowerCase() !== OWNER_EMAIL) return;
  openModal('modal-owner');
  if (typeof loadAdminTab === 'function') loadAdminTab('users');
}

async function adminToggleMod(uid, modState) {
  if ((currentUser.email || '').toLowerCase() !== OWNER_EMAIL) return;
  await db.from('profiles').update({ is_moderator: modState }).eq('id', uid);
  if (typeof loadAdminTab === 'function') loadAdminTab('users');
}

async function adminToggleBan(uid, banState) {
  if ((currentUser.email || '').toLowerCase() !== OWNER_EMAIL) return;
  await db.from('profiles').update({ is_banned: banState }).eq('id', uid);
  if (typeof loadAdminTab === 'function') loadAdminTab('users');
}

async function adminVerifyBot(bid, verState) {
  if ((currentUser.email || '').toLowerCase() !== OWNER_EMAIL) return;
  await db.from('bots').update({ is_verified: verState }).eq('id', bid);
  if (typeof loadAdminTab === 'function') loadAdminTab('bots');
}

function copyInviteCode() {
  if (activeChat && activeChat.inviteCode) {
    if (navigator.clipboard) navigator.clipboard.writeText(activeChat.inviteCode);
    alert('Код приглашения в частный чат:\n' + activeChat.inviteCode);
  }
}

function showVerifyBtn(isVer) {
  const b = document.getElementById('header-verify-btn');
  b.style.display = 'inline-flex';
  b.innerText = isVer ? '✖ Снять ✔' : '✔ Галочка';
}

async function toggleVerifyActive() {
  if ((currentUser.email || '').toLowerCase() !== OWNER_EMAIL || !activeChat) return;
  const next = !activeChat.verified;
  if (activeChat.type === 'bot' && activeChat.botData) {
    await db.from('bots').update({ is_verified: next }).eq('id', activeChat.botData.id);
    activeChat.botData.is_verified = next;
  } else if (activeChat.type === 'group' || activeChat.type === 'channel') {
    await db.from('chats').update({ is_verified: next }).eq('id', activeChat.id);
  } else return;
  activeChat.verified = next;
  showVerifyBtn(next);
  updateHeader();
  loadChatList();
}

async function toggleBlockUser() {
  if (!viewingUser) return;
  const isBlk = document.getElementById('up-block-btn').dataset.blocked === '1';
  if (isBlk) {
    await db.from('blocked_users').delete().eq('blocker_id', currentUser.id).eq('blocked_id', viewingUser.id);
    alert('Пользователь разблокирован.');
  } else {
    await db.from('blocked_users').insert({ blocker_id: currentUser.id, blocked_id: viewingUser.id });
    alert('Пользователь заблокирован.');
  }
  if (typeof openUserProfile === 'function') openUserProfile(viewingUser.id);
}

async function toggleBanUserFromProfile() {
  if ((currentUser.email || '').toLowerCase() !== OWNER_EMAIL || !viewingUser) return;
  const nextBan = !viewingUser.is_banned;
  await db.from('profiles').update({ is_banned: nextBan }).eq('id', viewingUser.id);
  alert(nextBan ? 'Пользователь забанен!' : 'Бан снят.');
  if (typeof openUserProfile === 'function') openUserProfile(viewingUser.id);
}

function setupRealtime() {
  db.channel('public:messages').on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, payload => {
    if (activeChat && activeChat.id === payload.new?.chat_id) loadDbMessages(activeChat.id);
  }).subscribe();
}

window.addEventListener('DOMContentLoaded', initApp);
