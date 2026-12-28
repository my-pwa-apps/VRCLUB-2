'use strict';

// Pairs a VR headset with an account from a phone: pairing code -> verified email -> access (invitation or purchase) -> approve.
// All credentials stay in HttpOnly cookies on the API host; this page keeps only the pairing code (in sessionStorage, so it
// survives the trip to Stripe and back).
(function linkPage() {
    const API = 'https://api.mitwee.nl/payments';
    const CODE_KEY = 'nocturne.linkCode';
    const title = document.getElementById('stepTitle');
    const step = document.getElementById('step');
    const status = document.getElementById('status');
    let access = null;
    let busy = false;
    // ?music=1 turns this page into the headset's music list instead of the pairing flow.
    const MUSIC_MODE = new URLSearchParams(window.location.search).get('music') === '1';
    const DEVELOPMENT = ['nocturnedev.mitwee.nl', 'nocturne-dev.pages.dev'].includes(window.location.hostname);

    const api = async (path, body) => {
        const response = await fetch(API + path, {
            credentials: 'include',
            ...(body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
            const error = new Error(data.message || data.error || `The service answered ${response.status}.`);
            error.status = response.status;
            error.body = data;
            throw error;
        }
        return data;
    };
    const savedCode = () => { try { return sessionStorage.getItem(CODE_KEY) || ''; } catch (_) { return ''; } };
    const saveCode = code => { try { sessionStorage.setItem(CODE_KEY, code); } catch (_) { /* private mode */ } };
    const clearCode = () => { try { sessionStorage.removeItem(CODE_KEY); } catch (_) { /* private mode */ } };

    const say = (message, error = false) => {
        status.textContent = message || '';
        status.className = `link-status${error ? ' error' : ''}`;
    };
    const el = (tag, text, className) => {
        const node = document.createElement(tag);
        if (text) node.textContent = text;
        if (className) node.className = className;
        return node;
    };
    const field = (label, type, attributes = {}) => {
        const id = `f${Math.random().toString(36).slice(2, 8)}`;
        const input = el('input');
        input.id = id;
        input.type = type;
        Object.assign(input, attributes);
        const wrapper = document.createDocumentFragment();
        const caption = el('label', label);
        caption.htmlFor = id;
        wrapper.append(caption, input);
        return { wrapper, input };
    };
    const action = (label, handler, secondary = false) => {
        const button = el('button', label, secondary ? 'secondary' : '');
        button.type = 'button';
        button.addEventListener('click', async event => {
            event.preventDefault();
            if (busy) return;
            busy = true;
            step.setAttribute('aria-busy', 'true');
            button.disabled = true;
            say('Working…');
            try { await handler(); }
            catch (error) { say(error.message, true); }
            finally {
                busy = false;
                step.setAttribute('aria-busy', 'false');
                button.disabled = false;
            }
        });
        return button;
    };
    const submitAction = (label, handler) => {
        const button = action(label, handler);
        button.type = 'submit';
        return button;
    };
    const show = (heading, ...nodes) => {
        title.textContent = heading;
        const form = el('form');
        form.noValidate = true;
        form.addEventListener('submit', event => event.preventDefault());
        form.append(...nodes);
        step.replaceChildren(form);
        title.focus();
    };
    const digits = value => String(value || '').replace(/\D/g, '');
    const groups = code => `${code.slice(0, 4)} ${code.slice(4)}`;

    function codeStep() {
        const { wrapper, input } = field('Code shown in your headset', 'text', {
            inputMode: 'numeric', autocomplete: 'off', maxLength: 9, placeholder: '0000 0000'
        });
        input.classList.add('code');
        input.value = groups(savedCode());
        show('Link your headset',
            el('p', 'Open NOCTURNE in your headset. It shows an eight-digit code. Enter it here to give that headset access to your account.'),
            wrapper,
            submitAction('Continue', async () => {
                const code = digits(input.value);
                if (code.length !== 8) throw new Error('Enter all eight digits shown in the headset.');
                saveCode(code);
                say('');
                await next();
            }));
        input.focus();
    }

    function emailStep() {
        const { wrapper, input } = field('Your email', 'email', { autocomplete: 'email', placeholder: 'you@example.com' });
        show('Verify your email',
            el('p', MUSIC_MODE
                ? 'Use the SAME email your headset is linked to: your music list belongs to that account. In the headset, load it with Music, Sources, ADD FROM PHONE, SYNC SAVED MUSIC. We send an eight-digit code to confirm it.'
                : 'We send an eight-digit code to confirm the account that owns VR access. Use the email you bought with or were invited under.'),
            wrapper,
            submitAction('Email me a code', async () => {
                const email = input.value.trim();
                if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Enter a valid email address.');
                const { challenge } = await api('/recovery/start', { email, intent: 'restore' });
                verifyStep(challenge, email);
            }),
            ...(MUSIC_MODE ? [] : [action('Use a different code', () => { clearCode(); codeStep(); say(''); }, true)]));
        input.focus();
    }

    function verifyStep(challenge, email) {
        const { wrapper, input } = field('Email code', 'text', { inputMode: 'numeric', autocomplete: 'one-time-code', maxLength: 9, placeholder: '0000 0000' });
        input.classList.add('code');
        show('Enter the email code',
            el('p', `We sent an eight-digit code to ${email}. It works once and expires in ten minutes.`),
            wrapper,
            submitAction('Verify', async () => {
                const code = digits(input.value);
                if (code.length !== 8) throw new Error('Enter all eight digits from the email.');
                access = await api('/recovery/verify', { challenge, code });
                say('');
                await next();
            }),
            action('Use a different email', emailStep, true));
        say('Check your email for the code.');
        input.focus();
    }

    function accessStep() {
        const { wrapper, input } = field('Invitation code', 'text', { inputMode: 'numeric', autocomplete: 'off', maxLength: 9, placeholder: '0000 0000' });
        input.classList.add('code');
        show('Get VR access',
            el('p', `${access.email} does not have VR access yet. Redeem an invitation or buy it once; desktop stays free.`),
            wrapper,
            submitAction('Redeem invitation', async () => {
                const code = digits(input.value);
                if (code.length !== 8) throw new Error('Enter the eight-digit invitation code.');
                access = await api('/redeem', { code });
                say('');
                await next();
            }),
            action('Buy VR access (€1.99)', async () => {
                const { url } = await api('/checkout', { email: access.email, returnTo: 'link' });
                if (!url) throw new Error('Checkout did not return a payment page.');
                window.location.assign(url);
            }, true));
    }

    function confirmStep(replaceChoices) {
        const code = savedCode();
        const name = field('Name for this headset', 'text', { maxLength: 60, value: 'Meta Quest' });
        const nodes = [
            el('p', `Link the headset showing ${groups(code)} to ${access.email}?`),
            el('p', 'Only continue if you started this on your own headset a moment ago. Linking gives that headset VR access on your account.', 'link-warning'),
            name.wrapper
        ];
        const link = replaceDevice => action(replaceDevice ? 'Replace it and link this headset' : 'Link this headset', async () => {
            const result = await api('/link/approve', {
                code, name: name.input.value.trim() || 'Meta Quest', ...(replaceDevice ? { replaceDevice } : {})
            }).catch(error => {
                if (error.status === 409 && error.body && error.body.error === 'device_limit' && !replaceDevice) {
                    confirmStep(error.body.devices);
                    say(error.message, true);
                    return null;
                }
                throw error;
            });
            if (!result) return;
            clearCode();
            show('Headset linked', el('p', 'Your headset will enter NOCTURNE by itself in a few seconds. You can close this page.', 'link-done'),
                el('p', `Linked to ${result.email || access.email}. You can remove devices later from the Access menu in the club.`, 'link-note'),
                musicLink());
            say('');
        });
        if (replaceChoices && replaceChoices.length) {
            nodes.push(el('p', 'Both device slots are in use. Choose one to replace; it loses access immediately.', 'link-note'));
            for (const device of replaceChoices) {
                const button = link(device.id);
                button.textContent = `Replace ${device.name || 'a device'}`;
                nodes.push(button);
            }
        } else {
            nodes.push(link());
        }
        nodes.push(action('Use a different code', () => { clearCode(); codeStep(); say(''); }, true));
        show('Confirm the link', ...nodes);
    }

    function musicLink() {
        const paragraph = el('p', '', 'link-note');
        const anchor = el('a', 'Add music for your headset');
        anchor.href = '?music=1';
        paragraph.append(anchor, ' — the headset app cannot type a link, so you add them here.');
        return paragraph;
    }

    async function claimCheckout() {
        const params = new URLSearchParams(window.location.search);
        const sessionId = params.get('session_id');
        if (params.get('payment') === 'success' && sessionId) {
            say('Confirming your payment…');
            access = await api('/claim', { session_id: sessionId });
            window.history.replaceState({}, '', window.location.pathname);
        } else if (params.get('payment') === 'cancelled') {
            window.history.replaceState({}, '', window.location.pathname);
            say('Payment cancelled. You were not charged.');
        }
    }

    // The headset app cannot type a link or open a file picker, so the owner keeps the list here and the headset loads it.
    async function musicStep() {
        const result = await api('/music');
        let items = Array.isArray(result.items) ? result.items : [];
        const MAX = 8;
        const save = async next => { items = (await api('/music/save', { items: next })).items; };

        const render = () => {
            const url = field('Music link', 'url', { inputMode: 'url', autocomplete: 'off', placeholder: 'https://example.com/set.mp3', maxLength: 500 });
            const name = field('Name (optional)', 'text', { maxLength: 60, placeholder: 'Friday set' });
            const nodes = [
                el('p', `Saved to ${access.email}. Your headset loads this list when it starts, or when you choose Music, Sources, Add from phone, Sync saved music.`)
            ];
            if (items.length) {
                const list = el('ul', '', 'music-list');
                items.forEach(item => {
                    const row = el('li');
                    row.append(el('strong', item.name || new URL(item.url).hostname), el('span', item.url, 'music-url'));
                    const remove = action('Remove', async () => {
                        await save(items.filter(other => other.url !== item.url));
                        render();
                        say('Removed. Press Sync saved music in the headset to update it.');
                    }, true);
                    remove.setAttribute('aria-label', `Remove ${item.name || item.url}`);
                    row.append(remove);
                    list.append(row);
                });
                nodes.push(list);
            } else {
                nodes.push(el('p', 'No music saved yet.', 'link-note'));
            }
            if (items.length < MAX) {
                nodes.push(url.wrapper, name.wrapper, submitAction('Add link', async () => {
                    const text = url.input.value.trim();
                    let parsed;
                    try { parsed = new URL(text); } catch (_) { throw new Error('Paste a full web address that starts with https://.'); }
                    if (parsed.protocol !== 'https:') throw new Error('Only HTTPS links work. Paste a direct audio link or a SoundCloud track.');
                    await save([...items, { url: text, name: name.input.value.trim() }]);
                    render();
                    say('Saved. Press Sync saved music in the headset to load it.');
                }));
            } else {
                nodes.push(el('p', `You have saved ${MAX} links, the most the headset keeps. Remove one to add another.`, 'link-note'));
            }
            nodes.push(el('p', 'Works with direct HTTPS audio links (MP3, M4A, OGG or a stream) and SoundCloud tracks their creator has published to podcast players; the Share link from the SoundCloud app works too. YouTube and Spotify pages do not work. Local files need a browser, not the headset app.', 'link-note'));
            nodes.push(action('Lighting preset transfer', lightingStep, true));
            nodes.push(action('Use a different email', async () => {
                await api('/recovery/signout', {});
                access = null;
                say('');
                emailStep();
            }, true));
            show('Your headset music', ...nodes);
        };
        render();
        say('');
    }

    async function lightingStep() {
        const result = await api('/lighting');
        let presets = result.presets;
        let revision = result.updatedAt;
        let staged = null;
        const render = () => {
            const nodes = [el('p', `Account: ${access.email}. Transfer replaces all 12 slots only after confirmation. The headset keeps its local presets until you explicitly import them.`)];
            if (presets) {
                const list = el('ul', '', 'music-list');
                presets.slots.forEach((preset, index) => {
                    if (!preset) return;
                    const row = el('li');
                    const name = field(`Slot ${index + 1} name`, 'text', { maxLength: 32, value: preset.name });
                    row.append(name.wrapper, action('Stage rename', () => {
                        const next = structuredClone(presets);
                        next.slots[index].name = name.input.value.trim();
                        staged = JSON.stringify(NocturnePresetValidator.parse(JSON.stringify(next)));
                        render();
                        say('Rename checked. Confirm replacement below.');
                    }, true));
                    list.append(row);
                });
                nodes.push(list);
                nodes.push(action('Download JSON', () => {
                    const url = URL.createObjectURL(new Blob([JSON.stringify(presets, null, 2)], { type: 'application/json' }));
                    const link = el('a');
                    link.href = url;
                    link.download = 'nocturne-lighting-presets.json';
                    link.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                    say('Lighting backup downloaded.');
                }, true));
            } else nodes.push(el('p', 'No lighting backup on this account yet.', 'link-note'));
            const file = field('Choose lighting preset JSON', 'file', { accept: '.json,application/json' });
            file.input.addEventListener('change', async () => {
                staged = null;
                const selected = file.input.files[0];
                if (!selected) return;
                try {
                    if (selected.size > 65536) throw new Error('The preset file is too large.');
                    const text = await selected.text();
                    if (file.input.files[0] !== selected) return;
                    staged = JSON.stringify(NocturnePresetValidator.parse(text));
                    render();
                    say('Backup checked. Confirm replacement below.');
                } catch (error) { say(error.message, true); }
            });
            nodes.push(file.wrapper);
            if (staged) {
                nodes.push(el('p', 'This replaces the entire account backup, including empty slots. Your headset is not changed yet.', 'link-warning'));
                nodes.push(action('Confirm replace account backup', async () => {
                    const saved = await api('/lighting/save', { presets: staged, expectedUpdatedAt: revision });
                    presets = saved.presets;
                    revision = saved.updatedAt;
                    staged = null;
                    render();
                    say('Account backup saved. Import it explicitly in the headset.');
                }));
                nodes.push(action('Cancel replacement', () => { staged = null; render(); say('Replacement cancelled.'); }, true));
            }
            nodes.push(action('Back to music', musicStep, true));
            show('Lighting preset transfer', ...nodes);
        };
        render();
        say('');
    }

    // Decides the next step from what is known: a code, a verified email, an entitled account.
    async function next() {
        if (MUSIC_MODE) {
            if (!access || !access.verified) {
                try { access = await api('/devices'); }
                catch (error) { if (error.status !== 401) throw error; access = null; }
            }
            if (!access || !access.verified) { emailStep(); return; }
            await musicStep();
            return;
        }
        if (!savedCode()) { codeStep(); return; }
        if (!access || !access.verified) {
            try { access = await api('/devices'); }
            catch (error) { if (error.status !== 401) throw error; access = null; }
        }
        if (!access || !access.verified) { emailStep(); return; }
        if (!access.entitled) { accessStep(); return; }
        confirmStep();
    }

    (async () => {
        if (DEVELOPMENT) {
            show('Phone companion unavailable',
                el('p', 'This development site has free VR entry but no verified-account phone companion. Music and lighting transfers are unavailable here.'),
                el('p', 'Use the desktop Music and lighting preset controls instead.', 'link-note'));
            return;
        }
        try {
            const fromUrl = digits(new URLSearchParams(window.location.search).get('code'));
            if (fromUrl.length === 8) {
                saveCode(fromUrl);
                window.history.replaceState({}, '', window.location.pathname);
            }
            await claimCheckout().catch(error => { say(error.message, true); });
            await next();
        } catch (error) {
            if (MUSIC_MODE) { emailStep(); say(error.message, true); return; }
            codeStep();
            say(error.message, true);
        }
    })();
}());
