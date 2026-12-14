const {
  supabase, genId, getClientIp, getDeviceInfo,
  signToken, setAuthCookie, clearAuthCookie, getAuthUser,
  uploadToStorage, isIpBanned, getAppSettings
} = require('./_lib');

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  const ip = getClientIp(req);

  if (await isIpBanned(ip)) {
    return res.status(403).json({ ok: false, error: 'Your IP address has been banned.' });
  }

  const body = req.body || {};
  const action = req.query.action || body.action || '';

  if (action === 'signout') {
    clearAuthCookie(res);
    return res.json({ ok: true });
  }

  if (action === 'me') {
    const auth = getAuthUser(req);
    const settings = await getAppSettings();
    const maintenance = settings.maintenance?.enabled || false;
    const announcement = settings.announcement?.text || '';

    if (!auth) {
      return res.json({ ok: false, maintenance, announcement });
    }

    const { data: user } = await supabase.from('users').select('*').eq('id', auth.id).maybeSingle();
    if (!user || user.status === 'blocked') {
      clearAuthCookie(res);
      return res.json({ ok: false, error: user?.status === 'blocked' ? 'Account suspended by admin.' : 'Not found', maintenance, announcement });
    }

    await supabase.from('users').update({
      last_seen: Date.now(),
      ip_address: ip,
      device_info: getDeviceInfo(req)
    }).eq('id', user.id);

    const safeUser = { ...user };
    delete safeUser.password_plain;
    return res.json({ ok: true, user: safeUser, maintenance, announcement });
  }

  if (action === 'signup') {
    const username = (body.username || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
    const display_name = (body.display_name || '').trim();
    const password = (body.password || '').trim();
    const bio = (body.bio || '').trim().slice(0, 200);

    if (username.length < 3 || !display_name || password.length < 4) {
      return res.status(400).json({ ok: false, error: 'Username (min 3 chars), display name, and password (min 4 chars) required.' });
    }

    const { data: existing } = await supabase.from('users').select('id').eq('username', username).maybeSingle();
    if (existing) {
      return res.status(400).json({ ok: false, error: 'Username already taken.' });
    }

    let avatarUrl = '';
    if (body.avatar_base64) {
      try {
        avatarUrl = await uploadToStorage(body.avatar_base64, body.avatar_mime || 'image/jpeg', 'jpg', 'avatars');
      } catch (e) {
        return res.status(500).json({ ok: false, error: 'Avatar upload failed: ' + e.message });
      }
    }

    const newUser = {
      id: genId('u'),
      username,
      display_name,
      password_plain: password,
      bio,
      avatar: avatarUrl,
      status: 'active',
      last_seen: Date.now(),
      ip_address: ip,
      device_info: getDeviceInfo(req),
      created_at: Date.now()
    };

    const { error } = await supabase.from('users').insert(newUser);
    if (error) return res.status(500).json({ ok: false, error: error.message });

    const token = signToken({ id: newUser.id, username: newUser.username });
    setAuthCookie(res, token);
    const safeUser = { ...newUser };
    delete safeUser.password_plain;
    return res.json({ ok: true, user: safeUser });
  }

  if (action === 'signin') {
    const username = (body.username || '').trim().toLowerCase();
    const password = (body.password || '').trim();
    const { data: user } = await supabase.from('users').select('*').eq('username', username).maybeSingle();

    if (!user || user.password_plain !== password) {
      return res.status(401).json({ ok: false, error: 'Invalid username or password.' });
    }
    if (user.status === 'blocked') {
      return res.status(403).json({ ok: false, error: 'Your account has been suspended by admin.' });
    }

    await supabase.from('users').update({
      last_seen: Date.now(),
      ip_address: ip,
      device_info: getDeviceInfo(req)
    }).eq('id', user.id);

    const token = signToken({ id: user.id, username: user.username });
    setAuthCookie(res, token);
    const safeUser = { ...user };
    delete safeUser.password_plain;
    return res.json({ ok: true, user: safeUser });
  }

  const auth = getAuthUser(req);
  if (!auth) return res.status(401).json({ ok: false, error: 'Unauthorized' });

  if (action === 'update_profile') {
    const updates = {};
    if (body.display_name !== undefined) updates.display_name = body.display_name.trim();
    if (body.bio !== undefined) updates.bio = body.bio.trim().slice(0, 200);
    if (body.password && body.password.trim().length >= 4) updates.password_plain = body.password.trim();
    if (body.privacy_last_seen) updates.privacy_last_seen = body.privacy_last_seen;
    if (body.privacy_avatar) updates.privacy_avatar = body.privacy_avatar;
    if (body.wallpaper !== undefined) updates.wallpaper = body.wallpaper;
    if (body.avatar_base64) {
      updates.avatar = await uploadToStorage(body.avatar_base64, body.avatar_mime || 'image/jpeg', 'jpg', 'avatars');
    }
    if (Object.keys(updates).length > 0) {
      await supabase.from('users').update(updates).eq('id', auth.id);
    }
    return res.json({ ok: true });
  }

  if (action === 'delete_account') {
    await supabase.from('users').delete().eq('id', auth.id);
    clearAuthCookie(res);
    return res.json({ ok: true });
  }

  return res.status(400).json({ ok: false, error: 'Unknown action' });
};
