// D-BLAIN CHAT WEB - Модуль расширенных функций (Темы, Реакции, Подарки, Star Коины, Модерация)

let selectedMsgIdForReaction = null;

const GIFT_CATALOG = {
  1: { name: 'Синий бокс', price: 15, color: '#38bdf8' },
  2: { name: 'Изумрудный бокс', price: 25, color: '#10b981' },
  3: { name: 'Золотой VIP бокс', price: 50, color: '#facc15' }
};

function renderGiftSvg(color, size = 28) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="13" rx="2"/><path d="M12 8v13M3 12h18M12 8c-2-3-5-3-5 0s5 0 5 0zm0 0c2-3 5-3 5 0s-5 0-5 0z"/></svg>`;
}

// === СМЕНА И СОХРАНЕНИЕ ТЕМЫ ИНТЕРФЕЙСА ===
function setAppTheme(theme) {
  const valid = ['dark', 'light', 'glass'];
  const chosen = valid.includes(theme) ? theme : 'dark';
  document.body.setAttribute('data-theme', chosen);
  localStorage.setItem('dblain_theme', chosen);

  valid.forEach(t => {
    const el = document.getElementById('theme-opt-' + t);
    if (el) {
      if (t === chosen) el.classList.add('active');
      else el.classList.remove('active');
    }
  });
}

(function initSavedTheme() {
  const saved = localStorage.getItem('dblain_theme') || 'dark';
  setAppTheme(saved);
})();

// === НАСТРОЙКИ ПРОФИЛЯ, ДАТА РОЖДЕНИЯ И STAR КОИНЫ ===
async function openSettings() {
  if (!currentProfile) await loadUserProfile();
  setAppTheme(localStorage.getItem('dblain_theme') || 'dark');
  document.getElementById('set-username').value = currentProfile.username || '';
  document.getElementById('set-bio').value = currentProfile.bio || '';
  document.getElementById('set-birthday').value = currentProfile.birthday || '';
  document.getElementById('set-star-coins').innerText = `${currentProfile.star_coins || 0} ⭐`;

  const { data: gifts } = await db.from('user_gifts').select('*').eq('to_user_id', currentUser.id).order('created_at', { ascending: false });
  const box = document.getElementById('my-gifts-box');
  if (!gifts || gifts.length === 0) {
    box.innerHTML = '<span style="font-size:12px;color:var(--muted);">Пока нет подарков</span>';
  } else {
    box.innerHTML = gifts.map(g => {
      const info = GIFT_CATALOG[g.gift_id] || GIFT_CATALOG[1];
      return `<div title="${info.name}" style="display:flex;flex-direction:column;align-items:center;padding:4px 8px;background:var(--surface);border-radius:10px;border:1px solid var(--border);">${renderGiftSvg(info.color, 24)}<span style="font-size:10px;color:var(--muted);">${info.name}</span></div>`;
    }).join('');
  }
  openModal('modal-settings');
}

async function saveSettings() {
  const username = document.getElementById('set-username').value.trim();
  const bio = document.getElementById('set-bio').value.trim();
  const birthday = document.getElementById('set-birthday').value;
  if (!username) return alert('Введите имя пользователя!');

  let avatar_url = currentProfile.avatar_url;
  const file = document.getElementById('set-avatar-file').files[0];
  if (file) {
    const ext = file.name.split('.').pop() || 'jpg';
    const path = `avatars/${currentUser.id}_${Date.now()}.${ext}`;
    const { error } = await db.storage.from('chat-media').upload(path, file, { upsert: true });
    if (!error) {
      const { data: { publicUrl } } = db.storage.from('chat-media').getPublicUrl(path);
      avatar_url = publicUrl;
    }
  }

  await db.from('profiles').update({ username, bio, birthday, avatar_url, updated_at: new Date().toISOString() }).eq('id', currentUser.id);
  await loadUserProfile();
  closeModal('modal-settings');
  loadChatList();
  alert('Настройки сохранены!');
}

// Начисление +1 Star Коина за каждые 10 сообщений
async function incrementMessageAndStarCoins() {
  if (!currentProfile) return;
  const nextCount = (currentProfile.msg_count || 0) + 1;
  let nextCoins = currentProfile.star_coins || 0;
  if (nextCount % 10 === 0) {
    nextCoins += 1;
  }
  currentProfile.msg_count = nextCount;
  currentProfile.star_coins = nextCoins;
  await db.from('profiles').update({ msg_count: nextCount, star_coins: nextCoins }).eq('id', currentUser.id);
}

// === ПРОФИЛЬ ПОЛЬЗОВАТЕЛЯ, ПОДАРКИ, МУТ И ЖАЛОБЫ ===
async function openUserProfile(userId) {
  if (!userId || userId === currentUser.id) return;
  const { data: u } = await db.from('profiles').select('*').eq('id', userId).single();
  if (!u) return;
  viewingUser = u;
  document.getElementById('up-name').innerText = u.username;
  document.getElementById('up-bio').innerText = u.bio || 'Нет описания';
  document.getElementById('up-birthday').innerText = u.birthday ? `🎂 Дата рождения: ${u.birthday}` : '';
  document.getElementById('up-avatar').innerHTML = u.avatar_url ? `<img src="${u.avatar_url}">` : u.username.charAt(0).toUpperCase();
  document.getElementById('up-my-coins').innerText = currentProfile?.star_coins || 0;

  const { data: gifts } = await db.from('user_gifts').select('*').eq('to_user_id', u.id).order('created_at', { ascending: false });
  const gBox = document.getElementById('up-gifts-box');
  if (!gifts || gifts.length === 0) {
    gBox.innerHTML = '<span style="font-size:12px;color:var(--muted);">Подарков пока нет</span>';
  } else {
    gBox.innerHTML = gifts.map(g => {
      const info = GIFT_CATALOG[g.gift_id] || GIFT_CATALOG[1];
      return `<div title="${info.name}" style="display:flex;flex-direction:column;align-items:center;padding:4px 8px;background:var(--surface);border-radius:10px;border:1px solid var(--border);">${renderGiftSvg(info.color, 24)}<span style="font-size:10px;color:var(--muted);">${info.name}</span></div>`;
    }).join('');
  }

  const isStaff = currentUser.email === OWNER_EMAIL || currentProfile?.is_moderator;
  const staffBox = document.getElementById('up-staff-tools');
  staffBox.style.display = isStaff ? 'flex' : 'none';
  const repBtn = document.getElementById('up-report-btn');
  if (repBtn) repBtn.style.display = (currentProfile?.is_moderator && currentUser.email !== OWNER_EMAIL) ? 'block' : 'none';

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

async function sendGiftToUser(giftId) {
  if (!viewingUser) return;
  const gift = GIFT_CATALOG[giftId];
  if (!gift) return;
  await loadUserProfile();
  const balance = currentProfile.star_coins || 0;
  if (balance < gift.price) {
    return alert(`Недостаточно Star Коинов! Нужно ${gift.price} ⭐, у вас ${balance} ⭐. Общайтесь в чатах (+1 ⭐ за каждые 10 сообщений).`);
  }
  if (!confirm(`Подарить «${gift.name}» за ${gift.price} ⭐ пользователю ${viewingUser.username}?`)) return;

  const newBalance = balance - gift.price;
  await db.from('profiles').update({ star_coins: newBalance }).eq('id', currentUser.id);
  await db.from('user_gifts').insert({ from_user_id: currentUser.id, to_user_id: viewingUser.id, gift_id: giftId });
  currentProfile.star_coins = newBalance;
  alert(`Подарок «${gift.name}» успешно отправлен!`);
  openUserProfile(viewingUser.id);
}

async function muteUserMinutes(mins) {
  if (!viewingUser) return;
  const isStaff = currentUser.email === OWNER_EMAIL || currentProfile?.is_moderator;
  if (!isStaff) return;

  const muted_until = mins > 0 ? new Date(Date.now() + mins * 60000).toISOString() : null;
  await db.from('profiles').update({ muted_until }).eq('id', viewingUser.id);
  alert(mins > 0 ? `Пользователь ${viewingUser.username} замучен на ${mins} мин.` : `Мут с пользователя ${viewingUser.username} снят.`);
}

async function reportUserToOwner() {
  if (!viewingUser) return;
  const reason = prompt(`Укажите причину жалобы на ${viewingUser.username} для владельца:`);
  if (!reason || !reason.trim()) return;
  await db.from('reports').insert({
    reporter_id: currentUser.id,
    target_user_id: viewingUser.id,
    reason: reason.trim()
  });
  alert('Жалоба отправлена владельцу D-BLAIN CHAT WEB!');
}

// === РЕАКЦИИ НА СООБЩЕНИЯ ===
function openReactionPicker(msgId) {
  if (activeChat && (activeChat.type === 'group' || activeChat.type === 'channel') && activeChat.reactionsEnabled === false) {
    return;
  }
  selectedMsgIdForReaction = msgId;
  openModal('modal-reactions');
}

async function applyReaction(emoji) {
  if (!selectedMsgIdForReaction) return;
  const { data: msg } = await db.from('messages').select('reactions').eq('id', selectedMsgIdForReaction).single();
  if (!msg) return;

  const reactions = msg.reactions || {};
  const users = Array.isArray(reactions[emoji]) ? reactions[emoji] : [];
  const idx = users.indexOf(currentUser.id);
  if (idx >= 0) users.splice(idx, 1);
  else users.push(currentUser.id);

  if (users.length === 0) delete reactions[emoji];
  else reactions[emoji] = users;

  await db.from('messages').update({ reactions }).eq('id', selectedMsgIdForReaction);
  closeModal('modal-reactions');
  if (activeChat && activeChat.id) loadDbMessages(activeChat.id);
}

async function toggleRoomReactions() {
  if (!activeChat || !activeChat.id) return;
  const nextState = !(activeChat.reactionsEnabled !== false);
  await db.from('chats').update({ reactions_enabled: nextState }).eq('id', activeChat.id);
  activeChat.reactionsEnabled = nextState;
  const btn = document.getElementById('header-react-toggle-btn');
  if (btn) btn.innerText = nextState ? '👍 Вкл' : '👍 Выкл';
}

// === УЧАСТНИКИ И АДМИНЫ ГРУППЫ / КАНАЛА ===
async function openRoomMembers() {
  if (!activeChat || !activeChat.id) return;
  const { data: chat } = await db.from('chats').select('*').eq('id', activeChat.id).single();
  const { data: members } = await db.from('chat_members').select('*, profiles(id, username, avatar_url)').eq('chat_id', activeChat.id);

  const list = document.getElementById('rm-members-list');
  const count = (members || []).length;
  document.getElementById('rm-modal-title').innerText = `👥 Участники (${count})`;
  list.innerHTML = '';

  const isCreator = chat && chat.user1_id === currentUser.id;
  (members || []).forEach(m => {
    const u = m.profiles;
    if (!u) return;
    const isOwnerRoom = chat && u.id === chat.user1_id;
    const isAdmin = m.role === 'admin' || isOwnerRoom;
    const roleTag = isOwnerRoom ? '<span class="badge">СОЗДАТЕЛЬ</span>' : (m.role === 'admin' ? '<span class="badge">АДМИН</span>' : '');
    const adminBtn = (isCreator && !isOwnerRoom)
      ? `<button class="btn-outline" onclick="toggleMemberAdmin('${m.id}', '${m.role === 'admin' ? 'member' : 'admin'}')">${m.role === 'admin' ? 'Снять админа' : 'Сделать админом'}</button>`
      : '';
    list.innerHTML += `
      <div class="admin-row">
        <div style="cursor:pointer;" onclick="closeModal('modal-room-members');openUserProfile('${u.id}')">
          <b>${escapeHtml(u.username)}</b> ${roleTag}
        </div>
        ${adminBtn}
      </div>`;
  });

  openModal('modal-room-members');
}

async function toggleMemberAdmin(memberRowId, newRole) {
  await db.from('chat_members').update({ role: newRole }).eq('id', memberRowId);
  openRoomMembers();
}

// === ПАНЕЛЬ ВЛАДЕЛЬЦА (ЮЗЕРЫ, ЧАТЫ, БОТЫ, ЖАЛОБЫ, ВЫДАЧА STAR КОИНОВ) ===
async function loadAdminTab(tab) {
  ['users', 'chats', 'bots', 'reports'].forEach(t => {
    const b = document.getElementById(`tab-${t}-btn`);
    if (b) b.className = t === tab ? 'btn' : 'btn-outline';
  });
  const box = document.getElementById('admin-content');
  box.innerHTML = 'Загрузка...';

  if (tab === 'users') {
    const { data } = await db.from('profiles').select('*').order('updated_at', { ascending: false });
    box.innerHTML = '';
    (data || []).forEach(u => {
      const isMeOwner = u.email === OWNER_EMAIL;
      const banCls = u.is_banned ? 'btn' : 'btn-danger';
      const banTxt = u.is_banned ? 'Разбанить' : 'Забанить';
      const modCls = u.is_moderator ? 'btn' : 'btn-outline';
      const modTxt = u.is_moderator ? 'Снять мод.' : 'Модератор';
      const modBadge = u.is_moderator ? ' <span class="badge">MOD</span>' : '';

      box.innerHTML += `
        <div class="admin-row" style="flex-direction:column;align-items:stretch;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <div>
              <b>${escapeHtml(u.username)}</b>${modBadge} <span style="color:var(--accent);font-size:12px;">(${u.star_coins || 0} ⭐)</span><br>
              <span style="color:var(--muted);font-size:11px">${escapeHtml(u.email)}</span>
            </div>
            <button class="btn-outline" onclick="adminGiveCoins('${u.id}', '${escapeHtml(u.username)}', ${u.star_coins || 0})">⭐ Коины</button>
          </div>
          ${!isMeOwner ? `
          <div style="display:flex;gap:5px;flex-wrap:wrap;justify-content:flex-end;margin-top:6px;">
            <button class="${modCls}" onclick="adminToggleMod('${u.id}', ${!u.is_moderator})">${modTxt}</button>
            <button class="${banCls}" onclick="adminToggleBan('${u.id}', ${!u.is_banned})">${banTxt}</button>
          </div>` : ''}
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
  } else if (tab === 'reports') {
    const { data } = await db.from('reports').select('*, rep:profiles!reports_reporter_id_fkey(username), tgt:profiles!reports_target_user_id_fkey(id, username)').order('created_at', { ascending: false });
    box.innerHTML = '';
    if (!data || data.length === 0) {
      box.innerHTML = '<div style="color:var(--muted);font-size:13px;text-align:center;">Жалоб пока нет</div>';
      return;
    }
    data.forEach(r => {
      box.innerHTML += `
        <div class="admin-row" style="flex-direction:column;align-items:stretch;">
          <div><b>На: ${escapeHtml(r.tgt?.username || '?')}</b> <span style="font-size:11px;color:var(--muted);">(от мод. ${escapeHtml(r.rep?.username || '?')})</span></div>
          <div style="font-size:13px;margin:4px 0;">${escapeHtml(r.reason)}</div>
          <div style="display:flex;gap:6px;justify-content:flex-end;">
            <button class="btn-outline" onclick="closeModal('modal-owner');openUserProfile('${r.tgt?.id}')">Профиль</button>
            <button class="btn-danger" onclick="deleteReport('${r.id}')">Удалить</button>
          </div>
        </div>`;
    });
  }
}

async function adminGiveCoins(uid, username, currentCoins) {
  if (currentUser.email !== OWNER_EMAIL) return;
  const val = prompt(`Сколько Star Коинов начислить пользователю ${username}? (Сейчас: ${currentCoins} ⭐. Можно ввести отрицательное число для списания):`, '50');
  if (val === null) return;
  const delta = parseInt(val, 10);
  if (isNaN(delta)) return alert('Введите целое число!');
  const nextCoins = Math.max(0, currentCoins + delta);
  await db.from('profiles').update({ star_coins: nextCoins }).eq('id', uid);
  if (uid === currentUser.id) currentProfile.star_coins = nextCoins;
  loadAdminTab('users');
}

async function deleteReport(id) {
  await db.from('reports').delete().eq('id', id);
  loadAdminTab('reports');
}

// === НЕОНОВЫЕ SVG-ИКОНКИ ===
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
  '🤖': 'M12 2v4M5 8h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zM9 13v2M15 13v2',
  '📢': 'M18 8A6 6 0 0 0 6 8v8a6 6 0 0 0 12 0V8zM2 12h4M18 12h4',
  '🌐': 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z',
  '🔒': 'M19 11H5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2zM7 11V7a5 5 0 0 1 10 0v4',
  '💾': 'M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2zM17 21v-8H7v8M7 3v5h8',
  '✅': 'M20 6L9 17l-5-5',
  '🔓': 'M19 11H5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2zM7 11V7a5 5 0 0 1 9.9-1'
};

function makeNeonSvg(pathData) {
  return `<svg class="neon-svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${pathData}"/></svg>`;
}

let svgTimer = null;
function replaceButtonEmojisWithNeonSvg() {
  const targets = document.querySelectorAll('button, .icon-btn, .story-ring.add, .v-check');
  targets.forEach(el => {
    if (el.id === 'auth-submit-btn' || el.classList.contains('reaction-choice')) return;
    let html = el.innerHTML;
    let changed = false;
    for (const [emoji, path] of Object.entries(NEON_SVG_PATHS)) {
      if (html.includes(emoji)) {
        html = html.split(emoji).join(makeNeonSvg(path));
        changed = true;
      }
    }
    if (changed) el.innerHTML = html;
  });
}

window.addEventListener('DOMContentLoaded', () => {
  setTimeout(replaceButtonEmojisWithNeonSvg, 150);
  const observer = new MutationObserver(() => {
    clearTimeout(svgTimer);
    svgTimer = setTimeout(replaceButtonEmojisWithNeonSvg, 150);
  });
  observer.observe(document.body, { childList: true, subtree: true });
});
