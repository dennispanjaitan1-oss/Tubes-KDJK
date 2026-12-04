import React, { useState } from 'react';
import { motion } from 'motion/react';
import { MessageCircle, Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, Users, Video } from 'lucide-react';

const statusText = { ended: 'Selesai', declined: 'Ditolak', failed: 'Gagal', missed: 'Tidak terjawab', cancelled: 'Dibatalkan', ringing: 'Memanggil', connected: 'Terhubung' };
const isMissed = item => item.direction === 'incoming' && ['missed', 'cancelled'].includes(item.status);
const filters = [
  { id: 'all', label: 'Semua', match: () => true },
  { id: 'incoming', label: 'Masuk', match: item => item.direction === 'incoming' },
  { id: 'outgoing', label: 'Keluar', match: item => item.direction === 'outgoing' },
  { id: 'missed', label: 'Tak terjawab', match: isMissed }
];

function formatDay(iso) {
  const date = new Date(iso), yesterday = new Date();
  if (date.toDateString() === yesterday.toDateString()) return 'Hari ini';
  yesterday.setDate(yesterday.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return 'Kemarin';
  return date.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

const formatTime = iso => new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

function formatDuration(item) {
  if (!item.endedAt) return 'Sedang berlangsung';
  if (item.durationSeconds == null) return 'Durasi tidak tersedia';
  const total = Math.round(item.durationSeconds);
  if (!item.connectedAt) return '';
  const hours = Math.floor(total / 3600), minutes = Math.floor(total % 3600 / 60), seconds = total % 60;
  return [hours && `${hours} jam`, minutes && `${minutes} menit`, (seconds || total === 0) && `${seconds} detik`].filter(Boolean).join(' ');
}

export default function CallLog({ history, peers, groups, canCall, canGroupCall, onCall, onGroupCall, onOpenChat }) {
  const [filter, setFilter] = useState('all');
  const days = new Map();
  for (const item of history.filter(filters.find(f => f.id === filter).match)) {
    const day = formatDay(item.startedAt);
    days.set(day, [...(days.get(day) || []), item]);
  }

  return (
    <motion.section className="panel call-history" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
      <div className="panel-head">
        <div>
          <h2>Riwayat panggilan</h2>
          <p>100 panggilan terbaru, tersimpan lokal di perangkat ini.</p>
        </div>
      </div>

      <div className="call-log-filters" role="group" aria-label="Filter riwayat panggilan">
        {filters.map(f => (
          <button key={f.id} type="button" className={`glass-btn sm ${filter === f.id ? 'primary' : ''}`} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>
        ))}
      </div>

      {!days.size && <div className="glass-card empty-hint">{history.length ? 'Tidak ada panggilan pada filter ini.' : 'Belum ada panggilan.'}</div>}

      {[...days].map(([day, items]) => (
        <div key={day} className="call-log-day">
          <h3>{day}</h3>
          <div className="glass-card">
            {items.map(item => {
              const group = groups.find(g => `group:${g.id}` === item.peerId);
              const peer = peers.find(p => p.id === item.peerId);
              const isGroup = item.peerId.startsWith('group:');
              const name = group?.name || peer?.name || item.peerName;
              const missed = isMissed(item);
              const DirectionIcon = missed ? PhoneMissed : item.direction === 'incoming' ? PhoneIncoming : PhoneOutgoing;
              const CallIcon = item.mediaType === 'video' ? Video : Phone;
              const callable = isGroup ? canGroupCall && group && !group.left : canCall && peer;
              const duration = formatDuration(item);
              return (
                <div className="call-history-row" key={item.callId}>
                  <span className={`call-log-icon ${missed ? 'missed' : ''}`}><DirectionIcon size={18} /></span>
                  <div className="call-log-info">
                    <strong>{isGroup && <Users size={14} aria-label="Grup" />}{name}</strong>
                    <span className={missed ? 'missed' : 'muted'}>
                      {item.direction === 'incoming' ? 'Masuk' : 'Keluar'} · {isGroup ? 'Video grup' : item.mediaType === 'video' ? 'Video' : 'Suara'} · {missed ? 'Tidak terjawab' : statusText[item.status] || item.status}{duration && ` · ${duration}`}
                    </span>
                  </div>
                  <time dateTime={item.startedAt} title={new Date(item.startedAt).toLocaleString('id-ID')}>{formatTime(item.startedAt)}</time>
                  <div className="call-log-actions">
                    <button type="button" className="icon-btn" aria-label={`Buka chat ${name}`} title="Buka chat" disabled={!group && !peer} onClick={() => onOpenChat(item.peerId)}><MessageCircle size={16} /></button>
                    <button type="button" className="icon-btn" aria-label={`Panggil lagi ${name}`} title="Panggil lagi" disabled={!callable} onClick={() => isGroup ? onGroupCall(group.id) : onCall(peer, item.mediaType)}><CallIcon size={16} /></button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </motion.section>
  );
}
