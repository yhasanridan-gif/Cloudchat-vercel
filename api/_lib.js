const { createClient } = require('@supabase/supabase-js');
const crypto = require('crypto');

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
const SESSION_SECRET = process.env.SESSION_SECRET || 'cloudchat-super-secret-key-2026';
const ADMIN_PASSCODE = process.env.ADMIN_PASSCODE || 'ridangoat10@!';

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: false }
});

function genId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || '';
  return (fwd.split(',')[0] || req.socket?.remoteAddress || '0.0.0.0').trim();
}

function getDeviceInfo(req) {
  return (req.headers['user-agent'] || 'Unknown').slice(0, 180);
}

function signToken(payload) {
  const data = Buffer.from(JSON.stringify({ ...payload, iat: Date.now() })).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  if (sig !== expected) return null;
  try {
    return JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const list = {};
  const rc = req.headers.cookie;
  if (!rc) return list;
  rc.split(';').forEach(cookie => {
    const parts = cookie.split('=');
    const key = parts.shift().trim();
    const val = decodeURIComponent(parts.join('='));
    list[key] = val;
  });
  return list;
}

function setAuthCookie(res, token) {
  res.setHeader('Set-Cookie', `cc_token=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000; Secure`);
}

function clearAuthCookie(res) {
  res.setHeader('Set-Cookie', `cc_token=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0; Secure`);
}

function getAuthUser(req) {
  const cookies = parseCookies(req);
  return verifyToken(cookies.cc_token);
}

async function uploadToStorage(base64Str, mimeType = 'application/octet-stream', ext = 'bin', folder = 'media') {
  const cleanB64 = base64Str.includes(',') ? base64Str.split(',')[1] : base64Str;
  const buffer = Buffer.from(cleanB64, 'base64');
  const filePath = `${folder}/${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;
  const { error } = await supabase.storage.from('uploads').upload(filePath, buffer, {
    contentType: mimeType,
    upsert: false
  });
  if (error) throw new Error(error.message);
  const { data } = supabase.storage.from('uploads').getPublicUrl(filePath);
  return data.publicUrl;
}

async function isIpBanned(ip) {
  const { data } = await supabase.from('banned_ips').select('ip').eq('ip', ip).maybeSingle();
  return !!data;
}

async function getAppSettings() {
  const { data } = await supabase.from('app_settings').select('*');
  const map = {};
  (data || []).forEach(r => { map[r.key] = r.value; });
  return map;
}

module.exports = {
  supabase,
  ADMIN_PASSCODE,
  genId,
  getClientIp,
  getDeviceInfo,
  signToken,
  verifyToken,
  setAuthCookie,
  clearAuthCookie,
  getAuthUser,
  uploadToStorage,
  isIpBanned,
  getAppSettings
};
