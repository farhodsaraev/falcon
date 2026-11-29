// The conversation follows its newest line only while the owner is at the bottom. When he has scrolled up
// to read or copy, a button above the message box takes him back, and counts the answers that arrived.
import { createFollow } from './lib/follow.js';
import { $, address } from './state.js';

export const follow = createFollow($('talk'), {
  onChange: ({ away, count }) => {
    $('latest').hidden = !away;
    $('latest').textContent = count === 0 ? 'Back to the latest ↓'
      : count === 1 ? `A new answer below, ${address()} ↓` : `${count} new answers below, ${address()} ↓`;
  },
});

$('latest').addEventListener('click', () => { follow.toLatest(); $('ask-text').focus(); });
