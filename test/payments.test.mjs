import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handlePayments, paymentInternals, resolveAppOrigin } from '../worker/src/payments.js';
import { createHmac } from 'node:crypto';

test('payment email validation accepts normalized addresses and rejects malformed input', () => {
    assert.equal(paymentInternals.normalizeEmail('  User@Example.COM '), 'user@example.com');
    assert.equal(paymentInternals.normalizeEmail('not-an-email'), null);
    assert.equal(paymentInternals.normalizeEmail('a@b.c'), null);
});

test('session cookies are parsed without treating cookie values as names', () => {
    const request = new Request('https://nocturne-vr.pages.dev', {
        headers: { Cookie: 'a=1; nocturne_vr_session=token%2Evalue; empty=' }
    });
    assert.deepEqual(paymentInternals.parseCookies(request), {
        a: '1',
        nocturne_vr_session: 'token.value',
        empty: ''
    });
});

test('signed sessions reject tampering and expire', async () => {
    const secret = 'test-secret';
    const valid = await (async () => {
        const payload = '42.' + (Math.floor(Date.now() / 1000) + 60);
        const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
        const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)));
        const encode = value => Buffer.from(value).toString('base64url');
        return `${encode(payload)}.${Buffer.from(signature).toString('base64url')}`;
    })();
    assert.deepEqual((await paymentInternals.verifySession(valid, secret)).userId, '42');
    const parts = valid.split('.');
    parts[0] = Buffer.from('43.' + (Math.floor(Date.now() / 1000) + 60)).toString('base64url');
    assert.equal(await paymentInternals.verifySession(parts.join('.'), secret), null);
});

test('Stripe webhook signatures require a fresh timestamp and matching HMAC', async () => {
    const body = '{"id":"evt_test"}';
    const secret = 'whsec_test';
    const timestamp = Math.floor(Date.now() / 1000);
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${body}`)));
    const digest = Buffer.from(bytes).toString('hex');
    assert.equal(await paymentInternals.stripeSignatureValid(body, `t=${timestamp},v1=${digest}`, secret, timestamp), true);
    assert.equal(await paymentInternals.stripeSignatureValid(body, `t=${timestamp - 301},v1=${digest}`, secret, timestamp), false);
    const other = '0'.repeat(digest.length);
    for (const header of [`t=${timestamp},v1=${digest},v1=${other}`, `t=${timestamp},v1=${other},v1=${digest}`]) {
        assert.equal(await paymentInternals.stripeSignatureValid(body, header, secret, timestamp), true, 'secret rotation');
    }
    assert.equal(await paymentInternals.stripeSignatureValid(body, `t=${timestamp},v1=${other}`, secret, timestamp), false);
});

test('an unpaid checkout completion webhook never grants a purchase', async () => {
    const body = JSON.stringify({
        type: 'checkout.session.completed',
        livemode: false,
        data: { object: { id: 'cs_unpaid', payment_status: 'unpaid' } }
    });
    const secret = 'whsec_test';
    const timestamp = Math.floor(Date.now() / 1000);
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${body}`)));
    const signature = `t=${timestamp},v1=${Buffer.from(bytes).toString('hex')}`;
    let databaseQueries = 0;
    const response = await handlePayments(new Request('https://api.mitwee.nl/payments/webhook', {
        method: 'POST',
        headers: { 'Stripe-Signature': signature },
        body
    }), {
        DB: { prepare() { databaseQueries++; throw new Error('unpaid checkout must not write'); } },
        STRIPE_WEBHOOK_SECRET: secret
    }, 'https://nocturne.mitwee.nl');

    assert.equal(response.status, 200);
    assert.equal(databaseQueries, 0);
});

// A stand-in for the D1 rate-limit table: each key counts up to the maximum bound with it.
function rateLimitDB() {
    const counts = new Map();
    return { prepare: () => ({ bind: (key, expires, max) => ({ async first() {
        const count = (counts.get(key) || 0) + 1;
        if (count > max) return null;
        counts.set(key, count);
        return { count };
    } }) }) };
}

test('Checkout is rate limited per address before Stripe is called and never echoes Stripe errors', async t => {
    const originalFetch = globalThis.fetch;
    t.after(() => { globalThis.fetch = originalFetch; });
    t.mock.method(console, 'error', () => {});
    const now = Date.now();
    t.mock.method(Date, 'now', () => now);
    let calls = 0;
    globalThis.fetch = async () => {
        calls++;
        return Response.json({ error: { message: 'No such price: price_secret' } }, { status: 400 });
    };
    const env = { DB: rateLimitDB(), STRIPE_PRICE_ID: 'price_live', STRIPE_LIVE_SECRET_KEY: 'test-fixture', STRIPE_MODE: 'live' };
    const checkout = ip => handlePayments(new Request('https://api.mitwee.nl/payments/checkout', {
        method: 'POST', headers: { Origin: 'https://nocturne.mitwee.nl', 'CF-Connecting-IP': ip },
        body: JSON.stringify({ email: 'buyer@example.com' })
    }), env, 'https://nocturne.mitwee.nl');
    for (let i = 0; i < 10; i++) {
        const failed = await checkout('192.0.2.1');
        assert.equal(failed.status, 502);
        assert.doesNotMatch(await failed.text(), /price_secret/);
    }
    const blocked = await checkout('192.0.2.1');
    assert.equal(blocked.status, 429);
    assert.equal(blocked.headers.get('retry-after'), '600');
    assert.equal(calls, 10);
    assert.equal((await checkout('192.0.2.2')).status, 502);
});

test('Checkout claims are rate limited before Stripe is called and never echo upstream errors', async t => {
    const originalFetch = globalThis.fetch;
    t.after(() => { globalThis.fetch = originalFetch; });
    t.mock.method(console, 'error', () => {});
    const now = Date.now();
    t.mock.method(Date, 'now', () => now);
    let calls = 0;
    globalThis.fetch = async () => {
        calls++;
        return Response.json({ error: { message: 'No such session: internal_detail' } }, { status: 404 });
    };
    const env = { DB: rateLimitDB(), STRIPE_SECRET_KEY: 'test-fixture', SESSION_SECRET: 'fixture' };
    const claim = () => handlePayments(new Request('https://api.mitwee.nl/payments/claim', {
        method: 'POST', headers: { Origin: 'https://nocturne.mitwee.nl', 'CF-Connecting-IP': '192.0.2.1' },
        body: JSON.stringify({ session_id: 'cs_test_fixture' })
    }), env, 'https://nocturne.mitwee.nl');
    for (let i = 0; i < 20; i++) {
        const failed = await claim();
        assert.equal(failed.status, 502);
        assert.doesNotMatch(await failed.text(), /internal_detail/);
    }
    assert.equal((await claim()).status, 429);
    assert.equal(calls, 20);
});

test('Checkout uses dashboard-managed methods and rejects a mismatched Stripe mode', async t => {
    const originalFetch = globalThis.fetch;
    t.after(() => { globalThis.fetch = originalFetch; });
    let params, livemode = true;
    globalThis.fetch = async (url, options) => {
        params = new URLSearchParams(options.body);
        return Response.json({ url: 'https://checkout.stripe.com/example', livemode });
    };
    const checkout = () => handlePayments(new Request('https://api.mitwee.nl/payments/checkout', {
        method: 'POST', headers: { Origin: 'https://nocturne.mitwee.nl' },
        body: JSON.stringify({ email: 'buyer@example.com' })
    }), { DB: rateLimitDB(), STRIPE_PRICE_ID: 'price_live', STRIPE_LIVE_SECRET_KEY: 'test-fixture', STRIPE_MODE: 'live' },
    'https://nocturne.mitwee.nl');
    assert.equal((await checkout()).status, 200);
    assert.equal(params.get('payment_method_types[0]'), null);
    assert.equal(params.get('mode'), 'payment');
    assert.equal(params.get('line_items[0][price]'), 'price_live');
    livemode = false;
    assert.equal((await checkout()).status, 502);
});

test('a second app origin (the SideQuest host) is allowed only when listed, exactly and over https', () => {
    const env = { APP_ORIGIN: 'https://nocturne.mitwee.nl', EXTRA_APP_ORIGINS: 'https://sidequest-nocturne.mitwee.nl, https://x.example/path' };
    const main = 'https://nocturne.mitwee.nl';
    assert.equal(resolveAppOrigin(env, 'https://sidequest-nocturne.mitwee.nl'), 'https://sidequest-nocturne.mitwee.nl');
    assert.equal(resolveAppOrigin(env, main), main);
    assert.equal(resolveAppOrigin(env, null), main);
    for (const origin of ['https://evil.example', 'http://sidequest-nocturne.mitwee.nl', 'https://sidequest-nocturne.mitwee.nl.evil.example',
        'https://x.example/path', 'https://SIDEQUEST.evil']) {
        assert.equal(resolveAppOrigin(env, origin), main, origin);
    }
    assert.equal(resolveAppOrigin({}, 'https://sidequest-nocturne.mitwee.nl'), 'https://nocturne-vr.pages.dev', 'nothing extra configured');
});

test('the SideQuest origin gets credentialed CORS and its own Stripe return URLs; a stranger still gets 403', async t => {
    const originalFetch = globalThis.fetch;
    t.after(() => { globalThis.fetch = originalFetch; });
    let params;
    globalThis.fetch = async (url, options) => {
        params = new URLSearchParams(options.body);
        return Response.json({ url: 'https://checkout.stripe.com/example', livemode: true });
    };
    const env = { DB: rateLimitDB(), STRIPE_PRICE_ID: 'price_live', STRIPE_LIVE_SECRET_KEY: 'test-fixture', STRIPE_MODE: 'live',
        APP_ORIGIN: 'https://nocturne.mitwee.nl', EXTRA_APP_ORIGINS: 'https://sidequest-nocturne.mitwee.nl' };
    const ask = origin => handlePayments(new Request('https://api.mitwee.nl/payments/checkout', {
        method: 'POST', headers: { Origin: origin }, body: JSON.stringify({ email: 'buyer@example.com', returnTo: 'link' })
    }), env, resolveAppOrigin(env, origin));
    const side = await ask('https://sidequest-nocturne.mitwee.nl');
    assert.equal(side.status, 200);
    assert.equal(side.headers.get('access-control-allow-origin'), 'https://sidequest-nocturne.mitwee.nl');
    assert.equal(side.headers.get('access-control-allow-credentials'), 'true');
    assert.match(params.get('success_url'), /^https:\/\/sidequest-nocturne\.mitwee\.nl\/link\/\?payment=success/);
    assert.match(params.get('cancel_url'), /^https:\/\/sidequest-nocturne\.mitwee\.nl\/link\//);
    const main = await ask('https://nocturne.mitwee.nl');
    assert.match(params.get('success_url'), /^https:\/\/nocturne\.mitwee\.nl\/link\//);
    assert.equal(main.headers.get('access-control-allow-origin'), 'https://nocturne.mitwee.nl');
    const stranger = await ask('https://evil.example');
    assert.equal(stranger.status, 403);
    assert.equal(stranger.headers.get('access-control-allow-origin'), null);
});

test('live claim and webhook reject test payments without querying the database', async t => {
    const originalFetch = globalThis.fetch;
    t.after(() => { globalThis.fetch = originalFetch; });
    let queries = 0;
    const limiter = rateLimitDB();
    const env = {
        DB: { prepare(sql) {
            if (sql.includes('access_rate_limits')) return limiter.prepare(sql);
            queries++;
            throw new Error('must not query');
        } },
        STRIPE_MODE: 'live', STRIPE_LIVE_SECRET_KEY: 'fixture', SESSION_SECRET: 'fixture',
        STRIPE_LIVE_WEBHOOK_SECRET: 'whsec_fixture'
    };
    globalThis.fetch = async () => Response.json({
        id: 'cs_test_fixture', livemode: false, payment_status: 'paid',
        metadata: { product: 'nocturne_vr_access' }
    });
    const response = await handlePayments(new Request('https://api.mitwee.nl/payments/claim', {
        method: 'POST', headers: { Origin: 'https://nocturne.mitwee.nl' },
        body: JSON.stringify({ session_id: 'cs_test_fixture' })
    }), env, 'https://nocturne.mitwee.nl');
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, 'payment_mode_mismatch');
    const raw = JSON.stringify({
        livemode: false, type: 'checkout.session.completed',
        data: { object: { payment_status: 'paid' } }
    });
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', env.STRIPE_LIVE_WEBHOOK_SECRET).update(`${timestamp}.${raw}`).digest('hex');
    const webhook = await handlePayments(new Request('https://api.mitwee.nl/payments/webhook', {
        method: 'POST', headers: { 'Stripe-Signature': `t=${timestamp},v1=${signature}` }, body: raw
    }), env, 'https://nocturne.mitwee.nl');
    assert.equal(webhook.status, 400);
    assert.equal(queries, 0);
});
