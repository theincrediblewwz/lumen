import { describe,it,expect } from 'vitest';
import { legacyTask } from './pocketTask';
import type { BoardFile,BoardNode } from '../api';

describe('Pocket task preview', () => {
  const board = {pocketId:'book'} as BoardFile;
  const node = {title:'☑ 笔记',pocketText:'☑ 笔记',pocketId:'id',pocketRev:2} as BoardNode;
  it('only offers to convert unedited old phone tasks', () => {
    expect(legacyTask(board,node)).toMatchObject({title:'笔记',check:true,done:true});
    expect(legacyTask({} as BoardFile,node)).toBeUndefined();
    for (const patch of [{pocketText:''},{pocketId:undefined},{title:'☐ 笔记'},{check:false}])
      expect(legacyTask(board,{...node,...patch})).toBeUndefined();
  });
});
