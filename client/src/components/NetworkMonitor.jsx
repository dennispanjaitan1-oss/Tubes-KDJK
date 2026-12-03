import React from 'react';
import { motion } from 'motion/react';
import { Activity, Cpu, Globe, PhoneCall, Plus, Radio, RefreshCw, RotateCcw, Share2, Trash2, Users, Wifi, WifiOff } from 'lucide-react';
import { isLoopbackHost } from './ConnectPeerModal.jsx';

export default function NetworkMonitor({
  node,
  peers,
  localOnline,
  messageCounts,
  groupStats,
  call,
  onOpenConnect,
  onSelectPeer,
  onReconnectPeer,
  onRemovePeer,
  onRefresh
}) {
  const onlineCount = localOnline ? peers.filter(p => p.status === 'Connected').length : 0;
  const offlineCount = peers.length - onlineCount;
  const latestCheck = peers.reduce((latest, p) => {
    if (!p.checkedAt) return latest;
    return !latest || p.checkedAt > latest ? p.checkedAt : latest;
  }, null);

  const loopback = isLoopbackHost(node?.host);

  return (
    <motion.section
      className="panel"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.2 }}
    >
      <div className="panel-head">
        <div>
          <h2>P2P Network Monitor</h2>
          <p>Status node lokal dan koneksi langsung antarnode (heartbeat setiap 5 detik, tanpa server relay pusat).</p>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <motion.button
            type="button"
            className="glass-btn"
            onClick={onRefresh}
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.97 }}
          >
            <RefreshCw size={15} />
            Segarkan
          </motion.button>
          <motion.button
            type="button"
            className="glass-btn primary"
            onClick={onOpenConnect}
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.97 }}
          >
            <Plus size={16} />
            Connect Peer
          </motion.button>
        </div>
      </div>

      {groupStats && (
        <div className="glass-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, fontWeight: 700, fontSize: 14 }}>
            <Share2 size={16} />
            Group Forwarding & Deduplikasi
          </div>
          <div className="info-grid" style={{ marginBottom: 10 }}>
            <div className="kv-item">
              <span>Grup Aktif Lokal</span>
              <strong>{groupStats.groups}</strong>
            </div>
            <div className="kv-item">
              <span>Forwarding Ber-ACK</span>
              <strong>{groupStats.forwarded}</strong>
            </div>
            <div className="kv-item">
              <span>Duplicate Message Counter</span>
              <strong>{groupStats.duplicates}</strong>
            </div>
          </div>
          <small className="muted">Counter dan log dihitung sejak proses node dinyalakan. Forwarding dihitung per peer tujuan langsung.</small>
          <details style={{ marginTop: 8 }}>
            <summary style={{ cursor: 'pointer', fontSize: 12.5, fontWeight: 600 }}>Log forwarding terakhir ({groupStats.log.length})</summary>
            {groupStats.log.length === 0 ? (
              <p className="muted" style={{ fontSize: 12, margin: '6px 0 0' }}>Belum ada aktivitas forwarding grup.</p>
            ) : (
              groupStats.log.map((entry, index) => (
                <p key={index} style={{ overflowWrap: 'anywhere', fontSize: 12, margin: '6px 0 0' }}>
                  {new Date(entry.timestamp).toLocaleTimeString('id-ID')} · {entry.text}
                </p>
              ))
            )}
          </details>
        </div>
      )}

      {call && (
        <div className="glass-card call-monitor">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, fontWeight: 700, fontSize: 14 }}>
            <PhoneCall size={16} />
            Panggilan {call.mediaType} · {call.status}
          </div>
          <div className="info-grid" style={{ marginBottom: 8 }}>
            <div className="kv-item">
              <span>WebRTC Connection</span>
              <strong>{call.connectionState}</strong>
            </div>
            <div className="kv-item">
              <span>ICE State</span>
              <strong>{call.iceState}</strong>
            </div>
            <div className="kv-item">
              <span>Selected Candidate Pair</span>
              <strong>{call.pair ? `${call.pair.id} (${call.pair.protocol})` : 'Belum tersedia'}</strong>
            </div>
            {call.pair && (
              <div className="kv-item">
                <span>Rute Pair Aktif</span>
                <strong>{call.pair.local} → {call.pair.remote}</strong>
              </div>
            )}
          </div>
          <small className="muted">Data RTCPeerConnection/getStats aktual; alamat saja tidak membuktikan jalur Hamachi. Default tanpa STUN/TURN.</small>
        </div>
      )}
      <div className="stats-grid">
        <div className="glass-card stat-card">
          <div className="stat-label">
            <Radio size={15} />
            Browser ↔ Node Lokal
          </div>
          <div className="stat-value" style={{ color: localOnline ? 'var(--online)' : 'var(--danger)' }}>
            {localOnline ? 'Connected' : 'Offline'}
          </div>
          <div className="stat-sub">Socket.IO lokal & REST API</div>
        </div>

        <div className="glass-card stat-card">
          <div className="stat-label">
            <Users size={15} />
            Total Peer Terdaftar
          </div>
          <div className="stat-value">{peers.length}</div>
          <div className="stat-sub">Tersimpan di SQLite lokal</div>
        </div>

        <div className="glass-card stat-card">
          <div className="stat-label">
            <Wifi size={15} />
            Peer Online
          </div>
          <div className="stat-value" style={{ color: 'var(--online)' }}>{onlineCount}</div>
          <div className="stat-sub">Merespons /api/node/info</div>
        </div>

        <div className="glass-card stat-card">
          <div className="stat-label">
            <WifiOff size={15} />
            Peer Offline
          </div>
          <div className="stat-value" style={{ color: offlineCount > 0 ? 'var(--text-secondary)' : 'var(--text-muted)' }}>
            {offlineCount}
          </div>
          <div className="stat-sub">
            Cek terakhir: {latestCheck ? new Date(latestCheck).toLocaleTimeString('id-ID') : 'Belum ada'}
          </div>
        </div>
      </div>

      <div className="glass-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14, fontWeight: 700, fontSize: 14 }}>
          <Cpu size={16} />
          Identitas Node Lokal
        </div>
        <div className="info-grid">
          <div className="kv-item">
            <span>Node Name</span>
            <strong>{node?.name || 'Memuat...'}</strong>
          </div>
          <div className="kv-item">
            <span>Node ID (UUID)</span>
            <strong style={{ fontSize: 12.5 }}>{node?.id || '—'}</strong>
          </div>
          <div className="kv-item">
            <span>IP:Port Node</span>
            <strong>
              {node ? (
                loopback ? (
                  <>
                    {node.host}:{node.port}{' '}
                    <span className="pill warn" style={{ marginLeft: 6 }}>Lokal / Loopback</span>
                  </>
                ) : (
                  `${node.host}:${node.port}`
                )
              ) : '—'}
            </strong>
          </div>
          <div className="kv-item">
            <span>Arsitektur Komunikasi</span>
            <strong>Browser ↔ Node Lokal ↔ HTTP P2P ↔ Node Tujuan</strong>
          </div>
        </div>
        {loopback && node && (
          <div className="notice-box" style={{ marginTop: 14 }}>
            Alamat <code>{node.host}:{node.port}</code> hanya berlaku untuk browser di laptop ini. Untuk koneksi antar-laptop melalui LAN/Hamachi, gunakan IPv4 Hamachi atau atur <code>NODE_ADDRESS</code> saat menjalankan node.
          </div>
        )}
      </div>

      <div className="glass-card">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14, gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 14 }}>
            <Activity size={16} />
            Daftar Peer P2P ({peers.length})
          </div>
          <span className="muted" style={{ fontSize: 12 }}>
            Handshake: POST /hello · Pesan: POST /message
          </span>
        </div>

        {peers.length === 0 ? (
          <div className="empty-hint">
            Belum ada peer terhubung. Klik <strong>Connect Peer</strong> lalu masukkan IP:port laptop tujuan.
          </div>
        ) : (
          <div className="monitor-list">
            {peers.map(peer => {
              const online = localOnline && peer.status === 'Connected';
              const msgCount = messageCounts[peer.id];
              return (
                <div
                  key={peer.id}
                  className="glass-card monitor-row"
                  style={{ padding: '12px 16px', borderRadius: 16 }}
                >
                  <div className="monitor-peer">
                    <div className="avatar-wrap">
                      <div className="avatar sm">{
                        (() => {
                          const parts = String(peer.name || '').trim().split(/[\s\-_]+/).filter(Boolean);
                          return parts.length >= 2 ? (parts[0][0] + parts[1][0]).toUpperCase() : String(peer.name || 'NX').slice(0, 2).toUpperCase();
                        })()
                      }</div>
                      <span className={`avatar-status ${online ? 'online' : ''}`} />
                    </div>
                    <div className="monitor-meta">
                      <strong>{peer.name}</strong>
                      <small>{peer.host}:{peer.port} · ID: {peer.id}</small>
                    </div>
                  </div>

                  <div className="monitor-right">
                    {typeof msgCount === 'number' && (
                      <span className="pill offline">{msgCount} pesan lokal</span>
                    )}
                    <span className={`pill ${online ? 'online' : 'offline'}`}>
                      <Globe size={12} />
                      {online ? 'Connected' : 'Offline'}
                    </span>
                    <small className="muted" style={{ fontSize: 11.5 }}>
                      {peer.checkedAt ? new Date(peer.checkedAt).toLocaleTimeString('id-ID') : 'Belum dicek'}
                    </small>
                    <button
                      type="button"
                      className="glass-btn sm"
                      disabled={!localOnline}
                      onClick={() => onReconnectPeer(peer)}
                      title="Reconnect handshake /hello"
                    >
                      <RotateCcw size={13} />
                      Reconnect
                    </button>
                    <button
                      type="button"
                      className="glass-btn sm"
                      onClick={() => onSelectPeer(peer.id)}
                    >
                      Buka Chat
                    </button>
                    <button
                      type="button"
                      className="glass-btn sm danger"
                      disabled={!localOnline}
                      onClick={() => onRemovePeer(peer)}
                      aria-label={`Hapus peer ${peer.name}`}
                      title="Remove Peer"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </motion.section>
  );
}
