import assert from 'node:assert/strict';
import { MAX_PROFILE_AVATAR_BYTES, validateProfileAvatar } from './imagekit-media.js';

function mockFile(bytes, type) {
  const data = Uint8Array.from(bytes);
  return { size: data.length, type, arrayBuffer: async () => data.buffer };
}

await assert.deepEqual(
  await validateProfileAvatar(mockFile([0xff, 0xd8, 0xff, 0x00], 'image/jpeg')),
  { mimeType: 'image/jpeg', extension: 'jpg' }
);
await assert.deepEqual(
  await validateProfileAvatar(mockFile([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'image/png')),
  { mimeType: 'image/png', extension: 'png' }
);
await assert.deepEqual(
  await validateProfileAvatar(mockFile([...Buffer.from('RIFFxxxxWEBP')], 'image/webp')),
  { mimeType: 'image/webp', extension: 'webp' }
);
await assert.rejects(validateProfileAvatar(mockFile([0x00, 0x01], 'image/png')), /valid JPEG, PNG, or WebP/);
await assert.rejects(validateProfileAvatar(mockFile([0xff, 0xd8, 0xff], 'image/png')), /valid JPEG, PNG, or WebP/);
await assert.rejects(validateProfileAvatar({ size: MAX_PROFILE_AVATAR_BYTES + 1, type: 'image/jpeg', arrayBuffer: async () => new ArrayBuffer(0) }), /under 5 MB/);

console.log('ImageKit media validation tests passed.');
