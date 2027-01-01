// Rackety and Cribbage each have a copy of this file. Keep them the same: `npm run shared`.
// Turn notifications through a Slack "incoming webhook": an address that posts to one channel.
// The browser of whoever just moved sends the message. The settings travel with the game as
// `state.slack = { url, who: { name: memberId } }`, never in this repository, which is public.

import { NAME } from './game.js';

const key = (name) => name.trim().toLowerCase();
const plain = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const cleanUrl = (url) => (/^https:\/\/hooks\.slack\.com\/services\/[\w/]+$/.test(url.trim()) ? url.trim() : null);
/** Also takes a whole mention, <@U123ABC>. Empty stays empty; null means it isn't a member ID. */
export function cleanMember(id) {
  const m = id.trim().toUpperCase().replace(/^<?@?|>$/g, '');
  return !m || /^[UW][A-Z0-9]{6,20}$/.test(m) ? m : null;
}
export const memberOf = (slack, name) => slack?.who?.[key(name)] || '';

/** New settings from the form: `members` is [[name, id], ...]. People who aren't in this game are kept. */
export function withMembers(slack, url, members) {
  const who = { ...slack?.who };
  for (const [name, id] of members) { if (id) who[key(name)] = id; else delete who[key(name)]; }
  return { url, who };
}

const mention = (slack, name) => { const id = memberOf(slack, name); return id ? `<@${id}>` : `*${plain(name)}*`; };
export const turnText = (slack, name, news, link) => `${mention(slack, name)}, it’s your turn in ${NAME}!${news ? ` ${plain(news)}.` : ''} <${link}|Open the game>`;
export const testText = (slack, names) => `${NAME} will post here when it’s somebody’s turn. Playing: ${names.map((n) => mention(slack, n)).join(', ')}`;

/** Resolves to true once Slack has taken the message. */
export async function post(url, text) {
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1500 * i));
    try {
      // A form post needs no permission check from Slack first; keepalive lets it finish if the page is closed.
      const res = await fetch(url, { method: 'POST', body: new URLSearchParams({ payload: JSON.stringify({ text }) }), keepalive: true });
      if (res.ok) return true;
      if (res.status < 500 && res.status !== 429) return false; // wrong or revoked address: trying again won't help
    } catch { /* no connection: try again */ }
  }
  return false;
}
