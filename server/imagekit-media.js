export const MAX_PROFILE_AVATAR_BYTES = 5 * 1024 * 1024;

export async function validateProfileAvatar(file) {
  if (!file || typeof file.arrayBuffer !== 'function' || !file.size) {
    throw new Error('Choose a non-empty image file.');
  }
  if (file.size > MAX_PROFILE_AVATAR_BYTES) {
    throw new Error('Profile picture must be under 5 MB in size.');
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPng = bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  const isWebp = bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP';
  const detectedType = isJpeg ? 'image/jpeg' : isPng ? 'image/png' : isWebp ? 'image/webp' : null;
  const declaredType = file.type === 'image/jpg' ? 'image/jpeg' : file.type;

  if (!detectedType || (declaredType && declaredType !== detectedType)) {
    throw new Error('Please select a valid JPEG, PNG, or WebP image.');
  }

  return { mimeType: detectedType, extension: detectedType.slice('image/'.length).replace('jpeg', 'jpg') };
}
