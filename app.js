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
    if (currentProfile.is_banned) {
      document.getElementById('auth-screen').style.display = 'none';
      document.getElementById('banned-screen').style.display = 'flex';
      return;
    }
    document.getElementById('auth-screen').style.display = 'none';
    document.getElementById('app').style.display = 'flex';
    if (currentUser.email === OWNER_EMAIL) document.getElementById('owner-panel-btn').style.display = 'flex';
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
    else { alert('Проверьте почту и перейдите по ссылке подтверждения, затем войдите.'); toggleAuthMode(); }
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
  const { data } = await db.from('profiles').select('*').eq('id', currentUser.id).single();
  currentProfile = data || {
    id: currentUser.id,
    email: currentUser.email,
    username: currentUser.email.split('@')[0],
    is_banned: false,
    is_moderator: false
  };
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
  const canDel = st.user_id === currentUser.id || currentUser.email === OWNER_EMAIL;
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

  const isStaff = currentUser.email === OWNER_EMAIL || currentProfile?.is_moderator;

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
  document.getElementById('header-bot-btn').style.display = 'none';
  document.getElementById('header-verify-btn').style.display = 'none';
  document.getElementById('header-invite-btn').style.display = 'none';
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
      activeChat = { type: c.chat_type, id: c.id, title: c.title, sub: `@${c.username} • ${isCh ? 'Канал' : 'Группа'}`, avatar: c.avatar_url || (isCh ? '📢' : '👥'), verified: c.is_verified, inviteCode: c.invite_code };
      if (isCh && c.user1_id !== currentUser.id) document.getElementById('input-bar').style.display = 'none';
      if (c.is_private && c.invite_code) document.getElementById('header-invite-btn').style.display = 'block';
      if (currentUser.email === OWNER_EMAIL) showVerifyBtn(c.is_verified);
    } else if (c.is_support) {
      activeChat = { type: 'support', id: c.id, title: `Тикет: ${c.u1.username}`, sub: c.u1.email, avatar: '🛟', verified: false, otherUser: c.u1 };
    } else if (c.bot_id && c.bots) {
      activeChat = { type: 'bot', id: c.id, title: c.bots.name, sub: `@${c.bots.username}`, avatar: c.bots.avatar_url || '🤖', botData: c.bots, verified: c.bots.is_verified };
      if (c.bots.owner_id === currentUser.id) { document.getElementById('header-bot-btn').style.display = 'block'; currentEditingBot = c.bots; }
      if (currentUser.email === OWNER_EMAIL) showVerifyBtn(c.bots.is_verified);
    } else {
      const o = c.u1.id === currentUser.id ? c.u2 : c.u1;
      activeChat = { type: 'direct', id: c.id, title: o.username, sub: 'Нажмите, чтобы открыть профиль', avatar: o.avatar_url || o.username.charAt(0).toUpperCase(), verified: false, otherUser: o };
    }
    updateHeader();
    loadDbMessages(c.id);
  }
}

function onHeaderClick() {
  if (activeChat && activeChat.otherUser) openUserProfile(activeChat.otherUser.id);
}

async function openUserProfile(userId) {
  if (!userId || userId === currentUser.id) return;
  const { data: u } = await db.from('profiles').select('*').eq('id', userId).single();
  if (!u) return;
  viewingUser = u;
  document.getElementById('up-name').innerText = u.username;
  document.getElementById('up-bio').innerText = u.bio || 'Нет описания';
  document.getElementById('up-avatar').innerHTML = u.avatar_url ? `<img src="${u.avatar_url}">` : u.username.charAt(0).toUpperCase();

  const { data: blk } = await db.from('blocked_users').select('*').eq('blocker_id', currentUser.id).eq('blocked_id', u.id).maybeSingle();
  const blkBtn = document.getElementById('up-block-btn');
  blkBtn.innerText = blk ? '✅ Разблокировать пользователя' : '🚫 Заблокировать (ЧС)';
  blkBtn.dataset.blocked = blk ? '1' : '0';

  const banBtn = document.getElementById('up-ban-btn');
  if (currentUser.email === OWNER_EMAIL) {
    banBtn.style.display = 'block';
    banBtn.innerText = u.is_banned ? '🔓 Разбанить аккаунт' : '🔨 Забанить аккаунт навсегда';
  } else banBtn.style.display = 'none';

  openModal('modal-user-profile');
}

async function toggleBlockUser() {
  if (!viewingUser) return;
  const isBlk = document.getElementById('up-block-btn').dataset.blocked === '1';
  if (isBlk) {
    await db.from('blocked_users').delete().eq('blocker_id', currentUser.id).eq('blocked_id', viewingUser.id);
    alert('Пользователь разблокирован.');
  } else {
    await db.from('blocked_users').insert({ blocker_id: currentUser.id, blocked_id: viewingUser.id });
    alert('Пользователь заблокирован и больше не сможет вам писать.');
  }
  openUserProfile(viewingUser.id);
}

async function toggleBanUserFromProfile() {
  if (currentUser.email !== OWNER_EMAIL || !viewingUser) return;
  const nextBan = !viewingUser.is_banned;
  await db.from('profiles').update({ is_banned: nextBan }).eq('id', viewingUser.id);
  alert(nextBan ? 'Пользователь забанен в D-BLAIN CHAT WEB!' : 'Бан снят.');
  openUserProfile(viewingUser.id);
}

function copyInviteCode() {
  if (activeChat && activeChat.inviteCode) {
    navigator.clipboard?.writeText(activeChat.inviteCode);
    alert('Код приглашения в частный чат:\n' + activeChat.inviteCode + '\n\nОтправьте этот код другу — он сможет ввести его в поиск.');
  }
}

function showVerifyBtn(isVer) {
  const b = document.getElementById('header-verify-btn');
  b.style.display = 'block';
  b.innerText = isVer ? '✖ Снять ✔' : '✔ Галочка';
}

async function toggleVerifyActive() {
  if (currentUser.email !== OWNER_EMAIL || !activeChat) return;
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

function openOwnerDashboard() {
  if (currentUser.email !== OWNER_EMAIL) return;
  openModal('modal-owner');
  loadAdminTab('users');
}

async function loadAdminTab(tab) {
  document.getElementById('tab-users-btn').className = tab === 'users' ? 'btn' : 'btn-outline';
  document.getElementById('tab-chats-btn').className = tab === 'chats' ? 'btn' : 'btn-outline';
  document.getElementById('tab-bots-btn').className = tab === 'bots' ? 'btn' : 'btn-outline';
  const box = document.getElementById('admin-content');
  box.innerHTML = 'Загрузка...';

  if (tab === 'users') {
    const { data } = await db.from('profiles').select('*').order('updated_at', { ascending: false });
    box.innerHTML = '';
    (data || []).forEach(u => {
      if (u.email === OWNER_EMAIL) return;
      const banCls = u.is_banned ? 'btn' : 'btn-danger';
      const banTxt = u.is_banned ? 'Разбанить' : 'Забанить';
      const modCls = u.is_moderator ? 'btn' : 'btn-outline';
      const modTxt = u.is_moderator ? 'Снять мод.' : 'Модератор';
      const modBadge = u.is_moderator ? ' <span class="badge">MOD</span>' : '';

      box.innerHTML += `
        <div class="admin-row">
          <div>
            <b>${escapeHtml(u.username)}</b>${modBadge}<br>
            <span style="color:var(--muted);font-size:11px">${escapeHtml(u.email)}</span>
          </div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;justify-content:flex-end;">
            <button class="${modCls}" onclick="adminToggleMod('${u.id}', ${!u.is_moderator})">${modTxt}</button>
            <button class="${banCls}" onclick="adminToggleBan('${u.id}', ${!u.is_banned})">${banTxt}</button>
          </div>
        </div>`;
    });
  } else if (tab === 'chats') {
    const { data } = await db.from('chats').select('*, u1:profiles!chats_user1_id_fkey(username), u2:profiles!chats_user2_id_fkey(username)').order('created_at', { ascending: false });
    box.innerHTML = '';
    (data || []).forEach(c => {
      const label = c.chat_type === 'direct'
        ? `ЛС: ${c.u1?.username || '?'} ↔ ${c.u2?.username || (c.is_support ? 'Поддержка' : 'Бот')}`
        : `${c.chat_type === 'channel' ? '📢 Канал' : '👥 Группа'}: ${c.title} (@${c.username})`;
      box.innerHTML += `<div class="admin-row"><div><b>${escapeHtml(label)}</b></div><button class="btn-outline" onclick="closeModal('modal-owner');selectChat('db_${c.id}')">Открыть</button></div>`;
    });
  } else if (tab === 'bots') {
    const { data } = await db.from('bots').select('*, profiles(username)');
    box.innerHTML = '';
    (data || []).forEach(b => {
      box.innerHTML += `<div class="admin-row"><div><b>🤖 ${escapeHtml(b.name)}</b> (@${escapeHtml(b.username)})<br><span style="color:var(--muted);font-size:11px">Автор: ${escapeHtml(b.profiles?.username || '')}</span></div><button class="btn-outline" onclick="adminVerifyBot('${b.id}', ${!b.is_verified})">${b.is_verified ? 'Снять ✔' : 'Выдать ✔'}</button></div>`;
    });
  }
}

async function adminToggleMod(uid, modState) {
  if (currentUser.email !== OWNER_EMAIL) return;
  await db.from('profiles').update({ is_moderator: modState }).eq('id', uid);
  loadAdminTab('users');
}

async function adminToggleBan(uid, banState) {
  await db.from('profiles').update({ is_banned: banState }).eq('id', uid);
  loadAdminTab('users');
}

async function adminVerifyBot(bid, verState) {
  await db.from('bots').update({ is_verified: verState }).eq('id', bid);
  loadAdminTab('bots');
  loadChatList();
}

async function openSupportChat() {
  document.getElementById('chat-header').style.display = 'flex';
  document.getElementById('input-bar').style.display = 'flex';
  document.getElementById('header-bot-btn').style.display = 'none';
  document.getElementById('header-verify-btn').style.display = 'none';
  document.getElementById('header-invite-btn').style.display = 'none';
  document.getElementById('chat-area').classList.add('open');
  let { data: ex } = await db.from('chats').select('*').eq('user1_id', currentUser.id).eq('is_support', true).maybeSingle();
  if (!ex) { const { data: cr } = await db.from('chats').insert({ user1_id: currentUser.id, is_support: true }).select().single(); ex = cr; }
  activeChat = { type: 'support', id: ex.id, title: 'Служба поддержки', sub: 'Видит владелец и модераторы', avatar: '🛟', verified: true };
  updateHeader(); loadDbMessages(ex.id);
}

async function startDirectChat(uid) {
  document.getElementById('search-input').value = '';
  const { data: ex } = await db.from('chats').select('*').eq('is_support', false).eq('chat_type', 'direct').is('bot_id', null).or(`and(user1_id.eq.${currentUser.id},user2_id.eq.${uid}),and(user1_id.eq.${uid},user2_id.eq.${currentUser.id})`).maybeSingle();
  if (ex) { loadChatList(); return selectChat(`db_${ex.id}`); }
  const { data: cr } = await db.from('chats').insert({ user1_id: currentUser.id, user2_id: uid, chat_type: 'direct' }).select().single();
  loadChatList(); selectChat(`db_${cr.id}`);
}

async function startBotChat(bid) {
  document.getElementById('search-input').value = '';
  const { data: ex } = await db.from('chats').select('*').eq('user1_id', currentUser.id).eq('bot_id', bid).maybeSingle();
  if (ex) { loadChatList(); return selectChat(`db_${ex.id}`); }
  const { data: bot } = await db.from('bots').select('*').eq('id', bid).single();
  const { data: cr } = await db.from('chats').insert({ user1_id: currentUser.id, bot_id: bid, chat_type: 'direct' }).select().single();
  await db.from('messages').insert({ chat_id: cr.id, sender_id: currentUser.id, content: bot.welcome_message, is_bot: true });
  loadChatList(); selectChat(`db_${cr.id}`);
}

function updateHeader() {
  const v = activeChat.verified ? ' <span class="v-check" title="Подтверждено">✔</span>' : '';
  document.getElementById('active-name').innerHTML = escapeHtml(activeChat.title) + v;
  document.getElementById('active-sub').innerText = activeChat.sub;
  const av = document.getElementById('active-avatar');
  av.innerHTML = activeChat.avatar.startsWith('http') ? `<img src="${activeChat.avatar}">` : activeChat.avatar;
}

function closeMobileChat() { document.getElementById('chat-area').classList.remove('open'); activeChat = null; }

async function loadDbMessages(chatId) {
  const box = document.getElementById('messages-box'); box.innerHTML = '';
  const { data: msgs } = await db.from('messages').select('*, profiles(username)').eq('chat_id', chatId).order('created_at', { ascending: true });
  if (msgs) msgs.forEach(m => appendMessageElement(m));
}

function appendMessageElement(m) {
  const box = document.getElementById('messages-box');
  const isOut = m.sender_id === currentUser.id && !m.is_bot;
  const div = document.createElement('div'); div.className = `msg ${isOut ? 'out' : 'in'}`;
  const sender = !isOut ? (m.is_bot ? `🤖 ${activeChat.title}` : (m.profiles?.username || 'Участник')) : '';
  let media = '';
  if (m.media_url) {
    if (m.media_type === 'image') media = `<img src="${m.media_url}">`;
    if (m.media_type === 'video') media = `<video src="${m.media_url}" controls></video>`;
    if (m.media_type === 'audio') media = `<audio src="${m.media_url}" controls></audio>`;
  }
  const d = new Date(m.created_at);
  const time = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  const clickAttr = (!isOut && !m.is_bot) ? `onclick="openUserProfile('${m.sender_id}')"` : '';
  div.innerHTML = `${sender ? `<div class="msg-sender" ${clickAttr}>${escapeHtml(sender)}</div>` : ''}${m.content ? `<div>${escapeHtml(m.content).replace(/\n/g, '<br>')}</div>` : ''}${media}<div class="msg-time">${time}</div>`;
  box.appendChild(div); box.scrollTop = box.scrollHeight;
}

function setupRealtime() {
  db.channel('rt-dblain').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, p => {
    const m = p.new;
    if (activeChat && activeChat.id === m.chat_id) appendMessageElement(m);
    if (m.sender_id !== currentUser.id || m.is_bot) {
      if (document.hidden || !activeChat || activeChat.id !== m.chat_id) showSystemNotification('D-BLAIN CHAT', m.content || 'Медиафайл');
    }
  }).on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles' }, p => {
    if (p.new.id === currentUser.id && p.new.is_banned) location.reload();
  }).subscribe();
}

async function sendMessage() {
  const inp = document.getElementById('msg-input');
  const text = inp.value.trim();
  if (!text || !activeChat) return;
  inp.value = '';
  if (activeChat.type === 'bot_star') return handleBotStarCommand(text);
  const { error } = await db.from('messages').insert({ chat_id: activeChat.id, sender_id: currentUser.id, content: text, is_bot: false });
  if (error) return alert('Не удалось отправить (возможно, вы в черном списке у собеседника): ' + error.message);
  if (activeChat.type === 'bot' && activeChat.botData) runUserPythonBot(activeChat.botData, text, activeChat.id);
}

async function uploadMediaFile(inp) {
  const file = inp.files[0];
  if (!file || !activeChat || activeChat.type === 'bot_star') return;
  const type = file.type.startsWith('video') ? 'video' : 'image';
  const ext = file.name.split('.').pop() || (type === 'video' ? 'mp4' : 'jpg');
  const path = `${currentUser.id}/${Date.now()}.${ext}`;
  const { error } = await db.storage.from('chat-media').upload(path, file, { upsert: true });
  if (error) return alert('Ошибка загрузки: ' + error.message);
  const { data: { publicUrl } } = db.storage.from('chat-media').getPublicUrl(path);
  await db.from('messages').insert({ chat_id: activeChat.id, sender_id: currentUser.id, media_url: publicUrl, media_type: type });
  inp.value = '';
}

async function toggleVoiceRecord() {
  if (!activeChat || activeChat.type === 'bot_star') return;
  const btn = document.getElementById('mic-btn');
  if (!isRecording) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaRecorder = new MediaRecorder(stream); audioChunks = [];
      mediaRecorder.ondataavailable = e => audioChunks.push(e.data);
      mediaRecorder.onstop = async () => {
        const blob = new Blob(audioChunks, { type: 'audio/webm' });
        const path = `${currentUser.id}/v_${Date.now()}.webm`;
        const { error } = await db.storage.from('chat-media').upload(path, blob, { upsert: true });
        if (!error) {
          const { data: { publicUrl } } = db.storage.from('chat-media').getPublicUrl(path);
          await db.from('messages').insert({ chat_id: activeChat.id, sender_id: currentUser.id, media_url: publicUrl, media_type: 'audio' });
        }
        stream.getTracks().forEach(t => t.stop());
      };
      mediaRecorder.start(); isRecording = true; btn.classList.add('recording-pulse');
    } catch (e) { alert('Нет доступа к микрофону.'); }
  } else { mediaRecorder.stop(); isRecording = false; btn.classList.remove('recording-pulse'); }
}

function setRoomType(t) {
  newRoomType = t;
  document.getElementById('type-group-btn').className = t === 'group' ? 'btn' : 'btn-outline';
  document.getElementById('type-channel-btn').className = t === 'channel' ? 'btn' : 'btn-outline';
  updateRoomDesc();
}
function setRoomPrivacy(priv) {
  newRoomPrivate = priv;
  document.getElementById('vis-public-btn').className = !priv ? 'btn' : 'btn-outline';
  document.getElementById('vis-private-btn').className = priv ? 'btn' : 'btn-outline';
  updateRoomDesc();
}
function updateRoomDesc() {
  const vis = newRoomPrivate ? 'Частный (скрыт из поиска, вход только по коду приглашения).' : 'Публичный (виден всем пользователям в поиске).';
  const role = newRoomType === 'channel' ? ' Писать посты можете только вы.' : ' Писать могут все участники.';
  document.getElementById('room-type-desc').innerText = vis + role;
}

async function createGroupOrChannel() {
  const title = document.getElementById('room-title').value.trim();
  const username = document.getElementById('room-username').value.replace('@', '').trim().toLowerCase();
  if (!title || username.length < 3) return alert('Введите название и @username (от 3 символов)!');
  const inviteCode = newRoomPrivate ? ('DBL-' + Math.random().toString(36).substring(2, 9).toUpperCase()) : null;
  const { data: room, error } = await db.from('chats').insert({
    user1_id: currentUser.id, chat_type: newRoomType, title, username, is_private: newRoomPrivate, invite_code: inviteCode
  }).select().single();
  if (error) return alert('Ошибка создания: ' + error.message);
  await db.from('chat_members').insert({ chat_id: room.id, user_id: currentUser.id, role: 'admin' });
  document.getElementById('room-title').value = ''; document.getElementById('room-username').value = '';
  closeModal('modal-create-room'); loadChatList(); selectChat(`db_${room.id}`);
  if (inviteCode) alert('Частная комната создана! Ваш код приглашения:\n' + inviteCode);
}

async function joinRoom(chatId) {
  document.getElementById('search-input').value = '';
  await db.from('chat_members').upsert({ chat_id: chatId, user_id: currentUser.id, role: 'member' });
  loadChatList(); selectChat(`db_${chatId}`);
}

async function handleBotStarCommand(text) {
  botStarHistory.push({ out: true, text, time: nowTime() });
  if (text === '/newbot') {
    botStarState = { step: 'ask_name', tempName: '' };
    botStarHistory.push({ out: false, text: 'Как назовем бота?', time: nowTime() });
  } else if (botStarState.step === 'ask_name') {
    botStarState = { step: 'ask_username', tempName: text };
    botStarHistory.push({ out: false, text: 'Придумайте username на английском (должен заканчиваться на bot):', time: nowTime() });
  } else if (botStarState.step === 'ask_username') {
    const uname = text.replace('@', '').trim().toLowerCase();
    if (!uname.endsWith('bot') || uname.length < 4) {
      botStarHistory.push({ out: false, text: 'Username должен заканчиваться на "bot". Попробуйте снова:', time: nowTime() });
    } else {
      const token = `${Math.floor(1e7 + Math.random() * 9e7)}:DBL-${Math.random().toString(36).substring(2, 14).toUpperCase()}`;
      const { data: nb, error } = await db.from('bots').insert({ owner_id: currentUser.id, name: botStarState.tempName, username: uname, token }).select().single();
      if (error) botStarHistory.push({ out: false, text: 'Ошибка базы: ' + error.message, time: nowTime() });
      else {
        botStarState = { step: null, tempName: '' };
        botStarHistory.push({ out: false, text: `✅ Бот ${nb.name} (@${nb.username}) создан!\nТокен:\n${token}`, botId: nb.id, time: nowTime() });
        loadChatList();
      }
    }
  } else if (text === '/mybots') {
    const { data: mb } = await db.from('bots').select('*').eq('owner_id', currentUser.id);
    if (!mb || !mb.length) botStarHistory.push({ out: false, text: 'У вас нет ботов. Напишите /newbot', time: nowTime() });
    else botStarHistory.push({ out: false, text: 'Ваши боты:', botsList: mb, time: nowTime() });
  } else {
    botStarHistory.push({ out: false, text: 'Команды: /newbot или /mybots', time: nowTime() });
  }
  renderBotStarMessages();
}

function renderBotStarMessages() {
  const box = document.getElementById('messages-box'); box.innerHTML = '';
  botStarHistory.forEach(m => {
    const div = document.createElement('div'); div.className = `msg ${m.out ? 'out' : 'in'}`;
    let extra = m.botId ? `<br><button class="bot-inline-btn" onclick="openBotSettingsById('${m.botId}')">⚙️ Настроить код Python</button>` : '';
    if (m.botsList) extra = m.botsList.map(b => `<br><button class="bot-inline-btn" onclick="openBotSettingsById('${b.id}')">⚙️ ${escapeHtml(b.name)}</button>`).join('');
    div.innerHTML = `${!m.out ? '<div class="msg-sender">⭐ Bot Star</div>' : ''}<div>${escapeHtml(m.text).replace(/\n/g, '<br>')}${extra}</div><div class="msg-time">${m.time}</div>`;
    box.appendChild(div);
  });
  box.scrollTop = box.scrollHeight;
}

function runUserPythonBot(bot, userText, chatId) {
  let out = '';
  const code = `text=${JSON.stringify(userText)}\nuser_name=${JSON.stringify(currentProfile?.username || 'User')}\n` + (bot.python_code || '');
  Sk.configure({ output: t => { out += t; }, read: x => { if (!Sk.builtinFiles || !Sk.builtinFiles.files[x]) throw "Not found:" + x; return Sk.builtinFiles.files[x]; } });
  Sk.misceval.asyncToPromise(() => Sk.importMainWithBody("<stdin>", false, code, true)).then(async () => {
    if (out.trim()) await db.from('messages').insert({ chat_id: chatId, sender_id: currentUser.id, content: out.trim(), is_bot: true });
  }).catch(async err => {
    await db.from('messages').insert({ chat_id: chatId, sender_id: currentUser.id, content: `⚠️ Ошибка Python:\n${err}`, is_bot: true });
  });
}

function openSettings() {
  document.getElementById('set-username').value = currentProfile.username || '';
  document.getElementById('set-bio').value = currentProfile.bio || '';
  document.getElementById('set-avatar-preview').innerHTML = currentProfile.avatar_url ? `<img src="${currentProfile.avatar_url}">` : (currentProfile.username ? currentProfile.username.charAt(0).toUpperCase() : 'U');
  openModal('modal-settings');
}

async function saveProfile() {
  const username = document.getElementById('set-username').value.trim();
  const bio = document.getElementById('set-bio').value.trim();
  if (!username) return alert('Введите никнейм');
  const { error } = await db.from('profiles').upsert({ id: currentUser.id, email: currentUser.email, username, bio });
  if (error) return alert('Ошибка: ' + error.message);
  await loadUserProfile(); closeModal('modal-settings'); loadChatList(); alert('Профиль сохранен!');
}

async function uploadAvatar(inp) {
  const f = inp.files[0]; if (!f) return;
  const ext = f.name.split('.').pop() || 'jpg';
  const p = `avatars/${currentUser.id}_${Date.now()}.${ext}`;
  const { error } = await db.storage.from('chat-media').upload(p, f, { upsert: true });
  if (error) return alert('Ошибка загрузки: ' + error.message);
  const { data: { publicUrl } } = db.storage.from('chat-media').getPublicUrl(p);
  await db.from('profiles').update({ avatar_url: publicUrl }).eq('id', currentUser.id);
  await loadUserProfile(); document.getElementById('set-avatar-preview').innerHTML = `<img src="${publicUrl}">`;
  loadChatList(); alert('Аватарка обновлена!');
}

async function openBotSettingsById(id) {
  const { data: b } = await db.from('bots').select('*').eq('id', id).single();
  if (b) { currentEditingBot = b; openBotSettings(); }
}

function openBotSettings() {
  if (!currentEditingBot) return;
  document.getElementById('bot-set-name').value = currentEditingBot.name;
  document.getElementById('bot-set-token').value = currentEditingBot.token;
  document.getElementById('bot-set-welcome').value = currentEditingBot.welcome_message;
  document.getElementById('bot-set-code').value = currentEditingBot.python_code;
  document.getElementById('bot-set-avatar').innerHTML = currentEditingBot.avatar_url ? `<img src="${currentEditingBot.avatar_url}">` : '🤖';
  openModal('modal-bot');
}

async function uploadBotAvatar(inp) {
  const f = inp.files[0]; if (!f || !currentEditingBot) return;
  const ext = f.name.split('.').pop() || 'jpg';
  const p = `bots/${currentEditingBot.id}_${Date.now()}.${ext}`;
  const { error } = await db.storage.from('chat-media').upload(p, f, { upsert: true });
  if (error) return alert('Ошибка загрузки: ' + error.message);
  const { data: { publicUrl } } = db.storage.from('chat-media').getPublicUrl(p);
  await db.from('bots').update({ avatar_url: publicUrl }).eq('id', currentEditingBot.id);
  currentEditingBot.avatar_url = publicUrl; document.getElementById('bot-set-avatar').innerHTML = `<img src="${publicUrl}">`;
  loadChatList(); alert('Аватар бота обновлен!');
}

async function saveBotSettings() {
  if (!currentEditingBot) return;
  const name = document.getElementById('bot-set-name').value.trim();
  const welcome_message = document.getElementById('bot-set-welcome').value.trim();
  const python_code = document.getElementById('bot-set-code').value;
  const { data, error } = await db.from('bots').update({ name, welcome_message, python_code }).eq('id', currentEditingBot.id).select().single();
  if (error) return alert('Ошибка: ' + error.message);
  currentEditingBot = data;
  if (activeChat && activeChat.botData?.id === data.id) { activeChat.botData = data; activeChat.title = data.name; updateHeader(); }
  closeModal('modal-bot'); loadChatList(); alert('Настройки бота сохранены!');
}

function openModal(id) { document.getElementById(id).style.display = 'flex'; }
function closeModal(id) { document.getElementById(id).style.display = 'none'; }
function nowTime() { const d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
function escapeHtml(s) { return s ? String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') : ''; }

const NEON_SVG_PATHS = {
  '👑': 'M2 4l3 12h14l3-12-6 7-4-7-4 7-6-7zm3 16h14',
  '➕': 'M12 5v14M5 12h14',
  '🔔': 'M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0',
  '⚙': 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
  '⬅': 'M19 12H5M12 19l-7-7 7-7',
  '➡': 'M5 12h14M12 5l7 7-7 7',
  '🔗': 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71',
  '✔': 'M20 6L9 17l-5-5',
  '✖': 'M18 6L6 18M6 6l12 12',
  '📎': 'M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48',
  '🎤': 'M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2M12 19v4M8 23h8',
  '➤': 'M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z',
  '🚫': 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM4.93 4.93l14.14 14.14',
  '🔨': 'M14 13l-8.5 8.5a2.12 2.12 0 0 1-3-3L11 10M16 16l6-6M8 8l6-6M9 7l8 8',
  '🗑': 'M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2',
  '👥': 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 7a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
  '💬': 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  '🤖': 'M12 2v4M5 8h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zM9 13v2M15 13v2',
  '📢': 'M18 8A6 6 0 0 0 6 8v8a6 6 0 0 0 12 0V8zM2 12h4M18 12h4',
  '🌐': 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z',
  '🔒': 'M19 11H5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2zM7 11V7a5 5 0 0 1 10 0v4',
  '🛟': 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.93 4.93l4.24 4.24M14.83 14.83l4.24 4.24M14.83 9.17l4.24-4.24M4.93 19.07l4.24-4.24',
  '📄': 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M16 13H8M16 17H8',
  '💾': 'M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2zM17 21v-8H7v8M7 3v5h8',
  '✅': 'M20 6L9 17l-5-5',
  '🔓': 'M19 11H5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2zM7 11V7a5 5 0 0 1 9.9-1'
};

function makeNeonSvg(pathData) {
  return `<svg class="neon-svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${pathData}"/></svg>`;
}

function replaceButtonEmojisWithNeonSvg() {
  const targets = document.querySelectorAll('button, .icon-btn, .story-ring.add, .v-check');
  targets.forEach(el => {
    if (el.id === 'auth-submit-btn' || el.dataset.svgDone) return;
    let html = el.innerHTML;
    let changed = false;
    for (const [emoji, path] of Object.entries(NEON_SVG_PATHS)) {
      if (html.includes(emoji)) {
        html = html.split(emoji).join(makeNeonSvg(path));
        changed = true;
      }
    }
    if (changed) {
      el.innerHTML = html;
      el.dataset.svgDone = '1';
    }
  });
}

let svgObserverTimer = null;
function scheduleSvgReplace() {
  if (svgObserverTimer) return;
  svgObserverTimer = setTimeout(() => {
    svgObserverTimer = null;
    replaceButtonEmojisWithNeonSvg();
  }, 150);
}

window.addEventListener('DOMContentLoaded', () => {
  initApp();
  replaceButtonEmojisWithNeonSvg();
  const observer = new MutationObserver(scheduleSvgReplace);
  observer.observe(document.body, { childList: true, subtree: true });
});
