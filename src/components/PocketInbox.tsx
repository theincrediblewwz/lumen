import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import QRCode from 'qrcode';
type Ticket = { id: string; qr: { host: string; port: number } };
export function PocketInbox({
  scope,
  close,
  refresh,
}: {
  scope: string;
  close: () => void;
  refresh: () => Promise<void>;
}) {
  const [address, setAddress] = useState(''),
    [attempt, retry] = useState(0);
  const [image, setImage] = useState(''),
    [message, setMessage] = useState('准备接收…');
  const done = useRef(refresh);
  done.current = refresh;
  useEffect(() => {
    let id = '',
      disposed = false,
      timer = 0;
    const stop = () => {
      clearInterval(timer);
      if (id) void invoke('pocket_stop', { id });
    };
    const fail = (e: unknown) => {
      stop();
      if (!disposed) {
        setImage('');
        setMessage(String(e));
      }
    };
    setImage('');
    void invoke<Ticket>('pocket_start', { scope, address: address.trim() || null })
      .then(async (t) => {
        id = t.id;
        if (disposed) {
          stop();
          return;
        }
        const url = await QRCode.toDataURL(JSON.stringify(t.qr), { width: 252, margin: 3 });
        if (disposed) return;
        setImage(url);
        setMessage(t.qr.host + ' · 两分钟内有效，仅接收一次');
        timer = window.setInterval(async () => {
          try {
            const text = await invoke<string>('pocket_status', { id });
            if (!text || disposed) return;
            stop();
            setImage('');
            setMessage(text);
            if (text.startsWith('已接收')) await done.current();
          } catch (e) {
            fail(e);
          }
        }, 600);
      })
      .catch(fail);
    return () => {
      disposed = true;
      stop();
    };
  }, [scope, attempt]);
  return (
    <div className="gs-overlay">
      <div
        className="gs-panel glass-surface"
        role="dialog"
        aria-label="随手记收件箱"
        style={{ padding: 22, textAlign: 'center', width: 400, overflow: 'auto' }}
      >
        <h2>随手记收件箱</h2>
        <p>手机与电脑连接同一局域网，在随手记首页点「扫码同步」。支持文字、待办和配图。</p>
        {image && <img style={{ alignSelf: 'center' }} src={image} width="252" alt="一次性配对码" />}
        <p role="status">{message}</p>
        <p>同步至项目首页 › 临时白板。两边都改过的内容会分别保留。</p>
        <details>
          <summary>切换网络地址</summary>
          <input
            className="input"
            placeholder="本机局域网 IPv4 地址"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
        </details>
        <div style={{ marginTop: 14 }}>
          <button className="btn" onClick={() => retry((x) => x + 1)}>
            刷新二维码
          </button>{' '}
          <button className="btn" onClick={close}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
