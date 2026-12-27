// What the address bar says about the page, so a link, a reload and the Back button lead to the same place:
//   #<conversation>&view=requests&request=175      #<conversation>&view=compare&request=75&from=60
//   #<conversation>&view=problems&problem=idle
//   #folder=<folder>      #traffic
// The latest request is left out: a link without one follows a running conversation.
const VIEWS = ['composition', 'compare', 'problems', 'requests', 'setup', 'agents'];

export function toAddress({ traffic, folder, id, tab, at, last, base, problem, agent }) {
  if (traffic) return 'traffic';
  if (folder) return `folder=${encodeURIComponent(folder)}`;
  if (!id) return '';
  const parts = [id, `view=${tab}`];
  if (at != null && at !== last) parts.push(`request=${at + 1}`);
  if (tab === 'compare' && base != null) parts.push(`from=${base + 1}`);
  if (tab === 'problems' && problem) parts.push(`problem=${problem}`);
  if (tab === 'agents' && agent) parts.push(`agent=${agent.split('/')[1]}`);
  return parts.join('&');
}

const decode = (text) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
const position = (text) => (/^[1-9]\d*$/.test(text || '') ? Number(text) - 1 : null);
export function fromAddress(hash) {
  const [first, ...rest] = hash.replace(/^#/, '').split('&');
  if (first === 'traffic') return { traffic: true };
  if (first.startsWith('folder=')) return { folder: decode(first.slice(7)) };
  const q = new URLSearchParams(rest.join('&'));
  const view = q.get('view');
  const id = decode(first);
  const agent = q.get('agent');
  return {
    id,
    agent: agent && `${id}/${agent}`,
    tab: VIEWS.includes(view) ? view : null,
    at: position(q.get('request')),
    base: position(q.get('from')),
    problem: q.get('problem'),
  };
}
