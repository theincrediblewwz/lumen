import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import QRCode from 'qrcode';
import { createPortal } from 'react-dom';
import { Inbox, RefreshCw, X, Network, Wifi } from 'lucide-react';
import { useModalFocus } from './useModalFocus';


type Transport = 'tailscale' | 'lan';
type Ticket = { id: string; qr: { host: string; port: number; images?: number; lists?: number; transport?: Transport } };
export function PocketInbox({
  scope,
  close,
  refresh,
}: {
  scope: string;
  close: () => void;
  refresh: () => Promise<void>;
}) {
  const [transport, setTransport] = useState<Transport>('tailscale');
  const [address, setAddress] = useState(''),
    [attempt, retry] = useState(0);
  const [image, setImage] = useState(''),
    [message, setMessage] = useState('准备接收…');
  const card = useModalFocus(close);
  const done = useRef(refresh);
  done.current = refresh;
  useEffect(() => {
    let id = '',
      disposed = false,
      timer = 0;
    const stop = () => {
      clearTimeout(timer);
      if (id) void invoke('pocket_stop', { id }).catch(() => {});
      id = '';
    };
    const fail = (e: unknown) => {
      stop();
      if (!disposed) {
        setImage('');
        setMessage(String(e));
      }
    };
    setImage('');
    setMessage('准备接收…');
    void invoke<Ticket>('pocket_start', { scope, transport, address: address.trim() || null })
      .then(async (t) => {
        id = t.id;
        if (disposed) {
          stop();
          return;
        }
        if (t.qr.transport && t.qr.transport !== transport) {
          fail('接收网络已变更，请刷新二维码。');
          return;
        }
        const deadline = performance.now() + 120000;
        const url = await QRCode.toDataURL(JSON.stringify(t.qr), { scale: 10, margin: 4 });
        if (disposed) return;
        setImage(url);
        const poll = async () => {
          try {
            const text = await invoke<string>('pocket_status', { id });
            if (disposed) return;
            if (!text) {
              const seconds = Math.ceil((deadline - performance.now()) / 1000);
              if (seconds <= 0) setImage('');
              setMessage(
                seconds > 0
                  ? `${t.qr.host}:${t.qr.port} · ${seconds} 秒内有效，仅限一次`
                  : '正在确认接收结果…',
              );
              timer = window.setTimeout(poll, 500);
              return;
            }
            stop();
            setImage('');
            setMessage(text);
            if (text.startsWith('已接收')) {
              try {
                await done.current();
              } catch {
                if (!disposed) setMessage(text + '。列表刷新失败，请重新打开临时白板。');
              }
            }
          } catch (e) {
            fail(e);
          }
        };
        void poll();
      })
      .catch(fail);
    return () => {
      disposed = true;
      stop();
    };
  }, [scope, attempt, transport]);
  return createPortal(
    <div className="settings-overlay pocket-overlay" onClick={event => {
      if (event.target === event.currentTarget) close();
    }}>
      <div
        ref={card}
        className="settings-card glass-surface pocket-inbox"
        role="dialog"
        aria-modal="true"
        aria-label="随手记收件箱"
        onKeyDown={event => event.stopPropagation()}
      >
        <div className="settings-head">
          <h2><Inbox size={19} aria-hidden="true" />随手记收件箱</h2>
          <button type="button" className="settings-close" onClick={close} aria-label="关闭随手记收件箱" title="关闭 (Esc)">
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="settings-body pocket-body">
          <div className="pocket-transport" role="group" aria-label="接收网络">
            {(['tailscale','lan'] as const).map(mode =>
              <button type="button" key={mode} aria-pressed={transport===mode} onClick={()=>{
                if (transport===mode) return;
                setImage(''); setMessage('准备接收…'); setAddress(''); setTransport(mode);
              }}>{mode==='tailscale' ? <><Network size={15}/>Tailscale</> : <><Wifi size={15}/>局域网</>}</button>
            )}
          </div>
          <p>{transport==='tailscale' ? '两台设备需接入同一 Tailscale 网络。' : '请让手机和电脑连接同一局域网。'}<br />手机点「扫码同步」，选择相同网络后扫码。</p>
          {image && <img src={image} width="264" height="264" alt="一次性配对码" />}
          <p className="pocket-status" role="status" aria-live={image ? 'off' : 'polite'}>{message}</p>
          <p className="pocket-note">
            文字、待办、清单和图片会存到「项目首页 › 临时白板」。两边都改过的内容会分别保留。发送下一批时请刷新二维码。
          </p>
          <details key={transport}>
            <summary>切换网络地址</summary>
            <input
              className="input"
              aria-label="本机 IPv4 地址"
              placeholder={transport==='tailscale' ? '本机 Tailscale IPv4 地址' : '本机局域网 IPv4 地址'}
              value={address}
              onChange={event => setAddress(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) retry(x => x + 1);
              }}
            />
          </details>
        </div>
        <div className="pocket-actions">
          <button type="button" className="btn" onClick={() => retry(x => x + 1)}>
            <RefreshCw size={14} aria-hidden="true" />刷新二维码
          </button>
          <button type="button" className="btn btn-primary" onClick={close}>关闭</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
