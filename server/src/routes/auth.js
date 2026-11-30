import { Router } from 'express';
let bcrypt;
try {
  bcrypt = (await import('bcrypt')).default;
} catch {
  bcrypt = (await import('bcryptjs')).default;
}
import { query } from '../db.js';
import { loginRateLimiter, requireAuth, signToken } from '../middleware/auth.js';
import { asyncHandler, HttpError, requireString } from '../utils/validate.js';

const router = Router();

router.post(
  '/login',
  loginRateLimiter,
  asyncHandler(async (req, res) => {
    const email = requireString(req.body?.email, 'email', { min: 3, max: 160 }).toLowerCase();
    const password = requireString(req.body?.password, 'password', { min: 1, max: 128 });

    const { rows } = await query(
      'SELECT id, email, name, password_hash, role FROM users WHERE LOWER(email) = $1 LIMIT 1',
      [email]
    );
    const user = rows[0];
    const ok = user ? await bcrypt.compare(password, user.password_hash) : false;
    if (!ok) {
      throw new HttpError(401, 'Invalid email or password');
    }

    const safeUser = { id: user.id, email: user.email, name: user.name, role: user.role };
    res.json({ token: signToken(safeUser), user: safeUser });
  })
);

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

export default router;
