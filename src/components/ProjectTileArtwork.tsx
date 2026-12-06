import { Archive, BookOpen, Bookmark, FileText, Folder, FolderClosed, FolderOpen, GitFork, Grid2X2, Network, Orbit, Spline, Workflow, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, type CSSProperties } from 'react';
import type { CoverTarget } from '../projectCanvas/covers';
import type { CoverPreset } from '../projectCanvas/coverPresets';
import { AURORA_HEIGHT, AURORA_MARGIN, AURORA_ROOT_DEPTH, AURORA_SCALE, AURORA_WIDTH, showFolderAurora } from '../projectCanvas/folderAurora';
import { FOLDER_FRONT } from '../projectCanvas/folderShape';
import { FOLDER_WAVE_SCALE, showFolderWaves } from '../projectCanvas/folderWaves';
import '../projectCanvas/coverArtwork.css';

const skinMarks: Record<string, [LucideIcon, LucideIcon]> = {
  'celadon-line': [Folder, GitFork],
  'ivory-grid': [Grid2X2, Network],
  'saddle-leather': [FolderOpen, Bookmark],
  'graphite-leather': [Archive, Workflow],
  'sand-linen': [BookOpen, Spline],
  'indigo-gilt': [FolderClosed, Orbit],
};

const { x: frontLeft, y: frontTop, radius } = FOLDER_FRONT;
const frontRight = frontLeft + FOLDER_FRONT.width;
const frontBottom = frontTop + FOLDER_FRONT.height;
const FOLDER_OUTLINE = `M ${frontLeft} 13.5 A 10 10 0 0 1 10.5 3.5 H 39 C 46 3.5 50.7 8 52 14 Q 52.3 ${frontTop} 54 ${frontTop} H ${frontRight - radius} A ${radius} ${radius} 0 0 1 ${frontRight} ${frontTop + radius} V ${frontBottom - radius} A ${radius} ${radius} 0 0 1 ${frontRight - radius} ${frontBottom} H ${frontLeft + radius} A ${radius} ${radius} 0 0 1 ${frontLeft} ${frontBottom - radius} Z`;
const FOLDER_SEAM = `M ${frontLeft} ${frontTop + radius} A ${radius} ${radius} 0 0 1 ${frontLeft + radius} ${frontTop} H 54`;
const FOLDER_FRAME = `${FOLDER_OUTLINE} ${FOLDER_SEAM}`;
const FOLDER_CUTOUT = { clipPath: `path('${FOLDER_OUTLINE}')` };
const FOLDER_LIP = { '--folder-lip': `${frontTop}px` } as CSSProperties;

function FolderAurora() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => canvas.current ? showFolderAurora(canvas.current) : undefined, []);
  return <canvas ref={canvas} className="project-folder-aurora"
    data-root-depth={AURORA_ROOT_DEPTH}
    width={AURORA_WIDTH * AURORA_SCALE} height={AURORA_HEIGHT * AURORA_SCALE}
    style={{ width: AURORA_WIDTH, height: AURORA_HEIGHT, left: -AURORA_MARGIN,
      bottom: `calc(100% - var(--folder-lip) - ${AURORA_ROOT_DEPTH}px)` }} />;
}

function FolderWaves({ favoriteRatio }: { favoriteRatio: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { x, y, width, height } = FOLDER_FRONT;
  useEffect(() => canvas.current ? showFolderWaves(canvas.current) : undefined, [favoriteRatio]);
  return <canvas ref={canvas} className="project-folder-waves" data-favorite-ratio={favoriteRatio}
    width={width * FOLDER_WAVE_SCALE} height={height * FOLDER_WAVE_SCALE}
    style={{ left: x, top: y, width, height }} />;
}

export function ProjectTileArtwork({ kind, cover, favoriteRatio = 0, markdown }: {
  kind: CoverTarget['kind']; cover?: CoverPreset; favoriteRatio?: number; markdown?: boolean;
}) {
  const folder = kind === 'project';
  const containsFavorites = favoriteRatio > 0;
  const Mark = cover && skinMarks[cover.id]?.[folder ? 0 : 1];
  const artwork = cover?.kind === 'photo'
    ? <img className="project-cover-image" src={cover.url} alt="" draggable={false} loading="lazy" decoding="async" />
    : cover && Mark && <span className="project-cover-skin" data-cover-style={cover.id}>
      <Mark size={23} strokeWidth={1.45} />
    </span>;
  if (folder) {
    return <span className={`project-folder-artwork${containsFavorites ? ' has-favorite-contents' : ''}`} style={FOLDER_LIP} aria-hidden="true">
      {containsFavorites && <svg className="project-folder-halo" viewBox="0 0 108 70" focusable="false">
        <path d={FOLDER_OUTLINE} />
      </svg>}
      <span className={`project-folder-icon${artwork ? ' has-cover' : ''}`}>
        {artwork ? <span className="project-folder-surface" style={FOLDER_CUTOUT}>{artwork}</span>
          : <svg className="project-folder-fill" viewBox="0 0 108 70" focusable="false">
            <path d={FOLDER_OUTLINE} className="project-folder-back" />
            <rect x={FOLDER_FRONT.x} y={FOLDER_FRONT.y} width={FOLDER_FRONT.width} height={FOLDER_FRONT.height}
              rx={FOLDER_FRONT.radius} className="project-folder-front" />
          </svg>}
      </span>
      {containsFavorites && <><FolderAurora /><FolderWaves favoriteRatio={favoriteRatio} /></>}
      {(!artwork || containsFavorites) && <svg className="project-folder-frame" viewBox="0 0 108 70" focusable="false">
        <path d={FOLDER_FRAME} />
      </svg>}
    </span>;
  }
  const BoardIcon = markdown ? FileText : GitFork;
  return <span className="project-board-icon" aria-hidden="true">
    {artwork ?? <BoardIcon size={43} strokeWidth={1.35} />}
  </span>;
}
