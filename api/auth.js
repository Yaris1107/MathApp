import { assigned, valid } from '../lib/education-access.js';
import { getDb } from '../lib/db.js';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { clearSessionCookie, getSession, setSessionCookie, signSession } from '../lib/session.js';
import { recordActivity } from '../lib/learning.js';

const OAUTH_STATE_COOKIE = 'vmo_oauth_state';

function requestOrigin(req) {
  const proto = String(req.headers?.['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const host = String(req.headers?.['x-forwarded-host'] || req.headers?.host || 'mathapp-three.vercel.app').split(',')[0].trim();
  return `${proto}://${host}`;
}

function oauthConfig(provider, origin) {
  if (provider === 'google') {
    return {
      provider: 'google',
      clientId: process.env.GOOGLE_CLIENT_ID || '',
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
      authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      profileUrl: 'https://www.googleapis.com/oauth2/v3/userinfo',
      scope: 'openid email profile',
      redirectUri: `${origin}/api/auth?provider=google`
    };
  }
  if (provider === 'facebook') {
    return {
      provider: 'facebook',
      clientId: process.env.FACEBOOK_APP_ID || '',
      clientSecret: process.env.FACEBOOK_APP_SECRET || '',
      authUrl: 'https://www.facebook.com/v19.0/dialog/oauth',
      tokenUrl: 'https://graph.facebook.com/v19.0/oauth/access_token',
      profileUrl: 'https://graph.facebook.com/me?fields=id,name,email,picture.type(large)',
      scope: 'email,public_profile',
      redirectUri: `${origin}/api/auth?provider=facebook`
    };
  }
  return null;
}

function oauthStateSecret() {
  return process.env.JWT_SECRET || 'vmo-oauth-fallback-secret-key-change-me';
}

function signOAuthState(nonce) {
  const sig = crypto.createHmac('sha256', oauthStateSecret()).update(nonce).digest('base64url');
  return `${nonce}.${sig}`;
}

function verifyOAuthState(state, cookieValue) {
  if (!state || !cookieValue || state !== cookieValue) return false;
  const parts = String(state).split('.');
  if (parts.length !== 2) return false;
  const expected = signOAuthState(parts[0]);
  const a = Buffer.from(state);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function appendSetCookie(res, cookie) {
  const existing = res.getHeader?.('Set-Cookie');
  const next = Array.isArray(existing) ? [...existing, cookie] : existing ? [existing, cookie] : [cookie];
  res.setHeader('Set-Cookie', next);
}

function setOAuthStateCookie(res, state, clear = false) {
  const secure = process.env.NODE_ENV === 'production' || process.env.VERCEL ? '; Secure' : '';
  const maxAge = clear ? 'Max-Age=0' : 'Max-Age=600';
  appendSetCookie(res, `${OAUTH_STATE_COOKIE}=${clear ? '' : state}; HttpOnly; SameSite=Lax; Path=/api/auth; ${maxAge}${secure}`);
}

function readCookie(req, name) {
  return (req.headers?.cookie || '').split(';').map(v => v.trim())
    .find(v => v.startsWith(`${name}=`))?.slice(name.length + 1) || '';
}

function redirectTo(res, location) {
  res.setHeader('Location', location);
  return res.status(302).end();
}

async function sanitizeUniqueUsername(users, base) {
  const cleaned = String(base || '').toLowerCase().replace(/[^a-z0-9_.-]/g, '_').replace(/^_+|_+$/g, '');
  const root = (cleaned.length >= 3 ? cleaned : `user_${cleaned || 'math'}`).slice(0, 52);
  let candidate = root;
  for (let i = 0; i < 10; i++) {
    const existing = await users.findOne({ username: candidate }, { projection: { _id: 1 } });
    if (!existing) return candidate;
    candidate = `${root.slice(0, 46)}_${crypto.randomBytes(3).toString('hex')}`;
  }
  return `${root.slice(0, 42)}_${Date.now().toString(36)}`;
}

async function handleOAuthGet(req, res) {
  const provider = String(req.query?.provider || '').toLowerCase();
  const origin = requestOrigin(req);
  const cfg = oauthConfig(provider, origin);
  if (!cfg) {
    return res.status(400).json({ success: false, error: 'Nhà cung cấp OAuth không hợp lệ' });
  }
  if (!cfg.clientId || !cfg.clientSecret) {
    return redirectTo(res, `/login.html?oauth_error=not_configured&provider=${encodeURIComponent(provider)}`);
  }
  if (req.query?.error) {
    setOAuthStateCookie(res, '', true);
    return redirectTo(res, `/login.html?oauth_error=cancelled&provider=${encodeURIComponent(provider)}`);
  }

  const code = req.query?.code;
  if (!code) {
    const nonce = crypto.randomBytes(16).toString('hex');
    const state = signOAuthState(nonce);
    setOAuthStateCookie(res, state, false);
    const params = new URLSearchParams({
      client_id: cfg.clientId,
      redirect_uri: cfg.redirectUri,
      response_type: 'code',
      scope: cfg.scope,
      state
    });
    if (provider === 'google') params.set('prompt', 'select_account');
    return redirectTo(res, `${cfg.authUrl}?${params.toString()}`);
  }

  const cookieState = readCookie(req, OAUTH_STATE_COOKIE);
  setOAuthStateCookie(res, '', true);
  if (!verifyOAuthState(req.query?.state, cookieState)) {
    return redirectTo(res, `/login.html?oauth_error=invalid_state&provider=${encodeURIComponent(provider)}`);
  }

  try {
    let accessToken = '';
    if (provider === 'google') {
      const tokenRes = await fetch(cfg.tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code: String(code),
          client_id: cfg.clientId,
          client_secret: cfg.clientSecret,
          redirect_uri: cfg.redirectUri,
          grant_type: 'authorization_code'
        })
      });
      const tokenData = await tokenRes.json();
      accessToken = tokenData.access_token || '';
    } else {
      const tokenUrl = new URL(cfg.tokenUrl);
      tokenUrl.searchParams.set('client_id', cfg.clientId);
      tokenUrl.searchParams.set('client_secret', cfg.clientSecret);
      tokenUrl.searchParams.set('redirect_uri', cfg.redirectUri);
      tokenUrl.searchParams.set('code', String(code));
      const tokenRes = await fetch(tokenUrl.toString());
      const tokenData = await tokenRes.json();
      accessToken = tokenData.access_token || '';
    }
    if (!accessToken) {
      return redirectTo(res, `/login.html?oauth_error=failed&provider=${encodeURIComponent(provider)}`);
    }

    const profileRes = await fetch(cfg.profileUrl, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    const profile = await profileRes.json();
    const oauthId = String(profile?.sub || profile?.id || '').trim();
    if (!oauthId) {
      return redirectTo(res, `/login.html?oauth_error=failed&provider=${encodeURIComponent(provider)}`);
    }

    const email = profile?.email ? String(profile.email).trim().toLowerCase() : '';
    const fullName = String(profile?.name || email || `${provider} user`).trim().slice(0, 120);
    const photoURL = provider === 'google'
      ? String(profile?.picture || '')
      : String(profile?.picture?.data?.url || '');

    const db = await getDb();
    const users = db.collection('users');
    await users.createIndex({ username: 1 }, { unique: true });

    let user = await users.findOne({ oauthProvider: provider, oauthId });
    if (!user && email) {
      user = await users.findOne({ email });
    }

    if (!user) {
      const username = await sanitizeUniqueUsername(users, email ? email.split('@')[0] : `${provider}_${oauthId.slice(-8)}`);
      const newUser = {
        username,
        fullName,
        email: email || undefined,
        photoURL: photoURL || undefined,
        provider,
        oauthProvider: provider,
        oauthId,
        role: 'student',
        educationLevels: ['lower_secondary', 'upper_secondary'],
        createdAt: new Date()
      };
      const inserted = await users.insertOne(newUser);
      user = { ...newUser, _id: inserted.insertedId };
      await recordActivity(db, { sub: String(user._id), username: user.username }, 'account.created');
    } else {
      await users.updateOne({ _id: user._id }, {
        $set: {
          oauthProvider: user.oauthProvider || provider,
          oauthId: user.oauthId || oauthId,
          ...(photoURL && !user.photoURL ? { photoURL } : {}),
          ...(email && !user.email ? { email } : {}),
          lastLoginAt: new Date()
        }
      });
    }

    setSessionCookie(res, signSession(user));
    await recordActivity(db, { sub: String(user._id), username: user.username }, 'login');
    return redirectTo(res, '/login.html?oauth=success');
  } catch (err) {
    console.error('[OAuth Callback Error]', err);
    return redirectTo(res, `/login.html?oauth_error=failed&provider=${encodeURIComponent(provider)}`);
  }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method === 'GET') {
    return handleOAuthGet(req, res);
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        return res.status(400).json({ success: false, error: 'Payload không hợp lệ' });
      }
    }

    const { action, username, password, fullName, email, role, targetUsername, newPassword, educationLevels } = body || {};

    if (action === 'me') {
      const session = await getSession(req);
      return session ? res.status(200).json({ success: true, user: session })
        : res.status(401).json({ success: false, error: 'Chưa đăng nhập' });
    }
    if (action === 'logout') {
      const session = await getSession(req);
      clearSessionCookie(res);
      if (session) {
        try { await recordActivity(await getDb(), session, 'logout'); }
        catch (error) { console.error('[Logout activity]', error); }
      }
      return res.status(200).json({ success: true });
    }

    // Cho phép giao diện kiểm tra hệ thống đã có tài khoản hay chưa.
    // Không trả về thông tin người dùng hoặc dữ liệu nhạy cảm.
    if (action === 'bootstrap_status') {
      const db = await getDb();
      const userCount = await db.collection('users').countDocuments({}, { limit: 1 });
      return res.status(200).json({
        success: true,
        needsBootstrap: userCount === 0,
        oauth: {
          google: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
          facebook: Boolean(process.env.FACEBOOK_APP_ID && process.env.FACEBOOK_APP_SECRET)
        }
      });
    }

    const db = await getDb();
    const users = db.collection('users');

    // Các thao tác quản trị luôn được kiểm tra bằng cookie phiên ở phía server.
    const adminActions = new Set(['list_users', 'create_user', 'update_password', 'update_role', 'update_education_levels', 'delete_user']);
    if (adminActions.has(action)) {
      const session = await getSession(req);
      if (!session) {
        return res.status(401).json({ success: false, error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn' });
      }
      if (session.role !== 'admin') {
        return res.status(403).json({ success: false, error: 'Chỉ quản trị viên mới có quyền thực hiện thao tác này' });
      }

      if (action === 'list_users') {
        const list = await users.find({}, {
          projection: { password: 0 }
        }).sort({ createdAt: 1, username: 1 }).toArray();
        return res.status(200).json({
          success: true,
          users: list.map(user => ({
            id: String(user._id),
            username: user.username,
            fullName: user.fullName || user.username,
            role: user.role || 'student',
            educationLevels: assigned(user),
            createdAt: user.createdAt || null,
            updatedAt: user.updatedAt || null
          }))
        });
      }

      if (action === 'create_user') {
        const cleanNewUsername = String(username || '').trim().toLowerCase();
        const cleanFullName = String(fullName || '').trim();
        const cleanRole = ['admin', 'teacher', 'student'].includes(role) ? role : 'student';

        if (!/^[a-z0-9_.-]{3,64}$/.test(cleanNewUsername)) {
          return res.status(400).json({ success: false, error: 'Tên đăng nhập phải có 3–64 ký tự: chữ thường, số, dấu chấm, gạch dưới hoặc gạch ngang' });
        }
        if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
          return res.status(400).json({ success: false, error: 'Mật khẩu phải có từ 8 đến 128 ký tự' });
        }
        if (cleanFullName.length > 120) {
          return res.status(400).json({ success: false, error: 'Họ và tên không được vượt quá 120 ký tự' });
        }

        await users.createIndex({ username: 1 }, { unique: true });
        const exists = await users.findOne({ username: cleanNewUsername }, { projection: { _id: 1 } });
        if (exists) {
          return res.status(409).json({ success: false, error: 'Tên tài khoản đã tồn tại' });
        }

        if (educationLevels !== undefined && !valid(educationLevels)) return res.status(400).json({ success: false, error: 'Danh sách cấp học không hợp lệ' });
        const createdUser = {
          username: cleanNewUsername,
          password: await bcrypt.hash(password, 12),
          fullName: cleanFullName || cleanNewUsername,
          role: cleanRole,
          educationLevels: educationLevels === undefined ? [] : educationLevels,
          createdAt: new Date(),
          createdBy: session.username
        };
        await users.insertOne(createdUser);
        await recordActivity(db, session, 'account.created', { itemTitle: cleanNewUsername });
        return res.status(201).json({ success: true, message: `Đã tạo tài khoản "${cleanNewUsername}"` });
      }

      const cleanTarget = String(targetUsername || '').trim().toLowerCase();
      if (!cleanTarget) {
        return res.status(400).json({ success: false, error: 'Thiếu tên tài khoản cần thao tác' });
      }
      const target = await users.findOne({ username: cleanTarget });
      if (!target) {
        return res.status(404).json({ success: false, error: 'Không tìm thấy tài khoản' });
      }

      if (action === 'update_education_levels') {
        if (!valid(educationLevels)) return res.status(400).json({ success: false, error: 'Danh sách cấp học không hợp lệ' });
        if (target.role === 'admin') return res.status(400).json({ success: false, error: 'Admin có toàn quyền các cấp học' });
        await users.updateOne({ _id: target._id }, { $set: { educationLevels, updatedAt: new Date(), updatedBy: session.username } });
        await recordActivity(db, session, 'account.updated', { itemTitle: cleanTarget });
        return res.status(200).json({ success: true, message: `Đã cập nhật cấp học cho "${cleanTarget}". Người dùng cần đăng nhập lại.` });
      }

      if (action === 'update_role') {
        if (!['admin', 'teacher', 'student'].includes(role)) {
          return res.status(400).json({ success: false, error: 'Vai trò không hợp lệ' });
        }
        if (String(target._id) === session.sub || cleanTarget === session.username) {
          return res.status(400).json({ success: false, error: 'Không thể đổi quyền tài khoản đang đăng nhập' });
        }
        if ((target.role || 'student') === role) {
          return res.status(200).json({ success: true, message: 'Tài khoản đã có quyền này' });
        }
        await users.updateOne({ _id: target._id }, {
          $set: { role, updatedAt: new Date(), updatedBy: session.username }
        });
        await recordActivity(db, session, 'account.updated', { itemTitle: cleanTarget });
        return res.status(200).json({ success: true, message: `Đã cập nhật quyền cho "${cleanTarget}". Người dùng cần đăng nhập lại.` });
      }

      if (action === 'update_password') {
        if (typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 128) {
          return res.status(400).json({ success: false, error: 'Mật khẩu mới phải có từ 8 đến 128 ký tự' });
        }
        await users.updateOne({ _id: target._id }, {
          $set: {
            password: await bcrypt.hash(newPassword, 12),
            updatedAt: new Date(),
            updatedBy: session.username
          }
        });
        await recordActivity(db, session, 'account.updated', { itemTitle: cleanTarget });
        return res.status(200).json({ success: true, message: `Đã cập nhật mật khẩu cho "${cleanTarget}"` });
      }

      if (cleanTarget === session.username) {
        return res.status(400).json({ success: false, error: 'Không thể xóa tài khoản đang đăng nhập' });
      }
      if (target.role === 'admin') {
        const adminCount = await users.countDocuments({ role: 'admin' }, { limit: 2 });
        if (adminCount <= 1) {
          return res.status(400).json({ success: false, error: 'Không thể xóa quản trị viên duy nhất' });
        }
      }
      await users.deleteOne({ _id: target._id });
      await recordActivity(db, session, 'account.deleted', { itemTitle: cleanTarget });
      return res.status(200).json({ success: true, message: `Đã xóa tài khoản "${cleanTarget}"` });
    }

    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
      return res.status(400).json({ success: false, error: 'Vui lòng nhập tên đăng nhập và mật khẩu' });
    }

    const cleanUsername = String(username).trim().toLowerCase();
    if (!/^[a-z0-9_.-]{3,64}$/.test(cleanUsername)) {
      return res.status(400).json({ success: false, error: 'Tên đăng nhập không hợp lệ' });
    }

    // Khởi tạo quản trị viên duy nhất khi database hoàn toàn chưa có người dùng.
    // Sau lần tạo đầu tiên, hành động này tự động bị khóa.
    if (action === 'bootstrap_admin') {
      if (password.length < 8 || password.length > 128) {
        return res.status(400).json({ success: false, error: 'Mật khẩu phải có ít nhất 8 ký tự' });
      }

      const existingUser = await users.findOne({}, { projection: { _id: 1 } });
      if (existingUser) {
        return res.status(409).json({ success: false, error: 'Hệ thống đã được khởi tạo' });
      }

      await users.createIndex({ username: 1 }, { unique: true });
      const hashedPassword = await bcrypt.hash(password, 12);
      const adminUser = {
        username: cleanUsername,
        password: hashedPassword,
        fullName: fullName ? String(fullName).trim() : cleanUsername,
        role: 'admin',
        createdAt: new Date(),
        bootstrapAdmin: true
      };
      const adminInsert = await users.insertOne(adminUser);

      setSessionCookie(res, signSession(adminUser));
      await recordActivity(db, { sub: String(adminInsert.insertedId), username: adminUser.username }, 'login');
      return res.status(201).json({
        success: true,
        message: 'Khởi tạo quản trị viên thành công',
        user: {
          username: adminUser.username,
          fullName: adminUser.fullName,
          educationLevels: assigned(adminUser),
          role: adminUser.role
        }
      });
    }

    // Đăng ký tài khoản
    if (action === 'register') {
      if (password.length < 8 || password.length > 128) {
        return res.status(400).json({ success: false, error: 'Mật khẩu phải có từ 8 đến 128 ký tự' });
      }
      const cleanFullName = fullName ? String(fullName).trim() : '';
      if (cleanFullName.length > 120) {
        return res.status(400).json({ success: false, error: 'Họ và tên không được vượt quá 120 ký tự' });
      }
      const cleanEmail = email ? String(email).trim().toLowerCase() : '';
      if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return res.status(400).json({ success: false, error: 'Địa chỉ email không hợp lệ' });
      }
      if (educationLevels !== undefined && !valid(educationLevels)) {
        return res.status(400).json({ success: false, error: 'Danh sách cấp học không hợp lệ' });
      }

      await users.createIndex({ username: 1 }, { unique: true });
      const exist = await users.findOne({ username: cleanUsername }, { projection: { _id: 1 } });
      if (exist) {
        return res.status(409).json({ success: false, error: 'Tên tài khoản đã tồn tại' });
      }
      if (cleanEmail) {
        const emailExist = await users.findOne({ email: cleanEmail }, { projection: { _id: 1 } });
        if (emailExist) {
          return res.status(409).json({ success: false, error: 'Email này đã được sử dụng cho tài khoản khác' });
        }
      }

      const hashedPassword = await bcrypt.hash(password, 12);
      const grantedLevels = Array.isArray(educationLevels) && educationLevels.length
        ? educationLevels
        : ['lower_secondary', 'upper_secondary'];
      const newUser = {
        username: cleanUsername,
        password: hashedPassword,
        fullName: cleanFullName || cleanUsername,
        ...(cleanEmail ? { email: cleanEmail } : {}),
        provider: 'local',
        role: 'student',
        educationLevels: grantedLevels,
        createdAt: new Date()
      };
      const newUserInsert = await users.insertOne(newUser);
      const userWithId = { ...newUser, _id: newUserInsert.insertedId };
      setSessionCookie(res, signSession(userWithId));
      await recordActivity(db, { sub: String(newUserInsert.insertedId), username: cleanUsername }, 'account.created');
      await recordActivity(db, { sub: String(newUserInsert.insertedId), username: cleanUsername }, 'login');

      return res.status(201).json({
        success: true,
        message: 'Đăng ký thành công',
        user: {
          username: newUser.username,
          fullName: newUser.fullName,
          role: newUser.role,
          educationLevels: assigned(userWithId),
          provider: 'local'
        }
      });
    }

    // Đăng nhập
    if (action === 'login') {
      const user = await users.findOne({ username: cleanUsername });
      if (!user) {
        return res.status(400).json({ success: false, error: 'Sai tài khoản hoặc mật khẩu' });
      }

      const valid = await bcrypt.compare(password, user.password);
      if (!valid) {
        return res.status(400).json({ success: false, error: 'Sai tài khoản hoặc mật khẩu' });
      }

      setSessionCookie(res, signSession(user));
      await recordActivity(db, { sub: String(user._id), username: user.username }, 'login');
      return res.status(200).json({
        success: true,
        user: { 
          username: user.username, 
          fullName: user.fullName || user.username, 
          role: user.role || 'student', educationLevels: assigned(user)
        }
      });
    }

    return res.status(400).json({ success: false, error: 'Hành động (action) không hợp lệ' });
  } catch (err) {
    console.error('LỖI THỰC THI AUTH:', err);
    return res.status(500).json({ 
      success: false,
      error: 'Lỗi xác thực hệ thống',
      details: err.message 
    });
  }
};
