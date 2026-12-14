const {
  supabase, genId, getAuthUser, uploadToStorage
} = require('./_lib');

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  const auth = getAuthUser(req);
  if (!auth) return res.status(401).json({ ok: false, error: 'Unauthorized' });

  const body = req.body || {};
  const action = req.query.action || body.action || '';
  const uid = auth.id;
  const now = Date.now();

  if (action === 'inbox') {
    const [{ data: users }, { data: groups }, { data: msgs }, { data: signals }] = await Promise.all([
      supabase.from('users').select('id,username,display_name,bio,avatar,status,last_seen,privacy_last_seen,privacy_avatar').neq('id', uid).eq('status', 'active'),
      supabase.from('groups').select('*'),
      supabase.from('messages').select('*').or(`sender_id.eq.${uid},receiver_id.eq.${uid},is_group.eq.true`).order('created_at', { ascending: false }).limit(500),
      supabase.from('signals').select('*').eq('to_id', uid).gt('created_at', now - 45000).order('created_at', { ascending: true })
    ]);

    const myGroups = (groups || []).filter(g => (g.members || []).includes(uid));
    const myGroupIds = new Set(myGroups.map(g => g.id));

    const validMsgs = (msgs || []).filter(m => {
      if (m.expires_at > 0 && m.expires_at < now) return false;
      if ((m.deleted_for || []).includes(uid)) return false;
      if (m.is_group && !myGroupIds.has(m.receiver_id)) return false;
      return true;
    });

    const threads = [];
    (users || []).forEach(u => {
      const pairMsgs = validMsgs.filter(m => !m.is_group && ((m.sender_id === uid && m.receiver_id === u.id) || (m.sender_id === u.id && m.receiver_id === uid)));
      const last = pairMsgs[0] || null;
      const unread = pairMsgs.filter(m => m.sender_id === u.id && !(m.seen_by || []).includes(uid)).length;
      const online = (now - (u.last_seen || 0)) < 60000;
      threads.push({
        id: u.id,
        is_group: false,
        name: u.display_name,
        username: u.username,
        bio: u.bio || '',
        avatar: u.privacy_avatar === 'nobody' ? '' : u.avatar,
        online: u.privacy_last_seen === 'nobody' ? false : online,
        last_seen: u.privacy_last_seen === 'nobody' ? 0 : u.last_seen,
        last_msg: last ? (last.type === 'text' ? last.content : `[${last.type.toUpperCase()}]`) : 'Tap to start chatting',
        last_time: last ? last.created_at : 0,
        unread
      });
    });

    myGroups.forEach(g => {
      const gMsgs = validMsgs.filter(m => m.is_group && m.receiver_id === g.id);
      const last = gMsgs[0] || null;
      const unread = gMsgs.filter(m => m.sender_id !== uid && !(m.seen_by || []).includes(uid)).length;
      threads.push({
        id: g.id,
        is_group: true,
        name: g.name,
        avatar: g.avatar,
        online: true,
        last_msg: last ? (last.type === 'text' ? last.content : `[${last.type.toUpperCase()}]`) : 'Group created',
        last_time: last ? last.created_at : g.created_at,
        unread,
        invite_code: g.invite_code,
        members: g.members || []
      });
    });

    threads.sort((a, b) => (b.last_time || 0) - (a.last_time || 0));
    return res.json({ ok: true, threads, signals: signals || [] });
  }

  if (action === 'thread') {
    const peerId = req.query.peer_id || body.peer_id;
    const isGroup = req.query.is_group === '1' || body.is_group === true;
    if (!peerId) return res.status(400).json({ ok: false, error: 'peer_id required' });

    let peer = null;
    if (isGroup) {
      const { data: g } = await supabase.from('groups').select('*').eq('id', peerId).maybeSingle();
      peer = g;
    } else {
      const { data: u } = await supabase.from('users').select('id,username,display_name,bio,avatar,last_seen,privacy_last_seen,privacy_avatar').eq('id', peerId).maybeSingle();
      if (u) {
        u.online = u.privacy_last_seen === 'nobody' ? false : (now - (u.last_seen || 0)) < 60000;
        if (u.privacy_avatar === 'nobody') u.avatar = '';
      }
      peer = u;
    }

    let query = supabase.from('messages').select('*').order('created_at', { ascending: true }).limit(250);
    if (isGroup) {
      query = query.eq('is_group', true).eq('receiver_id', peerId);
    } else {
      query = query.eq('is_group', false).or(`and(sender_id.eq.${uid},receiver_id.eq.${peerId}),and(sender_id.eq.${peerId},receiver_id.eq.${uid})`);
    }

    const [{ data: msgs }, { data: sigs }] = await Promise.all([
      query,
      supabase.from('signals').select('*').eq('to_id', uid).gt('created_at', now - 15000).order('created_at', { ascending: true })
    ]);

    const visible = (msgs || []).filter(m => {
      if (m.expires_at > 0 && m.expires_at < now) return false;
      if ((m.deleted_for || []).includes(uid)) return false;
      return true;
    });

    // Mark unseen messages as seen
    const toMark = visible.filter(m => m.sender_id !== uid && !(m.seen_by || []).includes(uid));
    for (const m of toMark) {
      const nextSeen = [...(m.seen_by || []), uid];
      await supabase.from('messages').update({ seen_by: nextSeen }).eq('id', m.id);
      m.seen_by = nextSeen;
    }

    const typingSig = (sigs || []).find(s => s.from_id === peerId && (s.type === 'typing' || s.type === 'recording'));
    const callSigs = (sigs || []).filter(s => s.type.startsWith('call_'));

    return res.json({
      ok: true,
      peer,
      messages: visible,
      typing: typingSig ? typingSig.type : null,
      call_signals: callSigs
    });
  }

  if (action === 'send') {
    const peerId = body.peer_id;
    const isGroup = !!body.is_group;
    const type = body.type || 'text';
    const content = (body.content || '').trim();
    const replyTo = body.reply_to || '';
    const ttl = parseInt(body.disappearing_ttl || 0, 10);

    let mediaUrl = body.media_url || '';
    if (body.media_base64) {
      try {
        mediaUrl = await uploadToStorage(body.media_base64, body.media_mime || 'application/octet-stream', body.media_ext || 'bin', 'media');
      } catch (e) {
        return res.status(500).json({ ok: false, error: 'Upload failed: ' + e.message });
      }
    }

    const msg = {
      id: genId('m'),
      sender_id: uid,
      receiver_id: peerId,
      is_group: isGroup,
      type,
      content,
      media_url: mediaUrl,
      reply_to: replyTo,
      reactions: {},
      seen_by: [uid],
      deleted_for: [],
      poll_data: body.poll_data || null,
      expires_at: ttl > 0 ? now + ttl * 1000 : 0,
      created_at: now
    };

    const { error } = await supabase.from('messages').insert(msg);
    if (error) return res.status(500).json({ ok: false, error: error.message });
    return res.json({ ok: true, message: msg });
  }

  if (action === 'react') {
    const { message_id, emoji } = body;
    const { data: m } = await supabase.from('messages').select('reactions').eq('id', message_id).maybeSingle();
    if (!m) return res.status(404).json({ ok: false });
    const reactions = m.reactions || {};
    if (reactions[uid] === emoji) delete reactions[uid];
    else reactions[uid] = emoji;
    await supabase.from('messages').update({ reactions }).eq('id', message_id);
    return res.json({ ok: true, reactions });
  }

  if (action === 'delete_msgs') {
    const ids = body.ids || [];
    const forEveryone = !!body.for_everyone;
    for (const id of ids) {
      const { data: m } = await supabase.from('messages').select('*').eq('id', id).maybeSingle();
      if (!m) continue;
      if (forEveryone && m.sender_id === uid) {
        await supabase.from('messages').delete().eq('id', id);
      } else {
        const nextDel = [...new Set([...(m.deleted_for || []), uid])];
        await supabase.from('messages').update({ deleted_for: nextDel }).eq('id', id);
      }
    }
    return res.json({ ok: true });
  }

  if (action === 'vote_poll') {
    const { message_id, option_index } = body;
    const { data: m } = await supabase.from('messages').select('poll_data').eq('id', message_id).maybeSingle();
    if (!m || !m.poll_data) return res.status(404).json({ ok: false });
    const poll = m.poll_data;
    poll.options.forEach((opt, idx) => {
      opt.votes = (opt.votes || []).filter(v => v !== uid);
      if (idx === option_index) opt.votes.push(uid);
    });
    await supabase.from('messages').update({ poll_data: poll }).eq('id', message_id);
    return res.json({ ok: true, poll_data: poll });
  }

  if (action === 'typing') {
    const { to_id, status_type } = body;
    await supabase.from('signals').delete().eq('from_id', uid).eq('to_id', to_id).in('type', ['typing', 'recording']);
    if (status_type) {
      await supabase.from('signals').insert({
        id: genId('sig'),
        from_id: uid,
        to_id,
        type: status_type,
        created_at: now
      });
    }
    return res.json({ ok: true });
  }

  if (action === 'create_group') {
    const name = (body.name || '').trim();
    const members = [...new Set([uid, ...(body.members || [])])];
    if (!name) return res.status(400).json({ ok: false, error: 'Group name required' });
    const grp = {
      id: genId('grp'),
      name,
      created_by: uid,
      members,
      admins: [uid],
      invite_code: Math.random().toString(36).substring(2, 10).toUpperCase(),
      created_at: now
    };
    await supabase.from('groups').insert(grp);
    return res.json({ ok: true, group: grp });
  }

  if (action === 'join_group') {
    const code = (body.invite_code || '').trim().toUpperCase();
    const { data: g } = await supabase.from('groups').select('*').eq('invite_code', code).maybeSingle();
    if (!g) return res.status(404).json({ ok: false, error: 'Invalid invite code' });
    const members = [...new Set([...(g.members || []), uid])];
    await supabase.from('groups').update({ members }).eq('id', g.id);
    return res.json({ ok: true, group: g });
  }

  if (action === 'report') {
    await supabase.from('reports').insert({
      id: genId('rep'),
      reporter_id: uid,
      target_id: body.target_id,
      message_id: body.message_id || '',
      reason: (body.reason || 'Inappropriate content').slice(0, 300),
      status: 'open',
      created_at: now
    });
    return res.json({ ok: true });
  }

  if (action === 'signal') {
    const { to_id, type, payload } = body;
    await supabase.from('signals').insert({
      id: genId('csig'),
      from_id: uid,
      to_id,
      type, // e.g., call_offer, call_answer, call_ice, call_hangup, call_reject
      payload: payload || {},
      created_at: now
    });
    return res.json({ ok: true });
  }

  if (action === 'log_call') {
    const { callee_id, call_type, duration_sec } = body;
    await supabase.from('call_logs').insert({
      id: genId('call'),
      caller_id: uid,
      callee_id,
      call_type: call_type || 'audio',
      duration_sec: parseInt(duration_sec || 0, 10),
      status: 'ended',
      created_at: now
    });
    const mins = Math.floor((duration_sec || 0) / 60);
    const secs = (duration_sec || 0) % 60;
    const durText = `${mins}:${secs.toString().padStart(2, '0')}`;
    await supabase.from('messages').insert({
      id: genId('m'),
      sender_id: uid,
      receiver_id: callee_id,
      is_group: false,
      type: 'call_log',
      content: `${call_type === 'video' ? 'Video' : 'Audio'} Call • ${durText}`,
      seen_by: [uid],
      created_at: now
    });
    return res.json({ ok: true });
  }

  return res.status(400).json({ ok: false, error: 'Unknown action' });
};
