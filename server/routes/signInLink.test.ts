import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

import { getRepository } from '@server/datasource';
import { User } from '@server/entity/User';
import { Permission } from '@server/lib/permissions';
import { getSettings } from '@server/lib/settings';
import { checkUser, isAuthenticated } from '@server/middleware/auth';
import authRoutes from '@server/routes/auth';
import userRoutes from '@server/routes/user';
import { setupTestDb } from '@server/test/db';
import type { Express } from 'express';
import express from 'express';
import session from 'express-session';
import request from 'supertest';

let app: Express;

function createApp() {
  const app = express();
  app.use(express.json());
  app.use(
    session({
      secret: 'test-secret',
      resave: false,
      saveUninitialized: false,
    })
  );
  app.use(checkUser);
  app.use('/auth', authRoutes);
  app.use('/user', isAuthenticated(), userRoutes);
  app.use(
    (
      err: { status?: number; message?: string },
      _req: express.Request,
      res: express.Response,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      _next: express.NextFunction
    ) => {
      res
        .status(err.status ?? 500)
        .json({ status: err.status ?? 500, message: err.message });
    }
  );
  return app;
}

before(() => {
  app = createApp();
});

setupTestDb();

async function loginAs(email: string, password = 'test1234') {
  const settings = getSettings();
  const priorLocalLogin = settings.main.localLogin;
  settings.main.localLogin = true;

  try {
    const agent = request.agent(app);
    const res = await agent.post('/auth/local').send({ email, password });
    assert.strictEqual(res.status, 200);
    return agent;
  } finally {
    settings.main.localLogin = priorLocalLogin;
  }
}

async function demoUser() {
  return getRepository(User).findOneOrFail({
    where: { email: 'demo@seerr.dev' },
  });
}

describe('sign-in links', () => {
  it('lets an admin create a link that signs the user in once', async () => {
    const admin = await loginAs('admin@seerr.dev');
    const demo = await demoUser();

    const created = await admin.post(`/user/${demo.id}/sign-in-link`);
    assert.strictEqual(created.status, 201);
    assert.match(created.body.token, /^[A-Za-z0-9_-]{43}$/);
    assert.ok(new Date(created.body.expiresAt).getTime() > Date.now());

    // Only the hash is stored, never the token itself
    const stored = await getRepository(User)
      .createQueryBuilder('user')
      .addSelect('user.signInLinkHash')
      .where('user.id = :id', { id: demo.id })
      .getOneOrFail();
    assert.ok(stored.signInLinkHash);
    assert.notStrictEqual(stored.signInLinkHash, created.body.token);

    const device = request.agent(app);
    const signIn = await device
      .post('/auth/sign-in-link')
      .send({ token: created.body.token });
    assert.strictEqual(signIn.status, 200);
    assert.strictEqual(signIn.body.id, demo.id);

    const me = await device.get('/auth/me');
    assert.strictEqual(me.status, 200);
    assert.strictEqual(me.body.id, demo.id);

    // The same link cannot be used twice
    const reuse = await request(app)
      .post('/auth/sign-in-link')
      .send({ token: created.body.token });
    assert.strictEqual(reuse.status, 401);
  });

  it('rejects an expired link', async () => {
    const admin = await loginAs('admin@seerr.dev');
    const demo = await demoUser();

    const created = await admin.post(`/user/${demo.id}/sign-in-link`);
    assert.strictEqual(created.status, 201);

    await getRepository(User).update(demo.id, {
      signInLinkExpiresAt: new Date(Date.now() - 1000),
    });

    const res = await request(app)
      .post('/auth/sign-in-link')
      .send({ token: created.body.token });
    assert.strictEqual(res.status, 401);
  });

  it('replaces an earlier link when a new one is created', async () => {
    const admin = await loginAs('admin@seerr.dev');
    const demo = await demoUser();

    const first = await admin.post(`/user/${demo.id}/sign-in-link`);
    const second = await admin.post(`/user/${demo.id}/sign-in-link`);

    const old = await request(app)
      .post('/auth/sign-in-link')
      .send({ token: first.body.token });
    assert.strictEqual(old.status, 401);

    const current = await request(app)
      .post('/auth/sign-in-link')
      .send({ token: second.body.token });
    assert.strictEqual(current.status, 200);
  });

  it('rejects malformed tokens', async () => {
    const res = await request(app)
      .post('/auth/sign-in-link')
      .send({ token: 'not-a-token' });
    assert.strictEqual(res.status, 400);
  });

  it('refuses links for admin users', async () => {
    const admin = await loginAs('admin@seerr.dev');
    const adminUser = await getRepository(User).findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });

    const res = await admin.post(`/user/${adminUser.id}/sign-in-link`);
    assert.strictEqual(res.status, 403);
  });

  it('requires the manage users permission', async () => {
    const demo = await demoUser();
    demo.permissions = Permission.REQUEST;
    await getRepository(User).save(demo);

    const agent = await loginAs('demo@seerr.dev');
    const res = await agent.post(`/user/${demo.id}/sign-in-link`);
    assert.strictEqual(res.status, 403);
  });
});
