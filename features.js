let selectedMsgForReaction = null;

const GIFTS_CATALOG = {
  1: { name: 'Синий бокс', price: 15, color: '#00b0ff', ribbon: '#ffd600' },
  2: { name: 'Изумрудный бокс', price: 25, color: '#00e676', ribbon: '#ffd600' },
  3: { name: 'Золотой VIP-бокс', price: 50, color: '#ffd600', ribbon: '#ff3b5c' }
};

function renderGiftBoxSvg(giftId, size = 44) {
  const g = GIFTS_CATALOG[giftId] || GIFTS_CATALOG[1];
  return `<svg width="${size}" height="${size}" viewBox="0 0 64 64" fill="none" style="filter:drop-shadow(0 0 6px ${g.color}88)">
    <rect x="12" y="26" width="40" height="30" rx="4" fill="${g.color}22" stroke="${g.color}" stroke-width="3"/>
    <rect x="8" y="18" width="48" height="10" rx="3" fill="${g.color}44" stroke="${g.color}" stroke-width="3"/>
    <line x1="32" y1="18" x2="32" y2="56" stroke="${g.ribbon}" stroke-width="4"/>
    <path d="M32 18C32 18 20 6 16 12C12 18 32 18 32 18Z" fill="${g.ribbon}44" stroke="${g.ribbon}" stroke-width="2.5"/>
    <path d="M32 18C32 18 44 6 48 12C52 18 32 18 32 18Z" fill="${g.ribbon}44" stroke="${g.ribbon}" stroke-width="2.5"/>
  </svg>`;
}

function isUserMuted() {
  if (!currentProfile || !currentProfile.muted_until) return false;
  return new Date(currentProfile.muted_until) > new Date();
}

function getMuteRemainingText(mutedUntil) {
  if (!mutedUntil) return '';
  const diff = new Date(mutedUntil) - new Date();
  if (diff <= 0) return '';
  const mins = Math.ceil(diff / 60000);
  if (mins < 60) return `${mins} мин.`;
  const hrs = Math.ceil(mins / 60);
  return `${hrs} ч.`;
}

async function selectChat(key) {
  document.getElementById('chat-header').style.display = 'flex';
  document.getElementById('input-bar').style.display = 'flex';
  ['header-bot-btn', 'header-verify-btn', 'header-invite-btn', 'header-reactions-btn', 'header-members-btn'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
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
      const { data: myMem } = await db.from('chat_members').select('role').eq('chat_id', c.id).eq('user_id', currentUser.id).maybeSingle();
      const isRoomAdmin = c.user1_id === currentUser.id || myMem?.role === 'admin' || currentUser.email === OWNER_EMAIL;

      activeChat = {
        type: c.chat_type,
        id: c.id,
        title: c.title,
        sub: `${count || 1} участн. • ${isCh ? 'Канал' : 'Группа'}`,
        avatar: c.avatar_url || (isCh ? '📢' : '👥'),
        verified: c.is_verified,
        inviteCode: c.invite_code,
        reactionsEnabled: c.reactions_enabled !== false,
        isRoomAdmin,
        ownerId: c.user1_id
      };

      if (isCh && !isRoomAdmin) document.getElementById('input-bar').style.display = 'none';
      if (c.is_private && c.invite_code) document.getElementById('header-invite-btn').style.display = 'inline-flex';
      if (currentUser.email === OWNER_EMAIL) showVerifyBtn(c.is_verified);

      const memBtn = document.getElementById('header-members-btn');
      if (memBtn) memBtn.style.display = 'inline-flex';

      const reactBtn = document.getElementById('header-reactions-btn');
      if (reactBtn && isRoomAdmin) {
        reactBtn.style.display = 'inline-flex';
        reactBtn.innerText = activeChat.reactionsEnabled ? '👍 Вкл' : '🚫 Реакц.';
      }
    } else if (c.is_support) {
      activeChat = { type: 'support', id: c.id, title: `Тикет: ${c.u1.username}`, sub: c.u1.email, avatar: '🛟', verified: false, otherUser: c.u1, reactionsEnabled: true };
    } else if (c.bot_id && c.bots) {
      activeChat = { type: 'bot', id: c.id, title: c.bots.name, sub: `@${c.bots.username}`, avatar: c.bots.avatar_url || '🤖', botData: c.bots, verified: c.bots.is_verified, reactionsEnabled: true };
      if (c.bots.owner_id === currentUser.id) { document.getElementById('header-bot-btn').style.display = 'inline-flex'; currentEditingBot = c.bots; }
      if (currentUser.email === OWNER_EMAIL) showVerifyBtn(c.bots.is_verified);
    } else {
      const o = c.u1.id === currentUser.id ? c.u2 : c.u1;
      activeChat = { type: 'direct', id: c.id, title: o.username, sub: 'Нажмите, чтобы открыть профиль', avatar: o.avatar_url || o.username.charAt(0).toUpperCase(), verified: false, otherUser: o, reactionsEnabled: true };
    }
    updateHeader();
    loadDbMessages(c.id);
  }
}

async function toggleRoomReactions() {
  if (!activeChat || !activeChat.isRoomAdmin) return;
  const next = !activeChat.reactionsEnabled;
  await db.from('chats').update({ reactions_enabled: next }).eq('id', activeChat.id);
  activeChat.reactionsEnabled = next;
  const reactBtn = document.getElementById('header-reactions-btn');
  if (reactBtn) reactBtn.innerText = next ? '👍 Вкл' : '🚫 Реакц.';
  alert(next ? 'Реакции в этой комнате включены!' : 'Реакции в этой комнате отключены.');
}

function onHeaderClick() {
  if (!activeChat) return;
  if (activeChat.otherUser) openUserProfile(activeChat.otherUser.id);
  else if (activeChat.type === 'group' || activeChat.type === 'channel') openRoomMembers();
}

async function openRoomMembers() {
  if (!activeChat || (activeChat.type !== 'group' && activeChat.type !== 'channel')) return;
  openModal('modal-members');
  const box = document.getElementById('members-list-box');
  box.innerHTML = 'Загрузка участников...';

  const { data: members } = await db.from('chat_members').select('*, profiles(id, username, avatar_url)').eq('chat_id', activeChat.id);
  document.getElementById('members-count-title').innerText = `Участники (${members?.length || 0})`;
  box.innerHTML = '';

  (members || []).forEach(m => {
    const u = m.profiles || { id: m.user_id, username: 'Участник' };
    const isCreator = u.id === activeChat.ownerId;
    const isAdm = m.role === 'admin' || isCreator;
    const badge = isCreator ? '<span class="badge">СОЗДАТЕЛЬ</span>' : (isAdm ? '<span class="badge">АДМИН</span>' : '');
    let actionBtn = '';
    if (activeChat.isRoomAdmin && !isCreator && u.id !== currentUser.id) {
      const nextRole = m.role === 'admin' ? 'member' : 'admin';
      const btnText = m.role === 'admin' ? 'Снять админа' : 'Сделать админом';
      actionBtn = `<button class="btn-outline" onclick="toggleMemberAdmin('${m.user_id}', '${nextRole}')">${btnText}</button>`;
    }
    box.innerHTML += `<div class="admin-row">
      <div style="cursor:pointer" onclick="closeModal('modal-members');openUserProfile('${u.id}')"><b>${escapeHtml(u.username)}</b> ${badge}</div>
      ${actionBtn}
    </div>`;
  });
}

async function toggleMemberAdmin(uid, nextRole) {
  await db.from('chat_members').update({ role: nextRole }).eq('chat_id', activeChat.id).eq('user_id', uid);
  openRoomMembers();
}

async function loadDbMessages(chatId) {
  const box = document.getElementById('messages-box');
  box.innerHTML = '';
  const { data: msgs } = await db.from('messages').select('*, profiles(username)').eq('chat_id', chatId).order('created_at', { ascending: true });
  if (msgs) msgs.forEach(m => appendMessageElement(m));
}

function renderReactionsHtml(msg) {
  const r = msg.reactions || {};
  const entries = Object.entries(r).filter(([, users]) => Array.isArray(users) && users.length > 0);
  if (!entries.length) return '';
  return `<div class="msg-reactions">` + entries.map(([emoji, users]) => {
    const isMine = users.includes(currentUser.id);
    return `<span class="reaction-chip ${isMine ? 'active' : ''}" onclick="event.stopPropagation();toggleMessageReaction('${msg.id}', '${emoji}')">${emoji} ${users.length}</span>`;
  }).join('') + `</div>`;
}

function appendMessageElement(m) {
  const box = document.getElementById('messages-box');
  const existing = document.getElementById(`msg-${m.id}`);
  const isOut = m.sender_id === currentUser.id && !m.is_bot;
  const div = existing || document.createElement('div');
  div.id = `msg-${m.id}`;
  div.className = `msg ${isOut ? 'out' : 'in'}`;

  const canReact = !activeChat || activeChat.reactionsEnabled !== false;
  if (canReact) {
    div.onclick = () => openReactionPicker(m.id);
  }

  const sender = !isOut ? (m.is_bot ? `🤖 ${activeChat?.title || 'Бот'}` : (m.profiles?.username || 'Участник')) : '';
  let media = '';
  if (m.media_url) {
    if (m.media_type === 'image') media = `<img src="${m.media_url}">`;
    if (m.media_type === 'video') media = `<video src="${m.media_url}" controls></video>`;
    if (m.media_type === 'audio') media = `<audio src="${m.media_url}" controls></audio>`;
  }
  const d = new Date(m.created_at);
  const time = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  const clickAttr = (!isOut && !m.is_bot) ? `onclick="event.stopPropagation();openUserProfile('${m.sender_id}')"` : '';

  div.innerHTML = `${sender ? `<div class="msg-sender" ${clickAttr}>${escapeHtml(sender)}</div>` : ''}${m.content ? `<div>${escapeHtml(m.content).replace(/\n/g, '<br>')}</div>` : ''}${media}${renderReactionsHtml(m)}<div class="msg-time">${time}</div>`;

  if (!existing) {
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
  }
}

function openReactionPicker(msgId) {
  if (activeChat && activeChat.reactionsEnabled === false) return;
  selectedMsgForReaction = msgId;
  openModal('modal-reactions');
}

async function applyPickedReaction(emoji) {
  closeModal('modal-reactions');
  if (!selectedMsgForReaction) return;
  await toggleMessageReaction(selectedMsgForReaction, emoji);
  selectedMsgForReaction = null;
}

async function toggleMessageReaction(msgId, emoji) {
  if (activeChat && activeChat.reactionsEnabled === false) return;
  const { data: msg } = await db.from('messages').select('reactions').eq('id', msgId).single();
  if (!msg) return;
  const reactions = msg.reactions || {};
  const list = Array.isArray(reactions[emoji]) ? reactions[emoji] : [];
  const idx = list.indexOf(currentUser.id);
  if (idx >= 0) list.splice(idx, 1);
  else list.push(currentUser.id);
  reactions[emoji] = list;
  await db.from('messages').update({ reactions }).eq('id', msgId);
}

function setupRealtime() {
  db.channel('rt-dblain').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, p => {
    const m = p.new;
    if (activeChat && activeChat.id === m.chat_id) appendMessageElement(m);
    if (m.sender_id !== currentUser.id || m.is_bot) {
      if (document.hidden || !activeChat || activeChat.id !== m.chat_id) showSystemNotification('D-BLAIN CHAT', m.content || 'Медиафайл');
    }
  }).on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages' }, p => {
    const m = p.new;
    if (activeChat && activeChat.id === m.chat_id) appendMessageElement(m);
  }).on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles' }, p => {
    if (p.new.id === currentUser.id) {
      currentProfile = p.new;
      if (p.new.is_banned) location.reload();
    }
  }).subscribe();
}

async function sendMessage() {
  const inp = document.getElementById('msg-input');
  const text = inp.value.trim();
  if (!text || !activeChat) return;

  if (activeChat.type !== 'bot_star' && isUserMuted()) {
    return alert(`Вы временно замучены модератором! Осталось: ${getMuteRemainingText(currentProfile.muted_until)}`);
  }

  inp.value = '';
  if (activeChat.type === 'bot_star') return handleBotStarCommand(text);

  const { error } = await db.from('messages').insert({ chat_id: activeChat.id, sender_id: currentUser.id, content: text, is_bot: false });
  if (error) return alert('Не удалось отправить: ' + error.message);

  // Начисление 1 Star Коина за каждые 10 сообщений
  const nextCount = (currentProfile?.msg_count || 0) + 1;
  const earnedCoin = nextCount % 10 === 0 ? 1 : 0;
  const nextCoins = (currentProfile?.star_coins || 0) + earnedCoin;
  currentProfile.msg_count = nextCount;
  currentProfile.star_coins = nextCoins;
  await db.from('profiles').update({ msg_count: nextCount, star_coins: nextCoins }).eq('id', currentUser.id);
  if (earnedCoin > 0) showSystemNotification('D-BLAIN STAR', 'Вы написали 10 сообщений и получили +1 ⭐ Star Коин!');

  if (activeChat.type === 'bot' && activeChat.botData) runUserPythonBot(activeChat.botData, text, activeChat.id);
}

async function openUserProfile(userId) {
  if (!userId || userId === currentUser.id) return;
  const { data: u } = await db.from('profiles').select('*').eq('id', userId).single();
  if (!u) return;
  viewingUser = u;
  document.getElementById('up-name').innerText = u.username + (u.is_moderator ? ' [MOD]' : '');
  document.getElementById('up-bio').innerText = u.bio || 'Нет описания';
  const bdayEl = document.getElementById('up-birthday');
  if (bdayEl) {
    bdayEl.style.display = u.birthday ? 'block' : 'none';
    bdayEl.innerText = u.birthday ? `🎂 Дата рождения: ${u.birthday}` : '';
  }
  document.getElementById('up-avatar').innerHTML = u.avatar_url ? `<img src="${u.avatar_url}">` : u.username.charAt(0).toUpperCase();

  // Загрузка витрины подарков пользователя
  const shelf = document.getElementById('up-gifts-shelf');
  if (shelf) {
    shelf.innerHTML = 'Загрузка подарков...';
    const { data: gifts } = await db.from('user_gifts').select('*').eq('to_user_id', u.id).order('created_at', { ascending: false });
    if (!gifts || !gifts.length) {
      shelf.innerHTML = '<span style="color:var(--muted);font-size:12px;">Пока нет подарков</span>';
    } else {
      shelf.innerHTML = gifts.map(g => {
        const info = GIFTS_CATALOG[g.gift_id] || GIFTS_CATALOG[1];
        return `<div class="shelf-gift-item">${renderGiftBoxSvg(g.gift_id, 34)}<span>${info.name}</span></div>`;
      }).join('');
    }
  }

  // Магазин отправки подарка этому пользователю
  const shop = document.getElementById('up-gift-shop');
  if (shop) {
    document.getElementById('my-coins-shop-label').innerText = `Ваши Star Коины: ${currentProfile?.star_coins || 0} ⭐`;
    shop.innerHTML = Object.entries(GIFTS_CATALOG).map(([gid, info]) => `
      <div class="gift-card" onclick="sendGiftToViewingUser(${gid})">
        ${renderGiftBoxSvg(gid, 42)}
        <div class="gift-title">${info.name}</div>
        <div class="gift-price">${info.price} ⭐</div>
      </div>
    `).join('');
  }

  const { data: blk } = await db.from('blocked_users').select('*').eq('blocker_id', currentUser.id).eq('blocked_id', u.id).maybeSingle();
  const blkBtn = document.getElementById('up-block-btn');
  blkBtn.innerText = blk ? 'Разблокировать пользователя' : 'Заблокировать (ЧС)';
  blkBtn.dataset.blocked = blk ? '1' : '0';

  const isStaff = currentUser.email === OWNER_EMAIL || currentProfile?.is_moderator;
  const modBox = document.getElementById('up-mod-actions');
  if (modBox) {
    modBox.style.display = (isStaff && u.email !== OWNER_EMAIL) ? 'flex' : 'none';
    const muteStatus = document.getElementById('up-mute-status');
    if (muteStatus) {
      const rem = getMuteRemainingText(u.muted_until);
      muteStatus.innerText = rem ? `🔇 Замучен (осталось ${rem})` : '🔊 Не в муте';
    }
  }

  const banBtn = document.getElementById('up-ban-btn');
  if (currentUser.email === OWNER_EMAIL && u.email !== OWNER_EMAIL) {
    banBtn.style.display = 'block';
    banBtn.innerText = u.is_banned ? 'Разбанить аккаунт' : 'Забанить аккаунт навсегда';
  } else banBtn.style.display = 'none';

  openModal('modal-user-profile');
}

async function sendGiftToViewingUser(giftId) {
  if (!viewingUser) return;
  const gift = GIFTS_CATALOG[giftId];
  if (!gift) return;
  const balance = currentProfile?.star_coins || 0;
  if (balance < gift.price) return alert(`Недостаточно Star Коинов! Нужно ${gift.price} ⭐, у вас ${balance} ⭐. Общайтесь в чатах (+1 ⭐ за 10 сообщений)!`);
  if (!confirm(`Подарить «${gift.name}» пользователю ${viewingUser.username} за ${gift.price} ⭐?`)) return;

  const nextBal = balance - gift.price;
  await db.from('profiles').update({ star_coins: nextBal }).eq('id', currentUser.id);
  currentProfile.star_coins = nextBal;
  await db.from('user_gifts').insert({ from_user_id: currentUser.id, to_user_id: viewingUser.id, gift_id: Number(giftId) });
  alert(`Подарок «${gift.name}» успешно отправлен!`);
  openUserProfile(viewingUser.id);
}

async function muteViewingUser(minutes) {
  if (!viewingUser) return;
  const isStaff = currentUser.email === OWNER_EMAIL || currentProfile?.is_moderator;
  if (!isStaff) return;

  const until = minutes > 0 ? new Date(Date.now() + minutes * 60000).toISOString() : null;
  await db.from('profiles').update({ muted_until: until }).eq('id', viewingUser.id);
  alert(minutes > 0 ? `Пользователь замучен на ${minutes} мин.` : 'Мут снят.');
  openUserProfile(viewingUser.id);
}

async function reportViewingUserToOwner() {
  if (!viewingUser) return;
  const reason = prompt(`Введите причину жалобы на ${viewingUser.username} для владельца:`);
  if (!reason || !reason.trim()) return;
  await db.from('reports').insert({ reporter_id: currentUser.id, target_user_id: viewingUser.id, reason: reason.trim() });
  alert('Жалоба отправлена владельцу D-BLAIN CHAT!');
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
  if (currentUser.email !== OWNER_EMAIL || !viewingUser) return;
  const nextBan = !viewingUser.is_banned;
  await db.from('profiles').update({ is_banned: nextBan }).eq('id', viewingUser.id);
  alert(nextBan ? 'Пользователь забанен!' : 'Бан снят.');
  openUserProfile(viewingUser.id);
}

function openSettings() {
  document.getElementById('set-username').value = currentProfile.username || '';
  document.getElementById('set-bio').value = currentProfile.bio || '';
  const bdayInp = document.getElementById('set-birthday');
  if (bdayInp) bdayInp.value = currentProfile.birthday || '';
  const coinsEl = document.getElementById('set-star-coins');
  if (coinsEl) coinsEl.innerText = `${currentProfile.star_coins || 0} ⭐ (сообщений: ${currentProfile.msg_count || 0})`;
  document.getElementById('set-avatar-preview').innerHTML = currentProfile.avatar_url ? `<img src="${currentProfile.avatar_url}">` : (currentProfile.username ? currentProfile.username.charAt(0).toUpperCase() : 'U');
  openModal('modal-settings');
}

async function saveProfile() {
  const username = document.getElementById('set-username').value.trim();
  const bio = document.getElementById('set-bio').value.trim();
  const birthday = document.getElementById('set-birthday')?.value || '';
  if (!username) return alert('Введите никнейм');
  const { error } = await db.from('profiles').upsert({ id: currentUser.id, email: currentUser.email, username, bio, birthday });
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

function openOwnerDashboard() {
  if (currentUser.email !== OWNER_EMAIL) return;
  openModal('modal-owner');
  loadAdminTab('users');
}

async function loadAdminTab(tab) {
  ['users', 'chats', 'bots', 'reports'].forEach(t => {
    const b = document.getElementById(`tab-${t}-btn`);
    if (b) b.className = tab === t ? 'btn' : 'btn-outline';
  });
  const box = document.getElementById('admin-content');
  box.innerHTML = 'Загрузка...';

  if (tab === 'users') {
    const { data } = await db.from('profiles').select('*').order('updated_at', { ascending: false });
    box.innerHTML = '';
    (data || []).forEach(u => {
      const isOwnerRow = u.email === OWNER_EMAIL;
      const banCls = u.is_banned ? 'btn' : 'btn-danger';
      const banTxt = u.is_banned ? 'Разбанить' : 'Забанить';
      const modCls = u.is_moderator ? 'btn' : 'btn-outline';
      const modTxt = u.is_moderator ? 'Снять мод.' : 'Модер';
      const modBadge = u.is_moderator ? ' <span class="badge">MOD</span>' : '';
      const ownerBadge = isOwnerRow ? ' <span class="badge">OWNER</span>' : '';

      box.innerHTML += `<div class="admin-row">
        <div>
          <b>${escapeHtml(u.username)}</b>${ownerBadge}${modBadge} • <b>${u.star_coins || 0} ⭐</b><br>
          <span style="color:var(--muted);font-size:11px">${escapeHtml(u.email)}</span>
        </div>
        <div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end;">
          <button class="btn-outline" onclick="adminGiveCoins('${u.id}', ${u.star_coins || 0})">+/- ⭐</button>
          ${!isOwnerRow ? `<button class="${modCls}" onclick="adminToggleMod('${u.id}', ${!u.is_moderator})">${modTxt}</button>` : ''}
          ${!isOwnerRow ? `<button class="${banCls}" onclick="adminToggleBan('${u.id}', ${!u.is_banned})">${banTxt}</button>` : ''}
        </div>
      </div>`;
    });
  } else if (tab === 'chats') {
    const { data } = await db.from('chats').select('*, u1:profiles!chats_user1_id_fkey(username), u2:profiles!chats_user2_id_fkey(username)').order('created_at', { ascending: false });
    box.innerHTML = '';
    (data || []).forEach(c => {
      const label = c.chat_type === 'direct'
        ? `ЛС: ${c.u1?.username || '?'} ↔ ${c.u2?.username || (c.is_support ? 'Поддержка' : 'Бот')}`
        : `${c.chat_type === 'channel' ? 'Канал' : 'Группа'}: ${c.title} (@${c.username})`;
      box.innerHTML += `<div class="admin-row"><div><b>${escapeHtml(label)}</b></div><button class="btn-outline" onclick="closeModal('modal-owner');selectChat('db_${c.id}')">Открыть</button></div>`;
    });
  } else if (tab === 'bots') {
    const { data } = await db.from('bots').select('*, profiles(username)');
    box.innerHTML = '';
    (data || []).forEach(b => {
      box.innerHTML += `<div class="admin-row"><div><b>${escapeHtml(b.name)}</b> (@${escapeHtml(b.username)})<br><span style="color:var(--muted);font-size:11px">Автор: ${escapeHtml(b.profiles?.username || '')}</span></div><button class="btn-outline" onclick="adminVerifyBot('${b.id}', ${!b.is_verified})">${b.is_verified ? 'Снять ✔' : 'Выдать ✔'}</button></div>`;
    });
  } else if (tab === 'reports') {
    const { data } = await db.from('reports').select('*, rep:profiles!reports_reporter_id_fkey(username), trg:profiles!reports_target_user_id_fkey(id, username)').order('created_at', { ascending: false });
    box.innerHTML = '';
    if (!data || !data.length) box.innerHTML = '<div style="color:var(--muted);text-align:center;">Жалоб пока нет</div>';
    (data || []).forEach(r => {
      box.innerHTML += `<div class="admin-row">
        <div>
          <b>На: ${escapeHtml(r.trg?.username || '?')}</b> (от мод. ${escapeHtml(r.rep?.username || '?')})<br>
          <span style="color:var(--text);font-size:12px">${escapeHtml(r.reason)}</span>
        </div>
        <div style="display:flex;gap:4px;">
          <button class="btn-outline" onclick="closeModal('modal-owner');openUserProfile('${r.trg?.id}')">Профиль</button>
          <button class="btn-danger" onclick="deleteReport('${r.id}')">✖</button>
        </div>
      </div>`;
    });
  }
}

async function adminGiveCoins(uid, currentCoins) {
  if (currentUser.email !== OWNER_EMAIL) return;
  const val = prompt(`Текущий баланс: ${currentCoins} ⭐.\nВведите новое количество Star Коинов (или +100 / -50):`);
  if (val === null || val.trim() === '') return;
  let next = currentCoins;
  const clean = val.trim();
  if (clean.startsWith('+')) next = currentCoins + parseInt(clean.slice(1), 10);
  else if (clean.startsWith('-')) next = Math.max(0, currentCoins - parseInt(clean.slice(1), 10));
  else next = Math.max(0, parseInt(clean, 10));

  if (isNaN(next)) return alert('Введите корректное число!');
  await db.from('profiles').update({ star_coins: next }).eq('id', uid);
  if (uid === currentUser.id) currentProfile.star_coins = next;
  loadAdminTab('users');
}

async function deleteReport(rid) {
  await db.from('reports').delete().eq('id', rid);
  loadAdminTab('reports');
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
    if (el.id === 'auth-submit-btn' || el.classList.contains('reaction-opt') || el.dataset.svgDone) return;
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

let svgDebounce = null;
window.addEventListener('DOMContentLoaded', () => {
  initApp();
  replaceButtonEmojisWithNeonSvg();
  const observer = new MutationObserver(() => {
    clearTimeout(svgDebounce);
    svgDebounce = setTimeout(replaceButtonEmojisWithNeonSvg, 150);
  });
  observer.observe(document.body, { childList: true, subtree: true });
});
