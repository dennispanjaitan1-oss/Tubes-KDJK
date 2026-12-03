import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { toast } from 'sonner';
import { Paperclip, Mic, Square, X, Send, Loader2, Download } from 'lucide-react';

const LIMIT = 10 * 1024 * 1024;
export const fileSize = bytes => bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
const durationText = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export function MediaBubble({ message }) {
  const a = message.attachment;
  if (!a) return <div className="bubble-text">{message.content}</div>;
  const url = `/api/media/${message.id}`;
  return <div className="media-bubble">
    {a.kind === 'image' && <img className="media-image" src={`${url}?inline=1`} alt={a.name} loading="lazy" />}
    {a.kind === 'image' && a.caption && <div className="bubble-text">{a.caption}</div>}
    {a.kind === 'voice' && <><audio controls preload="metadata" src={`${url}?inline=1`} aria-label="Voice note" /><small>Voice note · {durationText(a.duration)}</small></>}
    <a className="attachment-download" href={url} download={a.name}><Download size={16} /><span>{a.name}<small>{fileSize(a.size)}</small></span></a>
  </div>;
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
