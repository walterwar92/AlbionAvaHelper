import { Router } from 'express';
import { z } from 'zod';
import { createToken } from '../../utils/jwt';
import { hashPassword, verifyPassword } from '../../utils/password';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth';

export const authRouter = Router();

/**
 * In-memory user store for MVP.
 * Replace with Prisma/PostgreSQL when DB is configured.
 */
interface StoredUser {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  createdAt: Date;
}

const users = new Map<string, StoredUser>(); // keyed by email
const usersById = new Map<string, StoredUser>(); // keyed by id

let idCounter = 0;
function nextId(): string {
  idCounter++;
  return `user_${idCounter.toString().padStart(6, '0')}`;
}

// ─── Validation Schemas ─────────────────────────────────────────────────

const registerSchema = z.object({
  name: z.string().min(2).max(32).trim(),
  email: z.string().email().toLowerCase(),
  password: z.string().min(6).max(128),
});

const loginSchema = z.object({
  email: z.string().email().toLowerCase(),
  password: z.string().min(1),
});

const updateProfileSchema = z.object({
  name: z.string().min(2).max(32).trim().optional(),
});

// ─── POST /api/auth/register ────────────────────────────────────────────

authRouter.post('/register', async (req, res) => {
  try {
    const body = registerSchema.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: 'Validation failed', details: body.error.flatten().fieldErrors });
      return;
    }

    const { name, email, password } = body.data;

    // Check uniqueness
    if (users.has(email)) {
      res.status(409).json({ error: 'Email already registered' });
      return;
    }

    // Create user
    const id = nextId();
    const passwordHash = await hashPassword(password);
    const user: StoredUser = { id, name, email, passwordHash, createdAt: new Date() };

    users.set(email, user);
    usersById.set(id, user);

    // Issue token
    const token = createToken(id, name);

    res.status(201).json({
      user: { id, name, email, createdAt: user.createdAt },
      token,
    });
  } catch (err) {
    console.error('[Auth] Register error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ─── POST /api/auth/login ───────────────────────────────────────────────

authRouter.post('/login', async (req, res) => {
  try {
    const body = loginSchema.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: 'Validation failed', details: body.error.flatten().fieldErrors });
      return;
    }

    const { email, password } = body.data;

    const user = users.get(email);
    if (!user) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const token = createToken(user.id, user.name);

    res.json({
      user: { id: user.id, name: user.name, email: user.email, createdAt: user.createdAt },
      token,
    });
  } catch (err) {
    console.error('[Auth] Login error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ─── GET /api/auth/me ───────────────────────────────────────────────────

authRouter.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = usersById.get(req.user!.userId);
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  res.json({
    id: user.id,
    name: user.name,
    email: user.email,
    createdAt: user.createdAt,
  });
});

// ─── PATCH /api/auth/me ─────────────────────────────────────────────────

authRouter.patch('/me', requireAuth, (req: AuthenticatedRequest, res) => {
  const body = updateProfileSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: 'Validation failed', details: body.error.flatten().fieldErrors });
    return;
  }

  const user = usersById.get(req.user!.userId);
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  if (body.data.name) {
    user.name = body.data.name;
  }

  res.json({
    id: user.id,
    name: user.name,
    email: user.email,
    createdAt: user.createdAt,
  });
});

// ─── POST /api/auth/guest ───────────────────────────────────────────────
/**
 * Anonymous guest token — no registration required.
 * This is what the MVP overlay client uses.
 */
authRouter.post('/guest', (req, res) => {
  const name = (req.body?.name as string)?.trim() || 'Guest';
  const id = nextId();

  const guestUser: StoredUser = {
    id,
    name,
    email: `${id}@guest.local`,
    passwordHash: '',
    createdAt: new Date(),
  };

  usersById.set(id, guestUser);

  const token = createToken(id, name);

  res.status(201).json({
    user: { id, name, isGuest: true },
    token,
  });
});
