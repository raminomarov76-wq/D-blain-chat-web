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

async function initApp() {
  if (!initDb()) return alert('Ошибка загрузки базы данных. Обновите страницу.');
  const { data: { session } } = await db.auth.getSession();
  if (session) {
    currentUser = session.user;
    await loadUserProfile();
    const isOwner = (currentUser.email || '').trim().toLowerCase() === OWNER_EMAIL;
    if (currentProfile.is_banned && !isOwner) {
      document.getElementById('auth-screen').style.display = 'none';
      document.getElementById('banned-screen').style.display = 'flex';
      return;
    }
    document.getElementById('auth-screen').style.display = 'none';
    document.getElementById('app').style.display = 'flex';
    if (isOwner) {
      const ownerBtn = document.getElementById('owner-panel-btn');
      if (ownerBtn) ownerBtn.style.display = 'inline-flex';
    }
    setupRealtime();
    loadStories();
    loadChatList();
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
    else { alert('Аккаунт создан! Теперь войдите.'); toggleAuthMode(); }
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
    const newProf = {
      id: currentUser.id,
      email: currentUser.email,
      username: currentUser.email.split('@')[0],
      is_banned: false,
      is_moderator: false,
      star_coins: 0,
      msg_count: 0
    };
    await db.from('profiles').upsert(newProf);
    currentProfile = newProf;
  }
}

function openModal(id) {
  const el = document.getElementById(id);
  if (el) el.style.display = 'flex';
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.style.display = 'none';
}

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, s => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
}

function nowTime() {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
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
  bar.innerHTML = `<div class="story-item" onclick="openModal('modal-add-story')"><div class="story-ring add">➕</div><div class="story-name">Моя</div></div>`;
  const { data } = await db.from('stories').select('*, profiles(username, avatar_url)').gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false });
  storiesList = data || [];
  storiesList.forEach((st, idx) => {
    const u = st.profiles || { username: 'Юзер', avatar_url: null };
    const av = u.avatar_url ? `<img src="${u.avatar_url}">` : u.username.charAt(0).toUpperCase();
    bar.innerHTML += `<div class="story-item" onclick="viewStory(${idx})"><div class="story-ring">${av}</div><div class="story-name">${escapeHtml(u.username)}</div></div>`;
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
  const path = `stories/${currentUser.id}_${Date.now()}.${ext}`;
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
    ? `<video class="story-viewer-media" src="${st.media_url}" controls autoplay></video>`
    : `<img class="story-viewer-media" src="${st.media_url}">`;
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
      list.innerHTML += renderChatRow(`db_${c.id}`, `Тикет: ${u.username}`, u.email, '🛟', 'SUPPORT', false);
    });
  } else {
    list.innerHTML += renderChatRow('support_user', 'Служба поддержки', 'Чат с модератором', '🛟', 'HELP', true);
  }

  const { data: chats } = await db.from('chats').select('*, u1:profiles!chats_user1_id_fkey(id,username,avatar_url), u2:profiles!chats_user2_id_fkey(id,username,avatar_url), bots(*)').eq('is_support', false).eq('chat_type', 'direct').or(`user1_id.eq.${currentUser.id},user2_id.eq.${currentUser.id}`);
  if (chats) chats.forEach(c => {
    if (c.bot_id && c.bots) {
      list.innerHTML += renderChatRow(`db_${c.id}`, c.bots.name, `@${c.bots.username}`, c.bots.avatar_url || '🤖', 'BOT', c.bots.is_verified);
    } else {
      const o = c.u1.id === currentUser.id ? c.u2 : c.u1;
      if (o) list.innerHTML += renderChatRow(`db_${c.id}`, o.username, 'Личный чат', o.avatar_url || o.username.charAt(0).toUpperCase(), '', false);
    }
  });

  const { data: members } = await db.from('chat_members').select('chats(*)').eq('user_id', currentUser.id);
  if (members) members.forEach(m => {
    const c = m.chats;
    if (c) {
      const isCh = c.chat_type === 'channel';
      const lock = c.is_private ? '🔒 ' : '';
      list.innerHTML += renderChatRow(`db_${c.id}`, lock + c.title, `@${c.username}`, c.avatar_url || (isCh ? '📢' : '👥'), isCh ? 'КАНАЛ' : 'ГРУППА', c.is_verified);
    }
  });
}

function renderChatRow(key, title, sub, avatar, badge, verified) {
  const av = avatar.startsWith('http') ? `<img src="${avatar}">` : avatar;
  const v = verified ? '<span class="v-check">✔</span>' : '';
  const bg = badge ? `<span class="badge">${badge}</span>` : '';
  return `<div class="chat-item" onclick="selectChat('${key}')"><div class="avatar">${av}</div><div class="chat-info"><div class="chat-name">${escapeHtml(title)}${v} ${bg}</div><div class="chat-sub">${escapeHtml(sub)}</div></div></div>`;
}

async function handleSearch(q) {
  const raw = q.trim();
  if (!raw) return loadChatList();
  const list = document.getElementById('chat-list');
  list.innerHTML = '';
  const cleanQ = raw.toLowerCase().replace('@', '');

  const { data: privRoom } = await db.from('chats').select('*').eq('invite_code', raw).maybeSingle();
  if (privRoom) {
    list.innerHTML += `<div class="chat-item" onclick="joinRoom('${privRoom.id}')"><div class="avatar">🔒</div><div class="chat-info"><div class="chat-name">${escapeHtml(privRoom.title)} <span class="badge">ЧАСТНЫЙ</span></div><div class="chat-sub">Вход по коду приглашения</div></div></div>`;
  }

  const { data: users } = await db.from('profiles').select('*').ilike('username', `%${cleanQ}%`).neq('id', currentUser.id).limit(8);
  if (users) users.forEach(u => {
    list.innerHTML += `<div class="chat-item" onclick="startDirectChat('${u.id}')"><div class="avatar">${u.avatar_url ? `<img src="${u.avatar_url}">` : u.username.charAt(0).toUpperCase()}</div><div class="chat-info"><div class="chat-name">${escapeHtml(u.username)}</div><div class="chat-sub">Личный чат</div></div></div>`;
  });

  const { data: rooms } = await db.from('chats').select('*').in('chat_type', ['group', 'channel']).eq('is_private', false).or(`title.ilike.%${cleanQ}%,username.ilike.%${cleanQ}%`).limit(8);
  if (rooms) rooms.forEach(r => {
    const isCh = r.chat_type === 'channel';
    const v = r.is_verified ? '<span class="v-check">✔</span>' : '';
    list.innerHTML += `<div class="chat-item" onclick="joinRoom('${r.id}')"><div class="avatar">${r.avatar_url ? `<img src="${r.avatar_url}">` : (isCh ? '📢' : '👥')}</div><div class="chat-info"><div class="chat-name">${escapeHtml(r.title)}${v} <span class="badge">${isCh ? 'КАНАЛ' : 'ГРУППА'}</span></div><div class="chat-sub">@${escapeHtml(r.username)}</div></div></div>`;
  });

  const { data: bots } = await db.from('bots').select('*').or(`username.ilike.%${cleanQ}%,name.ilike.%${cleanQ}%`).limit(8);
  if (bots) bots.forEach(b => {
    const v = b.is_verified ? '<span class="v-check">✔</span>' : '';
    list.innerHTML += `<div class="chat-item" onclick="startBotChat('${b.id}')"><div class="avatar">${b.avatar_url ? `<img src="${b.avatar_url}">` : '🤖'}</div><div class="chat-info"><div class="chat-name">${escapeHtml(b.name)}${v} <span class="badge">BOT</span></div><div class="chat-sub">@${escapeHtml(b.username)}</div></div></div>`;
  });
}

async function selectChat(key) {
  document.getElementById('chat-header').style.display = 'flex';
  document.getElementById('input-bar').style.display = 'flex';
  document.getElementById('mute-banner').style.display = 'none';
  ['header-bot-btn', 'header-verify-btn', 'header-invite-btn', 'header-members-btn', 'header-react-toggle-btn'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
  document.getElementById('chat-area').classList.add('open');

  if (key === 'bot_star') {
    activeChat = { type: 'bot_star', title: 'Bot Star', sub: 'Конструктор ботов', avatar: '⭐', verified: true };
    updateHeader();
    if (botStarHistory.length === 0) botStarHistory.push({ out: false, text: 'Привет! Я Bot Star.
Команды:
/newbot — создать бота
/mybots — ваши боты', time: nowTime() });
    return renderBotStarMessages();
  }
  if (key === 'support_user') return openSupportChat();

  if (key.startsWith('db_')) {
    const id = key.replace('db_', '');
    const { data: c } = await db.from('chats').select('*, u1:profiles!chats_user1_id_fkey(*), u2:profiles!chats_user2_id_fkey(*), bots(*)').eq('id', id).single();
    if (!c) return;

    const isOwner = (currentUser.email || '').toLowerCase() === OWNER_EMAIL;

    if (c.chat_type === 'group' || c.chat_type === 'channel') {
      const isCh = c.chat_type === 'channel';
      const { count } = await db.from('chat_members').select('*', { count: 'exact', head: true }).eq('chat_id', c.id);
      const { data: myMem } = await db.from('chat_members').select('role').eq('chat_id', c.id).eq('user_id', currentUser.id).maybeSingle();
      const isRoomAdmin = c.user1_id === currentUser.id || myMem?.role === 'admin' || isOwner;

      activeChat = {
        type: c.chat_type,
        id: c.id,
        title: c.title,
        sub: `@${c.username} • ${count || 1} участн.`,
        avatar: c.avatar_url || (isCh ? '📢' : '👥'),
        verified: c.is_verified,
        inviteCode: c.invite_code,
        reactionsEnabled: c.reactions_enabled !== false
      };
      if (isCh && !isRoomAdmin) document.getElementById('input-bar').style.display = 'none';
      document.getElementById('header-members-btn').style.display = 'inline-flex';
      if (isRoomAdmin) {
        const rtBtn = document.getElementById('header-react-toggle-btn');
        rtBtn.style.display = 'inline-flex';
        rtBtn.innerText = activeChat.reactionsEnabled ? '👍 Вкл' : '👍 Выкл';
      }
      if (c.is_private && c.invite_code) document.getElementById('header-invite-btn').style.display = 'inline-flex';
      if (isOwner) showVerifyBtn(c.is_verified);
    } else if (c.is_support) {
      activeChat = { type: 'support', id: c.id, title: `Тикет: ${c.u1.username}`, sub: c.u1.email, avatar: '🛟', verified: false, otherUser: c.u1 };
    } else if (c.bot_id && c.bots) {
      activeChat = { type: 'bot', id: c.id, title: c.bots.name, sub: `@${c.bots.username}`, avatar: c.bots.avatar_url || '🤖', botData: c.bots, verified: c.bots.is_verified };
      if (c.bots.owner_id === currentUser.id) { document.getElementById('header-bot-btn').style.display = 'inline-flex'; currentEditingBot = c.bots; }
      if (isOwner) showVerifyBtn(c.bots.is_verified);
    } else {
      const o = c.u1.id === currentUser.id ? c.u2 : c.u1;
      activeChat = { type: 'direct', id: c.id, title: o.username, sub: 'Нажмите, чтобы открыть профиль', avatar: o.avatar_url || o.username.charAt(0).toUpperCase(), verified: false, otherUser: o };
    }
    updateHeader();
    checkMuteStatus();
    loadDbMessages(c.id);
  }
}

function updateHeader() {
  if (!activeChat) return;
  document.getElementById('header-title').innerHTML = escapeHtml(activeChat.title) + (activeChat.verified ? ' <span class="v-check">✔</span>' : '');
  document.getElementById('header-sub').innerText = activeChat.sub || '';
  const av = document.getElementById('header-avatar');
  av.innerHTML = activeChat.avatar && activeChat.avatar.startsWith('http') ? `<img src="${activeChat.avatar}">` : (activeChat.avatar || 'D');
}

function checkMuteStatus() {
  if ((currentUser.email || '').toLowerCase() === OWNER_EMAIL) return false;
  if (!currentProfile || !currentProfile.muted_until) return false;
  const until = new Date(currentProfile.muted_until);
  if (until > new Date()) {
    document.getElementById('input-bar').style.display = 'none';
    const b = document.getElementById('mute-banner');
    b.style.display = 'block';
    b.innerText = `Вы замучены модератором до ${until.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    return true;
  }
  return false;
}

function onHeaderClick() {
  if (!activeChat) return;
  if (activeChat.otherUser) openUserProfile(activeChat.otherUser.id);
  else if (activeChat.type === 'group' || activeChat.type === 'channel') openRoomMembers();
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
  const username = document.getElementById('room-username').value.trim().toLowerCase().replace('@', '');
  if (!title || !username) return alert('Введите название и юзернейм!');
  const invite_code = newRoomPrivate ? Math.random().toString(36).substring(2, 10) : null;

  let avatar_url = null;
  const file = document.getElementById('room-avatar-file').files[0];
  if (file) {
    const path = `rooms/${currentUser.id}_${Date.now()}_${file.name}`;
    const { error } = await db.storage.from('chat-media').upload(path, file, { upsert: true });
    if (!error) avatar_url = db.storage.from('chat-media').getPublicUrl(path).data.publicUrl;
  }

  const { data: room, error } = await db.from('chats').insert({
    chat_type: newRoomType,
    title,
    username,
    avatar_url,
    is_private: newRoomPrivate,
    invite_code,
    user1_id: currentUser.id,
    is_support: false
  }).select().single();

  if (error) return alert('Ошибка создания: ' + error.message);
  await db.from('chat_members').insert({ chat_id: room.id, user_id: currentUser.id, role: 'admin' });
  closeModal('modal-new-room');
  loadChatList();
  selectChat(`db_${room.id}`);
}

async function joinRoom(chatId) {
  await db.from('chat_members').upsert({ chat_id: chatId, user_id: currentUser.id, role: 'member' }, { onConflict: 'chat_id,user_id' });
  document.getElementById('search-input').value = '';
  loadChatList();
  selectChat(`db_${chatId}`);
}

async function startDirectChat(otherId) {
  const { data: existing } = await db.from('chats').select('*').eq('chat_type', 'direct').eq('is_support', false).or(`and(user1_id.eq.${currentUser.id},user2_id.eq.${otherId}),and(user1_id.eq.${otherId},user2_id.eq.${currentUser.id})`).maybeSingle();
  document.getElementById('search-input').value = '';
  if (existing) { loadChatList(); return selectChat(`db_${existing.id}`); }
  const { data: created } = await db.from('chats').insert({ chat_type: 'direct', user1_id: currentUser.id, user2_id: otherId, is_support: false }).select().single();
  if (created) { loadChatList(); selectChat(`db_${created.id}`); }
}

async function startBotChat(botId) {
  const { data: existing } = await db.from('chats').select('*').eq('user1_id', currentUser.id).eq('bot_id', botId).maybeSingle();
  document.getElementById('search-input').value = '';
  if (existing) { loadChatList(); return selectChat(`db_${existing.id}`); }
  const { data: created } = await db.from('chats').insert({ chat_type: 'direct', user1_id: currentUser.id, bot_id: botId, is_support: false }).select().single();
  if (created) { loadChatList(); selectChat(`db_${created.id}`); }
}

async function openSupportChat() {
  const { data: existing } = await db.from('chats').select('*').eq('user1_id', currentUser.id).eq('is_support', true).maybeSingle();
  if (existing) return selectChat(`db_${existing.id}`);
  const { data: created } = await db.from('chats').insert({ chat_type: 'direct', user1_id: currentUser.id, is_support: true }).select().single();
  if (created) { loadChatList(); selectChat(`db_${created.id}`); }
}

async function loadDbMessages(chatId) {
  const { data: msgs } = await db.from('messages').select('*, profiles(username)').eq('chat_id', chatId).order('created_at', { ascending: true });
  const box = document.getElementById('messages-box');
  box.innerHTML = '';
  (msgs || []).forEach(m => {
    const out = m.sender_id === currentUser.id && !m.is_bot;
    const senderName = (!out && activeChat && (activeChat.type === 'group' || activeChat.type === 'channel')) ? `<div class="msg-sender">${escapeHtml(m.profiles?.username || 'Участник')}</div>` : '';
    let mediaHtml = '';
    if (m.media_url) {
      if (m.media_type === 'image') mediaHtml = `<img class="msg-media" src="${m.media_url}">`;
      else if (m.media_type === 'video') mediaHtml = `<video class="msg-media" src="${m.media_url}" controls></video>`;
      else if (m.media_type === 'audio') mediaHtml = `<audio src="${m.media_url}" controls style="max-width:220px;margin-top:6px;"></audio>`;
      else mediaHtml = `<a href="${m.media_url}" target="_blank" style="color:var(--accent);display:block;margin-top:4px;">📄 Открыть файл</a>`;
    }
    let reactHtml = '';
    if (m.reactions && Object.keys(m.reactions).length > 0) {
      reactHtml = '<div class="reactions-row">' + Object.entries(m.reactions).map(([em, arr]) => `<span class="reaction-pill" onclick="event.stopPropagation();selectedMsgIdForReaction='${m.id}';applyReaction('${em}')">${em} ${arr.length}</span>`).join('') + '</div>';
    }
    const timeStr = new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    box.innerHTML += `
      <div class="msg-row ${out ? 'out' : 'in'}">
        <div class="msg-bubble" onclick="openReactionPicker('${m.id}')">
          ${senderName}
          ${m.content ? `<div>${escapeHtml(m.content).replace(/
/g, '<br>')}</div>` : ''}
          ${mediaHtml}
          <div class="msg-time">${timeStr}</div>
        </div>
        ${reactHtml}
      </div>`;
  });
  box.scrollTop = box.scrollHeight;
}

async function sendMessage() {
  const input = document.getElementById('msg-input');
  const text = input.value.trim();
  if (!text || !activeChat) return;
  if (checkMuteStatus()) return;
  input.value = '';

  if (activeChat.type === 'bot_star') {
    botStarHistory.push({ out: true, text, time: nowTime() });
    handleBotStarCommand(text);
    return renderBotStarMessages();
  }

  await db.from('messages').insert({ chat_id: activeChat.id, sender_id: currentUser.id, content: text });
  if (typeof incrementMessageAndStarCoins === 'function') await incrementMessageAndStarCoins();
  loadDbMessages(activeChat.id);

  if (activeChat.type === 'bot' && activeChat.botData) {
    runPythonBot(activeChat.botData.code, text, activeChat.id);
  }
}

async function handleMediaUpload(file) {
  if (!file || !activeChat || !activeChat.id) return;
  if (checkMuteStatus()) return;
  const ext = file.name.split('.').pop() || 'bin';
  const path = `chat/${activeChat.id}/${Date.now()}.${ext}`;
  const { error } = await db.storage.from('chat-media').upload(path, file, { upsert: true });
  if (error) return alert('Ошибка загрузки файла: ' + error.message);
  const { data: { publicUrl } } = db.storage.from('chat-media').getPublicUrl(path);
  let mType = 'file';
  if (file.type.startsWith('image')) mType = 'image';
  else if (file.type.startsWith('video')) mType = 'video';
  else if (file.type.startsWith('audio')) mType = 'audio';

  await db.from('messages').insert({ chat_id: activeChat.id, sender_id: currentUser.id, media_url: publicUrl, media_type: mType });
  loadDbMessages(activeChat.id);
}

async function toggleVoiceRecord() {
  if (!activeChat || !activeChat.id) return;
  if (checkMuteStatus()) return;
  const btn = document.getElementById('voice-btn');
  if (!isRecording) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaRecorder = new MediaRecorder(stream);
      audioChunks = [];
      mediaRecorder.ondataavailable = e => audioChunks.push(e.data);
      mediaRecorder.onstop = async () => {
        const blob = new Blob(audioChunks, { type: 'audio/webm' });
        const path = `voice/${activeChat.id}_${Date.now()}.webm`;
        const { error } = await db.storage.from('chat-media').upload(path, blob, { upsert: true });
        if (!error) {
          const { data: { publicUrl } } = db.storage.from('chat-media').getPublicUrl(path);
          await db.from('messages').insert({ chat_id: activeChat.id, sender_id: currentUser.id, media_url: publicUrl, media_type: 'audio' });
          loadDbMessages(activeChat.id);
        }
      };
      mediaRecorder.start();
      isRecording = true;
      btn.style.background = 'var(--danger)';
    } catch (e) { alert('Нет доступа к микрофону'); }
  } else {
    mediaRecorder.stop();
    isRecording = false;
    btn.style.background = '';
  }
}

function renderBotStarMessages() {
  const box = document.getElementById('messages-box');
  box.innerHTML = '';
  botStarHistory.forEach(m => {
    box.innerHTML += `<div class="msg-row ${m.out ? 'out' : 'in'}"><div class="msg-bubble"><div>${escapeHtml(m.text).replace(/
/g, '<br>')}</div><div class="msg-time">${m.time}</div></div></div>`;
  });
  box.scrollTop = box.scrollHeight;
}

async function handleBotStarCommand(text) {
  if (text === '/newbot') {
    botStarState.step = 'name';
    botStarHistory.push({ out: false, text: 'Введите отображаемое имя для нового бота:', time: nowTime() });
  } else if (botStarState.step === 'name') {
    botStarState.tempName = text;
    botStarState.step = 'username';
    botStarHistory.push({ out: false, text: 'Теперь введите уникальный @username бота (на латинице, заканчивается на bot):', time: nowTime() });
  } else if (botStarState.step === 'username') {
    const uname = text.toLowerCase().replace('@', '');
    const defaultCode = `def on_message(text):
    if text == "/start":
        return "Привет! Я бот ${botStarState.tempName}"
    return "Вы написали: " + text`;
    const { data, error } = await db.from('bots').insert({ owner_id: currentUser.id, name: botStarState.tempName, username: uname, code: defaultCode }).select().single();
    botStarState.step = null;
    if (error) botStarHistory.push({ out: false, text: 'Ошибка: ' + error.message, time: nowTime() });
    else {
      botStarHistory.push({ out: false, text: `Бот @${uname} создан! Найдите его через поиск, чтобы настроить Python-код.`, time: nowTime() });
      loadChatList();
    }
  } else if (text === '/mybots') {
    const { data } = await db.from('bots').select('*').eq('owner_id', currentUser.id);
    const names = (data || []).map(b => `• ${b.name} (@${b.username})`).join('
') || 'У вас пока нет ботов.';
    botStarHistory.push({ out: false, text: 'Ваши боты:
' + names, time: nowTime() });
  } else {
    botStarHistory.push({ out: false, text: 'Доступные команды: /newbot, /mybots', time: nowTime() });
  }
}

function openBotEditor() {
  if (!currentEditingBot) return;
  document.getElementById('bot-editor-title').innerText = `Код: ${currentEditingBot.name}`;
  document.getElementById('bot-code-area').value = currentEditingBot.code || '';
  openModal('modal-bot-editor');
}

async function saveBotCode() {
  if (!currentEditingBot) return;
  const code = document.getElementById('bot-code-area').value;
  let avatar_url = currentEditingBot.avatar_url;
  const file = document.getElementById('bot-avatar-file').files[0];
  if (file) {
    const path = `bots/${currentEditingBot.id}_${Date.now()}_${file.name}`;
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
  const fullCode = `${botCode}
print(on_message(${JSON.stringify(userText)}))`;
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
    navigator.clipboard?.writeText(activeChat.inviteCode);
    alert('Код приглашения: ' + activeChat.inviteCode);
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
  openUserProfile(viewingUser.id);
}

async function toggleBanUserFromProfile() {
  if ((currentUser.email || '').toLowerCase() !== OWNER_EMAIL || !viewingUser) return;
  const nextBan = !viewingUser.is_banned;
  await db.from('profiles').update({ is_banned: nextBan }).eq('id', viewingUser.id);
  alert(nextBan ? 'Пользователь забанен!' : 'Бан снят.');
  openUserProfile(viewingUser.id);
}

function setupRealtime() {
  db.channel('public:messages').on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, payload => {
    if (activeChat && activeChat.id === payload.new?.chat_id) loadDbMessages(activeChat.id);
  }).subscribe();
}

window.addEventListener('DOMContentLoaded', initApp);
