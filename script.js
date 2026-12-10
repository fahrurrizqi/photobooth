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
const newPhotoBtn = document.getElementById('newPhotoBtn');
const timerSelect = document.getElementById('timerSelect');
const photoCountSelect = document.getElementById('photoCountSelect');
const mirrorToggle = document.getElementById('mirrorToggle');
const templateTitleInput = document.getElementById('templateTitleInput');
const templateDateInput = document.getElementById('templateDateInput');
const templateBackgroundInput = document.getElementById('templateBackgroundInput');
const templateForegroundInput = document.getElementById('templateForegroundInput');
const modeButtons = document.querySelectorAll('[data-mode]');
const templateButtons = document.querySelectorAll('[data-template]');
const partnerPhotoInput = document.getElementById('partnerPhotoInput');
const uploadStatus = document.getElementById('uploadStatus');
const removePartnerBtn = document.getElementById('removePartnerBtn');
const remoteCamera = document.getElementById('remoteCamera');
const roomPanel = document.getElementById('roomPanel');
const roomStatus = document.getElementById('roomStatus');
const roomLiveDot = document.getElementById('roomLiveDot');
const createRoomBtn = document.getElementById('createRoomBtn');
const copyRoomBtn = document.getElementById('copyRoomBtn');
const roomCodeWrap = document.getElementById('roomCodeWrap');
const roomCode = document.getElementById('roomCode');
const roomCodeInput = document.getElementById('roomCodeInput');
const joinRoomBtn = document.getElementById('joinRoomBtn');
const muteAudioBtn = document.getElementById('muteAudioBtn');
const duoHeadline = document.getElementById('duoHeadline');
const duoMessage = document.getElementById('duoMessage');
const duoProgress = document.getElementById('duoProgress');
const resultTitle = document.getElementById('resultTitle');
const resultText = document.getElementById('resultText');
const resultBadge = document.getElementById('resultBadge');

// Server untuk menembus jaringan berbeda (mis. data seluler vs Wi-Fi).
// STUN cukup kalau jaringan kedua perangkat ramah; untuk jaringan yang ketat
// dibutuhkan server TURN. Tambahkan kredensial TURN milikmu di sini, contoh dari
// metered.ca (ada paket gratis):
// { urls: 'turn:global.relay.metered.ca:443?transport=tcp', username: '...', credential: '...' }
const ICE_SERVERS = [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
    { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' }
];
const PEER_OPTIONS = { config: { iceServers: ICE_SERVERS } };
const CONNECT_TIMEOUT_MS = 20000;

let stream = null;
let facingMode = 'user';
let selectedTemplate = 'classic';
let selectedPhotoCount = Number(photoCountSelect.value);
let selectedMode = 'single';
let capturedPhotos = [];
let partnerPhoto = null;
let remotePhotos = [];
let peer = null;
let dataConnection = null;
let activeCall = null;
let activeRoomCode = '';
let captureInProgress = false;
let captureSequenceInProgress = false;
let isRoomHost = false;
let dualRenderToken = 0;
let dualRenderRunning = false;
let dualRenderQueued = false;
let remoteCaptureQueue = Promise.resolve();

const templateColors = {
    duo: { background: '#f6f3ec', foreground: '#151515' },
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

function getRequiredPhotoCount() {
    return selectedPhotoCount;
}

const templateLabels = {
    duo: 'KITA BERDUA',
    classic: 'SENYUM HARI INI',
    polaroid: 'KENANGAN',
    film: 'PHOTOBOOTH / 2026',
    love: 'DENGAN CINTA',
    pastel: 'GOOD VIBES',
    floral: 'HAPPY DAY',
    retro: 'MEMORIES',
    collage: 'OUR DAY',
    analog: 'MEMORIES ON AIR'
};

function getTemplateLabel(template = selectedTemplate) {
    return templateLabels[template] || templateLabels.classic;
}

function getSessionPhotos() {
    return partnerPhoto ? [partnerPhoto, ...capturedPhotos] : [...capturedPhotos];
}

function updateCaptureProgress() {
    const total = getRequiredPhotoCount();
    const current = selectedMode === 'dual'
        ? Math.min(Math.min(capturedPhotos.length, remotePhotos.length), total)
        : Math.min(getSessionPhotos().length, total);
    captureProgress.textContent = `Foto ${current}/${total}`;
    captureBtn.disabled = !stream || captureSequenceInProgress || current >= total || (selectedMode === 'dual' && !dataConnection?.open);
}

function makeRoomCode() {
    return Math.random().toString(36).slice(2, 8).toUpperCase();
}

function setRoomStatus(message, connected = false) {
    roomStatus.textContent = message;
    roomLiveDot.classList.toggle('connected', connected);
}

function closePeer() {
    if (peer) peer.destroy();
    peer = null;
    dataConnection = null;
    activeCall = null;
    createRoomBtn.disabled = false;
    joinRoomBtn.disabled = false;
}

function replaceCallTracks() {
    const connection = activeCall?.peerConnection;
    if (!connection || !stream) return;
    connection.getSenders().forEach(sender => {
        const track = sender.track && stream.getTracks().find(item => item.kind === sender.track.kind);
        if (track) sender.replaceTrack(track);
    });
}

const CONNECTION_FAILED_MESSAGE = 'Belum bisa tersambung langsung. Jaringan kalian kemungkinan memblokir koneksi. Coba pakai Wi-Fi yang sama, atau pasang server TURN.';

function watchMediaConnection(call) {
    const connection = call.peerConnection;
    if (!connection || connection.__watched) return;
    connection.__watched = true;
    const update = () => {
        if (activeCall !== call) return;
        const state = connection.connectionState || connection.iceConnectionState;
        if (state === 'connected' || state === 'completed') {
            setRoomStatus(dataConnection?.open ? 'Terhubung. Kalian bisa saling melihat dan siap foto bersama.' : 'Video tersambung. Menyiapkan jalur foto...', Boolean(dataConnection?.open));
        } else if (state === 'failed') {
            setRoomStatus(CONNECTION_FAILED_MESSAGE, false);
        } else if (state === 'disconnected') {
            setRoomStatus('Sambungan terputus sebentar, mencoba lagi...', false);
        }
    };
    connection.addEventListener('connectionstatechange', update);
    connection.addEventListener('iceconnectionstatechange', update);
}

function showRemoteStream(call) {
    activeCall = call;
    setRoomStatus('Menyambungkan ke teman...', false);
    watchMediaConnection(call);
    call.on('stream', remoteStream => {
        watchMediaConnection(call);
        remoteCamera.srcObject = remoteStream;
        remoteCamera.play().catch(() => {
            remoteCamera.muted = true;
            remoteCamera.play().catch(() => {});
            setRoomStatus('Video teman tersambung tanpa suara. Ketuk video teman untuk menyalakan suara.', Boolean(dataConnection?.open));
        });
    });
}

remoteCamera.addEventListener('playing', () => remoteCamera.classList.remove('hidden'));
remoteCamera.addEventListener('click', () => {
    remoteCamera.muted = false;
    remoteCamera.play().catch(() => {});
});

function setupDataConnection(connection) {
    dataConnection = connection;
    const timeout = setTimeout(() => {
        if (dataConnection === connection && !connection.open) setRoomStatus(CONNECTION_FAILED_MESSAGE, false);
    }, CONNECT_TIMEOUT_MS);
    connection.on('open', () => {
        clearTimeout(timeout);
        setRoomStatus('Terhubung. Temanmu siap foto bersama.', true);
        updateCaptureProgress();
    });
    connection.on('error', () => {
        if (dataConnection === connection) setRoomStatus(CONNECTION_FAILED_MESSAGE, false);
    });
    connection.on('data', async message => {
        if (message.type === 'reset') {
            if (message.count) setPhotoCount(message.count);
            resetPhoto(false);
            setCameraMessage('Teman memulai sesi foto baru.', 'AKTIF');
            return;
        }
        if (message.type === 'capture') {
            if (message.count && message.count !== selectedPhotoCount) setPhotoCount(message.count);
            remoteCaptureQueue = remoteCaptureQueue
                .then(() => capturePhoto(false, message.index, message.seconds))
                .catch(error => console.error('Gagal mengambil foto dari permintaan teman', error));
            return;
        }
        if (message.type === 'photo') {
            remotePhotos[message.index] = message.photo;
            updateCaptureProgress();
            scheduleDualRender();
        }
    });
    connection.on('close', () => {
        clearTimeout(timeout);
        if (dataConnection !== connection) return;
        dataConnection = null;
        setRoomStatus('Koneksi teman terputus.', false);
        updateCaptureProgress();
    });
}

function openPeerConnection(peerInstance, roomId, isHost) {
    peer = peerInstance;
    activeRoomCode = roomId;
    peer.on('error', error => {
        if (error.type === 'unavailable-id' && isHost) {
            peerInstance.destroy();
            openPeerConnection(new Peer(makeRoomCode(), PEER_OPTIONS), activeRoomCode, true);
            return;
        }
        if (peer !== peerInstance) return;
        closePeer();
        roomCodeWrap.classList.add('hidden');
        setRoomStatus('Koneksi gagal. Periksa kode dan coba lagi.', false);
    });
    peer.on('call', call => {
        call.answer(stream);
        showRemoteStream(call);
    });
    peer.on('connection', setupDataConnection);
    peer.on('open', id => {
        activeRoomCode = id;
        roomCode.textContent = id;
        roomCodeWrap.classList.remove('hidden');
        if (isHost) setRoomStatus('Kode siap dibagikan. Menunggu teman...', false);
    });
}

async function ensureCameraForRoom() {
    if (!stream) await startCamera();
    return Boolean(stream);
}

async function createRoom() {
    if (!(await ensureCameraForRoom())) return;
    if (!window.Peer) {
        setRoomStatus('Layanan koneksi belum termuat. Muat ulang halaman.', false);
        return;
    }
    closePeer();
    isRoomHost = true;
    createRoomBtn.disabled = true;
    joinRoomBtn.disabled = true;
    const code = makeRoomCode();
    openPeerConnection(new Peer(code, PEER_OPTIONS), code, true);
}

async function joinRoom() {
    const code = roomCodeInput.value.trim().toUpperCase();
    if (code.length !== 6) {
        setRoomStatus('Masukkan kode 6 karakter dari teman.', false);
        return;
    }
    if (!(await ensureCameraForRoom())) return;
    if (!window.Peer) {
        setRoomStatus('Layanan koneksi belum termuat. Muat ulang halaman.', false);
        return;
    }
    closePeer();
    isRoomHost = false;
    joinRoomBtn.disabled = true;
    createRoomBtn.disabled = true;
    setRoomStatus('Menghubungkan ke ruang teman...', false);
    const joiningPeer = new Peer(PEER_OPTIONS);
    peer = joiningPeer;
    joiningPeer.on('open', () => {
        const call = joiningPeer.call(code, stream);
        showRemoteStream(call);
        setupDataConnection(joiningPeer.connect(code));
    });
    joiningPeer.on('error', () => {
        if (peer !== joiningPeer) return;
        closePeer();
        setRoomStatus('Ruang tidak ditemukan atau sudah ditutup.', false);
    });
}

function setCameraMessage(message, status = 'SIAP') {
    cameraStatus.textContent = status;
    cameraNote.textContent = message;
}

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
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        });
        const audioMuted = muteAudioBtn.classList.contains('audio-muted');
        stream.getAudioTracks().forEach(track => { track.enabled = !audioMuted; });
        camera.srcObject = stream;
        replaceCallTracks();
        cameraPlaceholder.classList.add('hidden');
        captureBtn.disabled = false;
        switchCameraBtn.disabled = false;
        setCameraMessage('Kamera aktif. Siap menangkap momen.', 'AKTIF');
        muteAudioBtn.disabled = false;
        updateCaptureProgress();
    } catch (error) {
        startCameraBtn.disabled = false;
        muteAudioBtn.disabled = true;
        setCameraMessage('Akses kamera atau mikrofon ditolak. Izinkan keduanya untuk koordinasi suara.', 'GAGAL');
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

function loadImage(source) {
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = source;
    });
}

function getFrameOptions(template = selectedTemplate, useEditorColors = true) {
    const hasPair = selectedMode === 'dual' || Boolean(partnerPhoto);
    const colors = useEditorColors
        ? { background: templateBackgroundInput.value, foreground: templateForegroundInput.value }
        : templateColors[template];
    return {
        template,
        title: templateTitleInput.value,
        date: templateDateInput.value,
        label: hasPair && useEditorColors ? 'KITA BERDUA' : getTemplateLabel(template),
        background: colors.background,
        foreground: colors.foreground,
        pair: useEditorColors ? selectedMode === 'dual' : template === 'duo'
    };
}

async function composePhotos(photoDataList) {
    const images = await Promise.all(photoDataList.map(loadImage));
    await FrameStudio.loadFonts();
    return FrameStudio.render(images, getFrameOptions()).toDataURL('image/png');
}

let previewTimer = null;

async function renderTemplatePreviews() {
    await FrameStudio.loadFonts();
    const sample = [FrameStudio.placeholderPhoto(0)];
    const duoSample = [FrameStudio.placeholderPair(), FrameStudio.placeholderPair(), FrameStudio.placeholderPair(false)];
    templateButtons.forEach(button => {
        const template = button.dataset.template;
        const image = button.querySelector('.template-preview img');
        if (!image) return;
        const photos = template === 'duo' ? duoSample : sample;
        const preview = FrameStudio.render(photos, { ...getFrameOptions(template, false), scale: 0.6 });
        image.src = preview.toDataURL('image/jpeg', 0.85);
    });
}

function scheduleTemplatePreviews() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(renderTemplatePreviews, 250);
}

async function combinePair(leftPhoto, rightPhoto) {
    const images = await Promise.all([leftPhoto, rightPhoto].map(photo => (photo ? loadImage(photo) : null)));
    const half = 800;
    const height = 1000;
    const pairCanvas = document.createElement('canvas');
    pairCanvas.width = half * 2;
    pairCanvas.height = height;
    const context = pairCanvas.getContext('2d');
    images.forEach((image, index) => {
        const x = index * half;
        if (image) {
            context.save();
            context.beginPath();
            context.rect(x, 0, half, height);
            context.clip();
            const ratio = Math.max(half / image.width, height / image.height);
            const drawWidth = image.width * ratio;
            const drawHeight = image.height * ratio;
            context.drawImage(image, x + (half - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
            context.restore();
            return;
        }
        context.fillStyle = '#161616';
        context.fillRect(x, 0, half, height);
        context.fillStyle = 'rgba(255, 255, 255, 0.42)';
        context.textAlign = 'center';
        context.font = '700 110px "DM Sans", sans-serif';
        context.fillText('★', x + half / 2, height / 2 - 20);
        context.font = '600 64px "DM Sans", sans-serif';
        context.fillText('menunggu...', x + half / 2, height / 2 + 90);
    });
    return pairCanvas.toDataURL('image/jpeg', 0.92);
}

function getPairPhotos(index) {
    const local = capturedPhotos[index] || null;
    const remote = remotePhotos[index] || null;
    return isRoomHost ? [local, remote] : [remote, local];
}

function countCompletePairs() {
    let complete = 0;
    for (let index = 0; index < getRequiredPhotoCount(); index += 1) {
        if (capturedPhotos[index] && remotePhotos[index]) complete += 1;
    }
    return complete;
}

function updateDuoPanel(complete, total) {
    const done = complete >= total;
    duoHeadline.textContent = done ? 'YOUR OTHER HALF IS HERE' : 'YOUR HALF IS WAITING';
    duoMessage.textContent = done ? 'DUA LAYAR, SATU KENANGAN' : `${complete}/${total} FOTO BERDUA TERISI`;
    duoProgress.replaceChildren(...Array.from({ length: total }, (_, index) => {
        const dash = document.createElement('span');
        if (index < complete) dash.classList.add('filled');
        return dash;
    }));
    resultTitle.textContent = done ? 'Foto berdua kalian sudah siap!' : 'Strip sedang terisi...';
    resultText.textContent = done
        ? 'Simpan foto ini ke perangkatmu atau ambil foto lainnya.'
        : 'Separuh yang gelap akan terisi begitu foto pasanganmu masuk.';
    downloadBtn.disabled = !done;
    resultBadge.textContent = done ? 'SELESAI' : '● LIVE';
}

function scheduleDualRender() {
    if (dualRenderRunning) {
        dualRenderQueued = true;
        return;
    }
    dualRenderRunning = true;
    renderDualResultIfReady()
        .catch(error => console.error('Gagal menampilkan strip berdua', error))
        .finally(() => {
            dualRenderRunning = false;
            if (dualRenderQueued) {
                dualRenderQueued = false;
                scheduleDualRender();
            }
        });
}

async function renderDualResultIfReady() {
    const total = getRequiredPhotoCount();
    if (!capturedPhotos.length && !remotePhotos.some(Boolean)) return;
    const token = ++dualRenderToken;
    const rows = [];
    for (let index = 0; index < total; index += 1) {
        rows.push(await combinePair(...getPairPhotos(index)));
    }
    const strip = await composePhotos(rows);
    if (token !== dualRenderToken) return;
    resultImage.src = strip;
    const complete = countCompletePairs();
    updateDuoPanel(complete, total);
    resultSection.classList.remove('hidden');
    if (complete >= total) {
        setCameraMessage('Foto berdua selesai. Hasil siap diunduh.', 'SELESAI');
        resultSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
}

async function renderResultIfReady() {
    if (selectedMode === 'dual') {
        scheduleDualRender();
    } else if (getSessionPhotos().length >= getRequiredPhotoCount()) {
        resultImage.src = await composePhotos(getSessionPhotos());
    }
}

async function capturePhoto(requestRemote = true, requestedIndex = capturedPhotos.length, countdownSeconds = Number(timerSelect.value)) {
    if (!stream || captureInProgress || (!requestRemote && capturedPhotos.length !== requestedIndex)) return;
    captureInProgress = true;
    captureBtn.disabled = true;
    try {
        setCameraMessage('Tahan pose sebentar...', 'MENGAMBIL');
        if (selectedMode === 'dual' && requestRemote && dataConnection?.open) {
            dataConnection.send({ type: 'capture', index: requestedIndex, seconds: countdownSeconds, count: selectedPhotoCount });
        }
        await runCountdown(countdownSeconds);
        flash.classList.remove('active');
        void flash.offsetWidth;
        flash.classList.add('active');
        const localPhoto = drawPhoto(camera, canvas);
        capturedPhotos.push(localPhoto);
        if (selectedMode === 'dual' && dataConnection?.open) {
            dataConnection.send({ type: 'photo', index: capturedPhotos.length - 1, photo: localPhoto });
        }
        const photos = selectedMode === 'dual' ? capturedPhotos : getSessionPhotos();
        updateCaptureProgress();
        retakeBtn.disabled = false;
        if (selectedMode === 'dual') {
            scheduleDualRender();
            if (Math.min(capturedPhotos.length, remotePhotos.length) < getRequiredPhotoCount()) {
                setCameraMessage(`Foto kamu tersimpan. Tunggu foto teman ${remotePhotos.length + 1}/${getRequiredPhotoCount()}.`, 'TERKIRIM');
            }
        } else if (photos.length >= getRequiredPhotoCount()) {
            resultImage.src = await composePhotos(photos);
            resultTitle.textContent = 'Foto kamu sudah siap!';
            resultText.textContent = 'Simpan foto ini ke perangkatmu atau ambil foto lainnya.';
            downloadBtn.disabled = false;
            resultSection.classList.remove('hidden');
            setCameraMessage('Semua slot terisi. Foto siap diunduh.', 'SELESAI');
            resultSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } else {
            setCameraMessage(`Foto tersimpan. Lanjutkan ke foto ${photos.length + 1}/${getRequiredPhotoCount()}.`, 'LANJUT');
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
        while (selectedMode === 'dual'
            ? capturedPhotos.length < getRequiredPhotoCount()
            : getSessionPhotos().length < getRequiredPhotoCount()) {
            await capturePhoto();
            if (selectedMode === 'dual' && !dataConnection?.open) break;
        }
    } finally {
        captureSequenceInProgress = false;
        updateCaptureProgress();
    }
}

function setPhotoCount(count) {
    selectedPhotoCount = count;
    photoCountSelect.value = String(count);
}

function resetPhoto(notifyPartner = true) {
    if (notifyPartner && selectedMode === 'dual' && dataConnection?.open) {
        dataConnection.send({ type: 'reset', count: selectedPhotoCount });
    }
    dualRenderToken += 1;
    capturedPhotos = [];
    remotePhotos = [];
    downloadBtn.disabled = false;
    resultBadge.textContent = 'SELESAI';
    resultImage.removeAttribute('src');
    resultSection.classList.add('hidden');
    setCameraMessage('Kamera aktif. Siap menangkap momen.', 'AKTIF');
    updateCaptureProgress();
}

startCameraBtn.addEventListener('click', startCamera);
captureBtn.addEventListener('click', captureSequence);
retakeBtn.addEventListener('click', () => resetPhoto());
newPhotoBtn.addEventListener('click', () => resetPhoto());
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
downloadBtn.addEventListener('click', () => {
    if (!resultImage.src) return;
    const link = document.createElement('a');
    link.href = resultImage.src;
    link.download = `photobooth-${Date.now()}.png`;
    link.click();
});

templateButtons.forEach(button => button.addEventListener('click', async () => {
    templateButtons.forEach(item => item.classList.remove('active'));
    button.classList.add('active');
    selectedTemplate = button.dataset.template;
    const colors = templateColors[selectedTemplate];
    if (colors) {
        templateBackgroundInput.value = colors.background;
        templateForegroundInput.value = colors.foreground;
    }
    updateCaptureProgress();
    await renderResultIfReady();
}));

[templateTitleInput, templateDateInput, templateBackgroundInput, templateForegroundInput]
    .forEach(input => input.addEventListener('input', renderResultIfReady));
[templateTitleInput, templateDateInput]
    .forEach(input => input.addEventListener('input', scheduleTemplatePreviews));

modeButtons.forEach(button => button.addEventListener('click', () => {
    modeButtons.forEach(item => item.classList.remove('active'));
    button.classList.add('active');
    const previousMode = selectedMode;
    selectedMode = button.dataset.mode;
    document.body.classList.toggle('dual-mode', selectedMode === 'dual');
    resultSection.classList.toggle('duo-result', selectedMode === 'dual');
    if (selectedMode === 'dual' && previousMode !== 'dual') {
        document.querySelector('[data-template="duo"]')?.click();
    }
    roomPanel.classList.toggle('hidden', selectedMode !== 'dual');
    if (selectedMode === 'single') {
        remoteCamera.classList.add('hidden');
        setRoomStatus('Buat ruang atau masukkan kode teman. Satu klik capture untuk kalian berdua.', false);
    }
    setCameraMessage(selectedMode === 'dual' ? 'Mode dua perangkat aktif. Ambil foto kamu, lalu gabungkan foto pasangan.' : 'Kamera aktif. Siap menangkap momen.', 'AKTIF');
    updateCaptureProgress();
}));

createRoomBtn.addEventListener('click', createRoom);
joinRoomBtn.addEventListener('click', joinRoom);
roomCodeInput.addEventListener('input', event => {
    event.target.value = event.target.value.replace(/[^a-z0-9]/gi, '').toUpperCase();
});
copyRoomBtn.addEventListener('click', async () => {
    await navigator.clipboard?.writeText(activeRoomCode);
    copyRoomBtn.textContent = 'Tersalin';
    setTimeout(() => { copyRoomBtn.textContent = 'Salin'; }, 1400);
});

muteAudioBtn.addEventListener('click', () => {
    const audioTracks = stream?.getAudioTracks() || [];
    if (!audioTracks.length) return;
    const enabled = !audioTracks[0].enabled;
    audioTracks.forEach(track => { track.enabled = enabled; });
    muteAudioBtn.textContent = enabled ? 'Matikan Suara' : 'Nyalakan Suara';
    muteAudioBtn.classList.toggle('audio-muted', !enabled);
});

partnerPhotoInput.addEventListener('change', event => {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
        partnerPhoto = reader.result;
        uploadStatus.textContent = `${file.name} siap digabungkan`;
        removePartnerBtn.disabled = false;
        updateCaptureProgress();
        if (getSessionPhotos().length >= getRequiredPhotoCount()) resultImage.src = await composePhotos(getSessionPhotos());
    };
    reader.readAsDataURL(file);
});

removePartnerBtn.addEventListener('click', () => {
    partnerPhoto = null;
    partnerPhotoInput.value = '';
    uploadStatus.textContent = 'Belum ada foto pasangan';
    removePartnerBtn.disabled = true;
    resultSection.classList.add('hidden');
    updateCaptureProgress();
    setCameraMessage('Foto pasangan dihapus. Kamu bisa mengambil foto sendiri.', 'AKTIF');
});

templateDateInput.value = new Date().toLocaleDateString('id-ID');
updateCaptureProgress();
renderTemplatePreviews();