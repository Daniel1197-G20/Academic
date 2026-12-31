import ImageKit from '@imagekit/nodejs';
import { createClient } from '@supabase/supabase-js';
import { withSentry } from '../_shared/sentry.ts';

const MAX_PROFILE_AVATAR_BYTES = 5 * 1024 * 1024;
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, 'Content-Type': 'application/json' },
});

async function validateAvatar(file: File) {
  if (!file.size) throw Object.assign(new Error('Choose a non-empty image file.'), { status: 400 });
  if (file.size > MAX_PROFILE_AVATAR_BYTES) {
    throw Object.assign(new Error('Profile picture must be under 5 MB in size.'), { status: 413 });
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPng = bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  const isWebp = bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP';
  const type = isJpeg ? 'image/jpeg' : isPng ? 'image/png' : isWebp ? 'image/webp' : null;
  const declaredType = file.type === 'image/jpg' ? 'image/jpeg' : file.type;
  if (!type || (declaredType && declaredType !== type)) {
    throw Object.assign(new Error('Please select a valid JPEG, PNG, or WebP image.'), { status: 400 });
  }
  return { type, extension: type.slice('image/'.length).replace('jpeg', 'jpg') };
}

function getAnonKey() {
  const legacyKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (legacyKey) return legacyKey;
  try {
    return JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') || '{}').default;
  } catch {
    return undefined;
  }
}

Deno.serve(withSentry('profile-avatar', async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  const authorization = request.headers.get('Authorization') || '';
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return json({ error: 'Unauthorized.' }, 401);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = getAnonKey();
  const privateKey = Deno.env.get('IMAGEKIT_PRIVATE_KEY');
  if (!supabaseUrl || !anonKey || !privateKey) {
    console.error('Profile avatar upload configuration is incomplete.');
    return json({ error: 'Profile image uploads are not configured.' }, 503);
  }

  const profileClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const { data: authData, error: authError } = await profileClient.auth.getUser(token);
  if (authError || !authData.user) return json({ error: 'Unauthorized.' }, 401);

  let file: FormDataEntryValue | null;
  try {
    file = (await request.formData()).get('avatar');
  } catch {
    return json({ error: 'The uploaded image could not be read.' }, 400);
  }
  if (!(file instanceof File)) return json({ error: 'Choose an image file.' }, 400);

  let image: Awaited<ReturnType<typeof validateAvatar>>;
  try {
    image = await validateAvatar(file);
  } catch (error) {
    const status = (error as { status?: number }).status || 400;
    return json({ error: (error as Error).message }, status);
  }

  let uploaded;
  try {
    const imageKit = new ImageKit({ privateKey });
    uploaded = await imageKit.files.upload({
      file,
      fileName: `avatar-${crypto.randomUUID()}.${image.extension}`,
      folder: `/profiles/${authData.user.id}`,
      useUniqueFileName: true,
      isPrivateFile: false,
    });
  } catch (error) {
    const imageKitError = error as {
      name?: string;
      status?: number;
      statusCode?: number;
      code?: string;
      error?: { code?: string; type?: string };
      headers?: Headers;
    };
    console.error('ImageKit profile image upload failed:', {
      name: imageKitError.name || 'ImageKitError',
      status: imageKitError.status || imageKitError.statusCode || null,
      code: imageKitError.error?.type || imageKitError.error?.code || imageKitError.code || null,
      requestId: imageKitError.headers?.get('x-ik-requestid') || null,
    });
    return json({ error: 'The profile picture could not be uploaded. Please try again.' }, 502);
  }
  if (!uploaded?.fileId || !uploaded?.url) {
    return json({ error: 'The profile picture could not be uploaded. Please try again.' }, 502);
  }

  const { data: profile, error: profileError } = await profileClient
    .from('profiles')
    .update({ avatar_url: uploaded.url, updated_at: new Date().toISOString() })
    .eq('id', authData.user.id)
    .select('*')
    .single();
  if (profileError) {
    console.error('ImageKit profile reference update failed:', profileError.code || 'SupabaseError');
    return json({ error: 'The image uploaded, but your profile could not be updated. Please retry.' }, 503);
  }

  return json({ profile });
}));
