import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import QRCode from 'qrcode';
type Ticket = { id: string; qr: { host: string; port: number; images?: number } };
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
    void invoke<Ticket>('pocket_start', { scope, address: address.trim() || null })
      .then(async (t) => {
        id = t.id;
        if (disposed) {
          stop();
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
        <p>手机和电脑连接同一局域网，在随手记首页点「扫码同步」，核对地址后确认发送。</p>
        {image && (
          <img
            style={{ alignSelf: 'center', flex: 'none', borderRadius: 12 }}
            src={image}
            width="264"
            height="264"
            alt="一次性配对码"
          />
        )}
        <p role="status">{message}</p>
        <p>
          文字、待办和图片会存到「项目首页 ›
          临时白板」。两边都改过的内容会分别保留。若手机还有下一批，请刷新二维码。
        </p>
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
