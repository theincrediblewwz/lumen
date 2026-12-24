import { useState } from 'react';
import { Palette, Cloud, HardDrive, PenLine, X } from 'lucide-react';
import { useModalFocus } from './useModalFocus';
import { createPortal } from 'react-dom';
import type { Settings, ThemeName, GlassMode, FolderFavoriteEffect } from '../settings';
import { SyncSettings } from './SyncSettings';
import { BoardWriteSettings } from './BoardWriteSettings';

const THEMES: { id: ThemeName; label: string }[] = [
  { id: 'light', label: '浅色' },
  { id: 'paper', label: '纸感' },
  { id: 'dark', label: '深色' },
];

const GLASS_MODES: { id: GlassMode; label: string }[] = [
  { id: 'native', label: '原生' },
  { id: 'css', label: '网页' },
  { id: 'off', label: '关闭' },
];

const FOLDER_FAVORITE_EFFECTS: { id: FolderFavoriteEffect; label: string }[] = [
  { id: 'glow', label: '荧光' },
  { id: 'aurora', label: '流光' },
  { id: 'waves', label: '海浪' },
];

const PAGES = [
  ['外观', Palette], ['编辑与 AI', PenLine], ['本地存储', HardDrive], ['跨设备同步', Cloud],
] as const;

export function SettingsPanel({
  settings,
  platform,
  storageRoot,
  storageBusy,
  onChooseStorage,
  onChange,
  onClose,
}: {
  settings: Settings;
  platform: string;
  storageRoot: string | null;
  storageBusy: boolean;
  onChooseStorage: () => void;
  onChange: (patch: Partial<Settings>) => void;
  onClose: () => void;
}) {
  const isMac = platform === 'macos';
  const effectiveGlassMode = !settings.glass || (settings.glassMode === 'native' && !isMac) ? 'off' : settings.glassMode;
  const [section, show] = useState(0);
  const card = useModalFocus(onClose);

  return createPortal(
    <div className="settings-overlay" onMouseDown={onClose}>
      <div
        ref={card}
        className="settings-card settings-preferences glass-surface"
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="settings-rail">
          <h2>设置</h2>
          <nav aria-label="设置分类">
            {PAGES.map(([name, Icon], i) =>
              <button key={name} type="button" onClick={() => show(i)} aria-current={section === i ? 'page' : undefined}>
                <Icon size={16} aria-hidden="true"/>{name}
              </button>)}
          </nav>
        </div>
        <div className="settings-page">
          <div className="settings-head">
            <h2>{PAGES[section][0]}</h2>
            <button type="button" className="settings-close" title="关闭 (Esc)" aria-label="关闭设置" onClick={onClose}><X size={17}/></button>
          </div>
          <div className="settings-body" hidden={section !== 0}>
        <section className="settings-section">
          <h3 className="settings-label">主题</h3>
          <div className="seg theme-choices" role="group" aria-label="主题">
            {THEMES.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={settings.theme === t.id}
                className={`seg-btn${settings.theme === t.id ? ' is-active' : ''}`}
                onClick={() => onChange({ theme: t.id })}
              >
                <i data-paper={t.id} aria-hidden="true"/>{t.label}
              </button>
            ))}
          </div>
        </section>

        <section className="settings-section">
          <h3 className="settings-label">文件夹收藏特效</h3>
          <div className="seg" role="group" aria-label="文件夹收藏特效">
            {FOLDER_FAVORITE_EFFECTS.map(({ id, label }) => (
              <button key={id} type="button" aria-pressed={settings.folderFavoriteEffect === id}
                className={`seg-btn${settings.folderFavoriteEffect === id ? ' is-active' : ''}`}
                onClick={() => onChange({ folderFavoriteEffect: id })}>
                <i data-favorite={id} aria-hidden="true"/>{label}
              </button>
            ))}
          </div>
          <p className="settings-hint">{settings.folderFavoriteEffect === 'waves' ? '海浪水位反映收藏比例，全部收藏时水位为 80%。' : '文件夹内有收藏时显示。'}</p>
        </section>

        <details className="settings-section settings-disclosure">
          <summary><span>窗口材质</span><span className="settings-summary-value">{GLASS_MODES.find(mode => mode.id === effectiveGlassMode)?.label}</span></summary>
          <div className="seg" role="group" aria-label="窗口材质">
            {GLASS_MODES.filter(mode => mode.id !== 'native' || isMac).map((m) => {
              return (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={effectiveGlassMode === m.id}
                  className={`seg-btn${effectiveGlassMode === m.id ? ' is-active' : ''}`}
                  onClick={() =>
                    m.id === 'off'
                      ? onChange({ glass: false })
                      : onChange({ glass: true, glassMode: m.id })
                  }
                >
                  {m.label}
                </button>
              );
            })}
          </div>
          <p className="settings-hint">调整浮层的透明感，不影响正文阅读。</p>

          <div className={`settings-sliders${effectiveGlassMode === 'off' ? ' is-disabled' : ''}`}>
            <div className="slider-row">
              <span className="slider-name">通透度</span>
              <input
                type="range"
                aria-label="通透度"
                min={0}
                max={100}
                value={settings.glassClarity}
                disabled={effectiveGlassMode === 'off'}
                onChange={(e) => onChange({ glassClarity: Number(e.target.value) })}
              />
              <span className="slider-val">{settings.glassClarity}</span>
            </div>
            <div className="slider-row">
              <span className="slider-name">模糊</span>
              <input
                type="range"
                aria-label="模糊"
                min={0}
                max={100}
                value={settings.glassBlur}
                disabled={effectiveGlassMode === 'off'}
                onChange={(e) => onChange({ glassBlur: Number(e.target.value) })}
              />
              <span className="slider-val">{settings.glassBlur}</span>
            </div>
          </div>
        </details>

        <section className="settings-section">
          <div className="settings-row">
            <span className="settings-label">动画</span>
            <button
              type="button"
              className={`switch${settings.motion ? ' is-on' : ''}`}
              role="switch"
              aria-label="动画"
              aria-checked={settings.motion}
              onClick={() => onChange({ motion: !settings.motion })}
            >
              <span className="switch-knob" />
            </button>
          </div>
        </section>
          </div>
          <div className="settings-body" hidden={section !== 1}>
        <section className="settings-section">
          <div className="settings-row">
            <span className="settings-label">自动识别公式</span>
            <button
              type="button"
              className={`switch${settings.guessMath ? ' is-on' : ''}`}
              role="switch"
              aria-label="自动识别公式"
              aria-checked={settings.guessMath}
              onClick={() => onChange({ guessMath: !settings.guessMath })}
            >
              <span className="switch-knob" />
            </button>
          </div>
          <p className="settings-hint">
            识别正文中没有标记的数学公式。
          </p>
        </section>

            <BoardWriteSettings/>
          </div>
          <div className="settings-body" hidden={section !== 2}>
        <section className="settings-section settings-storage">
          <div className="settings-row"><h3 className="settings-label">保存位置</h3><button type="button" className="btn" disabled={storageBusy} onClick={onChooseStorage}>更改目录</button></div>
          <p className="settings-storage-path" title={storageRoot ?? undefined}>{storageRoot ?? '尚未选择保存目录'}</p>
          <p className="settings-hint">白板、文档和知识库共用这个目录。切换后，原资料仍保留在原处。</p>
        </section>
          </div>
          <div className="settings-body" hidden={section !== 3}>
            <SyncSettings key={storageRoot ?? ''} />
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
