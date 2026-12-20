const camera = document.getElementById('camera');
const canvas = document.getElementById('photoCanvas');
const cameraPlaceholder = document.getElementById('cameraPlaceholder');
const cameraStatus = document.getElementById('cameraStatus');
const captureProgress = document.getElementById('captureProgress');
const cameraNote = document.getElementById('cameraNote');
const countdown = document.getElementById('countdown');
const flash = document.getElementById('flash');
const startCameraBtn = document.getElementById('startCameraBtn');
const captureBtn = document.getElementById('captureBtn');
const switchCameraBtn = document.getElementById('switchCameraBtn');
const retakeBtn = document.getElementById('retakeBtn');
const resultSection = document.getElementById('resultSection');
const resultImage = document.getElementById('resultImage');
const downloadBtn = document.getElementById('downloadBtn');
const downloadHint = document.getElementById('downloadHint');
const downloadGifBtn = document.getElementById('downloadGifBtn');
const downloadMotionBtn = document.getElementById('downloadMotionBtn');
const newPhotoBtn = document.getElementById('newPhotoBtn');
const timerSelect = document.getElementById('timerSelect');
const photoCountSelect = document.getElementById('photoCountSelect');
const mirrorToggle = document.getElementById('mirrorToggle');
const templateTextFields = document.getElementById('templateTextFields');
const templateBackgroundInput = document.getElementById('templateBackgroundInput');
const templateForegroundInput = document.getElementById('templateForegroundInput');
const templateButtons = document.querySelectorAll('[data-template]');
const filterGrid = document.getElementById('filterGrid');
const partnerPhotoInput = document.getElementById('partnerPhotoInput');
const uploadStatus = document.getElementById('uploadStatus');
const removePartnerBtn = document.getElementById('removePartnerBtn');
const saveOverlay = document.getElementById('saveOverlay');
const saveOverlayImage = document.getElementById('saveOverlayImage');
const closeSaveOverlayBtn = document.getElementById('closeSaveOverlayBtn');

const templateColors = {
    classic: { background: '#8d0000', foreground: '#fff7ef' },
    polaroid: { background: '#f8f5ed', foreground: '#292929' },
    film: { background: '#252525', foreground: '#ffffff' },
    love: { background: '#e7b7ad', foreground: '#6e3735' },
    pastel: { background: '#f7d7df', foreground: '#76536b' },
    floral: { background: '#f4e5ce', foreground: '#78624a' },
    retro: { background: '#f3e2c0', foreground: '#4a2e1c' },
    collage: { background: '#f5eee2', foreground: '#573f32' },
    analog: { background: '#20292a', foreground: '#ead6a1' }
};

// Judul dan tanggal dipakai bersama semua bingkai; teks lain disimpan per bingkai.
const SHARED_TEXT_KEYS = ['title', 'date'];
const isTouchDevice = window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 1;
const isInAppBrowser = /Instagram|FBAN|FBAV|FB_IAB|Line\/|WhatsApp|TikTok|Twitter|Snapchat|MicroMessenger/i.test(navigator.userAgent);

let stream = null;
let facingMode = 'user';
let selectedTemplate = 'classic';
let selectedFilter = 'normal';
let selectedPhotoCount = Number(photoCountSelect.value);
let capturedPhotos = [];
let partnerPhoto = null;
let captureInProgress = false;
let captureSequenceInProgress = false;
let sharedTexts = { title: 'solace', date: new Date().toLocaleDateString('id-ID') };
const frameTexts = {};
let lastResult = null;
let lastMotion = null;
let motionChunks = [];
let motionRecorder = null;
let renderToken = 0;
let previewTimer = null;
let resultTimer = null;
let filterThumbTimer = null;

// ---------- status & progres ----------

function setCameraMessage(message, status = 'SIAP') {
    cameraStatus.textContent = status;
    cameraNote.textContent = message;
}

function getSessionPhotos() {
    return partnerPhoto ? [partnerPhoto, ...capturedPhotos] : [...capturedPhotos];
}

function updateCaptureProgress() {
    const total = selectedPhotoCount;
    const current = Math.min(getSessionPhotos().length, total);
    captureProgress.textContent = `Foto ${current}/${total}`;
    captureBtn.disabled = !stream || captureSequenceInProgress || current >= total;
}

// ---------- kamera ----------

async function startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
        setCameraMessage('Browser ini tidak mendukung akses kamera. Gunakan browser modern.', 'TIDAK TERSEDIA');
        return;
    }
    startCameraBtn.disabled = true;
    setCameraMessage('Izinkan akses kamera pada dialog browser...', 'MEMINTA IZIN');
    try {
        if (stream) stream.getTracks().forEach(track => track.stop());
        stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode, width: { ideal: 1280 }, height: { ideal: 960 } },
            audio: false
        });
        camera.srcObject = stream;
        cameraPlaceholder.classList.add('hidden');
        switchCameraBtn.disabled = false;
        setCameraMessage('Kamera aktif. Siap menangkap momen.', 'AKTIF');
        updateCaptureProgress();
        startFilterThumbnails();
    } catch (error) {
        startCameraBtn.disabled = false;
        setCameraMessage('Akses kamera ditolak. Izinkan kamera di pengaturan browser lalu coba lagi.', 'GAGAL');
    }
}

function wait(milliseconds) {
    return new Promise(resolve => setTimeout(resolve, milliseconds));
}

async function runCountdown(seconds = Number(timerSelect.value)) {
    for (let remaining = seconds; remaining > 0; remaining -= 1) {
        countdown.textContent = remaining;
        await wait(1000);
    }
    countdown.textContent = '';
}

function drawPhoto(source, targetCanvas) {
    const width = source.videoWidth || source.naturalWidth;
    const height = source.videoHeight || source.naturalHeight;
    const size = Math.min(width, height);
    const sourceX = (width - size) / 2;
    const sourceY = (height - size) / 2;
    targetCanvas.width = size;
    targetCanvas.height = size;
    const context = targetCanvas.getContext('2d');
    context.save();
    if (mirrorToggle.checked) {
        context.translate(size, 0);
        context.scale(-1, 1);
    }
    context.drawImage(source, sourceX, sourceY, size, size, 0, 0, size, size);
    context.restore();
    return targetCanvas.toDataURL('image/jpeg', 0.92);
}

// ---------- teks bingkai ----------

function getTexts(template = selectedTemplate) {
    const values = {};
    FrameStudio.textFields(template).forEach(field => {
        if (SHARED_TEXT_KEYS.includes(field.key)) {
            values[field.key] = sharedTexts[field.key] ?? field.default;
        } else {
            values[field.key] = frameTexts[template]?.[field.key] ?? field.default;
        }
    });
    return values;
}

function setText(key, value) {
    if (SHARED_TEXT_KEYS.includes(key)) {
        sharedTexts[key] = value;
    } else {
        frameTexts[selectedTemplate] = { ...frameTexts[selectedTemplate], [key]: value };
    }
}

function renderTextFields() {
    const values = getTexts();
    const fields = FrameStudio.textFields(selectedTemplate).map(field => {
        const label = document.createElement('label');
        label.className = 'editor-field';
        const caption = document.createElement('span');
        caption.textContent = field.label;
        const input = document.createElement('input');
        input.type = 'text';
        input.maxLength = field.key === 'title' ? 24 : 30;
        input.value = values[field.key];
        input.placeholder = field.default || 'Kosong = disembunyikan';
        input.addEventListener('input', () => {
            setText(field.key, input.value);
            scheduleResultRender();
            scheduleTemplatePreviews();
        });
        label.append(caption, input);
        return label;
    });
    templateTextFields.replaceChildren(...fields);
}

// ---------- filter ----------

function applyCameraFilter() {
    camera.style.filter = FrameStudio.cssFilter(selectedFilter);
}

function buildFilterGrid() {
    const cards = FrameStudio.filters.map(filter => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'filter-card';
        button.dataset.filter = filter.key;
        button.classList.toggle('active', filter.key === selectedFilter);
        const thumb = document.createElement('div');
        thumb.className = 'filter-thumb';
        thumb.style.filter = filter.css;
        const name = document.createElement('span');
        name.textContent = filter.name;
        button.append(thumb, name);
        button.addEventListener('click', () => {
            selectedFilter = filter.key;
            filterGrid.querySelectorAll('.filter-card').forEach(card => card.classList.toggle('active', card === button));
            applyCameraFilter();
            scheduleResultRender(0);
        });
        return button;
    });
    filterGrid.replaceChildren(...cards);
}

function updateFilterThumbnails() {
    if (!stream || !camera.videoWidth) return;
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = 160;
    thumbCanvas.height = 160;
    const size = Math.min(camera.videoWidth, camera.videoHeight);
    const context = thumbCanvas.getContext('2d');
    if (mirrorToggle.checked) {
        context.translate(160, 0);
        context.scale(-1, 1);
    }
    context.drawImage(camera, (camera.videoWidth - size) / 2, (camera.videoHeight - size) / 2, size, size, 0, 0, 160, 160);
    const url = `url(${thumbCanvas.toDataURL('image/jpeg', 0.7)})`;
    filterGrid.querySelectorAll('.filter-thumb').forEach(thumb => { thumb.style.backgroundImage = url; });
}

function startFilterThumbnails() {
    clearInterval(filterThumbTimer);
    setTimeout(updateFilterThumbnails, 600);
    filterThumbTimer = setInterval(updateFilterThumbnails, 3000);
}

// ---------- render hasil ----------

function loadImage(source) {
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = source;
    });
}

function getFrameOptions(template = selectedTemplate, forPreview = false) {
    const colors = forPreview
        ? templateColors[template]
        : { background: templateBackgroundInput.value, foreground: templateForegroundInput.value };
    return {
        template,
        texts: getTexts(template),
        background: colors.background,
        foreground: colors.foreground,
        filter: forPreview ? 'normal' : selectedFilter
    };
}

function canvasToBlob(sourceCanvas) {
    return new Promise((resolve, reject) => {
        sourceCanvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Gagal membuat file foto'))), 'image/jpeg', 0.92);
    });
}

async function composePhotos(photoDataList) {
    const images = await Promise.all(photoDataList.map(loadImage));
    await FrameStudio.loadFonts();
    return FrameStudio.render(images, getFrameOptions());
}

async function renderResult() {
    const photos = getSessionPhotos();
    if (photos.length < selectedPhotoCount) return false;
    const token = ++renderToken;
    const resultCanvas = await composePhotos(photos.slice(0, selectedPhotoCount));
    const blob = await canvasToBlob(resultCanvas);
    if (token !== renderToken) return false;
    if (lastResult) URL.revokeObjectURL(lastResult.url);
    lastResult = { blob, url: URL.createObjectURL(blob) };
    resultImage.src = lastResult.url;
    downloadBtn.disabled = false;
    downloadGifBtn.disabled = getSessionPhotos().length === 0;
    return true;
}

function scheduleResultRender(delay = 200) {
    clearTimeout(resultTimer);
    resultTimer = setTimeout(() => {
        renderResult().catch(error => console.error('Gagal menampilkan hasil', error));
    }, delay);
}

async function renderTemplatePreviews() {
    await FrameStudio.loadFonts();
    const sample = [FrameStudio.placeholderPhoto(0)];
    templateButtons.forEach(button => {
        const image = button.querySelector('.template-preview img');
        if (!image) return;
        const preview = FrameStudio.render(sample, { ...getFrameOptions(button.dataset.template, true), scale: 0.6 });
        image.src = preview.toDataURL('image/jpeg', 0.85);
    });
}

function scheduleTemplatePreviews() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(renderTemplatePreviews, 300);
}

// ---------- ambil foto ----------

async function capturePhoto() {
    if (!stream || captureInProgress) return;
    captureInProgress = true;
    captureBtn.disabled = true;
    try {
        motionChunks = [];
        if (typeof MediaRecorder !== 'undefined' && stream?.getVideoTracks().length) {
            try {
                motionRecorder = new MediaRecorder(stream);
                motionRecorder.ondataavailable = event => { if (event.data.size) motionChunks.push(event.data); };
                motionRecorder.start();
            } catch { motionRecorder = null; }
        }
        setCameraMessage('Tahan pose sebentar...', 'MENGAMBIL');
        await runCountdown();
        flash.classList.remove('active');
        void flash.offsetWidth;
        flash.classList.add('active');
        capturedPhotos.push(drawPhoto(camera, canvas));
        if (motionRecorder?.state === 'recording') {
            const recorder = motionRecorder;
            await new Promise(resolve => {
                recorder.onstop = resolve;
                setTimeout(() => { if (recorder.state === 'recording') recorder.stop(); }, 900);
            });
            const motionBlob = new Blob(motionChunks, { type: recorder.mimeType || 'video/webm' });
            if (motionBlob.size) { lastMotion = motionBlob; downloadMotionBtn.disabled = false; }
            motionRecorder = null;
        }
        retakeBtn.disabled = false;
        const taken = getSessionPhotos().length;
        updateCaptureProgress();
        if (taken >= selectedPhotoCount) {
            setCameraMessage('Menyusun foto...', 'PROSES');
            await renderResult();
            resultSection.classList.remove('hidden');
            setCameraMessage('Semua slot terisi. Foto siap diunduh.', 'SELESAI');
            resultSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } else {
            setCameraMessage(`Foto tersimpan. Lanjutkan ke foto ${taken + 1}/${selectedPhotoCount}.`, 'LANJUT');
        }
    } catch (error) {
        console.error('Gagal mengambil foto', error);
        setCameraMessage('Foto gagal diproses. Coba ambil lagi.', 'GAGAL');
    } finally {
        captureInProgress = false;
        updateCaptureProgress();
    }
}

async function captureSequence() {
    if (!stream || captureSequenceInProgress) return;
    captureSequenceInProgress = true;
    updateCaptureProgress();
    try {
        while (getSessionPhotos().length < selectedPhotoCount) {
            const before = capturedPhotos.length;
            await capturePhoto();
            if (capturedPhotos.length === before) break;
        }
    } finally {
        captureSequenceInProgress = false;
        updateCaptureProgress();
    }
}

function resetPhoto() {
    renderToken += 1;
    capturedPhotos = [];
    lastMotion = null;
    motionChunks = [];
    downloadMotionBtn.disabled = true;
    downloadGifBtn.disabled = true;
    downloadBtn.disabled = true;
    resultImage.removeAttribute('src');
    resultSection.classList.add('hidden');
    setCameraMessage(stream ? 'Kamera aktif. Siap menangkap momen.' : 'Tekan "Mulai Kamera" untuk memulai.', stream ? 'AKTIF' : 'SIAP');
    updateCaptureProgress();
}

// ---------- unduh ----------

function showSaveOverlay() {
    if (!lastResult) return;
    const reader = new FileReader();
    reader.onload = () => {
        saveOverlayImage.src = reader.result;
        saveOverlay.classList.remove('hidden');
    };
    reader.readAsDataURL(lastResult.blob);
}

async function downloadResult() {
    if (!lastResult) return;
    const fileName = `photobooth-${Date.now()}.jpg`;

    // HP/tablet: buka menu bagikan bawaan supaya bisa "Simpan Gambar" ke galeri.
    if (isTouchDevice && typeof File === 'function' && navigator.canShare) {
        const file = new File([lastResult.blob], fileName, { type: 'image/jpeg' });
        if (navigator.canShare({ files: [file] })) {
            try {
                await navigator.share({ files: [file], title: 'Foto Photobooth' });
                return;
            } catch (error) {
                if (error.name === 'AbortError') return;
            }
        }
    }

    // Browser di dalam aplikasi (Instagram, WhatsApp, dll.) biasanya tidak bisa mengunduh.
    if (isInAppBrowser) {
        showSaveOverlay();
        return;
    }

    const link = document.createElement('a');
    link.href = lastResult.url;
    link.download = fileName;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
    if (isTouchDevice) downloadHint.classList.remove('hidden');
}

function encodeGif(frames, width, height, delay = 45) {
    const bytes = [];
    const push = (...values) => bytes.push(...values);
    const word = value => push(value & 255, value >> 8);
    const text = value => [...value].forEach(char => push(char.charCodeAt(0)));
    text('GIF89a'); word(width); word(height); push(0xf7, 0, 0);
    for (let i = 0; i < 256; i++) push(((i >> 5) & 7) * 255 / 7, ((i >> 2) & 7) * 255 / 7, (i & 3) * 255 / 3);
    frames.forEach(frame => {
        push(0x21, 0xf9, 4, 0); word(delay); push(0, 0, 0x2c); word(0); word(0); word(width); word(height); push(0, 8);
        const pixels = frame;
        const out = [];
        let bitBuffer = 0, bitCount = 0;
        const emit = code => { bitBuffer |= code << bitCount; bitCount += 9; while (bitCount >= 8) { out.push(bitBuffer & 255); bitBuffer >>= 8; bitCount -= 8; } };
        let dict = new Map(); let next = 258;
        emit(256);
        let prefix = pixels[0];
        for (let i = 1; i < pixels.length; i++) {
            const pixel = pixels[i]; const key = `${prefix},${pixel}`;
            if (dict.has(key)) prefix = dict.get(key);
            else {
                emit(prefix);
                if (next < 512) dict.set(key, next++);
                else { emit(256); dict = new Map(); next = 258; }
                prefix = pixel;
            }
        }
        emit(prefix); emit(257); if (bitCount) out.push(bitBuffer & 255);
        for (let i = 0; i < out.length; i += 255) { const part = out.slice(i, i + 255); push(part.length, ...part); }
        push(0);
    });
    push(0x3b);
    return new Blob([new Uint8Array(bytes)], { type: 'image/gif' });
}

async function downloadGif() {
    const photos = getSessionPhotos().slice(0, selectedPhotoCount);
    if (!photos.length) return;
    await FrameStudio.loadFonts();
    const frames = [];
    const width = 320;
    let outputHeight = 0;
    for (const photo of photos) {
        const composed = await composePhotos([photo]);
        const scaled = document.createElement('canvas'); scaled.width = width; scaled.height = Math.round(width * composed.height / composed.width);
        outputHeight = scaled.height;
        scaled.getContext('2d').drawImage(composed, 0, 0, scaled.width, scaled.height);
        const rgba = scaled.getContext('2d').getImageData(0, 0, width, scaled.height).data;
        const indexed = new Uint8Array(width * scaled.height);
        for (let i = 0, p = 0; i < rgba.length; i += 4, p++) indexed[p] = (rgba[i] >> 5) * 32 + (rgba[i + 1] >> 5) * 4 + (rgba[i + 2] >> 6);
        frames.push(indexed);
        if (photos.length === 1) frames.push(indexed);
    }
    const blob = encodeGif(frames, width, outputHeight);
    const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `photobooth-${Date.now()}.gif`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadMotion() {
    if (!lastMotion) return;
    const url = URL.createObjectURL(lastMotion); const link = document.createElement('a'); link.href = url; link.download = `photobooth-motion-${Date.now()}.webm`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- event ----------

startCameraBtn.addEventListener('click', startCamera);
captureBtn.addEventListener('click', captureSequence);
retakeBtn.addEventListener('click', resetPhoto);
newPhotoBtn.addEventListener('click', resetPhoto);
downloadBtn.addEventListener('click', downloadResult);
downloadGifBtn.addEventListener('click', () => downloadGif().catch(error => console.error('GIF gagal dibuat', error)));
downloadMotionBtn.addEventListener('click', downloadMotion);
closeSaveOverlayBtn.addEventListener('click', () => saveOverlay.classList.add('hidden'));

photoCountSelect.addEventListener('change', () => {
    selectedPhotoCount = Number(photoCountSelect.value);
    resetPhoto();
    setCameraMessage(`Jumlah foto diubah menjadi ${selectedPhotoCount}. Siap mengambil ulang.`, 'SIAP');
});

switchCameraBtn.addEventListener('click', () => {
    facingMode = facingMode === 'user' ? 'environment' : 'user';
    startCamera();
});

mirrorToggle.addEventListener('change', () => {
    camera.style.transform = mirrorToggle.checked ? 'scaleX(-1)' : 'none';
});

templateButtons.forEach(button => button.addEventListener('click', () => {
    templateButtons.forEach(item => item.classList.remove('active'));
    button.classList.add('active');
    selectedTemplate = button.dataset.template;
    const colors = templateColors[selectedTemplate];
    if (colors) {
        templateBackgroundInput.value = colors.background;
        templateForegroundInput.value = colors.foreground;
    }
    renderTextFields();
    scheduleResultRender(0);
}));

[templateBackgroundInput, templateForegroundInput]
    .forEach(input => input.addEventListener('input', () => scheduleResultRender()));

partnerPhotoInput.addEventListener('change', event => {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
        partnerPhoto = reader.result;
        uploadStatus.textContent = `${file.name} siap digabungkan`;
        removePartnerBtn.disabled = false;
        updateCaptureProgress();
        if (await renderResult().catch(() => false)) resultSection.classList.remove('hidden');
    };
    reader.readAsDataURL(file);
});

removePartnerBtn.addEventListener('click', () => {
    partnerPhoto = null;
    partnerPhotoInput.value = '';
    uploadStatus.textContent = 'Belum ada foto dari galeri';
    removePartnerBtn.disabled = true;
    resultSection.classList.add('hidden');
    updateCaptureProgress();
    setCameraMessage('Foto galeri dihapus.', stream ? 'AKTIF' : 'SIAP');
});

// ---------- mulai ----------

downloadBtn.disabled = true;
buildFilterGrid();
applyCameraFilter();
renderTextFields();
updateCaptureProgress();
renderTemplatePreviews();
