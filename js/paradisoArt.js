'use strict';
// Canvas artwork for the Paradiso hall, painted at run time. Every design is original: the venue's real stained
// glass ("The Modern Morale", Strik and Van Houwelingen) is a copyrighted artwork and is deliberately NOT copied.
// The glass below keeps only the architecture's arrangement (lancets and roundels) with new "light and sound"
// motifs. Pure 2D-canvas code, so it can be unit-tested with a recording context.

(function () {
    function random(seed) {
        let a = seed >>> 0;
        return () => {
            a = (a + 0x6D2B79F5) >>> 0;
            let t = a;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    const AMBER = ['#f4b34a', '#e8942f', '#f7c766', '#d97b25', '#efa640'];
    const ACCENT = ['#a8231f', '#c23a28', '#7f1d33', '#2f6e62', '#31598c'];
    const pick = (list, rng) => list[Math.floor(rng() * list.length) % list.length];
    const LEAD = '#160c08';

    /** Round-headed lancet outline; the arc's radius is half the width. */
    function lancetPath(ctx, x, y, w, h) {
        const r = w / 2;
        ctx.beginPath();
        ctx.moveTo(x, y + h);
        ctx.lineTo(x, y + r);
        ctx.arc(x + r, y + r, r, Math.PI, 0);
        ctx.lineTo(x + w, y + h);
        ctx.closePath();
    }

    function paintPanes(ctx, x, y, w, h, cell, rng, colours) {
        for (let row = 0; row * cell < h; row++) {
            const offset = row % 2 ? cell / 2 : 0;
            for (let col = -1; col * cell < w; col++) {
                ctx.fillStyle = pick(colours, rng);
                ctx.globalAlpha = 0.78 + rng() * 0.22;
                ctx.fillRect(x + col * cell + offset, y + row * cell, cell + 0.5, cell + 0.5);
                ctx.globalAlpha = 1;
                ctx.strokeStyle = LEAD;
                ctx.lineWidth = Math.max(1.5, cell * 0.07);
                ctx.strokeRect(x + col * cell + offset, y + row * cell, cell, cell);
            }
        }
    }

    /** Concentric "sound ring" medallion with radial leading: the motif shared by every roundel. */
    function paintMedallion(ctx, cx, cy, r, rng, petals) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.clip();
        ctx.fillStyle = '#e59a35';
        ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
        for (let i = 0; i < petals; i++) {
            const a0 = (i / petals) * Math.PI * 2;
            const a1 = ((i + 0.5) / petals) * Math.PI * 2;
            ctx.beginPath();
            ctx.moveTo(cx, cy);
            ctx.arc(cx, cy, r * 0.82, a0, a1);
            ctx.closePath();
            ctx.fillStyle = i % 2 ? pick(ACCENT, rng) : pick(AMBER, rng);
            ctx.fill();
        }
        ctx.strokeStyle = LEAD;
        ctx.lineWidth = Math.max(2, r * 0.045);
        for (const k of [0.3, 0.55, 0.82, 0.96]) {
            ctx.beginPath();
            ctx.arc(cx, cy, r * k, 0, Math.PI * 2);
            ctx.stroke();
        }
        for (let i = 0; i < petals; i++) {
            const a = (i / petals) * Math.PI * 2;
            ctx.beginPath();
            ctx.moveTo(cx + Math.cos(a) * r * 0.3, cy + Math.sin(a) * r * 0.3);
            ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
            ctx.stroke();
        }
        ctx.fillStyle = '#fde7a8';
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.18, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        ctx.strokeStyle = LEAD;
        ctx.lineWidth = Math.max(3, r * 0.09);
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
    }

    function paintLancet(ctx, x, y, w, h, rng, seed) {
        ctx.save();
        lancetPath(ctx, x, y, w, h);
        ctx.clip();
        ctx.fillStyle = '#c56a22';
        ctx.fillRect(x, y, w, h);
        const border = w * 0.14;
        paintPanes(ctx, x, y, w, h, border, rng, ['#8e1b1b', '#a92c20', '#6d1530']);
        ctx.save();
        lancetPath(ctx, x + border, y + border, w - border * 2, h - border);
        ctx.clip();
        paintPanes(ctx, x + border, y + border, w - border * 2, h - border, w * 0.17, rng, AMBER);
        // A rising wave: one original line of coloured glass per lancet, out of phase with its neighbours.
        for (let k = 0; k < 2; k++) {
            ctx.strokeStyle = k ? '#2f6e62' : '#7f1d33';
            ctx.lineWidth = w * 0.09;
            ctx.beginPath();
            for (let i = 0; i <= 60; i++) {
                const t = i / 60;
                const px = x + w / 2 + Math.sin(t * Math.PI * 5 + seed + k * Math.PI) * w * 0.22;
                const py = y + h - t * h;
                if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
            }
            ctx.stroke();
            ctx.strokeStyle = LEAD;
            ctx.lineWidth = 2.5;
            ctx.stroke();
        }
        ctx.restore();
        for (const k of [0.3, 0.66]) paintMedallion(ctx, x + w / 2, y + h * k, w * 0.3, rng, 12);
        // Saddle bars carry the glass.
        ctx.strokeStyle = LEAD;
        ctx.lineWidth = Math.max(3, w * 0.03);
        for (let by = y + w / 2; by < y + h; by += h / 9) {
            ctx.beginPath(); ctx.moveTo(x, by); ctx.lineTo(x + w, by); ctx.stroke();
        }
        ctx.restore();
        lancetPath(ctx, x, y, w, h);
        ctx.strokeStyle = LEAD;
        ctx.lineWidth = Math.max(5, w * 0.06);
        ctx.stroke();
    }

    /**
     * One arched window into the rectangle (x, y, w, h): an outer round arch holding `lancets` lancets and their
     * roundels. Everything outside the arch is left black so the atlas can sit on a stone-coloured frame.
     */
    function paintStainedGlass(ctx, x, y, w, h, lancets, seed) {
        const rng = random(seed);
        ctx.save();
        lancetPath(ctx, x, y, w, h);
        ctx.clip();
        ctx.fillStyle = '#3a1c10';
        ctx.fillRect(x, y, w, h);
        const margin = w * 0.04;
        const inner = w - margin * 2;
        const lw = inner / lancets - margin * 0.5;
        const headH = w * 0.36;
        for (let i = 0; i < lancets; i++) {
            const lx = x + margin + i * (lw + margin * 0.75);
            const rise = lancets === 3 && i === 1 ? headH * 0.62 : headH;
            paintLancet(ctx, lx, y + rise, lw, h - rise - margin, rng, i * 1.7 + seed);
        }
        const roundels = lancets === 3 ? [[0.22, 0.2, 0.15], [0.5, 0.1, 0.16], [0.78, 0.2, 0.15]] : [[0.5, 0.14, 0.18]];
        for (const [rx, ry, rr] of roundels) paintMedallion(ctx, x + w * rx, y + w * ry, w * rr, rng, 16);
        // Hand-blown glass: faint mottling and streaks.
        for (let i = 0; i < 900; i++) {
            ctx.globalAlpha = 0.05 + rng() * 0.08;
            ctx.fillStyle = rng() < 0.5 ? '#fff3d0' : '#2a0d04';
            ctx.fillRect(x + rng() * w, y + rng() * h, 1 + rng() * 6, 2 + rng() * 14);
        }
        ctx.globalAlpha = 1;
        ctx.restore();
    }

    /** A cream parapet panel with a relief quatrefoil, tiled along the gallery frieze. */
    function paintFriezePanel(ctx, size) {
        ctx.fillStyle = '#d9cfbc';
        ctx.fillRect(0, 0, size, size);
        const inset = size * 0.08;
        ctx.fillStyle = '#c3b8a3';
        ctx.fillRect(inset, inset, size - inset * 2, size - inset * 2);
        ctx.fillStyle = '#e6ddcb';
        ctx.fillRect(inset * 1.5, inset * 1.5, size - inset * 3, size - inset * 3);
        const c = size / 2, r = size * 0.14, d = size * 0.13;
        const lobes = (dx, dy, fill) => {
            ctx.fillStyle = fill;
            for (const [ox, oy] of [[0, -d], [d, 0], [0, d], [-d, 0]]) {
                ctx.beginPath();
                ctx.arc(c + ox + dx, c + oy + dy, r, 0, Math.PI * 2);
                ctx.fill();
            }
        };
        lobes(2, 3, '#8f836c');
        lobes(-1, -1, '#f4eddf');
        lobes(0, 1, '#b8ac95');
    }

    /**
     * Openwork iron spandrel for one arcade bay: a round arch from the lower corners, its spandrels filled with
     * rings and struts. Transparent elsewhere (alpha-tested in the material).
     */
    function paintSpandrel(ctx, w, h) {
        ctx.clearRect(0, 0, w, h);
        const rail = h * 0.06;
        const archR = w / 2 - rail;
        const archH = h - rail * 2;
        ctx.strokeStyle = '#2c2a27';
        ctx.lineCap = 'round';
        ctx.lineWidth = rail;
        ctx.beginPath(); ctx.moveTo(0, rail / 2); ctx.lineTo(w, rail / 2); ctx.stroke();
        const arch = scale => {
            ctx.beginPath();
            ctx.ellipse(w / 2, h, archR * scale, archH * scale, 0, Math.PI, Math.PI * 2);
            ctx.stroke();
        };
        arch(1);
        ctx.lineWidth = rail * 0.55;
        arch(0.92);
        ctx.beginPath(); ctx.moveTo(rail / 2, 0); ctx.lineTo(rail / 2, h); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(w - rail / 2, 0); ctx.lineTo(w - rail / 2, h); ctx.stroke();
        for (const side of [0, 1]) {
            const mirror = x => (side ? w - x : x);
            const rings = [[0.11, 0.24, 0.085], [0.24, 0.13, 0.05], [0.07, 0.52, 0.045]];
            ctx.lineWidth = rail * 0.45;
            for (const [rx, ry, rr] of rings) {
                ctx.beginPath();
                ctx.arc(mirror(w * rx), h * ry, w * rr, 0, Math.PI * 2);
                ctx.stroke();
            }
            ctx.beginPath();
            ctx.moveTo(mirror(0), 0);
            ctx.lineTo(mirror(w * 0.21), h * 0.34);
            ctx.moveTo(mirror(0), h * 0.4);
            ctx.lineTo(mirror(w * 0.14), h * 0.46);
            ctx.moveTo(mirror(w * 0.36), 0);
            ctx.lineTo(mirror(w * 0.34), h * 0.13);
            ctx.stroke();
        }
    }

    /** Sawtooth lambrequin that hangs under each balcony fascia (alpha-tested). */
    function paintValance(ctx, w, h) {
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#cdbf9f';
        ctx.fillRect(0, 0, w, h * 0.45);
        const tooth = w / 8;
        for (let i = 0; i < 8; i++) {
            ctx.beginPath();
            ctx.moveTo(i * tooth, h * 0.45);
            ctx.lineTo(i * tooth + tooth / 2, h);
            ctx.lineTo((i + 1) * tooth, h * 0.45);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = '#6f6350';
            ctx.beginPath();
            ctx.arc(i * tooth + tooth / 2, h * 0.55, tooth * 0.11, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#cdbf9f';
        }
    }

    /** Tall pointed-arch wainscot under the apse frieze. */
    function paintWainscot(ctx, w, h) {
        ctx.fillStyle = '#4a3a2c';
        ctx.fillRect(0, 0, w, h);
        const bays = 4, bay = w / bays;
        for (let i = 0; i < bays; i++) {
            const x = i * bay + bay * 0.1, aw = bay * 0.8, top = h * 0.12;
            ctx.fillStyle = '#5b4835';
            ctx.beginPath();
            ctx.moveTo(x, h * 0.94);
            ctx.lineTo(x, top + aw * 0.5);
            ctx.quadraticCurveTo(x, top, x + aw / 2, top - aw * 0.08);
            ctx.quadraticCurveTo(x + aw, top, x + aw, top + aw * 0.5);
            ctx.lineTo(x + aw, h * 0.94);
            ctx.closePath();
            ctx.fill();
            ctx.strokeStyle = '#2d2219';
            ctx.lineWidth = w * 0.008;
            ctx.stroke();
            ctx.beginPath(); ctx.moveTo(x + aw / 2, top + aw * 0.1); ctx.lineTo(x + aw / 2, h * 0.94); ctx.stroke();
        }
    }

    /** Cream plank boarding of the barrel vault, with a few darker boards for age. */
    function paintVaultBoards(ctx, size, seed) {
        const rng = random(seed);
        const boards = 16, bw = size / boards;
        for (let i = 0; i < boards; i++) {
            const shade = 190 + Math.floor(rng() * 30);
            ctx.fillStyle = `rgb(${shade}, ${shade - 14}, ${shade - 40})`;
            ctx.fillRect(i * bw, 0, bw, size);
            ctx.fillStyle = 'rgba(60, 40, 24, 0.55)';
            ctx.fillRect(i * bw, 0, 2, size);
        }
        for (let i = 0; i < 500; i++) {
            ctx.fillStyle = `rgba(80, 55, 30, ${0.04 + rng() * 0.08})`;
            ctx.fillRect(rng() * size, rng() * size, 1 + rng() * 2, 4 + rng() * 22);
        }
    }

    /** Heavy black drape: soft vertical folds with a faint sheen. */
    function paintDrape(ctx, w, h) {
        ctx.fillStyle = '#060606';
        ctx.fillRect(0, 0, w, h);
        const folds = 14, fw = w / folds;
        for (let i = 0; i < folds; i++) {
            const gradient = ctx.createLinearGradient(i * fw, 0, (i + 1) * fw, 0);
            gradient.addColorStop(0, '#040404');
            gradient.addColorStop(0.45, '#161514');
            gradient.addColorStop(1, '#040404');
            ctx.fillStyle = gradient;
            ctx.fillRect(i * fw, 0, fw + 1, h);
        }
    }

    /** Soft vertical wash used by the additive architectural uplights: bright at the foot, gone at the top. */
    function paintWash(ctx, w, h) {
        const gradient = ctx.createLinearGradient(0, h, 0, 0);
        gradient.addColorStop(0, 'rgba(255,255,255,0.95)');
        gradient.addColorStop(0.25, 'rgba(255,255,255,0.5)');
        gradient.addColorStop(0.7, 'rgba(255,255,255,0.12)');
        gradient.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, w, h);
        const across = ctx.createLinearGradient(0, 0, w, 0);
        across.addColorStop(0, 'rgba(0,0,0,1)');
        across.addColorStop(0.3, 'rgba(0,0,0,0)');
        across.addColorStop(0.7, 'rgba(0,0,0,0)');
        across.addColorStop(1, 'rgba(0,0,0,1)');
        ctx.globalCompositeOperation = 'destination-out';
        ctx.fillStyle = across;
        ctx.fillRect(0, 0, w, h);
        ctx.globalCompositeOperation = 'source-over';
    }

    function paintSign(ctx, w, h, text) {
        ctx.fillStyle = '#14100c';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#c99d52';
        ctx.lineWidth = h * 0.06;
        ctx.strokeRect(h * 0.08, h * 0.08, w - h * 0.16, h - h * 0.16);
        ctx.fillStyle = '#f1dfb4';
        ctx.font = `bold ${Math.round(h * 0.52)}px serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, w / 2, h * 0.53);
    }

    /** A lit window: warm room behind glazing bars; `arched` gives it a round head. */
    function paintWindow(ctx, x, y, w, h, arched, glow) {
        const outline = () => {
            if (arched) lancetPath(ctx, x, y, w, h);
            else { ctx.beginPath(); ctx.rect(x, y, w, h); }
        };
        outline();
        ctx.fillStyle = glow;
        ctx.fill();
        ctx.strokeStyle = '#d8c7a2';
        ctx.lineWidth = Math.max(3, w * 0.08);
        ctx.stroke();
        ctx.strokeStyle = '#3a2416';
        ctx.lineWidth = Math.max(1.5, w * 0.03);
        ctx.beginPath();
        ctx.moveTo(x + w / 2, y);
        ctx.lineTo(x + w / 2, y + h);
        for (let k = 1; k < 4; k++) {
            ctx.moveTo(x, y + h * k / 4);
            ctx.lineTo(x + w, y + h * k / 4);
        }
        ctx.stroke();
    }

    /**
     * The Weteringschans front after G.B. Salm's 1879 elevation: red brick with stone bands, round-arched windows,
     * corbel frieze, a central gabled bay and the roof. Transparent above the roof line. `image` gives the metres.
     */
    function paintFacade(ctx, w, h, image) {
        const rng = random(1879);
        const px = x => (x - image.x0) / (image.x1 - image.x0) * w;
        // Heights in metres above the street (the image's bottom edge), as measured on the drawing.
        const py = height => (1 - height / (image.y1 - image.y0)) * h;
        const rect = (x0, x1, y0, y1, colour) => {
            ctx.fillStyle = colour;
            ctx.fillRect(px(x0), py(y1), px(x1) - px(x0), py(y0) - py(y1));
        };
        ctx.clearRect(0, 0, w, h);
        // Body, central gable and roof (heights above the street, as on the drawing).
        rect(-10.2, 10.2, 0, 17.1, '#7a3a28');
        ctx.fillStyle = '#3a3d45';
        ctx.beginPath();
        ctx.moveTo(px(-9.9), py(17.1));
        ctx.lineTo(px(-8.4), py(19.2));
        ctx.lineTo(px(8.4), py(19.2));
        ctx.lineTo(px(9.9), py(17.1));
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#7a3a28';
        ctx.beginPath();
        ctx.moveTo(px(-2.9), py(17.1));
        ctx.lineTo(px(0), py(20.3));
        ctx.lineTo(px(2.9), py(17.1));
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#c9b48c';
        ctx.lineWidth = 7;
        ctx.stroke();
        // Brick courses and bond.
        ctx.globalCompositeOperation = 'source-atop';
        for (let row = 0, y = 0; y < h; row++, y += 6) {
            for (let x = (row % 2) * 7; x < w; x += 14) {
                ctx.fillStyle = `rgba(${rng() < 0.5 ? '40,14,8' : '180,100,70'},${0.08 + rng() * 0.14})`;
                ctx.fillRect(x, y, 13, 5);
            }
        }
        ctx.globalCompositeOperation = 'source-over';
        // Stone plinth, bands, frieze and parapet.
        rect(-10.3, 10.3, 0, 1.2, '#8f8270');
        for (const [a, b] of [[5.8, 6.1], [11.7, 12.0], [15.0, 15.2], [16.5, 16.75]]) rect(-10.3, 10.3, a, b, '#c6b08a');
        ctx.strokeStyle = '#c6b08a';
        ctx.lineWidth = 4;
        for (let x = -9.8; x <= 9.8; x += 0.7) {
            ctx.beginPath();
            ctx.arc(px(x), py(15.75), (px(0.7) - px(0)) / 2 * 0.85, Math.PI, 0);
            ctx.stroke();
            rect(x - 0.35, x - 0.27, 15.3, 15.75, '#c6b08a');
        }
        for (let x = -10.1; x < 10.1; x += 0.55) rect(x, x + 0.3, 17.1, 17.45, '#a8957a');
        // Pinnacles at the corners and beside the gable.
        for (const [x, top] of [[-10, 18.8], [10, 18.8], [-2.9, 18.6], [2.9, 18.6]]) {
            rect(x - 0.22, x + 0.22, 16.8, top - 0.5, '#8f5440');
            ctx.fillStyle = '#c6b08a';
            ctx.beginPath();
            ctx.moveTo(px(x - 0.3), py(top - 0.5));
            ctx.lineTo(px(x), py(top + 0.2));
            ctx.lineTo(px(x + 0.3), py(top - 0.5));
            ctx.fill();
        }
        // Pilasters dividing the bays.
        for (const x of [-9.9, -6.3, -2.85, 2.85, 6.3, 9.9]) rect(x - 0.16, x + 0.16, 1.2, 15.2, '#8f5440');

        const lit = () => pick(['#f3b45c', '#e79a45', '#ffd08a', '#c77b36', '#4a2a1c'], rng);
        const window_ = (x, y0, y1, width, arched) => paintWindow(ctx, px(x - width / 2), py(y1), px(width) - px(0),
            py(y0) - py(y1), arched, lit());
        for (const side of [-1, 1]) {
            for (const x of [4.9, 7.9]) {
                window_(side * x, 1.8, 5.0, 1.7, false);
                window_(side * x, 7.0, 10.6, 1.8, true);
                for (const dx of [-0.45, 0.45]) window_(side * x + dx, 12.5, 14.3, 0.75, true);
            }
            window_(side * 1.25, 7.0, 10.8, 1.75, true);
        }
        for (const dx of [-0.95, 0, 0.95]) window_(dx, 12.4, dx === 0 ? 15.0 : 14.6, 0.8, true);
        // Rosette in the gable and the dark doorway the portal frames.
        ctx.fillStyle = '#e79a45';
        ctx.beginPath();
        ctx.arc(px(0), py(16.0), (px(0.75) - px(0)), 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#d8c7a2';
        ctx.lineWidth = 5;
        ctx.stroke();
        for (let k = 0; k < 8; k++) {
            ctx.beginPath();
            ctx.moveTo(px(0), py(16.0));
            ctx.lineTo(px(0) + Math.cos(k * Math.PI / 4) * (px(0.75) - px(0)), py(16.0) + Math.sin(k * Math.PI / 4) * (px(0.75) - px(0)));
            ctx.stroke();
        }
        ctx.fillStyle = '#e8a050';
        lancetPath(ctx, px(-1.6), py(6.0), px(1.6) - px(-1.6), py(4.0) - py(6.0));
        ctx.fill();
        for (const x of [-7.9, -4.9, 4.9, 7.9]) rect(x - 0.6, x + 0.6, 0.25, 0.8, '#2a1a12');
    }

    /** Four Amsterdam canal houses side by side; each fills a quarter and ends in its own gable. */
    function paintCanalHouses(ctx, w, h) {
        const rng = random(1612), slot = w / 4;
        ctx.clearRect(0, 0, w, h);
        const bricks = ['#4f2a20', '#2f2a2c', '#6a3b27', '#3d2b1f'];
        for (let i = 0; i < 4; i++) {
            const x = i * slot, top = h * 0.2;
            ctx.fillStyle = bricks[i];
            ctx.beginPath();
            ctx.moveTo(x + 2, h);
            ctx.lineTo(x + 2, top);
            if (i === 0) {
                for (let step = 1; step <= 4; step++) {
                    ctx.lineTo(x + slot * 0.1 * step, top - h * 0.035 * (step - 1));
                    ctx.lineTo(x + slot * 0.1 * step, top - h * 0.035 * step);
                }
                for (let step = 4; step >= 1; step--) {
                    ctx.lineTo(x + slot - slot * 0.1 * step, top - h * 0.035 * step);
                    ctx.lineTo(x + slot - slot * 0.1 * step, top - h * 0.035 * (step - 1));
                }
            } else if (i === 1) {
                ctx.lineTo(x + slot * 0.28, top);
                ctx.lineTo(x + slot * 0.3, top - h * 0.13);
                ctx.lineTo(x + slot * 0.7, top - h * 0.13);
                ctx.lineTo(x + slot * 0.72, top);
            } else if (i === 2) {
                ctx.quadraticCurveTo(x + slot * 0.3, top, x + slot * 0.32, top - h * 0.1);
                ctx.quadraticCurveTo(x + slot * 0.5, top - h * 0.18, x + slot * 0.68, top - h * 0.1);
                ctx.quadraticCurveTo(x + slot * 0.7, top, x + slot - 2, top);
            } else {
                ctx.lineTo(x + 2, top - h * 0.03);
                ctx.lineTo(x + slot - 2, top - h * 0.03);
            }
            ctx.lineTo(x + slot - 2, top);
            ctx.lineTo(x + slot - 2, h);
            ctx.closePath();
            ctx.fill();
            ctx.strokeStyle = '#d9d0c0';
            ctx.lineWidth = 6;
            ctx.stroke();
            for (let floor = 0; floor < 4; floor++) {
                const wy = h * (0.25 + floor * 0.17), wh = h * (floor === 3 ? 0.14 : 0.11);
                for (let col = 0; col < 3; col++) {
                    const wx = x + slot * (0.1 + col * 0.29);
                    ctx.fillStyle = '#d9d0c0';
                    ctx.fillRect(wx - 4, wy - 4, slot * 0.22 + 8, wh + 8);
                    ctx.fillStyle = rng() < 0.35 ? pick(['#f0b660', '#ffd690', '#c9843c'], rng) : '#141a24';
                    ctx.fillRect(wx, wy, slot * 0.22, wh);
                    ctx.fillStyle = '#d9d0c0';
                    ctx.fillRect(wx + slot * 0.105, wy, 3, wh);
                    ctx.fillRect(wx, wy + wh * 0.4, slot * 0.22, 3);
                }
            }
        }
    }

    function paintPavement(ctx, size) {
        const rng = random(31);
        ctx.fillStyle = '#4a3b33';
        ctx.fillRect(0, 0, size, size);
        const brick = size / 16;
        for (let row = 0; row * brick / 2 < size; row++) {
            for (let col = -1; col * brick < size; col++) {
                const tone = 58 + rng() * 34;
                ctx.fillStyle = `rgb(${tone + 14},${tone - 4},${tone - 14})`;
                ctx.fillRect(col * brick + (row % 2) * brick / 2 + 1, row * brick / 2 + 1, brick - 2, brick / 2 - 2);
            }
        }
    }

    /** One 12 m tile of the carriageway: asphalt, two tram tracks and the centre line, running across the image. */
    function paintRoad(ctx, w, h) {
        const rng = random(12);
        ctx.fillStyle = '#23232a';
        ctx.fillRect(0, 0, w, h);
        for (let i = 0; i < 9000; i++) {
            const tone = 25 + rng() * 40;
            ctx.fillStyle = `rgb(${tone},${tone},${tone + 4})`;
            ctx.fillRect(rng() * w, rng() * h, 2, 2);
        }
        ctx.fillStyle = '#9a9ea6';
        for (const y of [0.18, 0.37, 0.63, 0.82]) ctx.fillRect(0, y * h - 2, w, 4);
        ctx.fillStyle = '#c9c4b4';
        for (let x = 0; x < w; x += w / 6) ctx.fillRect(x, h * 0.5 - 3, w / 12, 6);
    }

    function paintNightSky(ctx, w, h) {
        const gradient = ctx.createLinearGradient(0, 0, 0, h);
        gradient.addColorStop(0, '#05070f');
        gradient.addColorStop(0.42, '#121a30');
        gradient.addColorStop(0.5, '#3a2a2c');
        gradient.addColorStop(1, '#0a0a0e');
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, w, h);
    }

    window.ParadisoArt = Object.freeze({
        paintStainedGlass, paintFriezePanel, paintSpandrel, paintValance, paintWainscot, paintVaultBoards,
        paintDrape, paintWash, lancetPath, paintSign, paintFacade, paintCanalHouses, paintPavement, paintRoad, paintNightSky
    });
})();
