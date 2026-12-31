import {expect, it} from 'vitest';
import {inviteOrigin} from './useRelay';

it('only advertises a short host for the corresponding paired origin', () => {
  const host={site:'https://new.example',previousSite:'https://original.example'};
  expect(inviteOrigin(host,host.previousSite)).toBe(host.site);
  expect(inviteOrigin(host,'https://other.example')).toBe('https://other.example');
  expect(inviteOrigin(host,'')).toBe('');
  expect(inviteOrigin({...host,site:''},host.previousSite)).toBe(host.previousSite);
  expect(inviteOrigin({site:host.site},host.previousSite)).toBe(host.previousSite);
});
