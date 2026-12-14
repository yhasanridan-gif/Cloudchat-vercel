const { supabase, ADMIN_PASSCODE, getAppSettings } = require('./_lib');

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  const body = req.body || {};
  const passcode = req.headers['x-admin-passcode'] || body.passcode || '';

  if (passcode !== ADMIN_PASSCODE) {
    return res.status(401).json({ ok: false, error: 'Invalid admin passcode' });
  }

  const action = req.query.action || body.action || 'dashboard';

  if (action === 'login') {
    return res.json({ ok: true });
  }

  if (action === 'dashboard') {
    const [{ data: users }, { data: groups }, { data: reports }, { data: call_logs }, { data: banned_ips }, settings] = await Promise.all([
      supabase.from('users').select('*').order('created_at', { ascending: false }),
      supabase.from('groups').select('*').order('created_at', { ascending: false }),
      supabase.from('reports').select('*').order('created_at', { ascending: false }),
      supabase.from('call_logs').select('*').order('created_at', { ascending: false }).limit(200),
      supabase.from('banned_ips').select('*').order('created_at', { ascending: false }),
      getAppSettings()
    ]);
    return res.json({
      ok: true,
      users: users || [],
      groups: groups || [],
      reports: reports || [],
      call_logs: call_logs || [],
      banned_ips: banned_ips || [],
      settings
    });
  }

  if (action === 'user_messages') {
    const uid = body.user_id || req.query.user_id;
    const { data: msgs } = await supabase.from('messages').select('*').or(`sender_id.eq.${uid},receiver_id.eq.${uid}`).order('created_at', { ascending: false }).limit(300);
    return res.json({ ok: true, messages: msgs || [] });
  }

  if (action === 'block_user') {
    await supabase.from('users').update({ status: 'blocked' }).eq('id', body.user_id);
    return res.json({ ok: true });
  }

  if (action === 'unblock_user') {
    await supabase.from('users').update({ status: 'active' }).eq('id', body.user_id);
    return res.json({ ok: true });
  }

  if (action === 'delete_user') {
    await supabase.from('users').delete().eq('id', body.user_id);
    return res.json({ ok: true });
  }

  if (action === 'reset_password') {
    await supabase.from('users').update({ password_plain: body.new_password }).eq('id', body.user_id);
    return res.json({ ok: true });
  }

  if (action === 'warn_user') {
    await supabase.from('users').update({ admin_warning: body.warning || '' }).eq('id', body.user_id);
    return res.json({ ok: true });
  }

  if (action === 'ban_ip') {
    await supabase.from('banned_ips').upsert({ ip: body.ip, reason: body.reason || 'Admin ban', created_at: Date.now() });
    return res.json({ ok: true });
  }

  if (action === 'unban_ip') {
    await supabase.from('banned_ips').delete().eq('ip', body.ip);
    return res.json({ ok: true });
  }

  if (action === 'set_announcement') {
    await supabase.from('app_settings').upsert({ key: 'announcement', value: { text: body.text || '' } });
    return res.json({ ok: true });
  }

  if (action === 'set_maintenance') {
    await supabase.from('app_settings').upsert({ key: 'maintenance', value: { enabled: !!body.enabled } });
    return res.json({ ok: true });
  }

  if (action === 'resolve_report') {
    await supabase.from('reports').update({ status: 'resolved' }).eq('id', body.report_id);
    return res.json({ ok: true });
  }

  if (action === 'backup') {
    const [{ data: users }, { data: groups }, { data: messages }, { data: reports }, { data: call_logs }, { data: banned_ips }] = await Promise.all([
      supabase.from('users').select('*'),
      supabase.from('groups').select('*'),
      supabase.from('messages').select('*'),
      supabase.from('reports').select('*'),
      supabase.from('call_logs').select('*'),
      supabase.from('banned_ips').select('*')
    ]);
    return res.json({ ok: true, backup: { exported_at: new Date().toISOString(), users, groups, messages, reports, call_logs, banned_ips } });
  }

  return res.status(400).json({ ok: false, error: 'Unknown action' });
};
