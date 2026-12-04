import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { Toaster, toast } from 'sonner';
import {
  Activity,
  ArrowLeft,
  Check,
  CheckCheck,
  Clock,
  Copy,
  Lock,
  MessageCircle,
  Moon,
  Plus,
  Pencil,
  Phone,
  PhoneCall,
  Reply,
  Video,
  RotateCcw,
  Search,
  Send,
  Settings,
  Sun,
  Trash2,
  Users,
  X
} from 'lucide-react';
import ConnectPeerModal, { isLoopbackHost } from './components/ConnectPeerModal.jsx';
import NetworkMonitor from './components/NetworkMonitor.jsx';
import CreateGroupModal from './components/CreateGroupModal.jsx';
import MediaComposer, { MediaBubble } from './components/MediaComposer.jsx';
import useCall from './useCall.js';
import CallPanel from './components/CallPanel.jsx';
import useGroupCall from './useGroupCall.js';
import CallLog from './components/CallLog.jsx';
import GroupCallPanel from './components/GroupCallPanel.jsx';

async function api(path, body, binary) {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: binary ? { 'Content-Type': 'application/octet-stream', 'X-Nexa-Message': encodeURIComponent(JSON.stringify(body)) } : { 'Content-Type': 'application/json' },
    body: binary || (body ? JSON.stringify(body) : undefined)
  });
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error || 'Request gagal.');
    error.savedMessage = result.message;
    throw error;
  }
  return result;
}

function formatTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
}

function previewText(m) {
  return m.deletedAt ? 'Pesan dihapus' : m.content;
}

function getInitials(name) {
  const parts = String(name || '').trim().split(/[\s\-_]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return String(name || 'NX').slice(0, 2).toUpperCase();
}

export default function ManualApp() {
  const calls = useCall();
  const [tab, setTab] = useState('chats');
  const [node, setNode] = useState(null);
  const [peers, setPeers] = useState([]);
  const [groups, setGroups] = useState([]);
  const groupCalls = useGroupCall(groups);
  const callBusy = calls.active || calls.otherTabBusy || groupCalls.active || groupCalls.otherTabBusy;
  const [groupStats, setGroupStats] = useState(null);
  const [callHistory, setCallHistory] = useState([]);
  const [groupOpen, setGroupOpen] = useState(false);
  const [selected, setSelected] = useState(null);
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState([]);
  const [lastMessages, setLastMessages] = useState({});
  const [messageCounts, setMessageCounts] = useState({});
  const [busy, setBusy] = useState(false);
  const [localOnline, setLocalOnline] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [dark, setDark] = useState(() => localStorage.getItem('nexa-theme') === 'dark');
  const [revision, setRevision] = useState(0);
  const [profileName, setProfileName] = useState('');
  const [profileBusy, setProfileBusy] = useState(false);
  const [peerToRemove, setPeerToRemove] = useState(null);
  const [replyingTo, setReplyingTo] = useState(null);
  const [editing, setEditing] = useState(null);
  const [messageToDelete, setMessageToDelete] = useState(null);
  const [typingPeers, setTypingPeers] = useState({});
  const [chatSearchOpen, setChatSearchOpen] = useState(false);
  const [chatSearch, setChatSearch] = useState('');
  const [imagePreview, setImagePreview] = useState(null);

  const bottomRef = useRef(null);
  const wasConnectedRef = useRef(false);
  const nodeIdRef = useRef(null);
  const typingTimersRef = useRef({});
  const lastTypingSentRef = useRef(0);
  const typingStopTimerRef = useRef(null);

  useEffect(() => {
    nodeIdRef.current = node?.id || null;
    if (node?.name) setProfileName(node.name);
  }, [node]);

  const refreshState = useCallback(async () => {
    try {
      const [nodeInfo, peerList, groupList, stats, history] = await Promise.all([api('/api/node/info'), api('/api/peers'), api('/api/groups'), api('/api/groups/stats'), api('/api/calls/history')]);
      setCallHistory(history);
      setNode(nodeInfo);
      setPeers(peerList);
      setGroups(groupList);
      setGroupStats(stats);
      setRevision(x => x + 1);

      // Muat ringkasan pesan terakhir per peer secara ringan
      const summaries = await Promise.all(
        peerList.map(async p => {
          try {
            const list = await api(`/api/messages?peer=${encodeURIComponent(p.id)}`);
            return [p.id, list];
          } catch {
            return [p.id, null];
          }
        })
      );
      setLastMessages(prev => {
        const next = { ...prev };
        for (const [id, list] of summaries) {
          if (Array.isArray(list) && list.length > 0) next[id] = list[list.length - 1];
        }
        return next;
      });
      setMessageCounts(prev => {
        const next = { ...prev };
        for (const [id, list] of summaries) {
          if (Array.isArray(list)) next[id] = list.length;
        }
        return next;
      });
    } catch (e) {
      toast.error(e.message || 'Gagal memuat data node lokal.');
    }
  }, []);

  useEffect(() => {
    const socket = io();
    socket.on('call:history', () => { api('/api/calls/history').then(setCallHistory).catch(e => toast.error(e.message)); });
    socket.on('connect', () => {
      wasConnectedRef.current = true;
      setLocalOnline(true);
      refreshState();
    });
    socket.on('disconnect', () => {
      setLocalOnline(false);
      if (wasConnectedRef.current) {
        toast.error('Browser terputus dari node lokal.');
      }
    });
    socket.on('connect_error', () => {
      setLocalOnline(false);
    });
    socket.on('peers', setPeers);
    socket.on('node', info => setNode(info));
    socket.on('typing', ({ peerId, typing }) => {
      if (!peerId) return;
      clearTimeout(typingTimersRef.current[peerId]);
      setTypingPeers(prev => ({ ...prev, [peerId]: Boolean(typing) }));
      if (typing) {
        typingTimersRef.current[peerId] = setTimeout(() => {
          setTypingPeers(prev => ({ ...prev, [peerId]: false }));
        }, 4000);
      }
    });
    socket.on('groups', list => { setGroups(list); setRevision(x => x + 1); });
    socket.on('group:stats', setGroupStats);
    socket.on('group:message', msg => {
      setLastMessages(prev => ({ ...prev, [`group:${msg.groupId}`]: msg }));
      setRevision(x => x + 1);
    });
    socket.on('message:changed', ({ id, conversation, message }) => {
      setLastMessages(prev => {
        if (prev[conversation]?.id !== id) return prev;
        const next = { ...prev };
        if (message) next[conversation] = message; else delete next[conversation];
        return next;
      });
      if (!message || message.deletedAt) {
        setReplyingTo(current => current?.id === id ? null : current);
        setEditing(current => current?.id === id ? null : current);
        setMessageToDelete(current => current?.id === id ? null : current);
      }
      setRevision(x => x + 1);
    });
    socket.on('message', msg => {
      if (msg && msg.from && msg.to) {
        const myId = nodeIdRef.current;
        const peerId = msg.from === myId ? msg.to : msg.from;
        setLastMessages(prev => ({ ...prev, [peerId]: msg }));
      }
      setRevision(x => x + 1);
    });
    refreshState();
    return () => {
      socket.disconnect();
    };
  }, [refreshState]);

  useEffect(() => {
    let active = true;
    if (!selected) {
      setMessages([]);
      return () => { active = false; };
    }
    api(selected.startsWith('group:') ? `/api/groups/${selected.slice(6)}/messages` : `/api/messages?peer=${encodeURIComponent(selected)}`)
      .then(list => {
        if (!active) return;
        setMessages(list);
        setMessageCounts(prev => ({ ...prev, [selected]: list.length }));
        if (list.length > 0) {
          setLastMessages(prev => ({ ...prev, [selected]: list[list.length - 1] }));
        }
      })
      .catch(e => {
        if (active) toast.error(e.message || 'Gagal memuat riwayat pesan.');
      });
    return () => { active = false; };
  }, [selected, revision]);

  useEffect(() => {
    setMessages([]);
    setDraft('');
    setReplyingTo(null);
    setEditing(null);
    setMessageToDelete(null);
    setChatSearchOpen(false);
    setChatSearch('');
  }, [selected]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, selected]);

  const activePeer = useMemo(() => peers.find(p => p.id === selected) || null, [peers, selected]);
  const activeGroup = groups.find(g => `group:${g.id}` === selected);
  const activeConversation = activeGroup || activePeer;
  const filteredGroups = groups.filter(g => g.name.toLowerCase().includes(search.trim().toLowerCase()));

  function reportDeliveries(deliveries, action) {
    const failed = deliveries.filter(d => !d.ok);
    if (failed.length) toast.warning(`${action}: gagal dikonfirmasi oleh ${failed.map(d => d.name).join(', ')}.`);
    else if (deliveries.length) toast.success(`${action}: ACK dari ${deliveries.length} peer langsung.`);
    else toast.warning(`${action}: tidak ada peer anggota langsung untuk dihubungi.`);
  }
  async function handleCreateGroup(name, memberIds) {
    try {
      const result = await api('/api/groups', { name, memberIds });
      setGroups(await api('/api/groups'));
      setSelected(`group:${result.group.id}`); setTab('chats');
      reportDeliveries(result.deliveries, 'Grup tersimpan lokal');
    } catch (e) { toast.error(e.message); throw e; }
  }
  async function handleLeaveGroup() {
    setBusy(true);
    try {
      const result = await api(`/api/groups/${activeGroup.id}/leave`, {});
      setGroups(await api('/api/groups'));
      reportDeliveries(result.deliveries, 'Anda keluar; pemberitahuan');
    } catch (e) { toast.error(e.message); }
    finally { setBusy(false); }
  }
  async function handleResendGroupMetadata() {
    if (!activeGroup) return;
    setBusy(true);
    try {
      const result = await api(`/api/groups/${activeGroup.id}/resend-hello`, {});
      setGroups(await api('/api/groups'));
      reportDeliveries(result.deliveries, 'Kirim ulang metadata');
    } catch (e) { toast.error(e.message || 'Gagal mengirim ulang metadata grup.'); }
    finally { setBusy(false); }
  }
  async function handleSaveProfile(e) {
    e.preventDefault();
    const trimmed = profileName.trim();
    if (!trimmed || trimmed.length > 80) {
      toast.error('Nama node harus 1–80 karakter.');
      return;
    }
    setProfileBusy(true);
    try {
      const updated = await api('/api/node/profile', { name: trimmed });
      setNode(updated);
      toast.success(`Nama node diperbarui menjadi ${updated.name}.`);
    } catch (err) {
      toast.error(err.message || 'Gagal memperbarui nama node.');
    } finally {
      setProfileBusy(false);
    }
  }
  async function handleReconnectPeer(peer) {
    try {
      const updated = await api('/api/peers/connect', { host: peer.host, port: peer.port });
      setPeers(await api('/api/peers'));
      toast.success(`Reconnect ke ${updated.name} berhasil.`);
    } catch (e) {
      toast.error(e.message || `Reconnect ke ${peer.name} gagal.`);
    }
  }
  async function handleConfirmRemovePeer() {
    if (!peerToRemove) return;
    setBusy(true);
    try {
      await api(`/api/peers/${encodeURIComponent(peerToRemove.id)}/remove`, {});
      const updatedPeers = await api('/api/peers');
      setPeers(updatedPeers);
      if (selected === peerToRemove.id) setSelected(null);
      toast.success(`${peerToRemove.name} dihapus dari daftar peer. Riwayat chat & media tetap tersimpan.`);
      setPeerToRemove(null);
    } catch (e) {
      toast.error(e.message || 'Gagal menghapus peer.');
    } finally {
      setBusy(false);
    }
  }
  function sendTypingSignal(peerId, typing) {
    if (!peerId || !localOnline) return;
    void api('/api/typing', { to: peerId, typing }).catch(() => {});
  }
  function handleDraftChange(value) {
    setDraft(value);
    if (!activePeer || activeGroup || !localOnline) return;
    const now = Date.now();
    if (value.trim()) {
      if (now - lastTypingSentRef.current > 1800) {
        lastTypingSentRef.current = now;
        sendTypingSignal(activePeer.id, true);
      }
      clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = setTimeout(() => sendTypingSignal(activePeer.id, false), 2600);
    } else {
      clearTimeout(typingStopTimerRef.current);
      sendTypingSignal(activePeer.id, false);
    }
  }
  async function handleCopyMessage(m) {
    try {
      await navigator.clipboard.writeText(m.content || '');
      toast.success('Pesan disalin.');
    } catch {
      toast.error('Gagal menyalin pesan.');
    }
  }
  function warnUndelivered(names) {
    if (names.length) toast.warning(`Belum sampai ke ${names.join(', ')}. Akan dikirim otomatis saat terhubung.`);
  }
  async function handleSaveEdit(event) {
    event.preventDefault();
    const content = editing?.content.trim();
    if (!content || busy) return;
    setBusy(true);
    try {
      const result = await api(`/api/messages/${editing.id}/edit`, { content });
      setEditing(null);
      warnUndelivered(result.undelivered);
    } catch (e) { toast.error(e.message || 'Pesan gagal diedit.'); }
    finally { setBusy(false); setRevision(x => x + 1); }
  }
  async function handleDeleteMessage(scope) {
    setBusy(true);
    try {
      const result = await api(`/api/messages/${messageToDelete.id}/delete`, { scope });
      setMessageToDelete(null);
      toast.success(scope === 'me' ? 'Pesan dihapus untuk Anda.' : result.undelivered.length ? 'Pesan dihapus di sini.' : 'Pesan dihapus untuk semua orang.');
      warnUndelivered(result.undelivered);
    } catch (e) { toast.error(e.message || 'Pesan gagal dihapus.'); }
    finally { setBusy(false); setRevision(x => x + 1); }
  }
  function handleStartReply(m) {
    const senderName = m.from === node?.id
      ? (node?.name || 'Anda')
      : (activeGroup ? (activeGroup.members.find(x => x.id === m.from)?.name || m.from.slice(0, 8)) : (activePeer?.name || 'Peer'));
    const preview = m.attachment ? `[${m.attachment.kind}] ${m.content}` : m.content;
    setReplyingTo({ id: m.id, senderName, preview: String(preview || '').slice(0, 140) });
  }

  const filteredPeers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return peers;
    return peers.filter(
      p => p.name.toLowerCase().includes(q) || `${p.host}:${p.port}`.toLowerCase().includes(q)
    );
  }, [peers, search]);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    localStorage.setItem('nexa-theme', next ? 'dark' : 'light');
  }

  async function handleConnectPeer(host, port) {
    try {
      const peer = await api('/api/peers/connect', { host, port });
      const updatedPeers = await api('/api/peers');
      setPeers(updatedPeers);
      setSelected(peer.id);
      setTab('chats');
      toast.success(`Terhubung ke ${peer.name} (${peer.host}:${peer.port}).`);
    } catch (e) {
      toast.error(e.message || 'Gagal terhubung ke peer.');
      throw e;
    }
  }

  async function handleSend(event, retryMsg) {
    event?.preventDefault();
    const content = retryMsg ? retryMsg.content : draft.trim();
    if (!content || (!retryMsg && !selected)) return;

    setBusy(true);
    if (activePeer && !activeGroup) {
      clearTimeout(typingStopTimerRef.current);
      sendTypingSignal(activePeer.id, false);
    }
    try {
      const replyPayload = !retryMsg && replyingTo ? replyingTo : undefined;
      const result = await api(
        activeGroup ? `/api/groups/${activeGroup.id}/messages` : '/api/messages',
        activeGroup ? { content, ...(replyPayload ? { replyTo: replyPayload } : {}) } :
        retryMsg
          ? { id: retryMsg.id, to: retryMsg.to, content: retryMsg.content }
          : { to: selected, content, ...(replyPayload ? { replyTo: replyPayload } : {}) }
      );
      if (activeGroup && ['failed', 'partial'].includes(result.status)) reportDeliveries(result.deliveries, 'Pesan tersimpan lokal');
      if (!retryMsg) { setDraft(''); setReplyingTo(null); }
    } catch (e) {
      toast.error(e.message || 'Pesan gagal dikirim.');
      if (!retryMsg && e.savedMessage) { setDraft(''); setReplyingTo(null); }
    } finally {
      setBusy(false);
      setRevision(x => x + 1);
    }
  }

  async function handleMedia({ file, kind, duration, caption }) {
    setBusy(true);
    try {
      const result = await api(activeGroup ? `/api/groups/${activeGroup.id}/messages` : '/api/messages', {
        to: activeGroup ? undefined : selected, content: file.name,
        attachment: { name: file.name, mime: file.type || 'application/octet-stream', size: file.size, kind, duration, caption },
        ...(replyingTo ? { replyTo: replyingTo } : {})
      }, file);
      if (activeGroup && ['failed', 'partial'].includes(result.status)) reportDeliveries(result.deliveries, 'Media tersimpan lokal');
      setReplyingTo(null);
      return true;
    } catch (e) { toast.error(e.message || 'Transfer media gagal.'); return Boolean(e.savedMessage); }
    finally { setBusy(false); setRevision(x => x + 1); }
  }

  const navItems = [
    { id: 'chats', label: 'Chats', icon: MessageCircle, badge: localOnline },
    { id: 'calls', label: 'Call Log', icon: PhoneCall },
    { id: 'peers', label: 'Peers', icon: Users },
    { id: 'monitor', label: 'Network Monitor', icon: Activity },
    { id: 'settings', label: 'Settings', icon: Settings }
  ];

  const nodeLoopback = isLoopbackHost(node?.host);

  return (
    <MotionConfig reducedMotion="user">
      <div className={`app ${dark ? 'dark' : ''}`}>
        <Toaster
          position="top-right"
          toastOptions={{ className: 'nexa-toast' }}
        />

        {/* Floating Pill Navigation Rail */}
        <aside className="rail" aria-label="Navigasi utama">
          <div className="rail-brand" title="NEXA Manual P2P">NX</div>
          <nav className="rail-nav">
            {navItems.map(item => {
              const Icon = item.icon;
              const isActive = tab === item.id;
              return (
                <motion.button
                  key={item.id}
                  type="button"
                  className={`rail-btn ${isActive ? 'active' : ''}`}
                  aria-label={item.label}
                  title={item.label}
                  onClick={() => setTab(item.id)}
                  whileHover={{ scale: 1.06 }}
                  whileTap={{ scale: 0.94 }}
                  transition={{ duration: 0.15 }}
                >
                  <Icon size={20} />
                  {item.id === 'chats' && (
                    <span className={`rail-dot ${localOnline ? '' : 'offline'}`} />
                  )}
                </motion.button>
              );
            })}
          </nav>
          <motion.button
            type="button"
            className="rail-btn rail-theme"
            aria-label={dark ? 'Aktifkan Light Mode' : 'Aktifkan Dark Mode'}
            title={dark ? 'Light Mode' : 'Dark Mode'}
            onClick={toggleTheme}
            whileHover={{ scale: 1.06 }}
            whileTap={{ scale: 0.94 }}
            transition={{ duration: 0.15 }}
          >
            {dark ? <Sun size={19} /> : <Moon size={19} />}
          </motion.button>
        </aside>

        {/* Main Floating Liquid Glass Shell */}
        <div className={`glass-shell ${selected && tab === 'chats' ? 'show-main' : ''}`}>
          {tab === 'chats' && (
            <>
              {/* Chat Sidebar */}
              <aside className="sidebar">
                <div className="side-head">
                  <div className="side-top">
                    <div className="side-title">
                      <h1>Messages</h1>
                    </div>
                    <span className="status-badge" title="Koneksi browser ke node lokal">
                      <span className={`status-dot ${localOnline ? 'online' : 'warn'}`} />
                      {localOnline ? 'Node Online' : 'Offline'}
                    </span>
                  </div>

                  {/* Self Node Identity Card */}
                  <div className="node-identity-card">
                    <div className="node-identity-row">
                      <strong>{node ? node.name : 'Memuat node...'}</strong>
                      <span className="node-addr">
                        {node ? (nodeLoopback ? `Lokal :${node.port}` : `${node.host}:${node.port}`) : '—'}
                      </span>
                    </div>
                    <span className="node-addr">
                      {node
                        ? nodeLoopback
                          ? 'Gunakan IPv4 Hamachi / NODE_ADDRESS untuk peer lain'
                          : `ID: ${node.id.slice(0, 8)}…`
                        : 'Menghubungkan ke node lokal...'}
                    </span>
                  </div>

                  {/* Search Peer */}
                  <label className="searchbox" aria-label="Cari peer">
                    <Search size={15} />
                    <input
                      type="text"
                      value={search}
                      onChange={e => setSearch(e.target.value)}
                      placeholder="Search peer atau IP..."
                    />
                  </label>
                </div>

                {/* Conversation List */}
                <div className="contact-list">
                  {filteredGroups.map(g => <button key={g.id} type="button" className={`contact ${selected === `group:${g.id}` ? 'active' : ''}`} onClick={() => setSelected(`group:${g.id}`)}><div className="avatar"><Users size={20} /></div><div className="person"><div className="person-top"><strong>{g.name}</strong></div><span className="person-preview">{g.left ? 'Anda sudah keluar · riwayat' : `${g.members.filter(m => !m.left).length} anggota`}{lastMessages[`group:${g.id}`] ? ` · ${previewText(lastMessages[`group:${g.id}`])}` : ''}</span></div></button>)}
                  {filteredPeers.length === 0 ? (
                    <div className="empty-hint">
                      {peers.length === 0
                        ? 'Belum ada peer. Klik Connect Peer untuk menambahkan laptop tujuan.'
                        : 'Peer tidak ditemukan.'}
                    </div>
                  ) : (
                    filteredPeers.map(peer => {
                      const online = localOnline && peer.status === 'Connected';
                      const lastMsg = lastMessages[peer.id];
                      const isChosen = selected === peer.id;
                      return (
                        <button
                          key={peer.id}
                          type="button"
                          className={`contact ${isChosen ? 'active' : ''}`}
                          onClick={() => setSelected(peer.id)}
                        >
                          <div className="avatar-wrap">
                            <div className="avatar">{getInitials(peer.name)}</div>
                            <span className={`avatar-status ${online ? 'online' : ''}`} />
                          </div>
                          <div className="person">
                            <div className="person-top">
                              <strong>{peer.name}</strong>
                              <span className="person-time">
                                {lastMsg
                                  ? formatTime(lastMsg.timestamp)
                                  : peer.checkedAt
                                  ? formatTime(peer.checkedAt)
                                  : ''}
                              </span>
                            </div>
                            <span className="person-preview">
                              {lastMsg
                                ? previewText(lastMsg)
                                : `${peer.host}:${peer.port} · ${online ? 'Connected' : 'Offline'}`}
                            </span>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>

                <div className="side-footer">
                  <motion.button type="button" className="glass-btn full" onClick={() => setGroupOpen(true)} whileTap={{ scale: .98 }} disabled={!localOnline}><Users size={16} />Create Group</motion.button>
                  <motion.button
                    type="button"
                    className="glass-btn full"
                    onClick={() => setConnectOpen(true)}
                    whileHover={{ scale: 1.01 }}
                    whileTap={{ scale: 0.98 }}
                    transition={{ duration: 0.15 }}
                  >
                    <Plus size={16} />
                    Connect Peer
                  </motion.button>
                </div>
              </aside>

              {/* Main Chat Panel */}
              <main className="main">
                {activeConversation ? (
                  <>
                    <header className={`chat-header${activeGroup ? ' group-chat-header' : ''}`}>
                      <button
                        type="button"
                        className="icon-btn mobile-back"
                        aria-label="Kembali ke daftar chat"
                        onClick={() => setSelected(null)}
                      >
                        <ArrowLeft size={18} />
                      </button>
                      <div className="avatar-wrap">
                        <div className="avatar sm">{activeGroup ? <Users size={18} /> : getInitials(activePeer.name)}</div>
                        <span
                          className={`avatar-status ${
                            localOnline && activePeer?.status === 'Connected' ? 'online' : ''
                          }`}
                        />
                      </div>
                      <div className="chat-heading">
                        <strong>{activeConversation.name}</strong>
                        {activeGroup ? <small>{activeGroup.members.filter(m => !m.left).length} anggota · {activeGroup.left ? 'Anda sudah keluar' : 'Grup P2P'}</small> : <small>
                          {typingPeers[activePeer.id] ? (
                            <span className="typing-pill">Sedang mengetik…</span>
                          ) : (
                            <>
                              <span>{activePeer.host}:{activePeer.port}</span>
                              <span>·</span>
                              <span
                                style={{
                                  color:
                                    localOnline && activePeer.status === 'Connected'
                                      ? 'var(--online)'
                                      : 'var(--text-muted)',
                                  fontWeight: 600
                                }}
                              >
                                {localOnline ? activePeer.status : 'Offline'}
                              </span>
                              {activePeer.checkedAt && (
                                <>
                                  <span>·</span>
                                  <span>Cek {formatTime(activePeer.checkedAt)}</span>
                                </>
                              )}
                            </>
                          )}
                        </small>}
                      </div>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="Cari pesan"
                        title="Cari pesan di percakapan ini"
                        onClick={() => {
                          setChatSearchOpen(v => !v);
                          if (chatSearchOpen) setChatSearch('');
                        }}
                      >
                        <Search size={17} />
                      </button>
                      {activeGroup && activeGroup.creator === node?.id && !activeGroup.left && (
                        <button
                          type="button"
                          className="glass-btn sm"
                          disabled={busy || !localOnline}
                          onClick={handleResendGroupMetadata}
                          title="Kirim ulang metadata /group/hello ke anggota aktif"
                        >
                          <RotateCcw size={13} />
                          Kirim Ulang Metadata
                        </button>
                      )}
                      {activeGroup && !activeGroup.left && <button type="button" className="icon-btn" aria-label="Start group video call" title="Mulai / gabung video call grup" disabled={!groupCalls.ready || callBusy} onClick={() => groupCalls.start(activeGroup.id)}><Video size={18} /></button>}
                      {activeGroup && !activeGroup.left && <button className="glass-btn sm" disabled={busy || !localOnline} onClick={handleLeaveGroup}>Leave Group</button>}
                      {activePeer && <button className="icon-btn" aria-label="Start voice call" title={calls.otherTabBusy ? 'Panggilan sedang aktif di tab lain' : 'Voice call'} disabled={!calls.ready || callBusy} onClick={() => calls.start(activePeer)}><Phone size={18} /></button>}
                      {activePeer && <button className="icon-btn" aria-label="Start video call" title={calls.otherTabBusy ? 'Panggilan sedang aktif di tab lain' : 'Video call'} disabled={!calls.ready || callBusy} onClick={() => calls.start(activePeer, 'video')}><Video size={18} /></button>}
                    </header>

                    {chatSearchOpen && (
                      <div className="chat-search-bar">
                        <Search size={14} className="muted" />
                        <input
                          type="text"
                          value={chatSearch}
                          onChange={e => setChatSearch(e.target.value)}
                          placeholder="Cari kata dalam percakapan ini..."
                          autoFocus
                        />
                        {chatSearch && (
                          <button type="button" className="msg-action-btn" aria-label="Bersihkan pencarian" onClick={() => setChatSearch('')}>
                            <X size={14} />
                          </button>
                        )}
                      </div>
                    )}

                    {activeGroup && <details className="group-members"><summary>Daftar anggota</summary>{activeGroup.members.map(m => <div key={m.id}>{m.name}{m.id === node?.id ? ' (Anda)' : ''} · {m.left ? 'Keluar' : 'Anggota'} <small className="muted">{m.id.slice(0, 8)}</small></div>)}</details>}

                    <div className="chat-messages">
                      <div className="p2p-banner">
                        <Lock size={12} />
                        HTTP P2P langsung antarnode · SQLite lokal · LAN / Hamachi
                      </div>

                      {messages
                        .filter(m => activeGroup ? m.groupId === activeGroup.id : !m.groupId && (m.from === activePeer.id || m.to === activePeer.id))
                        .filter(m => !chatSearch.trim() || `${m.content || ''} ${m.attachment?.caption || ''}`.toLowerCase().includes(chatSearch.trim().toLowerCase()))
                        .map(m => {
                        const isOwn = m.from === node?.id;
                        const isFailed = m.status === 'failed';
                        const isPending = m.status === 'pending';
                        return (
                          <motion.div
                            key={m.id}
                            className={`message-line ${isOwn ? 'own' : ''}`}
                            initial={{ opacity: 0, y: 6 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.18 }}
                          >
                            <div className={`bubble ${isOwn ? 'own' : ''} ${m.attachment ? 'has-media' : ''}`}>
                              {activeGroup && <strong className="group-sender">{activeGroup.members.find(member => member.id === m.from)?.name || m.from}</strong>}
                              {m.replyTo && (
                                <div className="reply-quote">
                                  <strong>{m.replyTo.senderName}</strong>
                                  <span>{m.replyTo.preview}</span>
                                </div>
                              )}
                              {m.deletedAt ? (
                                <div className="bubble-text message-deleted">Pesan dihapus</div>
                              ) : editing?.id === m.id ? (
                                <form className="message-edit" onSubmit={handleSaveEdit}>
                                  <textarea
                                    className="glass-input"
                                    aria-label="Edit pesan"
                                    rows={3}
                                    maxLength={4000}
                                    autoFocus
                                    value={editing.content}
                                    onChange={e => setEditing({ ...editing, content: e.target.value })}
                                    onKeyDown={e => {
                                      if (e.key === 'Escape') setEditing(null);
                                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) handleSaveEdit(e);
                                    }}
                                  />
                                  <div>
                                    <button type="button" className="glass-btn sm" onClick={() => setEditing(null)}>Batal</button>
                                    <button type="submit" className="glass-btn sm primary" disabled={busy || !localOnline || !editing.content.trim()}>Simpan</button>
                                  </div>
                                </form>
                              ) : <MediaBubble message={m} onPreviewImage={setImagePreview} />}
                              <div className={`msg-meta ${isFailed ? 'failed' : ''}`}>
                                {!activeGroup?.left && !m.deletedAt && (
                                  <button
                                    type="button"
                                    className="msg-action-btn"
                                    aria-label="Balas pesan"
                                    title="Balas"
                                    onClick={() => handleStartReply(m)}
                                  >
                                    <Reply size={12} />
                                  </button>
                                )}
                                {!m.attachment && !m.deletedAt && (
                                  <button
                                    type="button"
                                    className="msg-action-btn"
                                    aria-label="Salin pesan"
                                    title="Salin"
                                    onClick={() => handleCopyMessage(m)}
                                  >
                                    <Copy size={11} />
                                  </button>
                                )}
                                {isOwn && !m.attachment && !m.deletedAt && !activeGroup?.left && (
                                  <button
                                    type="button"
                                    className="msg-action-btn"
                                    aria-label="Ubah pesan"
                                    title="Edit"
                                    disabled={busy || !localOnline}
                                    onClick={() => setEditing({ id: m.id, content: m.content })}
                                  >
                                    <Pencil size={11} />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="msg-action-btn"
                                  aria-label="Hapus pesan"
                                  title="Hapus"
                                  disabled={busy || !localOnline}
                                  onClick={() => setMessageToDelete(m)}
                                >
                                  <Trash2 size={11} />
                                </button>
                                {m.editedAt && !m.deletedAt && <span>diedit</span>}
                                <span>{formatTime(m.timestamp)}</span>
                                {activeGroup && isOwn && !m.deletedAt && <span>{m.status === 'pending' ? 'Mengirim ke peer langsung' : `${m.deliveries.filter(d => d.ok).length}/${m.deliveries.length} ACK peer langsung`}</span>}
                                {isOwn && !m.deletedAt && (
                                  <>
                                    {isPending && <Clock size={12} title="Mengirim" />}
                                    {m.status === 'delivered' && (
                                      <CheckCheck size={13} title="Delivered (ACK diterima)" />
                                    )}
                                    {isFailed && <span>Belum terkonfirmasi</span>}
                                  </>
                                )}
                                {!isOwn && <Check size={12} title="Diterima" />}
                                {!activeGroup && isOwn && !m.deletedAt && (isFailed || isPending) && (
                                  <button
                                    type="button"
                                    className="retry-btn"
                                    disabled={busy || !localOnline}
                                    onClick={() => handleSend(null, m)}
                                  >
                                    <RotateCcw size={11} />
                                    Coba lagi
                                  </button>
                                )}
                              </div>
                            </div>
                          </motion.div>
                        );
                      })}
                      <div ref={bottomRef} />
                    </div>

                    <div className="composer-wrap">
                      {replyingTo && (
                        <div className="reply-preview-bar">
                          <div>
                            <strong>Membalas {replyingTo.senderName}</strong>
                            <span>{replyingTo.preview}</span>
                          </div>
                          <button type="button" className="msg-action-btn" aria-label="Batal balas" onClick={() => setReplyingTo(null)}>
                            <X size={15} />
                          </button>
                        </div>
                      )}
                      <MediaComposer key={selected} draft={draft} onDraft={handleDraftChange} onText={() => handleSend()} onMedia={handleMedia} busy={busy} disabled={!localOnline || Boolean(activeGroup?.left)} recordingBlocked={callBusy} />
                      <div className="composer-note">
                        {activeGroup ? (activeGroup.left ? 'Anda sudah keluar. Riwayat lokal tetap tersedia.' : 'ACK hanya dari peer langsung, bukan seluruh anggota. Forwarding memakai UUID sama dan TTL.') : 'Delivered berarti ACK diterima dari node tujuan; bukan tanda pesan dibaca.'}
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="welcome">
                    <div className="welcome-mark">
                      <MessageCircle size={36} />
                    </div>
                    <h2>NEXA Manual P2P</h2>
                    <p>
                      Komunikasi peer-to-peer langsung antar laptop tanpa server relay pusat. Tambahkan IP:port tujuan atau pilih peer di sebelah kiri.
                    </p>
                    <motion.button
                      type="button"
                      className="glass-btn primary"
                      onClick={() => setConnectOpen(true)}
                      whileHover={{ scale: 1.02 }}
                      whileTap={{ scale: 0.97 }}
                    >
                      <Plus size={16} />
                      Connect Peer
                    </motion.button>
                  </div>
                )}
              </main>
            </>
          )}

          {tab === 'peers' && (
            <motion.section
              className="panel"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.2 }}
            >
              <div className="panel-head">
                <div>
                  <h2>Daftar Peer</h2>
                  <p>Peer yang tersimpan di database SQLite lokal node ini.</p>
                </div>
                <motion.button
                  type="button"
                  className="glass-btn primary"
                  onClick={() => setConnectOpen(true)}
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.97 }}
                >
                  <Plus size={16} />
                  Connect Peer
                </motion.button>
              </div>

              {peers.length === 0 ? (
                <div className="glass-card empty-hint">
                  Belum ada peer terhubung. Gunakan tombol <strong>Connect Peer</strong> untuk melakukan handshake manual ke IP:port tujuan.
                </div>
              ) : (
                <div className="peer-grid">
                  {peers.map(peer => {
                    const online = localOnline && peer.status === 'Connected';
                    return (
                      <div key={peer.id} className="glass-card peer-tile">
                        <div className="peer-tile-head">
                          <div className="avatar-wrap">
                            <div className="avatar">{getInitials(peer.name)}</div>
                            <span className={`avatar-status ${online ? 'online' : ''}`} />
                          </div>
                          <div className="peer-tile-info">
                            <strong>{peer.name}</strong>
                            <small>{peer.host}:{peer.port}</small>
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <span className={`pill ${online ? 'online' : 'offline'}`}>
                            {online ? 'Connected' : 'Offline'}
                          </span>
                          <small className="muted" style={{ fontSize: 11 }}>
                            {peer.checkedAt ? formatTime(peer.checkedAt) : '—'}
                          </small>
                        </div>
                        <div className="peer-actions">
                          <button
                            type="button"
                            className="glass-btn sm"
                            style={{ flex: 1 }}
                            onClick={() => {
                              setSelected(peer.id);
                              setTab('chats');
                            }}
                          >
                            Buka Chat
                          </button>
                          <button
                            type="button"
                            className="glass-btn sm"
                            disabled={!localOnline}
                            onClick={() => handleReconnectPeer(peer)}
                            title="Reconnect handshake /hello"
                          >
                            <RotateCcw size={13} />
                          </button>
                          <button
                            type="button"
                            className="glass-btn sm danger"
                            disabled={!localOnline}
                            onClick={() => setPeerToRemove(peer)}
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
            </motion.section>
          )}

          {tab === 'calls' && (
            <CallLog
              history={callHistory}
              peers={peers}
              groups={groups}
              canCall={calls.ready && !callBusy}
              canGroupCall={groupCalls.ready && !callBusy}
              onCall={calls.start}
              onGroupCall={groupCalls.start}
              onOpenChat={id => {
                setSelected(id);
                setTab('chats');
              }}
            />
          )}

          {tab === 'monitor' && (
            <NetworkMonitor
              node={node}
              peers={peers}
              localOnline={localOnline}
              messageCounts={messageCounts}
              groupStats={groupStats && { ...groupStats, groups: groups.filter(g => !g.left).length }}
              call={calls.call}
              onOpenConnect={() => setConnectOpen(true)}
              onSelectPeer={id => {
                setSelected(id);
                setTab('chats');
              }}
              onReconnectPeer={handleReconnectPeer}
              onRemovePeer={setPeerToRemove}
              onRefresh={refreshState}
            />
          )}

          {tab === 'settings' && (
            <motion.section
              className="panel"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.2 }}
            >
              <div className="panel-head">
                <div>
                  <h2>Settings & Informasi Node</h2>
                  <p>Pengaturan tampilan Liquid Glass dan detail node lokal.</p>
                </div>
              </div>

              <div className="glass-card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
                <div>
                  <strong style={{ display: 'block', marginBottom: 4 }}>Tema Tampilan</strong>
                  <span className="muted" style={{ fontSize: 13 }}>
                    Saat ini menggunakan {dark ? 'Dark Mode (Smoky Graphite Glass)' : 'Light Mode (Warm Silver Liquid Glass)'}.
                  </span>
                </div>
                <motion.button
                  type="button"
                  className="glass-btn"
                  onClick={toggleTheme}
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.97 }}
                >
                  {dark ? <Sun size={16} /> : <Moon size={16} />}
                  {dark ? 'Ganti ke Light Mode' : 'Ganti ke Dark Mode'}
                </motion.button>
              </div>

              <div className="glass-card">
                <strong style={{ display: 'block', marginBottom: 10 }}>Edit Profil Node</strong>
                <form className="profile-form" onSubmit={handleSaveProfile}>
                  <input
                    className="glass-input"
                    type="text"
                    maxLength={80}
                    value={profileName}
                    onChange={e => setProfileName(e.target.value)}
                    placeholder="Nama node (misal: Laptop-A)"
                    aria-label="Nama node"
                    required
                  />
                  <button type="submit" className="glass-btn primary" disabled={profileBusy || !localOnline || !profileName.trim()}>
                    {profileBusy ? 'Menyimpan...' : 'Simpan Nama'}
                  </button>
                </form>
                <small className="muted" style={{ display: 'block', marginTop: 8 }}>
                  Mengubah nama mempertahankan UUID node yang sudah ada dan memperbarui peer yang terhubung melalui handshake.
                </small>
              </div>

              <div className="glass-card">
                <strong style={{ display: 'block', marginBottom: 12 }}>Identitas Node Lokal</strong>
                <div className="info-grid">
                  <div className="kv-item">
                    <span>Node Name</span>
                    <strong>{node?.name || '—'}</strong>
                  </div>
                  <div className="kv-item">
                    <span>Node ID</span>
                    <strong style={{ fontSize: 12.5 }}>{node?.id || '—'}</strong>
                  </div>
                  <div className="kv-item">
                    <span>Alamat Aktif</span>
                    <strong>{node ? `${node.host}:${node.port}` : '—'}</strong>
                  </div>
                </div>
              </div>

              <div className="glass-card">
                <strong style={{ display: 'block', marginBottom: 6 }}>Cakupan Mode Manual P2P</strong>
                <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.6 }}>
                  Teks, file/gambar (maksimum 10 MiB), dan voice note (maksimum 2 menit) tersedia untuk private chat dan grup. Voice/video call pribadi memakai WebRTC dengan signaling HTTP antarnode, tanpa TURN default. Mikrofon/kamera memerlukan localhost atau HTTPS. Video call grup memakai koneksi mesh (setiap peserta harus saling Connect Peer); kualitas turun otomatis saat peserta bertambah. Riwayat panggilan tersedia di menu Call Log; rekaman panggilan tidak tersedia.
                </p>
              </div>
            </motion.section>
          )}
        </div>

        <AnimatePresence>
          {calls.call && <CallPanel controller={calls} />}
          {groupCalls.call && <GroupCallPanel controller={groupCalls} groupName={groups.find(g => g.id === groupCalls.call.groupId)?.name || 'Grup'} />}
          {groupOpen && <CreateGroupModal peers={peers} localOnline={localOnline} onClose={() => setGroupOpen(false)} onCreate={handleCreateGroup} />}
          {connectOpen && (
            <ConnectPeerModal
              node={node}
              localOnline={localOnline}
              onClose={() => setConnectOpen(false)}
              onConnect={handleConnectPeer}
            />
          )}
          {messageToDelete && (
            <motion.div
              className="modal-back"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={e => { if (e.target === e.currentTarget && !busy) setMessageToDelete(null); }}
            >
              <motion.div
                className="modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="delete-message-title"
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96 }}
                transition={{ duration: 0.18 }}
              >
                <div className="modal-header">
                  <h2 id="delete-message-title">Hapus Pesan?</h2>
                  <button type="button" className="icon-btn" aria-label="Tutup" onClick={() => setMessageToDelete(null)} disabled={busy}>
                    <X size={18} />
                  </button>
                </div>
                <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.6 }}>Pesan yang dihapus tidak dapat dikembalikan.</p>
                <div style={{ display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 10, marginTop: 6 }}>
                  <button type="button" className="glass-btn" onClick={() => setMessageToDelete(null)} disabled={busy}>Batal</button>
                  <button type="button" className="glass-btn danger" onClick={() => handleDeleteMessage('me')} disabled={busy}>Hapus untuk saya</button>
                  {messageToDelete.from === node?.id && !messageToDelete.deletedAt && !activeGroup?.left && (
                    <button type="button" className="glass-btn danger" onClick={() => handleDeleteMessage('all')} disabled={busy}>Hapus untuk semua</button>
                  )}
                </div>
              </motion.div>
            </motion.div>
          )}
          {peerToRemove && (
            <motion.div
              className="modal-back"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={e => { if (e.target === e.currentTarget && !busy) setPeerToRemove(null); }}
            >
              <motion.div
                className="modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="remove-peer-title"
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96 }}
                transition={{ duration: 0.18 }}
              >
                <div className="modal-header">
                  <h2 id="remove-peer-title">Hapus Peer?</h2>
                  <button type="button" className="icon-btn" aria-label="Tutup" onClick={() => setPeerToRemove(null)} disabled={busy}>
                    <X size={18} />
                  </button>
                </div>
                <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.6 }}>
                  Koneksi, heartbeat, dan forwarding langsung ke <strong>{peerToRemove.name}</strong> ({peerToRemove.host}:{peerToRemove.port}) akan dihentikan.
                </p>
                <p className="muted" style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5 }}>
                  Riwayat percakapan dan file media di SQLite lokal tidak akan dihapus.
                </p>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
                  <button type="button" className="glass-btn" onClick={() => setPeerToRemove(null)} disabled={busy}>
                    Batal
                  </button>
                  <button type="button" className="glass-btn danger" onClick={handleConfirmRemovePeer} disabled={busy}>
                    {busy ? 'Menghapus...' : 'Hapus Peer'}
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
          {imagePreview && (
            <motion.div
              className="modal-back"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={e => { if (e.target === e.currentTarget) setImagePreview(null); }}
            >
              <motion.div
                className="modal lightbox-modal"
                role="dialog"
                aria-modal="true"
                aria-label={`Preview ${imagePreview.name}`}
                initial={{ opacity: 0, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96 }}
                transition={{ duration: 0.18 }}
              >
                <div className="modal-header">
                  <div style={{ minWidth: 0 }}>
                    <strong style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {imagePreview.name}
                    </strong>
                    {imagePreview.caption && <small className="muted">{imagePreview.caption}</small>}
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <a className="glass-btn sm" href={imagePreview.downloadUrl} download={imagePreview.name}>
                      Unduh
                    </a>
                    <button type="button" className="icon-btn" aria-label="Tutup preview" onClick={() => setImagePreview(null)}>
                      <X size={18} />
                    </button>
                  </div>
                </div>
                <img className="lightbox-img" src={imagePreview.url} alt={imagePreview.name} />
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
