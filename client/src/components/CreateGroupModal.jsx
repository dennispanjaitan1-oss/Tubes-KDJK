import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Users, X } from 'lucide-react';

export default function CreateGroupModal({ peers, localOnline, onClose, onCreate }) {
  const [name, setName] = useState('');
  const [ids, setIds] = useState([]);
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault(); setBusy(true);
    try { await onCreate(name.trim(), ids); onClose(); }
    catch { /* Sonner menampilkan error dari parent. */ }
    finally { setBusy(false); }
  }
  return <motion.div className="modal-back" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
    <motion.div className="modal" role="dialog" aria-modal="true" aria-labelledby="group-modal-title" initial={{ scale: .96, y: 8 }} animate={{ scale: 1, y: 0 }}>
      <div className="modal-header"><div><h2 id="group-modal-title">Create Group</h2><small className="muted">Informasi grup dikirim langsung kepada peer terpilih.</small></div><button className="icon-btn" aria-label="Tutup modal grup" disabled={busy} onClick={onClose}><X size={18} /></button></div>
      <form onSubmit={submit} className="group-create-form">
        <label className="field">Nama grup<input autoFocus className="glass-input" maxLength={80} value={name} onChange={e => setName(e.target.value)} required /></label>
        <fieldset className="group-roster"><legend>Pilih anggota ({ids.length}/31)</legend>{peers.length === 0 && <p className="muted">Hubungkan peer terlebih dahulu.</p>}{peers.map(p => <label key={p.id} className="group-member-option"><input type="checkbox" checked={ids.includes(p.id)} disabled={!ids.includes(p.id) && ids.length >= 31} onChange={e => setIds(prev => e.target.checked ? [...prev, p.id] : prev.filter(id => id !== p.id))} /><span>{p.name}<small className="muted">{p.host}:{p.port} · {localOnline ? p.status : 'Offline'}</small></span></label>)}</fieldset>
        <p className="muted">Anda otomatis menjadi anggota. Peer offline mungkin belum menerima informasi grup.</p>
        <motion.button className="glass-btn primary full" disabled={busy || !localOnline || !name.trim() || !ids.length} whileTap={{ scale: .98 }}><Users size={16} />{busy ? 'Membuat...' : 'Create Group'}</motion.button>
      </form>
    </motion.div>
  </motion.div>;
}
