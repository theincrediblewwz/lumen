import {useCallback, useMemo, useState, type SetStateAction} from 'react';
import {Network, Send} from 'lucide-react';
import type {NodeRequest} from './nodeTree';
import type {MenuItem} from '../components/ContextMenu';
import './selection.css';

export type SendNodes = (request: NodeRequest) => void;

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

export function relayMenu(ids: string[], send: SendNodes): MenuItem[] {
  return [{
    type:'item', icon:Send, shortcut:ids.length===1?'Shift 多选':undefined,
    label:ids.length>1?'快传所选 '+ids.length+' 个节点':'快传到其他设备',
    onClick:()=>send({ids,whole:false}),
  },{
    type:'item', icon:Network, label:'快传整支', shortcut:ids.length>1?'所选 '+ids.length+' 项':undefined,
    onClick:()=>send({ids,whole:true}),
  }];
}
