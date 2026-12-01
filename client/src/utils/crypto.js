export async function calculateFileHash(file) {
  // The native Web Crypto API strictly requires a Secure Context (HTTPS).
  // If we are on an HTTP IP address, it will be undefined and crash the upload.
  // We use a fallback pseudo-hash so uploads still work (disables deduplication).
  if (!window.crypto || !window.crypto.subtle) {
    console.warn('HTTPS required for Web Crypto. Bypassing deduplication hash.');
    const hex = '0123456789abcdef';
    let fakeHash = '';
    for (let i = 0; i < 64; i++) {
      fakeHash += hex[Math.floor(Math.random() * 16)];
    }
    return fakeHash;
  }

  const arrayBuffer = await file.arrayBuffer();
  const hashBuffer = await crypto.subtle.digest('SHA-256', arrayBuffer);

  // Convert ArrayBuffer to Hex String
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const hashHex = hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  return hashHex;
}
