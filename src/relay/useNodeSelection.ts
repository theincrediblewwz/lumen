import {useCallback, useMemo, useState, type SetStateAction} from 'react';
import {Send} from 'lucide-react';
import type {MenuItem} from '../components/ContextMenu';
import './selection.css';

export type SendNodes = (parts: string[]) => void;

// A batch has no primary target. Single-node actions (delete, nudge, resize)
// must never operate on an arbitrary member of the batch.
export function useNodeSelection<T extends null | undefined>(empty: T) {
  const [ids, setIds] = useState<string[]>([]);
  const selected = ids.length === 1 ? ids[0] : empty;
  const setSelected = useCallback((next: SetStateAction<string | T>) => {
    setIds(old => {
      const id = typeof next === 'function' ? next(old.length === 1 ? old[0] : empty) : next;
      if (id == null) return old.length ? [] : old;
      return old.length === 1 && old[0] === id ? old : [id];
    });
  }, [empty]);
  const toggle = useCallback((id: string) => {
    setIds(old => old.includes(id) ? old.filter(key => key !== id) : [...old, id]);
  }, []);
  const ranks = useMemo(() => new Map(ids.length > 1 ? ids.map((id, index) => [id, index+1]) : []), [ids]);
  const trim = useCallback((visible: (id: string) => boolean) => {
    setIds(old => old.length > 1 && !old.every(visible) ? old.filter(visible) : old);
  }, []);
  return {selected, setSelected, toggle, ranks, trim};
}

export function relayMenu(parts: string[], send: SendNodes): MenuItem {
  const count = parts.length;
  const problem = count > 50 ? '请分批快传，每次最多 50 条' :
    parts.some(text => !text.trim()) ? (count > 1 ? '快传仅支持文字，请取消空白或图片节点' : '没有可快传的文字') : '';
  return {type:'item', icon:Send, disabled:!!problem,
    shortcut:!problem && count===1 ? 'Shift 多选' : undefined,
    label:problem || (count > 1 ? '快传所选 '+count+' 个节点' : '快传到其他设备'),
    onClick:() => send(parts)};
}
