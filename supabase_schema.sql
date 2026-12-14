-- Run this in Supabase Dashboard -> SQL Editor -> New Query

-- 1. Users Table
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  password_plain TEXT NOT NULL,
  bio TEXT DEFAULT '',
  avatar TEXT DEFAULT '',
  status TEXT DEFAULT 'active',
  last_seen BIGINT DEFAULT 0,
  ip_address TEXT DEFAULT '',
  device_info TEXT DEFAULT '',
  privacy_last_seen TEXT DEFAULT 'everyone',
  privacy_avatar TEXT DEFAULT 'everyone',
  wallpaper TEXT DEFAULT '',
  admin_warning TEXT DEFAULT '',
  created_at BIGINT NOT NULL
);

-- 2. Groups Table
CREATE TABLE IF NOT EXISTS groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  avatar TEXT DEFAULT '',
  created_by TEXT NOT NULL,
  members JSONB DEFAULT '[]'::jsonb,
  admins JSONB DEFAULT '[]'::jsonb,
  invite_code TEXT UNIQUE,
  disappearing_ttl BIGINT DEFAULT 0,
  created_at BIGINT NOT NULL
);

-- 3. Messages Table
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  sender_id TEXT NOT NULL,
  receiver_id TEXT NOT NULL,
  is_group BOOLEAN DEFAULT FALSE,
  type TEXT DEFAULT 'text',
  content TEXT DEFAULT '',
  media_url TEXT DEFAULT '',
  reply_to TEXT DEFAULT '',
  reactions JSONB DEFAULT '{}'::jsonb,
  seen_by JSONB DEFAULT '[]'::jsonb,
  deleted_for JSONB DEFAULT '[]'::jsonb,
  poll_data JSONB DEFAULT NULL,
  expires_at BIGINT DEFAULT 0,
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages(sender_id, receiver_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_receiver ON messages(receiver_id, created_at);

-- 4. Typing / Recording / Call Signaling Table
CREATE TABLE IF NOT EXISTS signals (
  id TEXT PRIMARY KEY,
  from_id TEXT NOT NULL,
  to_id TEXT NOT NULL,
  type TEXT NOT NULL,
  payload JSONB DEFAULT '{}'::jsonb,
  created_at BIGINT NOT NULL
);

-- 5. Reports Table
CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  reporter_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  message_id TEXT DEFAULT '',
  reason TEXT NOT NULL,
  status TEXT DEFAULT 'open',
  created_at BIGINT NOT NULL
);

-- 6. Call Logs Table
CREATE TABLE IF NOT EXISTS call_logs (
  id TEXT PRIMARY KEY,
  caller_id TEXT NOT NULL,
  callee_id TEXT NOT NULL,
  call_type TEXT DEFAULT 'audio',
  duration_sec INT DEFAULT 0,
  status TEXT DEFAULT 'ended',
  created_at BIGINT NOT NULL
);

-- 7. Banned IPs Table
CREATE TABLE IF NOT EXISTS banned_ips (
  ip TEXT PRIMARY KEY,
  reason TEXT DEFAULT '',
  created_at BIGINT NOT NULL
);

-- 8. App Settings Table (Maintenance, Announcement, Disappearing per DM)
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value JSONB DEFAULT '{}'::jsonb
);

-- 9. Create Public Storage Bucket for uploads (avatars, images, voice, files)
INSERT INTO storage.buckets (id, name, public)
VALUES ('uploads', 'uploads', true)
ON CONFLICT (id) DO NOTHING;

-- Allow public read access to uploads bucket
CREATE POLICY "Public Read Uploads" ON storage.objects
  FOR SELECT USING (bucket_id = 'uploads');

CREATE POLICY "Service Role All Uploads" ON storage.objects
  FOR ALL USING (bucket_id = 'uploads');
