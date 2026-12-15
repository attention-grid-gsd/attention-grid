// MD5 of a UTF-8 string, as lowercase hex. Only used to turn the visitor's session id into the same
// anonymous session_key the database views use (md5(session_id)), so /room can recognise the
// visitor's own rows and show a 4-character code. Not used for anything secret.
export function md5(str) {
  const bytes = new TextEncoder().encode(String(str));
  const n = bytes.length;
  const words = new Uint32Array((((n + 8) >> 6) + 1) * 16);
  for (let i = 0; i < n; i++) words[i >> 2] |= bytes[i] << ((i % 4) * 8);
  words[n >> 2] |= 0x80 << ((n % 4) * 8);
  words[words.length - 2] = n * 8;
  const K = new Uint32Array(64), R = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  for (let o = 0; o < words.length; o += 16) {
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      let f, gi;
      if (i < 16) { f = (b & c) | (~b & d); gi = i; }
      else if (i < 32) { f = (d & b) | (~d & c); gi = (5 * i + 1) % 16; }
      else if (i < 48) { f = b ^ c ^ d; gi = (3 * i + 5) % 16; }
      else { f = c ^ (b | ~d); gi = (7 * i) % 16; }
      const s = R[(i >> 4) * 4 + (i % 4)];
      const t = d; d = c; c = b;
      const x = (a + f + K[i] + words[o + gi]) | 0;
      b = (b + ((x << s) | (x >>> (32 - s)))) | 0;
      a = t;
    }
    a0 = (a0 + a) | 0; b0 = (b0 + b) | 0; c0 = (c0 + c) | 0; d0 = (d0 + d) | 0;
  }
  return [a0, b0, c0, d0].map((v) => {
    let h = '';
    for (let i = 0; i < 4; i++) h += ((v >>> (i * 8)) & 0xff).toString(16).padStart(2, '0');
    return h;
  }).join('');
}
