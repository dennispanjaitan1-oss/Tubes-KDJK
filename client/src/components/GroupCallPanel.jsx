import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { PhoneOff, Mic, MicOff, Minus, Maximize2, Video, VideoOff } from 'lucide-react';

function Tile({ stream, label, local, onBlocked }) {
  const video = useRef(null);
  const trackCount = stream?.getTracks().length || 0;
  useEffect(() => {
    const element = video.current;
    element.srcObject = stream || null;
    if (stream) element.play().catch(error => { if (error.name === 'NotAllowedError') onBlocked?.(); });
    return () => { element.srcObject = null; };
  }, [stream, trackCount]);
  return <figure className={`group-tile ${local ? 'local' : ''}`}><video ref={video} autoPlay playsInline muted={local} aria-label={`Video ${label}`} /><figcaption>{label}</figcaption></figure>;
}

export default function GroupCallPanel({ controller, groupName }) {
  const { call } = controller;
  const [minimized, setMinimized] = useState(false), [playBlocked, setPlayBlocked] = useState(false);
  const panel = useRef(null);
  useEffect(() => { setMinimized(false); setPlayBlocked(false); }, [call?.groupId]);
  if (!call) return null;
  const incoming = call.status === 'Incoming';
  const total = call.participants.length + 1;
  return <motion.section ref={panel} className={`call-panel group-call ${minimized ? 'minimized' : ''}`} role="dialog" aria-label="Panggilan grup" initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }}>
    <div className="call-top"><strong><Video size={16} />Video grup · {groupName}</strong><button className="icon-btn" aria-label={minimized ? 'Perbesar panggilan' : 'Minimalkan panggilan'} onClick={() => setMinimized(!minimized)}>{minimized ? <Maximize2 size={16} /> : <Minus size={16} />}</button></div>
    <div className="call-status" role="status">{incoming ? `Panggilan masuk dari ${call.callerName}` : call.status === 'Connecting' ? 'Menyiapkan kamera dan undangan…' : call.participants.length ? `${total} peserta` : 'Menunggu anggota lain bergabung…'}</div>
    {incoming && <p className="call-reason">Mikrofon/kamera baru aktif setelah Anda bergabung.</p>}
    {/* Tile tetap terpasang saat diminimalkan supaya audio terus terdengar. */}
    {!incoming && <div className="group-videos" style={{ display: minimized ? 'none' : undefined }}>
      <Tile local stream={call.localStream} label={call.cameraOff ? 'Anda (kamera nonaktif)' : 'Anda'} />
      {call.participants.map(p => <Tile key={p.id} stream={p.stream} onBlocked={() => setPlayBlocked(true)} label={p.state === 'connected' ? p.name : `${p.name} · menyambung…`} />)}
    </div>}
    {playBlocked && <button className="glass-btn" onClick={() => { panel.current.querySelectorAll('video').forEach(v => v.play().catch(() => {})); setPlayBlocked(false); }}>Aktifkan audio</button>}
    <div className="call-controls">
      {incoming ? <><button className="glass-btn primary" onClick={controller.accept}>Gabung</button><button className="glass-btn call-end" onClick={controller.hangup}>Tolak</button></> : <>
        <button className="glass-btn" aria-label={call.muted ? 'Unmute microphone' : 'Mute microphone'} disabled={!call.localStream} onClick={controller.mute}>{call.muted ? <MicOff size={17} /> : <Mic size={17} />}{call.muted ? 'Unmute' : 'Mute'}</button>
        <button className="glass-btn" aria-label={call.cameraOff ? 'Turn camera on' : 'Turn camera off'} disabled={!call.localStream} onClick={controller.camera}>{call.cameraOff ? <VideoOff size={17} /> : <Video size={17} />}{call.cameraOff ? 'Camera on' : 'Camera off'}</button>
        <button className="glass-btn call-end" onClick={controller.hangup}><PhoneOff size={17} />Keluar</button>
      </>}
    </div>
  </motion.section>;
}
