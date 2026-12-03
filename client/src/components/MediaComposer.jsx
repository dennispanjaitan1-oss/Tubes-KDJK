import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { toast } from 'sonner';
import {
  Paperclip,
  Mic,
  Square,
  X,
  Send,
  Loader2,
  Download,
  Play,
  Pause,
  Maximize2,
  ExternalLink,
  FileText,
  FileSpreadsheet,
  Presentation,
  FileArchive,
  FileCode,
  File as FileIcon,
  Film
} from 'lucide-react';

let pdfjsPromise = null;
async function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url')
    ]).then(([pdfjs, worker]) => {
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      return pdfjs;
    });
  }
  return pdfjsPromise;
}

const LIMIT = 10 * 1024 * 1024;
export const fileSize = bytes =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(1)} KiB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MiB`;

const durationText = seconds => {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
};

function getExt(name = '') {
  const idx = name.lastIndexOf('.');
  return idx > -1 ? name.slice(idx + 1).toLowerCase() : '';
}

function isVideoAttachment(a) {
  return /^video\/(mp4|webm|ogg|quicktime)(;|$)/i.test(a.mime || '') || ['mp4', 'webm', 'ogv', 'mov'].includes(getExt(a.name));
}

function isPdfAttachment(a) {
  return a.mime === 'application/pdf' || getExt(a.name) === 'pdf';
}

function getDocumentMeta(a) {
  const ext = getExt(a.name);
  if (['doc', 'docx', 'odt', 'rtf', 'txt', 'md'].includes(ext) || a.mime?.includes('word')) {
    return { Icon: FileText, label: ext ? ext.toUpperCase() : 'DOC', tone: 'doc' };
  }
  if (['xls', 'xlsx', 'ods', 'csv'].includes(ext) || a.mime?.includes('sheet') || a.mime?.includes('excel')) {
    return { Icon: FileSpreadsheet, label: ext ? ext.toUpperCase() : 'XLS', tone: 'sheet' };
  }
  if (['ppt', 'pptx', 'odp'].includes(ext) || a.mime?.includes('presentation') || a.mime?.includes('powerpoint')) {
    return { Icon: Presentation, label: ext ? ext.toUpperCase() : 'PPT', tone: 'slide' };
  }
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext) || a.mime?.includes('zip') || a.mime?.includes('compressed')) {
    return { Icon: FileArchive, label: ext ? ext.toUpperCase() : 'ZIP', tone: 'archive' };
  }
  if (['js', 'ts', 'jsx', 'tsx', 'json', 'html', 'css', 'py', 'java', 'c', 'cpp'].includes(ext)) {
    return { Icon: FileCode, label: ext.toUpperCase(), tone: 'code' };
  }
  if (isVideoAttachment(a)) {
    return { Icon: Film, label: ext ? ext.toUpperCase() : 'VIDEO', tone: 'video' };
  }
  return { Icon: FileIcon, label: ext ? ext.toUpperCase() : 'FILE', tone: 'generic' };
}

function VideoAttachment({ url, a }) {
  const videoRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(null);
  const [failed, setFailed] = useState(false);

  if (failed) {
    return <DocumentAttachment url={url} a={a} />;
  }

  const inlineUrl = `${url}?inline=1`;

  function handlePlay() {
    const el = videoRef.current;
    if (!el) return;
    el.muted = false;
    el.volume = 1;
    if (el.currentTime < 0.25) el.currentTime = 0;
    setPlaying(true);
    el.play().catch(() => {});
  }

  function handleFullscreen() {
    const el = videoRef.current;
    if (!el) return;
    if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
  }

  return (
    <div className="media-video-card">
      <div className="media-video-stage">
        <video
          ref={videoRef}
          src={`${inlineUrl}#t=0.1`}
          preload="metadata"
          controls={playing}
          playsInline
          onLoadedMetadata={e => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDuration(d);
          }}
          onEnded={() => setPlaying(false)}
          onError={() => setFailed(true)}
          aria-label={`Video ${a.name}`}
        />
        {!playing && (
          <button
            type="button"
            className="video-play-overlay"
            aria-label={`Putar video ${a.name}`}
            onClick={handlePlay}
          >
            <span className="video-play-circle">
              <Play size={22} fill="currentColor" />
            </span>
            {duration !== null && <span className="media-duration-badge">{durationText(duration)}</span>}
          </button>
        )}
      </div>
      <div className="media-card-footer">
        <div className="media-file-info">
          <strong title={a.name}>{a.name}</strong>
          <small>{fileSize(a.size)}{duration !== null ? ` · ${durationText(duration)}` : ''}</small>
        </div>
        <div className="media-card-actions">
          <button
            type="button"
            className="icon-btn sm"
            aria-label="Fullscreen video"
            title="Fullscreen"
            onClick={handleFullscreen}
          >
            <Maximize2 size={14} />
          </button>
          <a className="icon-btn sm" href={url} download={a.name} aria-label={`Unduh ${a.name}`} title="Unduh">
            <Download size={14} />
          </a>
        </div>
      </div>
    </div>
  );
}

function PdfAttachment({ url, a }) {
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const [visible, setVisible] = useState(false);
  const [status, setStatus] = useState('idle'); // idle | loading | ready | error
  const [pages, setPages] = useState(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '120px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let loadingTask = null;

    async function renderFirstPage() {
      setStatus('loading');
      try {
        const res = await fetch(`${url}?inline=1`);
        if (!res.ok) throw new Error('HTTP error');
        const buffer = await res.arrayBuffer();
        if (cancelled) return;
        const pdfjsLib = await loadPdfJs();
        if (cancelled) return;
        loadingTask = pdfjsLib.getDocument({ data: buffer });
        const pdf = await loadingTask.promise;
        if (cancelled) return;
        setPages(pdf.numPages);
        const page = await pdf.getPage(1);
        if (cancelled) return;
        const baseViewport = page.getViewport({ scale: 1 });
        const targetWidth = 280;
        const scale = Math.min(2, targetWidth / baseViewport.width);
        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        if (!canvas) return;
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const ctx = canvas.getContext('2d');
        await page.render({ canvasContext: ctx, viewport }).promise;
        if (!cancelled) setStatus('ready');
      } catch {
        if (!cancelled) setStatus('error');
      }
    }

    renderFirstPage();
    return () => {
      cancelled = true;
      loadingTask?.destroy?.().catch(() => {});
    };
  }, [visible, url]);

  const inlineUrl = `${url}?inline=1`;

  return (
    <div ref={containerRef} className="media-pdf-card">
      {status !== 'error' && (
        <div className="media-pdf-preview">
          <canvas
            ref={canvasRef}
            className="media-pdf-canvas"
            style={{ display: status === 'ready' ? 'block' : 'none' }}
            aria-label={`Preview halaman pertama ${a.name}`}
          />
          {status !== 'ready' && (
            <div className="media-pdf-loading">
              <Loader2 size={18} className="spin" />
              <span>Memuat halaman 1 PDF…</span>
            </div>
          )}
          <span className="pdf-badge">PDF{pages ? ` · ${pages} hal.` : ''}</span>
        </div>
      )}
      <div className="media-doc-row">
        <div className="doc-icon-badge pdf">
          <FileText size={18} />
          <span>PDF</span>
        </div>
        <div className="media-file-info">
          <strong title={a.name}>{a.name}</strong>
          <small>{fileSize(a.size)}{pages ? ` · ${pages} halaman` : ''}</small>
        </div>
        <div className="media-card-actions">
          <a
            className="glass-btn sm"
            href={inlineUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Buka ${a.name}`}
          >
            <ExternalLink size={13} />
            Buka
          </a>
          <a className="icon-btn sm" href={url} download={a.name} aria-label={`Unduh ${a.name}`} title="Unduh">
            <Download size={14} />
          </a>
        </div>
      </div>
    </div>
  );
}

function DocumentAttachment({ url, a }) {
  const { Icon, label, tone } = getDocumentMeta(a);
  return (
    <a className="media-doc-card attachment-download" href={url} download={a.name} aria-label={`Unduh ${a.name}`}>
      <div className={`doc-icon-badge ${tone}`}>
        <Icon size={18} />
        <span>{label}</span>
      </div>
      <div className="media-file-info">
        <strong title={a.name}>{a.name}</strong>
        <small>{fileSize(a.size)}</small>
      </div>
      <span className="glass-btn sm">
        <Download size={13} />
        Unduh
      </span>
    </a>
  );
}

function VoiceNoteAttachment({ url, a }) {
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalDuration, setTotalDuration] = useState(a.duration || 0);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    const onTime = () => setCurrentTime(el.currentTime || 0);
    const onMeta = () => {
      if (Number.isFinite(el.duration) && el.duration > 0) setTotalDuration(el.duration);
    };
    const onEnded = () => { setPlaying(false); setCurrentTime(0); };
    const onPause = () => setPlaying(false);
    const onPlay = () => setPlaying(true);

    el.addEventListener('timeupdate', onTime);
    el.addEventListener('loadedmetadata', onMeta);
    el.addEventListener('ended', onEnded);
    el.addEventListener('pause', onPause);
    el.addEventListener('play', onPlay);
    return () => {
      el.removeEventListener('timeupdate', onTime);
      el.removeEventListener('loadedmetadata', onMeta);
      el.removeEventListener('ended', onEnded);
      el.removeEventListener('pause', onPause);
      el.removeEventListener('play', onPlay);
    };
  }, []);

  function togglePlay() {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) el.play().catch(() => {});
    else el.pause();
  }

  function handleSeek(e) {
    const el = audioRef.current;
    if (!el || !totalDuration) return;
    const nextTime = Number(e.target.value);
    el.currentTime = nextTime;
    setCurrentTime(nextTime);
  }

  const maxDur = totalDuration > 0 ? totalDuration : 1;

  return (
    <div className="voice-player">
      <audio ref={audioRef} controls preload="metadata" src={`${url}?inline=1`} aria-label="Voice note" />
      <button
        type="button"
        className="voice-play-btn"
        aria-label={playing ? 'Jeda voice note' : 'Putar voice note'}
        onClick={togglePlay}
      >
        {playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
      </button>
      <div className="voice-track">
        <input
          type="range"
          min={0}
          max={maxDur}
          step={0.05}
          value={Math.min(currentTime, maxDur)}
          onChange={handleSeek}
          aria-label="Progres voice note"
        />
        <div className="voice-times">
          <span>{durationText(playing || currentTime > 0 ? currentTime : totalDuration)}</span>
          <span>Voice note · {durationText(totalDuration)}</span>
        </div>
      </div>
      <a className="icon-btn sm" href={url} download={a.name} aria-label={`Unduh ${a.name}`} title="Unduh voice note">
        <Download size={13} />
      </a>
    </div>
  );
}

export function MediaBubble({ message, onPreviewImage }) {
  const a = message.attachment;
  if (!a) return <div className="bubble-text">{message.content}</div>;
  const url = `/api/media/${message.id}`;

  if (a.kind === 'image') {
    const inlineUrl = `${url}?inline=1`;
    return (
      <div className="media-bubble">
        <div className="media-image-wrap">
          <button
            type="button"
            className="media-image-btn"
            aria-label={`Perbesar gambar ${a.name}`}
            onClick={() => onPreviewImage?.({ url: inlineUrl, downloadUrl: url, name: a.name, size: a.size, caption: a.caption })}
          >
            <img className="media-image" src={inlineUrl} alt={a.name} loading="lazy" />
          </button>
          <a className="media-image-dl" href={url} download={a.name} aria-label={`Unduh ${a.name}`} title="Unduh gambar">
            <Download size={14} />
          </a>
        </div>
        {a.caption && <div className="bubble-text">{a.caption}</div>}
      </div>
    );
  }

  if (a.kind === 'voice') {
    return (
      <div className="media-bubble">
        <VoiceNoteAttachment url={url} a={a} />
      </div>
    );
  }

  if (isVideoAttachment(a)) {
    return (
      <div className="media-bubble">
        <VideoAttachment url={url} a={a} />
      </div>
    );
  }

  if (isPdfAttachment(a)) {
    return (
      <div className="media-bubble">
        <PdfAttachment url={url} a={a} />
      </div>
    );
  }

  return (
    <div className="media-bubble">
      <DocumentAttachment url={url} a={a} />
    </div>
  );
}

export default function MediaComposer({ draft, onDraft, onText, onMedia, busy, disabled, recordingBlocked = false }) {
  const [selection, setSelection] = useState(null);
  const [caption, setCaption] = useState('');
  const [preview, setPreview] = useState('');
  const [recording, setRecording] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const fileInput = useRef(null), session = useRef(null), mounted = useRef(true);
  useEffect(() => {
    if (!selection) { setPreview(''); return; }
    const url = URL.createObjectURL(selection.file); setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [selection]);
  function stop(cancel = false) {
    const s = session.current;
    if (!s) return;
    s.cancelled = cancel;
    clearInterval(s.timer); clearTimeout(s.limit);
    if (s.recorder?.state === 'recording') s.recorder.stop();
    s.stream?.getTracks().forEach(track => track.stop());
    if (cancel) session.current = null;
    if (mounted.current) { setRecording(false); setRequesting(false); }
  }
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; stop(true); }; }, []);
  useEffect(() => { if (disabled) stop(true); }, [disabled]);
  useEffect(() => { if (recordingBlocked) stop(true); }, [recordingBlocked]);
  function choose(file) {
    if (!file) return;
    if (!file.size || file.size > LIMIT) { toast.error('File harus berisi 1 byte sampai 10 MiB.'); return; }
    const kind = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(file.type) ? 'image' : 'file';
    setSelection({ file, kind }); setCaption('');
  }
  async function record() {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      toast.error('Rekaman memerlukan localhost atau HTTPS dan browser yang mendukung mikrofon. Buka node dari localhost pada laptop sendiri.'); return;
    }
    const s = { cancelled: false, chunks: [], size: 0 }; session.current = s; setRequesting(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true }); s.stream = stream;
      if (s.cancelled || !mounted.current) { stream.getTracks().forEach(t => t.stop()); return; }
      const mimeType = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find(type => MediaRecorder.isTypeSupported(type));
      if (!mimeType) throw Error('Browser tidak mendukung format rekaman yang tersedia.');
      const recorder = new MediaRecorder(stream, { mimeType }); s.recorder = recorder;
      recorder.ondataavailable = e => {
        if (s.cancelled) return;
        s.size += e.data.size;
        if (s.size > LIMIT) { stop(true); toast.error('Rekaman melebihi batas 10 MiB.'); return; }
        if (e.data.size) s.chunks.push(e.data);
      };
      recorder.onstop = () => {
        clearInterval(s.timer); clearTimeout(s.limit); stream.getTracks().forEach(t => t.stop());
        if (s.cancelled || !mounted.current) return;
        const duration = Math.min(120, Math.max(.1, (s.stoppedAt || performance.now()) - s.started) / 1000);
        const file = new File(s.chunks, `voice-${Date.now()}.${mimeType.includes('mp4') ? 'm4a' : mimeType.includes('ogg') ? 'ogg' : 'webm'}`, { type: mimeType });
        if (file.size) setSelection({ file, kind: 'voice', duration });
        else toast.error('Rekaman kosong. Silakan coba lagi.');
        setRecording(false); session.current = null;
      };
      recorder.onerror = () => { stop(true); toast.error('Rekaman gagal. Periksa mikrofon.'); };
      s.started = performance.now(); recorder.start(250); setRequesting(false); setRecording(true); setSeconds(0);
      s.timer = setInterval(() => setSeconds(Math.min(120, Math.floor((performance.now() - s.started) / 1000))), 250);
      s.limit = setTimeout(() => { s.stoppedAt = performance.now(); stop(); }, 120000);
    } catch (e) {
      const cancelled = s.cancelled; s.stream?.getTracks().forEach(t => t.stop());
      if (mounted.current && !cancelled) { setRequesting(false); toast.error(e.name === 'NotAllowedError' ? 'Izin mikrofon ditolak. Izinkan mikrofon melalui pengaturan situs untuk merekam.' : e.name === 'NotFoundError' ? 'Mikrofon tidak ditemukan.' : `Tidak dapat merekam: ${e.message}`); }
    }
  }
  async function submit(e) {
    e?.preventDefault();
    if (busy || disabled || recording || requesting) return;
    if (selection) { if (await onMedia({ ...selection, caption: selection.kind === 'image' ? caption.trim() : undefined })) { setSelection(null); setCaption(''); } }
    else onText();
  }
  return <>
    {selection && <motion.div className="media-selection" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }}>
      {selection.kind === 'image' && <img src={preview} alt="Preview attachment" />}
      <div><strong>{selection.file.name}</strong><small>{fileSize(selection.file.size)}{selection.kind === 'voice' ? ` · ${durationText(selection.duration)}` : ''}</small>{selection.kind === 'voice' && <audio controls src={preview} aria-label="Preview voice note" />}{selection.kind === 'image' && <input className="glass-input image-caption" aria-label="Caption gambar" placeholder="Caption opsional (maks. 500 karakter)" maxLength={500} value={caption} disabled={busy} onChange={e => setCaption(e.target.value)} />}</div>
      <button type="button" className="icon-btn" aria-label="Batalkan attachment" disabled={busy} onClick={() => setSelection(null)}><X size={16} /></button>
    </motion.div>}
    {(recording || requesting) && <div className="recording-state" role="status"><Mic size={16} /><span>{requesting ? 'Menunggu izin mikrofon...' : `Recording ${durationText(seconds)} / 2:00`}</span>{recording && <button className="glass-btn" onClick={() => { session.current.stoppedAt = performance.now(); stop(); }}><Square size={14} />Stop recording</button>}<button className="icon-btn" aria-label="Cancel recording" onClick={() => stop(true)}><X size={16} /></button></div>}
    <form className="composer" onSubmit={submit}>
      <input ref={fileInput} type="file" hidden aria-label="Pilih attachment" onChange={e => { choose(e.target.files?.[0]); e.target.value = ''; }} />
      <button type="button" className="icon-btn" aria-label="Lampirkan file" disabled={disabled || busy || recording || requesting} onClick={() => fileInput.current.click()}><Paperclip size={18} /></button>
      <textarea aria-label="Tulis pesan" rows={1} maxLength={4000} value={draft} disabled={disabled || Boolean(selection) || recording || requesting} onChange={e => onDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } }} placeholder={selection ? 'Attachment siap dikirim' : 'Type a message...'} />
      <button type="button" className="icon-btn" aria-label="Record voice note" disabled={disabled || busy || recording || requesting || Boolean(selection) || recordingBlocked} onClick={record}><Mic size={18} /></button>
      <motion.button type="submit" className="send-btn" aria-label="Kirim pesan" disabled={disabled || busy || recording || requesting || (!selection && !draft.trim())} whileTap={{ scale: .94 }}>{busy ? <Loader2 size={17} className="spin" /> : <Send size={17} />}</motion.button>
    </form>
    {busy && <small role="status" className="transfer-status">Sending… menunggu ACK peer langsung.</small>}
  </>;
}
