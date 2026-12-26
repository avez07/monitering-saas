import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { assert, HttpError } from '../lib/errors.js';
import { hashPassword, verifyPassword, burnPasswordCheck } from '../lib/crypto.js';
import { defaultSettings, newConfigId } from '../services/agent-config.js';
import { cleanAttribution } from '../services/attribution.js';
import { sendVerification } from './account.js';
import { createDefaultRules } from '../services/alerting.js';
import {
  csrfGuard,
  startSession,
  endSession,
  endAllSessions,
  clearSessionCookie,
  resolveSession,
  publicUser,
  DISABLED_MESSAGE,
} from '../services/auth.js';
import { checkSecondStep } from '../services/two-step.js';

const email = z
  .string()
  .email()
  .transform((v) => v.toLowerCase());

export function authRoutes(store, limits) {
  const router = Router();
  router.use(csrfGuard);
  router.get('/config', (req, res) =>
    res.json({ billing: config.BILLING_PROVIDER, email: config.EMAIL_PROVIDER }),
  );
  router.get('/me', async (req, res) => {
    res.json({ user: publicUser(await resolveSession(store, req)) });
  });
  router.post('/login', async (req, res) => {
    await limits.use(`login:ip:${req.ip}`, 1, 30, 300);
    const input = z
      .object({ email, password: z.string().min(1).max(256), code: z.string().trim().max(20).optional() })
      .parse(req.body);
    // Lock out the address that keeps failing, so a stranger's wrong guesses cannot shut the real owner out.
    // The account-wide ceiling still stops guessing spread over many addresses.
    const failKey = `login:fail:${input.email}`;
    const failKeyIp = `${failKey}:${req.ip}`;
    const tooMany = 'Too many failed sign-in attempts for this account. Try again later.';
    await limits.assertUnder(failKeyIp, 10, 900, tooMany);
    await limits.assertUnder(failKey, 100, 3600, tooMany);
    const failed = async () => {
      await limits.record(failKeyIp, 900);
      await limits.record(failKey, 3600);
    };
    const user = await store.find('user', { email: input.email });
    const valid = user
      ? verifyPassword(input.password, user.passwordHash)
      : burnPasswordCheck(input.password);
    if (!valid) {
      await failed();
      assert(false, 401, 'Email or password is incorrect.');
    }
    // Only after the password checks out, so the response never reveals whether an account is disabled.
    assert(!user.disabledAt, 403, DISABLED_MESSAGE);
    if (user.totpSecret) {
      const needsCode = (message) => Object.assign(new HttpError(401, message), { reason: 'code_required' });
      if (!input.code) throw needsCode('Enter the 6-digit code from your authenticator app.');
      if (!(await checkSecondStep(store, user, input.code))) {
        await failed();
        throw needsCode('That code is not right. Wait for the next one and try again.');
      }
    }
    await startSession(store, req, res, user);
    res.json({ user: publicUser(user) });
  });
  router.post('/register', async (req, res) => {
    await limits.use(`register:${req.ip}`, 1, 10, 3600);
    const input = z
      .object({
        name: z.string().trim().min(2).max(80),
        email,
        password: z.string().min(10).max(128),
        organization: z.string().trim().min(2).max(80),
        attribution: z.unknown().optional(),
      })
      .parse(req.body);
    assert(
      !(await store.find('user', { email: input.email })),
      409,
      'This email is already registered.',
    );
    const attribution = cleanAttribution(input.attribution);
    const user = await store.transaction(async (tx) => {
      const user = await tx.create('user', {
        name: input.name,
        email: input.email,
        passwordHash: hashPassword(input.password),
      });
      const org = await tx.create('organization', {
        name: input.organization,
        slug: `${input.organization.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${user.id.slice(0, 6)}`,
        settings: attribution ? { attribution } : {},
      });
      await tx.create('organizationMember', {
        orgId: org.id,
        userId: user.id,
        role: 'owner',
        projectIds: [],
      });
      const project = await tx.create('project', {
        orgId: org.id,
        name: 'My Project',
        slug: 'my-project',
      });
      await tx.create('environment', { orgId: org.id, projectId: project.id, name: 'production' });
      await tx.create('agentConfig', {
        id: newConfigId(),
        orgId: org.id,
        name: 'Default',
        isDefault: true,
        settings: defaultSettings(),
      });
      await tx.create('subscription', {
        orgId: org.id,
        planId: 'free',
        status: 'active',
        interval: 'monthly',
        periodEnd: new Date(Date.now() + 3650 * 86400000),
        cancelAtPeriodEnd: false,
      });
      await tx.create('notificationChannel', {
        orgId: org.id,
        name: 'Owner email',
        type: 'email',
        address: user.email,
        enabled: true,
      });
      await createDefaultRules(tx, org.id, project.id);
      return user;
    });
    await sendVerification(store, user);
    await startSession(store, req, res, user);
    res.status(201).json({ user: publicUser(user) });
  });
  router.post('/logout', async (req, res) => {
    await endSession(store, req);
    clearSessionCookie(res);
    res.status(204).end();
  });
  router.post('/logout-all', async (req, res) => {
    const user = await resolveSession(store, req);
    await endAllSessions(store, user.id);
    clearSessionCookie(res);
    res.status(204).end();
  });
  return router;
}
