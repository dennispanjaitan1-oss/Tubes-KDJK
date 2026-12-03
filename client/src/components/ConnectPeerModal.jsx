import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Copy, Check, Link2, Loader2, X, AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';

export function isLoopbackHost(host) {
  if (!host) return true;
  const normalized = host.trim().toLowerCase();
  return normalized === '127.0.0.1' || normalized === 'localhost' || normalized === '::1';
}

function isValidIPv4(ip) {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return false;
  return parts.every(part => /^\d{1,3}$/.test(part) && Number(part) >= 0 && Number(part) <= 255);
}

export default function ConnectPeerModal({ node, localOnline, onClose, onConnect }) {
  const [host, setHost] = useState('');
  const [port, setPort] = useState('3000');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const loopback = isLoopbackHost(node?.host);
  const shareableAddress = node && !loopback ? `${node.host}:${node.port}` : null;

  async function handleCopy() {
    if (!shareableAddress) {
      toast.error('Alamat loopback tidak dapat digunakan laptop lain. Cek IPv4 Hamachi atau atur NODE_ADDRESS.');
      return;
    }
    try {
      await navigator.clipboard.writeText(shareableAddress);
      setCopied(true);
      toast.success(`Alamat ${shareableAddress} berhasil disalin.`);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('Gagal menyalin alamat ke clipboard.');
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const cleanHost = host.trim();
    const portNum = Number(port.trim());
    if (!isValidIPv4(cleanHost) || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      toast.error('IP:port tidak valid. Gunakan IPv4 dan port 1–65535 (contoh: 25.14.88.10 dan 3000).');
      return;
    }

    setBusy(true);
    try {
      await onConnect(cleanHost, portNum);
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <motion.div
      className="modal-back"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      onClick={e => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <motion.div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="connect-modal-title"
        initial={{ opacity: 0, scale: 0.95, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 6 }}
        transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="modal-header">
          <div>
            <h2 id="connect-modal-title">Connect Peer</h2>
            <small className="muted">Handshake manual langsung via HTTP P2P</small>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Tutup modal"
            onClick={onClose}
            disabled={busy}
          >
            <X size={18} />
          </button>
        </div>

        <div className="modal-section">
          <div className="kv-item">
            <span>Identitas Node Anda</span>
            <strong>{node ? node.name : 'Memuat node...'}</strong>
          </div>
          <div className="kv-item">
            <span>Node ID (UUID)</span>
            <strong style={{ fontSize: 12 }}>{node?.id || '—'}</strong>
          </div>
          <div className="kv-item">
            <span>Alamat Node</span>
            {shareableAddress ? (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <strong>{shareableAddress}</strong>
                <button type="button" className="glass-btn" style={{ padding: '6px 11px', fontSize: 12 }} onClick={handleCopy}>
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  {copied ? 'Disalin' : 'Copy IP:port'}
                </button>
              </div>
            ) : (
              <div className="notice-box">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, marginBottom: 4 }}>
                  <AlertTriangle size={14} />
                  Akses lokal ({node?.host || '127.0.0.1'}:{node?.port || 3000})
                </div>
                Alamat loopback tidak bisa dipakai laptop lain. Buka aplikasi Hamachi atau jalankan <code>ipconfig</code> untuk melihat IPv4 aktual, atau atur environment <code>NODE_ADDRESS</code>.
              </div>
            )}
          </div>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="modal-field-row">
            <label className="field">
              IP Tujuan (LAN / Hamachi)
              <input
                className="glass-input"
                type="text"
                value={host}
                onChange={e => setHost(e.target.value)}
                placeholder="192.168.1.12"
                autoFocus
                required
              />
            </label>
            <label className="field">
              Port
              <input
                className="glass-input"
                type="number"
                min={1}
                max={65535}
                value={port}
                onChange={e => setPort(e.target.value)}
                placeholder="3000"
                required
              />
            </label>
          </div>

          <motion.button
            type="submit"
            className="glass-btn primary full"
            disabled={busy || !localOnline}
            whileHover={{ scale: 1.01 }}
            whileTap={{ scale: 0.98 }}
            transition={{ duration: 0.15 }}
          >
            {busy ? <Loader2 size={16} className="spin" /> : <Link2 size={16} />}
            {busy ? 'Menghubungkan...' : 'Connect'}
          </motion.button>
        </form>
      </motion.div>
    </motion.div>
  );
}
