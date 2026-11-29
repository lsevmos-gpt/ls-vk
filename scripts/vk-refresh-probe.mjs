// Manual diagnostic. OAuth rotation is the only VK write.
import {
  buildVkRefreshRequest,
  refreshVkRunnerAuthorization,
  safeVkRunnerStatus,
  verifyVkPublisherGroup,
  VK_PUBLISHER_CLIENT_ID,
  VK_PUBLISHER_REDIRECT,
  VK_PUBLISHER_REPO
} from './vk-refresh-lib.mjs';

async function run() {
  const mode = process.argv[2] || 'dry-run';
  if (mode === 'dry-run') {
    const sample = buildVkRefreshRequest({
      clientId: VK_PUBLISHER_CLIENT_ID,
      redirectUri: VK_PUBLISHER_REDIRECT,
      deviceId: 'synthetic-device',
      refreshToken: 'synthetic-refresh',
      state: 'synthetic-state'
    });
    if (new URL(sample.url).searchParams.get('grant_type') !== 'refresh_token') {
      throw new Error('OFFLINE_REQUEST_MISMATCH');
    }
    console.log('VK_REFRESH_OFFLINE=PASS;NETWORK=NONE;NO_SECRETS_USED');
    return;
  }
  if (mode !== 'live') throw new Error('UNKNOWN_MODE');

  if (process.env.GITHUB_REPOSITORY !== VK_PUBLISHER_REPO ||
      process.env.GITHUB_REF !== 'refs/heads/main' ||
      !['workflow_dispatch', 'push'].includes(process.env.GITHUB_EVENT_NAME) ||
      process.env.GITHUB_ACTOR !== 'lsevmos-gpt' ||
      process.env.VK_REFRESH_CONFIRM !== 'ROTATE_REFRESH_TOKEN') {
    throw new Error('UNAUTHORIZED_RUN_CONTEXT');
  }

  const groupToken = process.env.VK_GROUP_TOKEN?.trim();
  if (!groupToken) throw new Error('MISSING_VK_GROUP_TOKEN');
  await refreshVkRunnerAuthorization();
  await verifyVkPublisherGroup(groupToken);
  console.log('VK_GITHUB_SAME_RUNNER_ACCESS=PASS');
}

run().catch(error => {
  console.error('VK_REFRESH_PROBE=' + safeVkRunnerStatus(error));
  process.exitCode = 1;
});
