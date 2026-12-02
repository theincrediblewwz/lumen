/**
 * 应用设置：主题 + 液态玻璃（毛玻璃）外观，持久化到 localStorage。
 *
 * 关于玻璃方案：主目标 macOS 用 WKWebView(Safari 引擎)，SVG 位移折射滤镜在其
 * backdrop-filter 内不生效，业界"真折射"库在 Safari 上都会退化为普通毛玻璃。
 * 因此这里抽取各库共有、跨引擎一致的玻璃核心：分层 backdrop-filter(模糊+提饱和)
 * + 半透明染色 + 亮边高光 + 细噪点。透明度/模糊在设置里可调。
 */

export type ThemeName = 'light' | 'paper' | 'dark';

export type GlassMode = 'native' | 'css' | 'off';
export type FolderFavoriteEffect = 'glow' | 'aurora' | 'waves';

export interface Settings {
  theme: ThemeName;
  glass: boolean;
  /** 玻璃实现方式：native=原生 OS 材质(Mac 液态玻璃/Win Mica)，css=网页毛玻璃，off=关闭 */
  glassMode: GlassMode;
  /** 玻璃"通透度" 0–100：越大越透明（染色越淡、看穿越多） */
  glassClarity: number;
  /** 玻璃模糊强度 0–100 */
  glassBlur: number;
  /** 动画特效开关 */
  motion: boolean;
  folderFavoriteEffect: FolderFavoriteEffect;
  /** 阅读器：对无分界符但明显是数学的内容进行猜测渲染（M4） */
  guessMath: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'light',
  glass: true,
  glassMode: 'native',
  glassClarity: 55,
  glassBlur: 60,
  motion: true,
  folderFavoriteEffect: 'glow',
  guessMath: true,
};

const KEY = 'lumen.settings.v2';

export function cleanSettings(value: Partial<Settings>): Settings {
  return {
    theme: ['light', 'paper', 'dark'].includes(value.theme ?? '') ? value.theme! : DEFAULT_SETTINGS.theme,
    glass: typeof value.glass === 'boolean' ? value.glass : DEFAULT_SETTINGS.glass,
    glassMode: ['native', 'css', 'off'].includes(value.glassMode ?? '') ? value.glassMode! : DEFAULT_SETTINGS.glassMode,
    glassClarity: Number.isFinite(value.glassClarity) ? Math.max(0, Math.min(100, value.glassClarity!)) : DEFAULT_SETTINGS.glassClarity,
    glassBlur: Number.isFinite(value.glassBlur) ? Math.max(0, Math.min(100, value.glassBlur!)) : DEFAULT_SETTINGS.glassBlur,
    motion: typeof value.motion === 'boolean' ? value.motion : DEFAULT_SETTINGS.motion,
    folderFavoriteEffect: value.folderFavoriteEffect === 'aurora' || value.folderFavoriteEffect === 'waves'
      ? value.folderFavoriteEffect : DEFAULT_SETTINGS.folderFavoriteEffect,
    guessMath: typeof value.guessMath === 'boolean' ? value.guessMath : DEFAULT_SETTINGS.guessMath,
  };
}

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return cleanSettings(parsed);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* 忽略隐私模式等写入失败 */
  }
}

/**
 * 订阅设置的跨窗口变更（M6-1）：主窗口改主题/玻璃/动效后，其它已打开的独立窗口
 * （AI 窗、阅读窗）通过浏览器 `storage` 事件收到通知并实时套用，无需重开。
 * 返回取消订阅函数。
 */
export function subscribeSettings(cb: (s: Settings) => void): () => void {
  const handler = (e: StorageEvent) => {
    if (e.key !== KEY) return;
    cb(loadSettings());
  };
  window.addEventListener('storage', handler);
  return () => window.removeEventListener('storage', handler);
}

/** 把设置映射到 <html> 上的 data-theme / class / CSS 变量。 */
export function applySettings(s: Settings, platform = ''): void {
  const root = document.documentElement;
  root.dataset.theme = s.theme;
  root.dataset.folderFavoriteEffect = s.folderFavoriteEffect;
  const isMac = platform === 'macos';
  // 平台类：供 CSS 做平台特定外观（如 macOS 无边框窗口需前端自绘圆角，
  // Windows 11 系统会自动给无边框窗口加圆角，见 styles.css）。
  root.classList.toggle('platform-macos', isMac);
  let mode: GlassMode = s.glass ? s.glassMode : 'off';
  // 原生材质仅 macOS 支持；其它平台上"原生"退化为纯实色主题（Win11 Mica 会
  // 取壁纸色且焦点变色，观感不佳，故不在 Windows/Linux 启用，见 ADR-019）。
  if (mode === 'native' && !isMac) mode = 'off';
  // native：窗口透明 + OS 合成材质（body 透明让材质透上来）
  root.classList.toggle('native-glass', mode === 'native');
  // css：网页 backdrop-filter 毛玻璃
  root.classList.toggle('glass-on', mode === 'css');
  root.classList.toggle('motion-off', !s.motion);

  // clarity 0..100 → 表面染色 alpha 0.9(不透明)..0.30(很通透)
  const alpha = 0.9 - (s.glassClarity / 100) * 0.6;
  // blur 0..100 → 6px..34px
  const blur = 6 + (s.glassBlur / 100) * 28;
  root.style.setProperty('--glass-alpha', alpha.toFixed(3));
  root.style.setProperty('--glass-blur', `${blur.toFixed(1)}px`);
}
