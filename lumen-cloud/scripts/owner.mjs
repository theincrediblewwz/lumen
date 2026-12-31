import {homedir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

export function ownerFile(db) {
  if (!/^[a-f0-9-]{36}$/.test(db)) throw Error('Invalid D1 ID');
  return pathToFileURL(join(homedir(),'.local','share','lumen-relay',db,'owner.key'));
}
