import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

// User authorization stays in the GitHub Actions job that requested it.
export const VK_ID_REFRESH_URL = 'https://id.vk.ru/oauth2/auth';
export const VK_ID_USER_INFO_URL = 'https://id.vk.ru/oauth2/user_info';
export const VK_PUBLISHER_REPO = 'lsevmos-gpt/ls-vk';
export const VK_PUBLISHER_CLIENT_ID = (process.env.VK_PHOTO_CLIENT_ID || '').trim();
export function checkPhotoClient() {
  if (!/^[1-9][0-9]{3,11}$/.test(VK_PUBLISHER_CLIENT_ID) || VK_PUBLISHER_CLIENT_ID === '54806879')
    throw new Error('ISOLATED_PHOTO_CLIENT_REQUIRED');
}
export const VK_PUBLISHER_REDIRECT = 'https://vk.liniyasporta.ru/oauth/callback';
export const VK_PUBLISHER_GROUP_ID = 48198173;
const SCREEN_NAME = 'liniya__sporta';
const REFRESH_SECRET = 'VK_PHOTO_REFRESH_TOKEN';
const WRITE_PROBE_SECRET = 'VK_PHOTO_REFRESH_WRITE_PROBE';
const OAUTH_ERRORS = new Set([
  'access_denied', 'invalid_client', 'invalid_grant', 'invalid_request',
  'invalid_scope', 'invalid_token', 'server_error', 'temporarily_unavailable',
  'unauthorized_client', 'unsupported_grant_type'
]);

function nonempty(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 8192;
}

export function buildVkRefreshRequest({ clientId, redirectUri, deviceId, refreshToken, state }) {
  if (!/^[0-9]+$/.test(String(clientId || ''))) throw new Error('BAD_CLIENT_ID');
  if (!nonempty(redirectUri) || !redirectUri.startsWith('https://')) {
    throw new Error('BAD_REDIRECT_URI');
  }
  if (!nonempty(deviceId)) throw new Error('MISSING_DEVICE_ID');
  if (!nonempty(refreshToken)) throw new Error('MISSING_REFRESH_TOKEN');
  if (!nonempty(state) || state.length > 200) throw new Error('BAD_STATE');

  // Match VKCOM/vkid-web-sdk Auth.refreshToken(): params in URL, token in POST body.
  const url = new URL(VK_ID_REFRESH_URL);
  url.search = new URLSearchParams({
    grant_type: 'refresh_token',
    redirect_uri: redirectUri,
    client_id: String(clientId),
    device_id: deviceId,
    state
  }).toString();
  return {
    url: url.toString(),
    options: {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ refresh_token: refreshToken }),
      signal: AbortSignal.timeout(20000)
    }
  };
}

export function parseVkRefreshResponse(payload, expectedState, httpStatus = 200) {
  if (payload?.error) {
    const providerCode = OAUTH_ERRORS.has(payload.error) ? payload.error : 'other';
    throw new Error(`VK_ID_REFRESH_REJECTED;HTTP=${httpStatus};OAUTH_ERROR=${providerCode}`);
  }
  if (httpStatus < 200 || httpStatus >= 300) {
    throw new Error(`VK_ID_REFRESH_HTTP_REJECTED;HTTP=${httpStatus}`);
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('VK_ID_REFRESH_RESPONSE_INVALID');
  }
  if (payload.state !== expectedState) throw new Error('REFRESH_STATE_MISMATCH');
  if (!nonempty(payload.access_token) || !nonempty(payload.refresh_token)) {
    throw new Error('REFRESH_TOKEN_FIELDS_MISSING');
  }
  if (!Number.isSafeInteger(Number(payload.expires_in)) || Number(payload.expires_in) <= 0) {
    throw new Error('REFRESH_EXPIRY_INVALID');
  }
  return { accessToken: payload.access_token, refreshToken: payload.refresh_token };
}

export function vkApiStatus(payload) {
  if (payload && payload.error) {
    const e = payload.error;
    const code = Number.isSafeInteger(e.error_code) ? e.error_code : 'UNKNOWN';
    const subcode = Number.isSafeInteger(e.error_subcode) ? e.error_subcode : 'NONE';
    return 'API_ERROR_' + code + ';SUBCODE=' + subcode;
  }
  return 'NO_API_RESPONSE';
}

async function postForm(url, body, fetchFn) {
  try {
    const response = await fetchFn(url, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body),
      signal: AbortSignal.timeout(15000)
    });
    const json = await response.json().catch(() => null);
    if (!response.ok && !json?.error) {
      return { error: { error_code: Number(response.status) || 0 } };
    }
    return json;
  } catch {
    return { error: { error_code: 0 } };
  }
}

export async function readOnlyVkTokenCheck(accessToken, clientId, fetchFn = fetch) {
  if (!nonempty(accessToken)) throw new Error('ACCESS_TOKEN_MISSING');
  const info = await postForm(
    VK_ID_USER_INFO_URL + '?client_id=' + encodeURIComponent(String(clientId)),
    { access_token: accessToken },
    fetchFn
  );
  const identityOk = Boolean(info?.user?.user_id || info?.user_id || info?.user?.id) && !info?.error;
  const user = await postForm('https://api.vk.ru/method/users.get', {
    access_token: accessToken, v: '5.199'
  }, fetchFn);
  const userOk = Array.isArray(user?.response) && user.response.length > 0;
  const permissions = await postForm('https://api.vk.ru/method/account.getAppPermissions', {
    access_token: accessToken, v: '5.199'
  }, fetchFn);
  const mask = Number(permissions?.response);
  const maskValid = permissions?.response != null && permissions.response !== '' &&
    Number.isSafeInteger(mask) && mask >= 0;
  return {
    vkId: identityOk ? 'OK' : (info?.error ? vkApiStatus(info) : 'UNEXPECTED_RESPONSE'),
    vkApiUsers: userOk ? 'OK' : vkApiStatus(user),
    photoPermission: maskValid ? ((mask & 4) ? 'YES' : 'NO') : vkApiStatus(permissions),
    vkApiAllowed: userOk && maskValid && (mask & 4) !== 0
  };
}

export async function verifyVkPublisherGroup(groupToken, fetchFn = fetch) {
  if (!nonempty(groupToken)) throw new Error('MISSING_VK_GROUP_TOKEN');
  const payload = await postForm('https://api.vk.ru/method/groups.getById', {
    group_id: VK_PUBLISHER_GROUP_ID, access_token: groupToken, v: '5.199'
  }, fetchFn);
  const response = payload?.response;
  const group = Array.isArray(response) ? response[0] : response?.groups?.[0] ?? response;
  if (!group || Number(group.id) !== VK_PUBLISHER_GROUP_ID || group.screen_name !== SCREEN_NAME) {
    throw new Error(`VK_PUBLISHER_GROUP_NOT_CONFIRMED;${vkApiStatus(payload)}`);
  }
  console.log('VK_PUBLISHER_GROUP=48198173:liniya__sporta');
}

function runGh(args, input, token) {
  const result = spawnSync('gh', args, {
    input,
    encoding: 'utf8',
    timeout: 30000,
    maxBuffer: 65536,
    env: { PATH: process.env.PATH || '', GH_TOKEN: token, GH_HOST: 'github.com', CI: 'true' }
  });
  // Never include CLI diagnostics or provider payloads in an error or a receipt.
  if (result.error || result.status !== 0) throw new Error('GITHUB_SECRET_OPERATION_FAILED');
  return result.stdout;
}

function setSecret(name, value, pat) {
  runGh(['secret', 'set', name, '--repo', VK_PUBLISHER_REPO], value, pat);
}

function verifyGitHubSecretWrite(pat) {
  try {
    setSecret(WRITE_PROBE_SECRET, randomBytes(32).toString('base64url'), pat);
    runGh(['secret', 'delete', WRITE_PROBE_SECRET, '--repo', VK_PUBLISHER_REPO], '', pat);
  } catch {
    throw new Error('GITHUB_SECRET_WRITE_PREFLIGHT_FAILED');
  }
  console.log('GITHUB_SECRET_WRITE_PREFLIGHT=OK');
}

function verifyGitHubSecretSnapshot(pat, runToken, runId) {
  if (!nonempty(runToken) || !/^\d+$/.test(runId ?? '')) {
    throw new Error('GITHUB_RUN_METADATA_UNAVAILABLE');
  }
  const actions = `repos/${VK_PUBLISHER_REPO}/actions`;
  let runCreatedAt;
  let latestSecretUpdate;
  try {
    runCreatedAt = Date.parse(runGh([
      'api', `${actions}/runs/${runId}`, '--jq', '.created_at'
    ], '', runToken).trim());
    const updates = [REFRESH_SECRET, 'VK_PHOTO_DEVICE_ID'].map(name => Date.parse(runGh([
      'api', `${actions}/secrets/${name}`, '--jq', '.updated_at'
    ], '', pat).trim()));
    latestSecretUpdate = Math.max(...updates);
  } catch {
    throw new Error('GITHUB_SECRET_METADATA_UNAVAILABLE');
  }
  if (!Number.isFinite(runCreatedAt) || !Number.isFinite(latestSecretUpdate)) {
    throw new Error('GITHUB_SECRET_METADATA_UNAVAILABLE');
  }
  // Repository secrets are read on queue. Serializing jobs alone cannot renew their snapshot.
  if (latestSecretUpdate >= runCreatedAt) throw new Error('GITHUB_VK_SECRET_SNAPSHOT_STALE');
}

async function persistVkRefreshToken(refreshToken, pat) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      setSecret(REFRESH_SECRET, refreshToken, pat);
      console.log('VK_PHOTO_REFRESH_TOKEN_PERSIST=OK');
      return;
    } catch {
      // Retrying the same GitHub write is safe. Never make a second VK refresh for this run.
      if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
    }
  }
  console.error('VK_PHOTO_REFRESH_TOKEN_PERSIST=FAILED');
  throw new Error('VK_REFRESH_SECRET_ROTATION_FAILED');
}

export async function refreshVkRunnerAuthorization() {
  checkPhotoClient();
  const { VK_PHOTO_REFRESH_TOKEN, VK_PHOTO_DEVICE_ID, VK_SECRETS_WRITE_PAT, GH_RUN_TOKEN, GITHUB_RUN_ID } = process.env;
  if (!nonempty(VK_SECRETS_WRITE_PAT)) throw new Error('MISSING_VK_SECRETS_WRITE_PAT');
  const state = randomBytes(32).toString('base64url');
  const request = buildVkRefreshRequest({
    clientId: VK_PUBLISHER_CLIENT_ID,
    redirectUri: VK_PUBLISHER_REDIRECT,
    deviceId: VK_PHOTO_DEVICE_ID?.trim(),
    refreshToken: VK_PHOTO_REFRESH_TOKEN?.trim(),
    state
  });
  const pat = VK_SECRETS_WRITE_PAT.trim();
  verifyGitHubSecretWrite(pat);
  verifyGitHubSecretSnapshot(pat, GH_RUN_TOKEN, GITHUB_RUN_ID);

  let response;
  try {
    response = await fetch(request.url, request.options);
  } catch {
    throw new Error('VK_REFRESH_NETWORK_ERROR');
  }
  const payload = await response.json().catch(() => null);
  const { accessToken, refreshToken } = parseVkRefreshResponse(payload, state, response.status);
  console.log('VK_ID_REFRESH=ACCEPTED');
  await persistVkRefreshToken(refreshToken, pat);

  const check = await readOnlyVkTokenCheck(accessToken, VK_PUBLISHER_CLIENT_ID);
  console.log('VK_ID_USER_INFO=' + check.vkId);
  console.log('VK_API_USERS_GET=' + check.vkApiUsers);
  console.log('VK_API_PHOTO_PERMISSION=' + check.photoPermission);
  if (!check.vkApiAllowed || check.vkId !== 'OK') {
    throw new Error('REFRESHED_TOKEN_NOT_COMPATIBLE_WITH_RUNNER_VK_API');
  }
  return accessToken;
}

// The caller can print only internally generated status strings. Other errors may embed secrets.
export function safeVkRunnerStatus(error) {
  const status = error?.message;
  if (typeof status !== 'string') return 'UNCLASSIFIED_ERROR';
  const rejected = status.match(/^VK_ID_REFRESH_REJECTED;HTTP=([1-5]\d{2});OAUTH_ERROR=([a-z_]+)$/);
  if (rejected && (rejected[2] === 'other' || OAUTH_ERRORS.has(rejected[2]))) return status;
  if (/^VK_ID_REFRESH_HTTP_REJECTED;HTTP=[1-5]\d{2}$/.test(status)) return status;
  if (/^VK_PUBLISHER_GROUP_NOT_CONFIRMED;(?:API_ERROR_(?:\d+|UNKNOWN);SUBCODE=(?:\d+|NONE)|NO_API_RESPONSE)$/.test(status)) return status;
  const known = new Set([
    'UNAUTHORIZED_RUN_CONTEXT', 'UNKNOWN_MODE', 'OFFLINE_REQUEST_MISMATCH',
    'GITHUB_SECRET_WRITE_PREFLIGHT_FAILED', 'GITHUB_RUN_METADATA_UNAVAILABLE',
    'GITHUB_SECRET_METADATA_UNAVAILABLE', 'GITHUB_VK_SECRET_SNAPSHOT_STALE',
    'VK_REFRESH_NETWORK_ERROR', 'VK_ID_REFRESH_RESPONSE_INVALID', 'REFRESH_STATE_MISMATCH',
    'REFRESH_TOKEN_FIELDS_MISSING', 'REFRESH_EXPIRY_INVALID', 'VK_REFRESH_SECRET_ROTATION_FAILED',
    'REFRESHED_TOKEN_NOT_COMPATIBLE_WITH_RUNNER_VK_API', 'MISSING_VK_GROUP_TOKEN',
    'MISSING_VK_SECRETS_WRITE_PAT', 'BAD_REDIRECT_URI', 'BAD_CLIENT_ID',
    'MISSING_DEVICE_ID', 'MISSING_REFRESH_TOKEN', 'BAD_STATE'
  ]);
  return known.has(status) ? status : 'UNCLASSIFIED_ERROR';
}
