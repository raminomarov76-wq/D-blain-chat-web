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
    if (currentUser.email === OWNER_EMAIL) {
      const btn = document.getElementById('owner-panel-btn');
      if (btn) btn.style.display = 'flex';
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
    is_moderator: false,
    birthday: '',
    muted_until: null,
    msg_count: 0,
    star_coins: 0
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
  if (!bar) return;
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
  if (!list) return;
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

async function openSupportChat() {
  document.getElementById('chat-header').style.display = 'flex';
  document.getElementById('input-bar').style.display = 'flex';
  ['header-bot-btn', 'header-verify-btn', 'header-invite-btn', 'header-reactions-btn'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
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

async function uploadMediaFile(inp) {
  const file = inp.files[0];
  if (!file || !activeChat || activeChat.type === 'bot_star') return;
  if (typeof isUserMuted === 'function' && isUserMuted()) return alert('Вы временно замучены и не можете отправлять файлы.');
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
  if (typeof isUserMuted === 'function' && isUserMuted()) return alert('Вы временно замучены и не можете записывать голосовые.');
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
    user1_id: currentUser.id, chat_type: newRoomType, title, username, is_private: newRoomPrivate, invite_code: inviteCode, reactions_enabled: true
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

function copyInviteCode() {
  if (activeChat && activeChat.inviteCode) {
    navigator.clipboard?.writeText(activeChat.inviteCode);
    alert('Код приглашения в частный чат:\n' + activeChat.inviteCode + '\n\nОтправьте этот код другу — он сможет ввести его в поиск.');
  }
}

function showVerifyBtn(isVer) {
  const b = document.getElementById('header-verify-btn');
  if (!b) return;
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

function openModal(id) { const el = document.getElementById(id); if (el) el.style.display = 'flex'; }
function closeModal(id) { const el = document.getElementById(id); if (el) el.style.display = 'none'; }
function nowTime() { const d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
function escapeHtml(s) { return s ? String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') : ''; }
