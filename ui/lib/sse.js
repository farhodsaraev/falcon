// Splits the text of a server-sent event stream into whole events. What is left over (an event still
// arriving) is returned as `rest`, to be joined with the next piece.
export function splitEvents(buffer) {
  const events = [];
  let rest = String(buffer || '').replace(/\r\n/g, '\n');
  let gap;
  while ((gap = rest.indexOf('\n\n')) >= 0) {
    const block = rest.slice(0, gap);
    rest = rest.slice(gap + 2);
    const event = (block.match(/^event: (.+)$/m) || [])[1];
    const data = (block.match(/^data: (.+)$/m) || [])[1];
    if (event && data) events.push({ event, data });
  }
  return { events, rest };
}
