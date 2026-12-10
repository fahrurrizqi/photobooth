// Frame Studio: draws every photobooth frame on a canvas.
// All sizes are in layout units on a 600-unit-wide strip; render() scales them up.
const FrameStudio = (() => {
    const STRIP_WIDTH = 600;

    const FONT_SPECS = [
        'italic 600 40px "Playfair Display"',
        '700 20px "DM Sans"',
        '500 20px "DM Sans"',
        '700 40px "Caveat"',
        '40px "Great Vibes"',
        '40px "Shrikhand"',
        '40px "VT323"'
    ];

    let fontsReady = null;

    function loadFonts() {
        if (!document.fonts?.load) return Promise.resolve();
        if (!fontsReady) {
            fontsReady = Promise.all(FONT_SPECS.map(spec => document.fonts.load(spec).catch(() => null)));
        }
        return fontsReady;
    }

    // ---------- color helpers ----------

    function hexToRgb(hex) {
        const value = hex.replace('#', '');
        const full = value.length === 3 ? value.split('').map(char => char + char).join('') : value;
        const number = parseInt(full, 16);
        return [(number >> 16) & 255, (number >> 8) & 255, number & 255];
    }

    function rgba(hex, alpha = 1) {
        const [red, green, blue] = hexToRgb(hex);
        return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
    }

    function mix(colorA, colorB, amount) {
        const a = hexToRgb(colorA);
        const b = hexToRgb(colorB);
        return '#' + a.map((value, index) => Math.round(value + (b[index] - value) * amount)
            .toString(16).padStart(2, '0')).join('');
    }

    function seeded(seed) {
        let state = seed >>> 0;
        return () => {
            state = (state + 0x6D2B79F5) >>> 0;
            let t = state;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    // ---------- shape helpers ----------

    function roundRectPath(ctx, x, y, w, h, r) {
        const radius = Math.max(0, Math.min(r, w / 2, h / 2));
        ctx.beginPath();
        ctx.moveTo(x + radius, y);
        ctx.arcTo(x + w, y, x + w, y + h, radius);
        ctx.arcTo(x + w, y + h, x, y + h, radius);
        ctx.arcTo(x, y + h, x, y, radius);
        ctx.arcTo(x, y, x + w, y, radius);
        ctx.closePath();
    }

    function archPath(ctx, x, y, w, h, archHeight) {
        const ry = Math.min(archHeight, h * 0.6);
        ctx.beginPath();
        ctx.moveTo(x, y + h);
        ctx.lineTo(x, y + ry);
        ctx.ellipse(x + w / 2, y + ry, w / 2, ry, 0, Math.PI, Math.PI * 2);
        ctx.lineTo(x + w, y + h);
        ctx.closePath();
    }

    function heartPath(ctx, cx, cy, size) {
        const s = size / 2;
        ctx.beginPath();
        ctx.moveTo(cx, cy + s * 0.9);
        ctx.bezierCurveTo(cx - s * 1.7, cy - s * 0.15, cx - s * 0.7, cy - s * 1.35, cx, cy - s * 0.42);
        ctx.bezierCurveTo(cx + s * 0.7, cy - s * 1.35, cx + s * 1.7, cy - s * 0.15, cx, cy + s * 0.9);
        ctx.closePath();
    }

    function sparklePath(ctx, cx, cy, r) {
        ctx.beginPath();
        ctx.moveTo(cx, cy - r);
        ctx.quadraticCurveTo(cx, cy, cx + r, cy);
        ctx.quadraticCurveTo(cx, cy, cx, cy + r);
        ctx.quadraticCurveTo(cx, cy, cx - r, cy);
        ctx.quadraticCurveTo(cx, cy, cx, cy - r);
        ctx.closePath();
    }

    function starPath(ctx, cx, cy, outer, inner, points = 5) {
        ctx.beginPath();
        for (let index = 0; index < points * 2; index += 1) {
            const radius = index % 2 ? inner : outer;
            const angle = (Math.PI * index) / points - Math.PI / 2;
            ctx.lineTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
        }
        ctx.closePath();
    }

    function drawCover(ctx, image, x, y, w, h) {
        const ratio = Math.max(w / image.width, h / image.height);
        const drawWidth = image.width * ratio;
        const drawHeight = image.height * ratio;
        ctx.drawImage(image, x + (w - drawWidth) / 2, y + (h - drawHeight) / 2, drawWidth, drawHeight);
    }

    // ---------- filters ----------
    // Each filter is a list of CSS filter functions, so the live camera preview
    // (CSS) and the saved photo (pixel math below) look the same.

    const FILTERS = {
        normal: { name: 'Normal', ops: [] },
        bw: { name: 'Hitam Putih', ops: [['grayscale', 1], ['contrast', 1.15]], grain: 14 },
        sepia: { name: 'Sepia', ops: [['sepia', 0.85], ['contrast', 1.05]], grain: 8 },
        vintage: { name: 'Vintage', ops: [['sepia', 0.35], ['saturate', 0.85], ['contrast', 0.9], ['brightness', 1.08]], grain: 10, vignette: 0.35 },
        warm: { name: 'Hangat', ops: [['sepia', 0.22], ['saturate', 1.3], ['brightness', 1.04]] },
        vivid: { name: 'Cerah', ops: [['saturate', 1.5], ['contrast', 1.12], ['brightness', 1.03]] },
        fade: { name: 'Pudar', ops: [['contrast', 0.82], ['saturate', 0.75], ['brightness', 1.12]] },
        drama: { name: 'Dramatis', ops: [['contrast', 1.35], ['saturate', 1.15], ['brightness', 0.95]], vignette: 0.4 },
        noir: { name: 'Noir', ops: [['grayscale', 1], ['contrast', 1.55], ['brightness', 0.92]], grain: 18, vignette: 0.55 }
    };

    function opMatrix(name, amount) {
        const a = amount;
        const inv = 1 - a;
        switch (name) {
            case 'grayscale':
                return [[0.2126 + 0.7874 * inv, 0.7152 - 0.7152 * inv, 0.0722 - 0.0722 * inv,
                    0.2126 - 0.2126 * inv, 0.7152 + 0.2848 * inv, 0.0722 - 0.0722 * inv,
                    0.2126 - 0.2126 * inv, 0.7152 - 0.7152 * inv, 0.0722 + 0.9278 * inv], [0, 0, 0]];
            case 'sepia':
                return [[0.393 + 0.607 * inv, 0.769 - 0.769 * inv, 0.189 - 0.189 * inv,
                    0.349 - 0.349 * inv, 0.686 + 0.314 * inv, 0.168 - 0.168 * inv,
                    0.272 - 0.272 * inv, 0.534 - 0.534 * inv, 0.131 + 0.869 * inv], [0, 0, 0]];
            case 'saturate':
                return [[0.213 + 0.787 * a, 0.715 - 0.715 * a, 0.072 - 0.072 * a,
                    0.213 - 0.213 * a, 0.715 + 0.285 * a, 0.072 - 0.072 * a,
                    0.213 - 0.213 * a, 0.715 - 0.715 * a, 0.072 + 0.928 * a], [0, 0, 0]];
            case 'brightness':
                return [[a, 0, 0, 0, a, 0, 0, 0, a], [0, 0, 0]];
            case 'contrast': {
                const offset = (0.5 - 0.5 * a) * 255;
                return [[a, 0, 0, 0, a, 0, 0, 0, a], [offset, offset, offset]];
            }
            default:
                return [[1, 0, 0, 0, 1, 0, 0, 0, 1], [0, 0, 0]];
        }
    }

    function composeOps(ops) {
        let matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1];
        let offset = [0, 0, 0];
        ops.forEach(([name, amount]) => {
            const [m, o] = opMatrix(name, amount);
            const next = [];
            for (let row = 0; row < 3; row += 1) {
                for (let col = 0; col < 3; col += 1) {
                    next.push(m[row * 3] * matrix[col] + m[row * 3 + 1] * matrix[3 + col] + m[row * 3 + 2] * matrix[6 + col]);
                }
            }
            offset = [0, 1, 2].map(row => m[row * 3] * offset[0] + m[row * 3 + 1] * offset[1] + m[row * 3 + 2] * offset[2] + o[row]);
            matrix = next;
        });
        return { matrix, offset };
    }

    function cssFilter(key) {
        const filter = FILTERS[key];
        if (!filter || !filter.ops.length) return 'none';
        return filter.ops.map(([name, amount]) => `${name}(${amount})`).join(' ');
    }

    function applyFilter(image, w, h, scale, key, rand) {
        const filter = FILTERS[key];
        if (!filter || (!filter.ops.length && !filter.grain && !filter.vignette)) return image;
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        drawCover(ctx, image, 0, 0, canvas.width, canvas.height);
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const data = pixels.data;
        const { matrix: m, offset: o } = composeOps(filter.ops);
        const grain = filter.grain || 0;
        const vignette = filter.vignette || 0;
        const cx = canvas.width / 2;
        const cy = canvas.height / 2;
        const maxDistance = Math.hypot(cx, cy);
        for (let y = 0; y < canvas.height; y += 1) {
            for (let x = 0; x < canvas.width; x += 1) {
                const index = (y * canvas.width + x) * 4;
                const r = data[index];
                const g = data[index + 1];
                const b = data[index + 2];
                let nr = m[0] * r + m[1] * g + m[2] * b + o[0];
                let ng = m[3] * r + m[4] * g + m[5] * b + o[1];
                let nb = m[6] * r + m[7] * g + m[8] * b + o[2];
                if (grain) {
                    const noise = (rand() - 0.5) * grain;
                    nr += noise;
                    ng += noise;
                    nb += noise;
                }
                if (vignette) {
                    const d = Math.hypot(x - cx, y - cy) / maxDistance;
                    const t = Math.min(1, Math.max(0, (d - 0.45) / 0.55));
                    const factor = 1 - vignette * t * t * (3 - 2 * t);
                    nr *= factor;
                    ng *= factor;
                    nb *= factor;
                }
                data[index] = nr < 0 ? 0 : nr > 255 ? 255 : nr;
                data[index + 1] = ng < 0 ? 0 : ng > 255 ? 255 : ng;
                data[index + 2] = nb < 0 ? 0 : nb > 255 ? 255 : nb;
            }
        }
        ctx.putImageData(pixels, 0, 0);
        return canvas;
    }

    // ---------- editable texts ----------

    const COMMON_TEXTS = [
        ['title', 'Judul', 'solace'],
        ['date', 'Tanggal', '']
    ];

    const FRAME_TEXTS = {
        classic: [['eyebrow', 'Teks atas', 'PHOTOBOOTH'], ['label', 'Teks bawah', 'SENYUM HARI INI'], ['number', 'Awalan nomor foto', 'No.']],
        polaroid: [['caption', 'Caption foto pertama', 'kenangan'], ['stamp', 'Teks kecil', 'PHOTOBOOTH']],
        film: [['label', 'Teks bawah', 'PHOTOBOOTH / 2026'], ['edge', 'Tulisan tepi film', 'PHOTOBOOTH 400']],
        love: [['label', 'Teks bawah', 'DENGAN CINTA']],
        pastel: [['label', 'Teks label', 'GOOD VIBES']],
        floral: [['label', 'Teks bawah', 'HAPPY DAY']],
        retro: [['label', 'Teks bawah', 'memories']],
        collage: [['label', 'Teks stempel', 'OUR DAY']],
        analog: [['label', 'Teks bawah', 'MEMORIES ON AIR'], ['play', 'Tulisan layar kiri', 'PLAY'], ['channel', 'Awalan channel', 'CH']]
    };

    function textFields(template) {
        return [...COMMON_TEXTS, ...(FRAME_TEXTS[template] || [])]
            .map(([key, label, value]) => ({ key, label, default: value }));
    }

    function clippedPhoto(ctx, image, photo, makePath) {
        ctx.save();
        makePath();
        ctx.clip();
        drawCover(ctx, image, photo.x, photo.y, photo.w, photo.h);
        ctx.restore();
    }

    function drawFlower(ctx, cx, cy, r, petalColor, centerColor, rotation) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rotation);
        ctx.fillStyle = petalColor;
        for (let index = 0; index < 5; index += 1) {
            ctx.rotate((Math.PI * 2) / 5);
            ctx.beginPath();
            ctx.ellipse(0, -r * 0.52, r * 0.36, r * 0.52, 0, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.fillStyle = rgba('#ffffff', 0.35);
        for (let index = 0; index < 5; index += 1) {
            ctx.rotate((Math.PI * 2) / 5);
            ctx.beginPath();
            ctx.ellipse(0, -r * 0.5, r * 0.1, r * 0.34, 0, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.fillStyle = centerColor;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.24, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }

    function drawLeaf(ctx, x, y, length, angle, color) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(angle);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(length * 0.5, -length * 0.36, length, 0);
        ctx.quadraticCurveTo(length * 0.5, length * 0.36, 0, 0);
        ctx.fill();
        ctx.strokeStyle = rgba('#ffffff', 0.35);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(length * 0.1, 0);
        ctx.lineTo(length * 0.85, 0);
        ctx.stroke();
        ctx.restore();
    }

    // ---------- text helpers ----------

    function fitFont(ctx, text, maxWidth, size, build, minSize = 14) {
        let current = size;
        ctx.font = build(current);
        while (current > minSize && ctx.measureText(text).width > maxWidth) {
            current -= 2;
            ctx.font = build(current);
        }
        return current;
    }

    function spacedWidth(ctx, text, spacing) {
        const chars = [...text];
        return chars.reduce((sum, char) => sum + ctx.measureText(char).width, 0) + spacing * Math.max(0, chars.length - 1);
    }

    function spacedText(ctx, text, x, y, spacing, align = 'center') {
        const total = spacedWidth(ctx, text, spacing);
        let cursor = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
        const previousAlign = ctx.textAlign;
        ctx.textAlign = 'left';
        [...text].forEach(char => {
            ctx.fillText(char, cursor, y);
            cursor += ctx.measureText(char).width + spacing;
        });
        ctx.textAlign = previousAlign;
        return total;
    }

    function centerText(ctx, text, x, y) {
        ctx.textAlign = 'center';
        ctx.fillText(text, x, y);
    }

    function speckle(ctx, width, height, color, count, rand, maxAlpha = 0.06) {
        ctx.save();
        for (let index = 0; index < count; index += 1) {
            ctx.fillStyle = rgba(color, rand() * maxAlpha);
            ctx.beginPath();
            ctx.arc(rand() * width, rand() * height, 0.5 + rand() * 1.1, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.restore();
    }

    // ---------- frames ----------

    const FRAMES = {
        classic: {
            padX: 58,
            gap: 44,
            card: { side: 0, top: 0, bottom: 0 },
            headerHeight: o => (o.title ? 190 : 104),
            footerHeight: () => 140,
            background(ctx, L, o) {
                ctx.fillStyle = o.bg;
                ctx.fillRect(0, 0, L.width, L.height);
                const glow = ctx.createRadialGradient(L.width / 2, L.height * 0.4, 50, L.width / 2, L.height * 0.4, L.height * 0.75);
                glow.addColorStop(0, rgba('#ffffff', 0.06));
                glow.addColorStop(1, rgba('#000000', 0.22));
                ctx.fillStyle = glow;
                ctx.fillRect(0, 0, L.width, L.height);
                ctx.strokeStyle = rgba(o.fg, 0.6);
                ctx.lineWidth = 1.6;
                ctx.strokeRect(18, 18, L.width - 36, L.height - 36);
                ctx.strokeStyle = rgba(o.fg, 0.3);
                ctx.lineWidth = 0.8;
                ctx.strokeRect(25, 25, L.width - 50, L.height - 50);
                ctx.fillStyle = o.fg;
                [[18, 18], [L.width - 18, 18], [18, L.height - 18], [L.width - 18, L.height - 18]].forEach(([x, y]) => {
                    ctx.save();
                    ctx.translate(x, y);
                    ctx.rotate(Math.PI / 4);
                    ctx.fillRect(-5, -5, 10, 10);
                    ctx.restore();
                });
            },
            header(ctx, L, o) {
                ctx.fillStyle = rgba(o.fg, 0.75);
                ctx.font = '700 12px "DM Sans", sans-serif';
                spacedText(ctx, o.t.eyebrow || '', L.width / 2, 66, 6);
                if (o.title) {
                    ctx.fillStyle = o.fg;
                    fitFont(ctx, o.title, 460, 66, s => `italic 600 ${s}px "Playfair Display", serif`);
                    centerText(ctx, o.title, L.width / 2, 142);
                }
            },
            item(ctx, image, item, index, L, o) {
                const p = item.photo;
                ctx.strokeStyle = rgba(o.fg, 0.65);
                ctx.lineWidth = 1.2;
                ctx.strokeRect(p.x - 9, p.y - 9, p.w + 18, p.h + 18);
                clippedPhoto(ctx, image, p, () => { ctx.beginPath(); ctx.rect(p.x, p.y, p.w, p.h); });
                ctx.fillStyle = rgba(o.fg, 0.8);
                ctx.font = 'italic 600 13px "Playfair Display", serif';
                ctx.textAlign = 'right';
                ctx.fillText(`${o.t.number || ''} ${String(index + 1).padStart(2, '0')}`.trim(), p.x + p.w + 9, p.y + p.h + 28);
            },
            footer(ctx, L, o) {
                const y = L.footerTop;
                ctx.fillStyle = o.fg;
                ctx.font = '700 15px "DM Sans", sans-serif';
                if (o.label) {
                    const textWidth = spacedText(ctx, o.label, L.width / 2, y + 70, 6);
                    ctx.fillRect(L.width / 2 - textWidth / 2 - 56, y + 64, 38, 1.2);
                    ctx.fillRect(L.width / 2 + textWidth / 2 + 18, y + 64, 38, 1.2);
                }
                if (o.date) {
                    ctx.fillStyle = rgba(o.fg, 0.75);
                    ctx.font = '500 13px "DM Sans", sans-serif';
                    spacedText(ctx, o.date, L.width / 2, y + 98, 3);
                }
            }
        },

        polaroid: {
            padX: 50,
            gap: 38,
            card: { side: 22, top: 22, bottom: 84 },
            headerHeight: o => (o.title ? 150 : 76),
            footerHeight: () => 92,
            background(ctx, L, o) {
                ctx.fillStyle = o.bg;
                ctx.fillRect(0, 0, L.width, L.height);
                speckle(ctx, L.width, L.height, o.fg, Math.round(L.height * 0.8), o.rand, 0.07);
            },
            header(ctx, L, o) {
                if (o.title) {
                    ctx.fillStyle = o.fg;
                    fitFont(ctx, o.title, 480, 70, s => `700 ${s}px "Caveat", cursive`);
                    centerText(ctx, o.title, L.width / 2, 104);
                } else {
                    ctx.fillStyle = rgba(o.fg, 0.5);
                    ctx.font = '700 11px "DM Sans", sans-serif';
                    spacedText(ctx, o.t.stamp || '', L.width / 2, 48, 6);
                }
            },
            item(ctx, image, item, index, L, o) {
                const angle = ((index % 2 ? 1 : -1) * (1 + o.rand() * 1.4) * Math.PI) / 180;
                const cx = item.x + item.w / 2;
                const cy = item.y + item.h / 2;
                ctx.save();
                ctx.translate(cx, cy);
                ctx.rotate(angle);
                ctx.translate(-cx, -cy);
                ctx.save();
                ctx.shadowColor = 'rgba(0, 0, 0, 0.22)';
                ctx.shadowBlur = 22;
                ctx.shadowOffsetY = 10;
                ctx.fillStyle = '#fffefa';
                ctx.fillRect(item.x, item.y, item.w, item.h);
                ctx.restore();
                const p = item.photo;
                clippedPhoto(ctx, image, p, () => { ctx.beginPath(); ctx.rect(p.x, p.y, p.w, p.h); });
                ctx.strokeStyle = 'rgba(0, 0, 0, 0.08)';
                ctx.lineWidth = 1;
                ctx.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);
                const caption = L.count === 1
                    ? [o.t.caption, o.date].filter(Boolean).join(' · ')
                    : index === 0 ? (o.t.caption || '')
                        : index === L.count - 1 && o.date ? o.date : `#${index + 1}`;
                ctx.fillStyle = '#3a3631';
                fitFont(ctx, caption, p.w - 20, 36, s => `700 ${s}px "Caveat", cursive`);
                centerText(ctx, caption, cx, p.y + p.h + 56);
                ctx.save();
                ctx.translate(cx, item.y + 2);
                ctx.rotate(((index % 2 ? 3 : -3) * Math.PI) / 180);
                ctx.fillStyle = 'rgba(244, 236, 210, 0.72)';
                ctx.fillRect(-48, -14, 96, 28);
                ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
                for (let stripe = -44; stripe < 48; stripe += 12) ctx.fillRect(stripe, -14, 4, 28);
                ctx.restore();
                ctx.restore();
            },
            footer(ctx, L, o) {
                ctx.fillStyle = rgba(o.fg, 0.45);
                ctx.font = '700 11px "DM Sans", sans-serif';
                spacedText(ctx, o.t.stamp || '', L.width / 2, L.footerTop + 58, 6);
            }
        },

        film: {
            padX: 78,
            gap: 18,
            card: { side: 0, top: 0, bottom: 0 },
            headerHeight: o => (o.title ? 140 : 70),
            footerHeight: () => 120,
            background(ctx, L, o) {
                ctx.fillStyle = o.bg;
                ctx.fillRect(0, 0, L.width, L.height);
                const sheen = ctx.createLinearGradient(0, 0, L.width, 0);
                sheen.addColorStop(0, rgba('#000000', 0.25));
                sheen.addColorStop(0.5, rgba('#ffffff', 0.04));
                sheen.addColorStop(1, rgba('#000000', 0.25));
                ctx.fillStyle = sheen;
                ctx.fillRect(0, 0, L.width, L.height);
                ctx.fillStyle = 'rgba(246, 241, 230, 0.94)';
                for (let y = 14; y < L.height - 20; y += 44) {
                    roundRectPath(ctx, 20, y, 22, 28, 5);
                    ctx.fill();
                    roundRectPath(ctx, L.width - 42, y, 22, 28, 5);
                    ctx.fill();
                }
                ctx.save();
                ctx.fillStyle = '#f0a23b';
                ctx.font = '700 11px "DM Sans", sans-serif';
                ctx.translate(60, L.height);
                ctx.rotate(-Math.PI / 2);
                for (let x = 40; x < L.height - 40; x += 280) {
                    spacedText(ctx, o.t.edge || '', x, 0, 3, 'left');
                }
                ctx.restore();
            },
            header(ctx, L, o) {
                if (!o.title) return;
                ctx.fillStyle = o.fg;
                const size = fitFont(ctx, o.title.toUpperCase(), 380, 40, s => `700 ${s}px "DM Sans", sans-serif`);
                spacedText(ctx, o.title.toUpperCase(), L.width / 2, 96, size * 0.18);
            },
            item(ctx, image, item, index, L, o) {
                const p = item.photo;
                clippedPhoto(ctx, image, p, () => roundRectPath(ctx, p.x, p.y, p.w, p.h, 6));
                ctx.save();
                roundRectPath(ctx, p.x, p.y, p.w, p.h, 6);
                ctx.clip();
                ctx.fillStyle = 'rgba(255, 168, 80, 0.07)';
                ctx.fillRect(p.x, p.y, p.w, p.h);
                ctx.restore();
                ctx.save();
                ctx.fillStyle = '#f0a23b';
                ctx.font = '700 12px "DM Sans", sans-serif';
                ctx.translate(L.width - 58, p.y + p.h / 2);
                ctx.rotate(Math.PI / 2);
                ctx.textAlign = 'center';
                ctx.fillText(`▸ ${index * 2 + 1}      ${index * 2 + 1}A`, 0, 0);
                ctx.restore();
            },
            footer(ctx, L, o) {
                const y = L.footerTop;
                ctx.fillStyle = o.fg;
                ctx.font = '700 14px "DM Sans", sans-serif';
                spacedText(ctx, o.label, L.width / 2, y + 54, 6);
                if (o.date) {
                    ctx.fillStyle = '#f0a23b';
                    ctx.font = '700 12px "DM Sans", sans-serif';
                    spacedText(ctx, o.date, L.width / 2, y + 82, 4);
                }
            }
        },

        love: {
            padX: 60,
            gap: 32,
            card: { side: 12, top: 12, bottom: 12 },
            headerHeight: o => (o.title ? 172 : 86),
            footerHeight: o => (o.date ? 168 : 132),
            background(ctx, L, o) {
                const fill = ctx.createLinearGradient(0, 0, 0, L.height);
                fill.addColorStop(0, mix(o.bg, '#ffffff', 0.28));
                fill.addColorStop(0.5, o.bg);
                fill.addColorStop(1, mix(o.bg, o.fg, 0.1));
                ctx.fillStyle = fill;
                ctx.fillRect(0, 0, L.width, L.height);
                ctx.fillStyle = rgba(o.fg, 0.08);
                for (let row = 0, y = 26; y < L.height; row += 1, y += 52) {
                    for (let x = row % 2 ? 52 : 26; x < L.width; x += 52) {
                        heartPath(ctx, x, y, 12 + o.rand() * 4);
                        ctx.fill();
                    }
                }
            },
            header(ctx, L, o) {
                if (o.title) {
                    ctx.fillStyle = o.fg;
                    fitFont(ctx, o.title, 470, 86, s => `${s}px "Great Vibes", cursive`);
                    centerText(ctx, o.title, L.width / 2, 120);
                } else {
                    ctx.fillStyle = '#e0565b';
                    [-34, 0, 34].forEach((dx, index) => {
                        heartPath(ctx, L.width / 2 + dx, 48, index === 1 ? 24 : 16);
                        ctx.fill();
                    });
                }
            },
            item(ctx, image, item, index, L, o) {
                ctx.save();
                ctx.shadowColor = rgba(o.fg, 0.28);
                ctx.shadowBlur = 24;
                ctx.shadowOffsetY = 10;
                roundRectPath(ctx, item.x, item.y, item.w, item.h, 24);
                ctx.fillStyle = '#fffaf8';
                ctx.fill();
                ctx.restore();
                const p = item.photo;
                clippedPhoto(ctx, image, p, () => roundRectPath(ctx, p.x, p.y, p.w, p.h, 15));
                const right = index % 2 === 0;
                const hx = right ? item.x + item.w - 14 : item.x + 14;
                const hy = right ? item.y + 12 : item.y + item.h - 16;
                ctx.save();
                ctx.translate(hx, hy);
                ctx.rotate(right ? 0.25 : -0.25);
                heartPath(ctx, 0, 0, 54);
                ctx.fillStyle = '#e0565b';
                ctx.fill();
                ctx.lineWidth = 4;
                ctx.strokeStyle = '#fffaf8';
                ctx.stroke();
                ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
                ctx.beginPath();
                ctx.ellipse(-8, -6, 5, 3, -0.6, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
                ctx.fillStyle = rgba(o.fg, 0.75);
                heartPath(ctx, hx + (right ? -38 : 38), hy + (right ? -4 : 6), 18);
                ctx.fill();
            },
            footer(ctx, L, o) {
                const y = L.footerTop;
                ctx.fillStyle = '#e0565b';
                heartPath(ctx, L.width / 2, y + 50, 30);
                ctx.fill();
                ctx.fillStyle = o.fg;
                ctx.font = '700 15px "DM Sans", sans-serif';
                spacedText(ctx, o.label, L.width / 2, y + 96, 6);
                if (o.date) {
                    fitFont(ctx, o.date, 400, 34, s => `${s}px "Great Vibes", cursive`);
                    centerText(ctx, o.date, L.width / 2, y + 136);
                }
            }
        },

        pastel: {
            padX: 56,
            gap: 32,
            card: { side: 11, top: 11, bottom: 11 },
            headerHeight: o => (o.title ? 160 : 72),
            footerHeight: o => (o.date ? 132 : 104),
            background(ctx, L, o) {
                const fill = ctx.createLinearGradient(0, 0, L.width, L.height);
                fill.addColorStop(0, mix(o.bg, '#ffffff', 0.25));
                fill.addColorStop(0.5, mix(o.bg, '#d9cbf5', 0.55));
                fill.addColorStop(1, mix(o.bg, '#c8eee3', 0.6));
                ctx.fillStyle = fill;
                ctx.fillRect(0, 0, L.width, L.height);
                for (let index = 0; index < Math.max(6, L.height / 200); index += 1) {
                    const x = o.rand() * L.width;
                    const y = o.rand() * L.height;
                    const r = 90 + o.rand() * 120;
                    const blob = ctx.createRadialGradient(x, y, 0, x, y, r);
                    blob.addColorStop(0, rgba(['#ffffff', '#ffe3c4', '#d6ecff'][index % 3], 0.55));
                    blob.addColorStop(1, rgba('#ffffff', 0));
                    ctx.fillStyle = blob;
                    ctx.fillRect(x - r, y - r, r * 2, r * 2);
                }
                const confetti = ['#ffffff', '#ffd3a5', '#b8dcff', '#c6f2c0', '#f6b8d1'];
                for (let index = 0; index < L.height / 22; index += 1) {
                    ctx.fillStyle = rgba(confetti[index % confetti.length], 0.9);
                    ctx.beginPath();
                    ctx.arc(o.rand() * L.width, o.rand() * L.height, 2.5 + o.rand() * 3.5, 0, Math.PI * 2);
                    ctx.fill();
                }
            },
            header(ctx, L, o) {
                if (!o.title) return;
                ctx.fillStyle = o.fg;
                fitFont(ctx, o.title, 450, 62, s => `italic 600 ${s}px "Playfair Display", serif`);
                centerText(ctx, o.title, L.width / 2, 112);
                ctx.fillStyle = '#ffffff';
                sparklePath(ctx, L.width / 2 - ctx.measureText(o.title).width / 2 - 26, 84, 13);
                ctx.fill();
                sparklePath(ctx, L.width / 2 + ctx.measureText(o.title).width / 2 + 24, 112, 9);
                ctx.fill();
            },
            item(ctx, image, item, index, L, o) {
                ctx.save();
                ctx.shadowColor = rgba(o.fg, 0.25);
                ctx.shadowBlur = 28;
                ctx.shadowOffsetY = 12;
                roundRectPath(ctx, item.x, item.y, item.w, item.h, 32);
                ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
                ctx.fill();
                ctx.restore();
                const p = item.photo;
                clippedPhoto(ctx, image, p, () => roundRectPath(ctx, p.x, p.y, p.w, p.h, 23));
                const left = index % 2 === 0;
                const sx = left ? item.x + 6 : item.x + item.w - 6;
                const sy = left ? item.y + 8 : item.y + item.h - 8;
                ctx.save();
                ctx.shadowColor = rgba(o.fg, 0.3);
                ctx.shadowBlur = 6;
                ctx.fillStyle = '#ffffff';
                sparklePath(ctx, sx, sy, 24);
                ctx.fill();
                ctx.restore();
                ctx.fillStyle = mix(o.bg, o.fg, 0.35);
                sparklePath(ctx, sx + (left ? 30 : -30), sy + (left ? 26 : -26), 10);
                ctx.fill();
            },
            footer(ctx, L, o) {
                const y = L.footerTop;
                ctx.font = '700 13px "DM Sans", sans-serif';
                const textWidth = spacedWidth(ctx, o.label, 4);
                if (o.label) roundRectPath(ctx, L.width / 2 - textWidth / 2 - 26, y + 28, textWidth + 52, 38, 19);
                if (o.label) {
                    ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
                    ctx.fill();
                    ctx.strokeStyle = rgba(o.fg, 0.3);
                    ctx.lineWidth = 1.2;
                    ctx.stroke();
                }
                ctx.fillStyle = o.fg;
                spacedText(ctx, o.label, L.width / 2, y + 52, 4);
                if (o.date) {
                    ctx.fillStyle = rgba(o.fg, 0.8);
                    ctx.font = '500 14px "DM Sans", sans-serif';
                    spacedText(ctx, o.date, L.width / 2, y + 98, 2);
                }
            }
        },

        floral: {
            padX: 66,
            gap: 44,
            card: { side: 0, top: 0, bottom: 0 },
            headerHeight: o => (o.title ? 184 : 92),
            footerHeight: o => (o.date ? 150 : 120),
            petals: ['#e9a8a1', '#f3c7a3', '#c9a7cb', '#fff6ea'],
            leaves: ['#8fa07e', '#6f8660', '#a9b894'],
            cluster(ctx, cx, cy, scale, rand, flip) {
                const dir = flip ? -1 : 1;
                for (let index = 0; index < 4; index += 1) {
                    const angle = (flip ? Math.PI : 0) + dir * (-1.2 + index * 0.75 + rand() * 0.3);
                    drawLeaf(ctx, cx, cy, (34 + rand() * 16) * scale, angle, this.leaves[index % this.leaves.length]);
                }
                const spots = [[0, 0, 26], [dir * -28, 18, 17], [dir * 22, -24, 15], [dir * -10, -34, 8], [dir * 34, 12, 8]];
                spots.forEach(([dx, dy, r], index) => {
                    const petal = this.petals[(index + Math.floor(rand() * 4)) % this.petals.length];
                    const center = petal === '#fff6ea' ? '#e9b44c' : '#fff1d6';
                    drawFlower(ctx, cx + dx * scale, cy + dy * scale, r * scale, petal, center, rand() * Math.PI);
                });
            },
            background(ctx, L, o) {
                ctx.fillStyle = o.bg;
                ctx.fillRect(0, 0, L.width, L.height);
                speckle(ctx, L.width, L.height, o.fg, Math.round(L.height * 0.6), o.rand, 0.06);
                ctx.strokeStyle = rgba(o.fg, 0.3);
                ctx.lineWidth = 1;
                roundRectPath(ctx, 20, 20, L.width - 40, L.height - 40, 18);
                ctx.stroke();
            },
            header(ctx, L, o) {
                if (o.title) {
                    ctx.fillStyle = o.fg;
                    fitFont(ctx, o.title, 440, 82, s => `${s}px "Great Vibes", cursive`);
                    centerText(ctx, o.title, L.width / 2, 116);
                    this.divider(ctx, L.width / 2, 150, o);
                } else {
                    this.divider(ctx, L.width / 2, 54, o);
                }
            },
            divider(ctx, x, y, o) {
                ctx.strokeStyle = rgba(o.fg, 0.5);
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(x - 90, y);
                ctx.lineTo(x - 18, y);
                ctx.moveTo(x + 18, y);
                ctx.lineTo(x + 90, y);
                ctx.stroke();
                drawLeaf(ctx, x - 14, y, 18, Math.PI + 0.4, this.leaves[0]);
                drawLeaf(ctx, x + 14, y, 18, -0.4, this.leaves[0]);
                drawFlower(ctx, x, y, 11, this.petals[0], '#fff1d6', 0.3);
            },
            item(ctx, image, item, index, L, o) {
                const p = item.photo;
                const arch = p.w * 0.34;
                ctx.save();
                ctx.shadowColor = rgba(o.fg, 0.22);
                ctx.shadowBlur = 18;
                ctx.shadowOffsetY = 8;
                archPath(ctx, p.x, p.y, p.w, p.h, arch);
                ctx.fillStyle = o.bg;
                ctx.fill();
                ctx.restore();
                clippedPhoto(ctx, image, p, () => archPath(ctx, p.x, p.y, p.w, p.h, arch));
                ctx.strokeStyle = rgba(o.fg, 0.6);
                ctx.lineWidth = 1.4;
                archPath(ctx, p.x - 10, p.y - 10, p.w + 20, p.h + 20, arch + 10);
                ctx.stroke();
                const flip = index % 2 === 1;
                this.cluster(ctx, flip ? p.x - 4 : p.x + p.w + 4, p.y + p.h - 8, 1, o.rand, flip);
                if (index === 0) this.cluster(ctx, flip ? p.x + p.w : p.x + 6, p.y + arch * 0.55, 0.72, o.rand, !flip);
            },
            footer(ctx, L, o) {
                const y = L.footerTop;
                ctx.fillStyle = o.fg;
                ctx.font = '700 14px "DM Sans", sans-serif';
                spacedText(ctx, o.label, L.width / 2, y + 66, 6);
                if (o.date) {
                    ctx.fillStyle = rgba(o.fg, 0.8);
                    fitFont(ctx, o.date, 400, 32, s => `${s}px "Great Vibes", cursive`);
                    centerText(ctx, o.date, L.width / 2, y + 106);
                }
            }
        },

        retro: {
            padX: 60,
            gap: 30,
            card: { side: 8, top: 8, bottom: 8 },
            headerHeight: o => (o.title ? 214 : 160),
            footerHeight: o => (o.date ? 200 : 170),
            stripes: ['#d8512f', '#ec8a33', '#f1b73b', '#2f6f6a'],
            background(ctx, L, o) {
                ctx.fillStyle = o.bg;
                ctx.fillRect(0, 0, L.width, L.height);
                speckle(ctx, L.width, L.height, o.fg, Math.round(L.height * 0.9), o.rand, 0.08);
                const cy = L.headerH - 26;
                ctx.save();
                ctx.beginPath();
                ctx.rect(0, 0, L.width, cy);
                ctx.clip();
                this.stripes.forEach((color, index) => {
                    ctx.strokeStyle = color;
                    ctx.lineWidth = 20;
                    ctx.beginPath();
                    ctx.arc(L.width / 2, cy, Math.min(166, cy - 14) - index * 24, Math.PI, Math.PI * 2);
                    ctx.stroke();
                });
                ctx.restore();
                const stripeTop = L.height - 26 - this.stripes.length * 14;
                this.stripes.forEach((color, index) => {
                    ctx.fillStyle = color;
                    ctx.fillRect(0, stripeTop + index * 14, L.width, 10);
                });
            },
            header(ctx, L, o) {
                if (!o.title) return;
                const y = L.headerH - 44;
                fitFont(ctx, o.title, 440, 60, s => `${s}px "Shrikhand", cursive`);
                ctx.textAlign = 'center';
                ctx.lineJoin = 'round';
                ctx.lineWidth = 10;
                ctx.strokeStyle = o.bg;
                ctx.strokeText(o.title, L.width / 2, y);
                ctx.fillStyle = o.fg;
                ctx.fillText(o.title, L.width / 2, y);
            },
            item(ctx, image, item, index, L, o) {
                ctx.save();
                ctx.translate(6, 6);
                roundRectPath(ctx, item.x, item.y, item.w, item.h, 28);
                ctx.fillStyle = this.stripes[index % 3];
                ctx.fill();
                ctx.restore();
                roundRectPath(ctx, item.x, item.y, item.w, item.h, 28);
                ctx.fillStyle = o.fg;
                ctx.fill();
                const p = item.photo;
                clippedPhoto(ctx, image, p, () => roundRectPath(ctx, p.x, p.y, p.w, p.h, 21));
                ctx.save();
                roundRectPath(ctx, p.x, p.y, p.w, p.h, 21);
                ctx.clip();
                ctx.fillStyle = 'rgba(240, 160, 60, 0.1)';
                ctx.fillRect(p.x, p.y, p.w, p.h);
                ctx.restore();
            },
            footer(ctx, L, o) {
                const y = L.footerTop;
                ctx.fillStyle = o.fg;
                fitFont(ctx, o.label, 440, 34, s => `${s}px "Shrikhand", cursive`);
                centerText(ctx, o.label, L.width / 2, y + 62);
                if (o.date) {
                    ctx.font = '700 13px "DM Sans", sans-serif';
                    spacedText(ctx, o.date, L.width / 2, y + 92, 5);
                }
            }
        },

        collage: {
            padX: 72,
            gap: 48,
            card: { side: 12, top: 12, bottom: 12 },
            headerHeight: o => (o.title ? 168 : 80),
            footerHeight: o => (o.date ? 170 : 140),
            tapes: ['#f6c9c3', '#bfe1d9', '#f7e3a1', '#cfc4ee'],
            background(ctx, L, o) {
                ctx.fillStyle = o.bg;
                ctx.fillRect(0, 0, L.width, L.height);
                ctx.strokeStyle = rgba(o.fg, 0.07);
                ctx.lineWidth = 1;
                ctx.beginPath();
                for (let x = 12; x < L.width; x += 24) { ctx.moveTo(x, 0); ctx.lineTo(x, L.height); }
                for (let y = 12; y < L.height; y += 24) { ctx.moveTo(0, y); ctx.lineTo(L.width, y); }
                ctx.stroke();
                ctx.strokeStyle = 'rgba(224, 86, 91, 0.35)';
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.moveTo(40, 0);
                ctx.lineTo(40, L.height);
                ctx.stroke();
            },
            header(ctx, L, o) {
                if (!o.title) return;
                ctx.fillStyle = o.fg;
                fitFont(ctx, o.title, 420, 76, s => `700 ${s}px "Caveat", cursive`);
                centerText(ctx, o.title, L.width / 2, 108);
                const half = Math.min(ctx.measureText(o.title).width, 420) / 2;
                ctx.strokeStyle = '#e0565b';
                ctx.lineWidth = 3;
                ctx.lineCap = 'round';
                ctx.beginPath();
                for (let x = -half; x <= half; x += 4) {
                    const y = 126 + Math.sin(x / 9) * 3.5;
                    if (x === -half) ctx.moveTo(L.width / 2 + x, y); else ctx.lineTo(L.width / 2 + x, y);
                }
                ctx.stroke();
            },
            tape(ctx, x, y, angle, color) {
                ctx.save();
                ctx.translate(x, y);
                ctx.rotate(angle);
                ctx.fillStyle = rgba(color, 0.82);
                ctx.beginPath();
                ctx.moveTo(-46, -13);
                for (let step = 0; step <= 6; step += 1) ctx.lineTo(-46 + (step % 2 ? 4 : 0), -13 + step * (26 / 6));
                ctx.lineTo(46, 13);
                for (let step = 6; step >= 0; step -= 1) ctx.lineTo(46 - (step % 2 ? 4 : 0), -13 + step * (26 / 6));
                ctx.closePath();
                ctx.fill();
                ctx.clip();
                ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
                for (let stripe = -60; stripe < 60; stripe += 14) {
                    ctx.beginPath();
                    ctx.moveTo(stripe, -13);
                    ctx.lineTo(stripe + 6, -13);
                    ctx.lineTo(stripe + 16, 13);
                    ctx.lineTo(stripe + 10, 13);
                    ctx.fill();
                }
                ctx.restore();
            },
            sticker(ctx, kind, x, y, o) {
                ctx.save();
                ctx.translate(x, y);
                ctx.lineWidth = 3;
                ctx.strokeStyle = '#ffffff';
                ctx.shadowColor = 'rgba(0, 0, 0, 0.18)';
                ctx.shadowBlur = 6;
                ctx.shadowOffsetY = 2;
                if (kind === 'star') {
                    starPath(ctx, 0, 0, 28, 13);
                    ctx.fillStyle = '#f2c14e';
                } else if (kind === 'heart') {
                    heartPath(ctx, 0, 0, 50);
                    ctx.fillStyle = '#e0565b';
                } else {
                    ctx.beginPath();
                    ctx.arc(0, 0, 24, 0, Math.PI * 2);
                    ctx.fillStyle = '#f7d354';
                }
                ctx.fill();
                ctx.stroke();
                ctx.shadowColor = 'transparent';
                if (kind === 'smile') {
                    ctx.fillStyle = o.fg;
                    ctx.beginPath();
                    ctx.arc(-8, -6, 3, 0, Math.PI * 2);
                    ctx.arc(8, -6, 3, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.strokeStyle = o.fg;
                    ctx.lineWidth = 2.5;
                    ctx.beginPath();
                    ctx.arc(0, 2, 11, 0.2 * Math.PI, 0.8 * Math.PI);
                    ctx.stroke();
                }
                ctx.restore();
            },
            item(ctx, image, item, index, L, o) {
                const shift = index % 2 ? 18 : -18;
                const angle = ((index % 2 ? 1 : -1) * (1.8 + o.rand() * 1.6) * Math.PI) / 180;
                const cx = item.x + item.w / 2 + shift;
                const cy = item.y + item.h / 2;
                ctx.save();
                ctx.translate(cx, cy);
                ctx.rotate(angle);
                ctx.translate(-item.w / 2, -item.h / 2);
                ctx.save();
                ctx.shadowColor = 'rgba(0, 0, 0, 0.2)';
                ctx.shadowBlur = 14;
                ctx.shadowOffsetY = 6;
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, item.w, item.h);
                ctx.restore();
                const p = { x: item.photo.x - item.x, y: item.photo.y - item.y, w: item.photo.w, h: item.photo.h };
                clippedPhoto(ctx, image, p, () => { ctx.beginPath(); ctx.rect(p.x, p.y, p.w, p.h); });
                this.tape(ctx, 18, 8, -0.6, this.tapes[index % 4]);
                this.tape(ctx, item.w - 18, 8, 0.6, this.tapes[(index + 1) % 4]);
                const kind = ['star', 'heart', 'smile'][index % 3];
                this.sticker(ctx, kind, index % 2 ? 10 : item.w - 10, item.h - 12, o);
                ctx.restore();
            },
            footer(ctx, L, o) {
                const y = L.footerTop;
                ctx.save();
                ctx.translate(L.width / 2, y + 66);
                ctx.rotate(-0.05);
                ctx.font = '700 38px "Caveat", cursive';
                const textWidth = Math.min(ctx.measureText(o.label).width, 400);
                ctx.strokeStyle = '#e0565b';
                ctx.lineWidth = 2.5;
                if (o.label) {
                    roundRectPath(ctx, -textWidth / 2 - 24, -38, textWidth + 48, 56, 10);
                    ctx.stroke();
                }
                ctx.fillStyle = '#e0565b';
                fitFont(ctx, o.label, 400, 38, s => `700 ${s}px "Caveat", cursive`);
                centerText(ctx, o.label, 0, 2);
                ctx.restore();
                if (o.date) {
                    ctx.fillStyle = o.fg;
                    ctx.font = '700 28px "Caveat", cursive';
                    centerText(ctx, o.date, L.width / 2, y + 132);
                }
            }
        },

        analog: {
            padX: 44,
            gap: 40,
            card: { side: 26, top: 26, bottom: 74 },
            headerHeight: o => (o.title ? 200 : 118),
            footerHeight: o => (o.date ? 136 : 108),
            background(ctx, L, o) {
                const fill = ctx.createLinearGradient(0, 0, 0, L.height);
                fill.addColorStop(0, mix(o.bg, '#ffffff', 0.05));
                fill.addColorStop(1, mix(o.bg, '#000000', 0.35));
                ctx.fillStyle = fill;
                ctx.fillRect(0, 0, L.width, L.height);
                speckle(ctx, L.width, L.height, '#ffffff', Math.round(L.height * 0.7), o.rand, 0.05);
            },
            header(ctx, L, o) {
                if (!o.title) return;
                ctx.save();
                ctx.fillStyle = o.fg;
                ctx.shadowColor = rgba(o.fg, 0.6);
                ctx.shadowBlur = 14;
                fitFont(ctx, o.title.toUpperCase(), 480, 76, s => `${s}px "VT323", monospace`);
                centerText(ctx, o.title.toUpperCase(), L.width / 2, 100);
                ctx.restore();
            },
            item(ctx, image, item, index, L, o) {
                const body = mix(o.fg, '#2a2119', 0.8);
                if (index === 0) {
                    const ax = item.x + item.w / 2;
                    ctx.strokeStyle = mix(o.fg, '#555555', 0.5);
                    ctx.lineWidth = 3;
                    ctx.beginPath();
                    ctx.moveTo(ax, item.y - 4);
                    ctx.lineTo(ax - 70, item.y - 62);
                    ctx.moveTo(ax, item.y - 4);
                    ctx.lineTo(ax + 56, item.y - 70);
                    ctx.stroke();
                    ctx.fillStyle = mix(o.fg, '#555555', 0.4);
                    [[ax - 70, item.y - 62], [ax + 56, item.y - 70]].forEach(([x, y]) => {
                        ctx.beginPath();
                        ctx.arc(x, y, 5, 0, Math.PI * 2);
                        ctx.fill();
                    });
                    ctx.fillStyle = body;
                    ctx.beginPath();
                    ctx.ellipse(ax, item.y, 34, 14, 0, Math.PI, Math.PI * 2);
                    ctx.fill();
                }
                ctx.save();
                ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
                ctx.shadowBlur = 24;
                ctx.shadowOffsetY = 12;
                roundRectPath(ctx, item.x, item.y, item.w, item.h, 30);
                const shell = ctx.createLinearGradient(0, item.y, 0, item.y + item.h);
                shell.addColorStop(0, mix(body, '#ffffff', 0.12));
                shell.addColorStop(1, mix(body, '#000000', 0.25));
                ctx.fillStyle = shell;
                ctx.fill();
                ctx.restore();
                roundRectPath(ctx, item.x + 1, item.y + 1, item.w - 2, item.h - 2, 29);
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
                ctx.lineWidth = 2;
                ctx.stroke();

                const p = item.photo;
                const screen = () => roundRectPath(ctx, p.x, p.y, p.w, p.h, 34);
                screen();
                ctx.fillStyle = '#050605';
                ctx.fill();
                clippedPhoto(ctx, image, p, screen);
                ctx.save();
                screen();
                ctx.clip();
                ctx.fillStyle = 'rgba(70, 255, 190, 0.05)';
                ctx.fillRect(p.x, p.y, p.w, p.h);
                ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
                for (let y = p.y; y < p.y + p.h; y += 3) ctx.fillRect(p.x, y, p.w, 1);
                const vignette = ctx.createRadialGradient(p.x + p.w / 2, p.y + p.h / 2, p.w * 0.3, p.x + p.w / 2, p.y + p.h / 2, p.w * 0.78);
                vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
                vignette.addColorStop(1, 'rgba(0, 0, 0, 0.6)');
                ctx.fillStyle = vignette;
                ctx.fillRect(p.x, p.y, p.w, p.h);
                const glare = ctx.createLinearGradient(p.x, p.y, p.x + p.w * 0.6, p.y + p.h * 0.6);
                glare.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
                glare.addColorStop(1, 'rgba(255, 255, 255, 0)');
                ctx.fillStyle = glare;
                ctx.fillRect(p.x, p.y, p.w, p.h);

                ctx.fillStyle = '#9dff8a';
                ctx.shadowColor = '#5cff4a';
                ctx.shadowBlur = 8;
                ctx.font = '30px "VT323", monospace';
                ctx.textAlign = 'left';
                ctx.beginPath();
                ctx.moveTo(p.x + 26, p.y + 22);
                ctx.lineTo(p.x + 40, p.y + 31);
                ctx.lineTo(p.x + 26, p.y + 40);
                ctx.closePath();
                ctx.fill();
                ctx.fillText(o.t.play || '', p.x + 48, p.y + 41);
                ctx.textAlign = 'right';
                ctx.fillText(`${o.t.channel || ''} ${String(index + 1).padStart(2, '0')}`.trim(), p.x + p.w - 26, p.y + 41);
                ctx.font = '24px "VT323", monospace';
                ctx.textAlign = 'left';
                ctx.fillText(o.date || `SP 0:0${index}:2${index}`, p.x + 26, p.y + p.h - 22);
                ctx.restore();
                screen();
                ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
                ctx.lineWidth = 5;
                ctx.stroke();

                const panelY = p.y + p.h + 37;
                ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
                for (let line = 0; line < 5; line += 1) {
                    roundRectPath(ctx, p.x + 4, panelY - 14 + line * 7, p.w * 0.5, 3, 1.5);
                    ctx.fill();
                }
                [p.x + p.w - 22, p.x + p.w - 70].forEach((kx, knobIndex) => {
                    const knob = ctx.createRadialGradient(kx - 5, panelY - 5, 2, kx, panelY, 17);
                    knob.addColorStop(0, mix(o.fg, '#ffffff', 0.3));
                    knob.addColorStop(1, mix(o.fg, '#000000', 0.45));
                    ctx.fillStyle = knob;
                    ctx.beginPath();
                    ctx.arc(kx, panelY, 16, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
                    ctx.lineWidth = 2.5;
                    ctx.beginPath();
                    const turn = knobIndex ? -0.9 : 0.6 + index * 0.4;
                    ctx.moveTo(kx, panelY);
                    ctx.lineTo(kx + Math.sin(turn) * 12, panelY - Math.cos(turn) * 12);
                    ctx.stroke();
                });
                ctx.save();
                ctx.fillStyle = '#ff4d3d';
                ctx.shadowColor = '#ff4d3d';
                ctx.shadowBlur = 10;
                ctx.beginPath();
                ctx.arc(p.x + p.w - 108, panelY, 4, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
            },
            footer(ctx, L, o) {
                const y = L.footerTop;
                ctx.save();
                ctx.fillStyle = o.fg;
                ctx.shadowColor = rgba(o.fg, 0.5);
                ctx.shadowBlur = 10;
                ctx.font = '38px "VT323", monospace';
                spacedText(ctx, o.label, L.width / 2, y + 60, 3);
                if (o.date) {
                    ctx.fillStyle = rgba(o.fg, 0.7);
                    ctx.font = '26px "VT323", monospace';
                    spacedText(ctx, o.date, L.width / 2, y + 94, 2);
                }
                ctx.restore();
            }
        }
    };

    function aspectOf(image) {
        const ratio = image.height / image.width;
        return Math.min(1.4, Math.max(0.5, ratio || 1));
    }

    function layout(frame, images, o) {
        const width = STRIP_WIDTH;
        const { side, top, bottom } = frame.card;
        const photoWidth = width - frame.padX * 2 - side * 2;
        const headerH = frame.headerHeight(o);
        let cursor = headerH;
        const items = images.map((image, index) => {
            const photoHeight = Math.round(photoWidth * aspectOf(image));
            const item = {
                x: frame.padX,
                y: cursor,
                w: photoWidth + side * 2,
                h: top + photoHeight + bottom,
                photo: { x: frame.padX + side, y: cursor + top, w: photoWidth, h: photoHeight }
            };
            cursor += item.h + (index < images.length - 1 ? frame.gap : 0);
            return item;
        });
        const footerTop = cursor;
        return { width, height: footerTop + frame.footerHeight(o), headerH, footerTop, items, count: images.length };
    }

    function render(images, options) {
        const frame = FRAMES[options.template] || FRAMES.classic;
        const defaults = Object.fromEntries(textFields(options.template).map(field => [field.key, field.default]));
        const t = { ...defaults, ...(options.texts || {}) };
        Object.keys(t).forEach(key => { t[key] = String(t[key] ?? '').trim(); });
        const o = {
            t,
            title: t.title,
            date: t.date,
            label: t.label || '',
            bg: options.background || '#ffffff',
            fg: options.foreground || '#111111',
            rand: seeded(Object.keys(FRAMES).indexOf(options.template) * 7919 + 17)
        };
        const L = layout(frame, images, o);
        const scale = options.scale || 2;
        L.scale = scale;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(L.width * scale);
        canvas.height = Math.round(L.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.scale(scale, scale);
        ctx.textBaseline = 'alphabetic';
        frame.background(ctx, L, o);
        ctx.save();
        frame.header(ctx, L, o);
        ctx.restore();
        const filterRand = seeded(4242);
        images.forEach((image, index) => {
            const photo = L.items[index].photo;
            const filtered = applyFilter(image, photo.w, photo.h, scale, options.filter, filterRand);
            ctx.save();
            frame.item(ctx, filtered, L.items[index], index, L, o);
            ctx.restore();
        });
        ctx.save();
        frame.footer(ctx, L, o);
        ctx.restore();
        return canvas;
    }

    function placeholderPhoto(variant = 0) {
        const size = 320;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const tones = [['#d9d2c5', '#a99f90', '#81776b'], ['#cfd6d8', '#98a4a8', '#6f7b80']][variant % 2];
        const fill = ctx.createLinearGradient(0, 0, 0, size);
        fill.addColorStop(0, tones[0]);
        fill.addColorStop(1, tones[1]);
        ctx.fillStyle = fill;
        ctx.fillRect(0, 0, size, size);
        ctx.fillStyle = tones[2];
        ctx.beginPath();
        ctx.arc(size / 2, size * 0.42, size * 0.15, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(size / 2, size * 1.02, size * 0.34, size * 0.4, 0, 0, Math.PI * 2);
        ctx.fill();
        return canvas;
    }

    const filters = Object.entries(FILTERS).map(([key, filter]) => ({ key, name: filter.name, css: cssFilter(key) }));

    return { render, loadFonts, placeholderPhoto, textFields, filters, cssFilter, templates: Object.keys(FRAMES) };
})();
