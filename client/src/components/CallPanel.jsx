import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Phone, PhoneOff, Mic, MicOff, Minus, Maximize2, X, Video, VideoOff } from 'lucide-react';

export default function CallPanel({ controller }) {
  const { call, active } = controller;
  const [minimized, setMinimized] = useState(false), [now, setNow] = useState(Date.now()), [playBlocked, setPlayBlocked] = useState(false);
  const remote = useRef(null), local = useRef(null);
  useEffect(() => { setMinimized(false); setPlayBlocked(false); }, [call?.callId]);
  useEffect(() => {
    if (!active || !call?.connectedAt) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active, call?.connectedAt]);
  useEffect(() => {
    const element = remote.current;
    if (!element) return;
    element.srcObject = call?.remoteStream || null;
    if (call?.remoteStream) element.play().catch(() => setPlayBlocked(true));
    return () => { element.pause(); element.srcObject = null; };
  }, [call?.remoteStream, call?.mediaType]);
  useEffect(() => {
    const element = local.current;
    if (!element) return;
    element.srcObject = call?.localStream || null;
    if (call?.localStream) element.play().catch(() => {});
    return () => { element.pause(); element.srcObject = null; };
  }, [call?.localStream, call?.mediaType]);
  if (!call) return null;
  const seconds = call.connectedAt ? Math.max(0, Math.floor(((call.endedAt || now) - call.connectedAt) / 1000)) : 0;
  const duration = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  return <motion.section className={`call-panel ${call.mediaType === 'video' ? 'video-call' : ''} ${minimized ? 'minimized' : ''}`} role="dialog" aria-label="Panggilan pribadi" initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }}>
    <div className="call-top"><strong>{call.mediaType === 'video' ? <Video size={16} /> : <Phone size={16} />}{call.mediaType === 'video' ? 'Video' : 'Voice'} call · {call.peer.name}</strong><button className="icon-btn" aria-label={active ? minimized ? 'Perbesar panggilan' : 'Minimalkan panggilan' : 'Tutup panggilan'} onClick={active ? () => setMinimized(!minimized) : controller.close}>{active ? minimized ? <Maximize2 size={16} /> : <Minus size={16} /> : <X size={16} />}</button></div>
    <div className="call-status" role="status">{call.status}{call.connectedAt ? ` · ${duration}` : ''}</div>
    {call.mediaType === 'video' ? <div className="call-videos" style={{ display: minimized ? 'none' : undefined }}><video ref={remote} autoPlay playsInline className="remote-video" aria-label="Video panggilan remote" />{!call.remoteStream && <div className="call-video-placeholder"><div className="avatar call-avatar">{call.peer.name.slice(0, 2).toUpperCase()}</div></div>}<video ref={local} autoPlay playsInline muted className="local-video" aria-label="Video preview lokal" />{call.cameraOff && <span className="camera-off-label">Kamera Anda nonaktif</span>}</div> : <audio ref={remote} autoPlay aria-label="Audio panggilan remote" />}
    {!minimized && <>{call.mediaType === 'voice' && <div className="call-avatar avatar">{call.peer.name.slice(0, 2).toUpperCase()}</div>}<p className="call-reason">{call.reason || (call.status === 'Incoming' ? 'Panggilan masuk. Mikrofon/kamera baru aktif setelah Anda menerima.' : call.status === 'Calling' ? 'Menunggu jawaban peer…' : call.status === 'Connecting' ? 'Menyiapkan koneksi media langsung…' : 'Media WebRTC langsung antarbrowser.')}</p></>}
    {playBlocked && active && <button className="glass-btn" onClick={() => remote.current?.play().then(() => setPlayBlocked(false)).catch(() => {})}>Aktifkan audio</button>}
    <div className="call-controls">
      {call.status === 'Incoming' ? <><button className="glass-btn primary" onClick={controller.accept}>Accept</button><button className="glass-btn call-end" onClick={controller.decline}>Decline</button></> : active ? <><button className="glass-btn" aria-label={call.muted ? 'Unmute microphone' : 'Mute microphone'} disabled={!call.localStream} onClick={controller.mute}>{call.muted ? <MicOff size={17} /> : <Mic size={17} />}{call.muted ? 'Unmute' : 'Mute'}</button><button className="glass-btn call-end" onClick={controller.hangup}><PhoneOff size={17} />End call</button></> : <button className="glass-btn" onClick={controller.close}>Tutup</button>}
      {active && call.mediaType === 'video' && call.status !== 'Incoming' && <button className="glass-btn" aria-label={call.cameraOff ? 'Turn camera on' : 'Turn camera off'} disabled={!call.localStream} onClick={controller.camera}>{call.cameraOff ? <VideoOff size={17} /> : <Video size={17} />}{call.cameraOff ? 'Camera on' : 'Camera off'}</button>}
    </div>
  </motion.section>;
}
