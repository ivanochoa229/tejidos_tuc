import { createLimiter, publicUser } from '../auth.js';

export function authRoutes(auth) {
  const limit = createLimiter(10, 15 * 60 * 1000);

  const startSession = (ctx, user) => {
    ctx.setSession(auth.createSession(user.id));
    return publicUser(user);
  };

  return [
    ['POST', '/register', async (ctx) => {
      limit(ctx.ip);
      const { email, password, name, phone } = ctx.body;
      return startSession(ctx, await auth.createUser({ email, password, name, phone, role: 'customer' }));
    }],
    ['POST', '/login', async (ctx) => {
      limit(ctx.ip);
      return startSession(ctx, await auth.checkCredentials(ctx.body.email, ctx.body.password));
    }],
    ['POST', '/logout', (ctx) => {
      auth.deleteSession(ctx.token);
      ctx.setSession(null);
      return { ok: true };
    }],
    ['GET', '/me', (ctx) => ({ user: publicUser(ctx.user) })],
  ];
}
