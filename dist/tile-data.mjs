export async function bytes(url, signal) {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error('Data unavailable (' + res.status + ').');
  const raw = await res.arrayBuffer();
  const view = new Uint8Array(raw);
  if (view[0] !== 31 || view[1] !== 139) return raw;
  const stream = new Blob([view]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

export async function jsonData(url, signal) {
  return JSON.parse(new TextDecoder().decode(await bytes(url, signal)));
}
