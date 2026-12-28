// Scheduled community video and wall post, 28 Dec 2026.
import fs from 'node:fs';
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import FormData from 'form-data';
import {
  refreshVkRunnerAuthorization, safeVkRunnerStatus, verifyVkPublisherGroup,
  VK_PUBLISHER_GROUP_ID as GROUP, VK_PUBLISHER_REPO as REPO
} from './vk-refresh-lib.mjs';

const ID = 'tornado-20261228-vk';
const REQUEST = `requests/campaigns/${ID}.json`;
const RECEIPT = `results/campaigns/${ID}.json`;
const VIDEO = `/tmp/${ID}.mp4`;
const COVER = `/tmp/${ID}-cover.jpg`;
const VIDEO_HASH = 'a8c90930766067bec0860c20e50ff7e87e8c19059a221966d02aa414a5aab4ff';
const COVER_HASH = '8c1ec2587c05d27a77faf2f09e7fc96e728d92c9254b35ab1398243684aeefd9';
const ORIGINAL_TIME = '2026-12-28T18:30:00+03:00';
const APPROVED_CAPTION = "🥊 Почему стоит отдать ребёнка на MMA уже с 5 лет?\n\nСмешанные единоборства — это не просто спорт, а отличная возможность направить детскую энергию в правильное русло!\n\nНа тренировках дети учатся дисциплине, развивают силу, ловкость и координацию, становятся увереннее в себе и учатся преодолевать трудности.\n\n💪 Все тренировки проходят на базе фитнес-клуба «Линия Спорта» под руководством клуба TORNADO.\n\nМы помогаем детям расти сильными не только физически, но и морально!\n\n🔥 Начните путь к сильному характеру уже сегодня!\n\n📍 Ждём вас в «Линии Спорта»!";
const APPROVED_TITLE = "🥊 Почему стоит отдать ребёнка на MMA уже с 5 лет?";
const EXACT_VIDEO_URL = "https://ls-social-media-bridge.ls-evmos.workers.dev/tornado-20261228/media-72b8345038e08fcde2da9b8f4ae6fabfde2cf1eb8a392f5d/reel.mp4";
const EXACT_COVER_URL = "https://ls-social-media-bridge.ls-evmos.workers.dev/tornado-20261228/media-72b8345038e08fcde2da9b8f4ae6fabfde2cf1eb8a392f5d/cover.jpg";
const ORIGINAL_COVER_HASH = "a0108b3a9a711835f866dc51de355a62cf13d79d2c891449a74d0bd8e37e80c8";
const now = () => new Date().toISOString();

function git(...args) {
  try {
    return execFileSync('git', args, { encoding: 'utf8', timeout: 100000, stdio: 'pipe' }).trim();
  } catch {
    throw new Error(`GIT_${args[0].toUpperCase().replace('-', '_')}_FAILED`);
  }
}

function checkCurrentRequest(requestBlob) {
  git('fetch', '--no-tags', 'origin', 'main');
  if (git('ls-tree', '--name-only', 'FETCH_HEAD', '--', RECEIPT)) throw new Error('VK_RECEIPT_ALREADY_EXISTS');
  if (git('rev-parse', `FETCH_HEAD:${REQUEST}`) !== requestBlob) throw new Error('VK_REQUEST_CHANGED');
}

async function checkpoint(receipt, requestBlob) {
  const first = receipt.status === 'reserved_before_provider_upload';
  if (first) checkCurrentRequest(requestBlob);
  receipt.updatedAtUTC = now();
  fs.mkdirSync('results/campaigns', { recursive: true });
  fs.writeFileSync(RECEIPT, JSON.stringify(receipt, null, 2) + '\n', first ? { flag: 'wx' } : {});
  git('add', '--', RECEIPT);
  git('commit', '-m', `VK ${ID} ${receipt.status} [skip ci]`);
  for (let attempt = 0; attempt < 6; attempt++) {
    if (first) checkCurrentRequest(requestBlob);
    else git('fetch', '--no-tags', 'origin', 'main');
    git('rebase', 'FETCH_HEAD');
    try {
      git('push', 'origin', 'HEAD:main');
      return;
    } catch (error) {
      // The checkpoint push may have succeeded even if its response was lost.
      const commit = git('rev-parse', 'HEAD');
      git('fetch', '--no-tags', 'origin', 'main');
      if (git('merge-base', commit, 'FETCH_HEAD') === commit) return;
      if (attempt === 5) throw error;
      await wait(1000 * (attempt + 1));
    }
  }
}

function matchesFile(path, size, hash) {
  return fs.existsSync(path) && fs.statSync(path).size === size &&
    createHash('sha256').update(fs.readFileSync(path)).digest('hex') === hash;
}

function approvedMediaUrl(value, extension) {
  const url = new URL(value);
  return url.protocol === 'https:' && url.hostname === 'ls-social-media-bridge.ls-evmos.workers.dev' &&
    !url.port && !url.username && !url.password && !url.search && !url.hash && url.pathname.endsWith(extension);
}

function requirePublishWindow(request) {
  if (request.publishAt !== ORIGINAL_TIME || request.publishNow !== false ||
      request.publishDate != null || Date.now() < Date.parse(ORIGINAL_TIME)-21600000 ||
      Date.now() > Date.parse(ORIGINAL_TIME)-65000) {
    throw new Error('OUTSIDE_APPROVED_PUBLISH_WINDOW');
  }
}

function readApprovedRequest() {
  const request = JSON.parse(fs.readFileSync(REQUEST, 'utf8'));
  if (request.id !== ID || request.approved !== true || request.authorizedByUser !== true ||
      request.publishNow !== false || request.publishAt !== ORIGINAL_TIME || request.groupId !== GROUP ||
      request.aspect !== '9:16' || request.videoSHA256 !== VIDEO_HASH || request.coverSHA256 !== COVER_HASH ||
      !approvedMediaUrl(request.videoURL, '.mp4') || !approvedMediaUrl(request.coverURL, '.jpg') ||
      request.caption !== APPROVED_CAPTION || request.title !== APPROVED_TITLE ||
      request.videoURL !== EXACT_VIDEO_URL || request.coverURL !== EXACT_COVER_URL ||
      request.originalCoverSHA256 !== ORIGINAL_COVER_HASH || request.noRetries !== true ||
      request.videoBytes !== 238066328 || request.coverBytes !== 849787 ||
      !matchesFile(VIDEO, 238066328, VIDEO_HASH) || !matchesFile(COVER, 849787, COVER_HASH)) {
    throw new Error('APPROVED_MEDIA_REQUEST_MISMATCH');
  }
  requirePublishWindow(request);
  const media = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-show_entries',
    'stream=width,height,codec_name,nb_frames,avg_frame_rate:format=duration', '-of', 'json', VIDEO
  ], { encoding: 'utf8', timeout: 20000 }));
  const stream = media.streams?.[0];
  const duration = Number(media.format?.duration);
  if (stream?.width !== 1440 || stream.height !== 2560 || stream.codec_name !== 'h264' ||
      stream.nb_frames !== '970' || stream.avg_frame_rate !== '25/1' ||
      !Number.isFinite(duration) || Math.abs(duration - 38.869333) > 0.05) {
    throw new Error('INVALID_VERTICAL_9X16_MEDIA');
  }
  return request;
}

const normalizeText = text => String(text ?? '').normalize('NFC').replace(/\s+/gu, ' ').trim();

async function checkForDuplicates(vkCall, request, userToken) {
  const caption = normalizeText(request.caption);
  const title = normalizeText(request.title);
  const sameEvent = t => /почему стоит отдать реб[её]нка на MMA уже с 5 лет/iu.test(t);
  for (const filter of ['owner', 'postponed']) {
    // Check the newest page of published posts and every queued page.
    for (let offset = 0; ; offset += 100) {
      const page = await vkCall('wall.get', { owner_id: -GROUP, count: 100, offset, filter }, userToken);
      if (!Array.isArray(page?.items)) throw new Error('VK_WALL_DUPLICATE_CHECK_UNCONFIRMED');
      if (page.items.some(post => normalizeText(post.text) === caption || sameEvent(normalizeText(post.text)))) throw new Error('DUPLICATE_WALL_FOUND');
      if (filter === 'owner' || page.items.length < 100 || offset + page.items.length >= Number(page.count)) break;
    }
  }
  const videos = await vkCall('video.get', { owner_id: -GROUP, count: 100 }, userToken);
  if (!Array.isArray(videos?.items)) throw new Error('VK_VIDEO_DUPLICATE_CHECK_UNCONFIRMED');
  if (videos.items.some(video => normalizeText(video.title) === title || normalizeText(video.description) === caption || sameEvent(normalizeText(video.title)) || sameEvent(normalizeText(video.description)))) {
    throw new Error('DUPLICATE_VIDEO_FOUND');
  }
  console.log('VK_DUPLICATE_CHECK=PASS');
}

async function uploadThumb(uploadURL) {
  const url = new URL(uploadURL);
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
      !/(^|\.)vk\.(com|ru)$/.test(url.hostname)) throw new Error('UNTRUSTED_VK_THUMB_HOST');
  const form = new FormData();
  form.append('file', fs.createReadStream(COVER), { filename: 'ls-approved-cover.jpg', contentType: 'image/jpeg' });
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method: 'POST', headers: form.getHeaders(), timeout: 60000 }, res => {
      let count = 0;
      const chunks = [];
      res.on('data', chunk => {
        count += chunk.length;
        if (count > 300000) res.destroy(new Error('VK_THUMB_RESPONSE_LIMIT'));
        else chunks.push(chunk);
      });
      res.on('error', reject);
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) reject(new Error(`VK_THUMB_HTTP_${res.statusCode}`));
        else resolve(Buffer.concat(chunks).toString('utf8'));
      });
    });
    req.on('timeout', () => req.destroy(new Error('VK_THUMB_TIMEOUT')));
    req.on('error', reject);
    form.on('error', error => req.destroy(error));
    form.pipe(req);
  });
}

async function verifyReadback(vkCall, { videoId, videoOwnerId, wallPostId }, groupToken, userToken, request) {
  let video = false, wall = false;
  const matchesPost = post => Number(post.id) === wallPostId && Number(post.owner_id) === -GROUP &&
    Number(post.date) === Math.floor(Date.parse(ORIGINAL_TIME)/1000) && Number(post.is_deleted ?? 0) === 0 &&
    normalizeText(post.text) === normalizeText(request.caption) &&
    post.attachments?.some(item => item.type === 'video' && Number(item.video?.id) === videoId &&
      Number(item.video?.owner_id) === videoOwnerId);
  for (let attempt=0;attempt<32&&(!video||!wall);attempt++){
    if(!video){
      const result=await vkCall('video.get',{videos:`${videoOwnerId}_${videoId}`},userToken).catch(()=>null);
      video=result?.items?.some(item=>Number(item.id)===videoId&&Number(item.owner_id)===videoOwnerId&&Number(item.processing??0)===0)??false;
    }
    if(!wall){
      for(const token of [groupToken,userToken]){
        const result=await vkCall('wall.getById',{posts:`-${GROUP}_${wallPostId}`},token).catch(()=>null);
        const posts=Array.isArray(result)?result:result?.items??[];
        wall=posts.some(matchesPost);
        if (!wall) {
          const pending=await vkCall('wall.get',{owner_id:-GROUP,filter:'postponed',count:100},token).catch(()=>null);
          wall=pending?.items?.some(matchesPost)??false;
        }
        if(wall)break;
        const page=await vkCall('wall.get',{owner_id:-GROUP,filter:'owner',count:100},token).catch(()=>null);
        wall=Array.isArray(page?.items)&&page.items.some(matchesPost);
        if(wall)break;
      }
    }
    if((!video||!wall)&&attempt<31)await wait(4000);
  }
  return {video,wall};
}

function safeCampaignStatus(error) {
  const oauthStatus = safeVkRunnerStatus(error);
  if (oauthStatus !== 'UNCLASSIFIED_ERROR') return oauthStatus;
  const vkMethods = ['wall.get', 'video.get', 'video.save', 'video.getThumbUploadUrl', 'video.saveUploadedThumb', 'wall.post'];
  if (error?.name === 'VkApiError' && vkMethods.includes(error.method) && Number.isSafeInteger(error.code)) {
    const subcode = error.vkError?.error_subcode;
    return `VK_API_ERROR;METHOD=${error.method};CODE=${error.code};SUBCODE=${Number.isSafeInteger(subcode) ? subcode : 'NONE'}`;
  }
  const code = error?.message;
  if (/^(?:VK_THUMB_HTTP_[1-5]\d{2}|GIT_[A-Z_]+_FAILED)$/.test(code)) return code;
  const known = new Set([
    'VK_REQUEST_CHANGED', 'VK_RECEIPT_ALREADY_EXISTS', 'OUTSIDE_APPROVED_PUBLISH_WINDOW',
    'APPROVED_MEDIA_REQUEST_MISMATCH', 'INVALID_VERTICAL_9X16_MEDIA', 'VK_WALL_DUPLICATE_CHECK_UNCONFIRMED',
    'VK_VIDEO_DUPLICATE_CHECK_UNCONFIRMED', 'DUPLICATE_WALL_FOUND', 'DUPLICATE_VIDEO_FOUND',
    'UNTRUSTED_VK_THUMB_HOST', 'VK_THUMB_RESPONSE_LIMIT', 'VK_THUMB_TIMEOUT', 'VK_THUMB_UPLOAD_URL_MISSING',
    'VK_THUMB_SAVE_UNCONFIRMED', 'VK_VIDEO_SAVE_UNCONFIRMED', 'VK_WALL_POST_ID_UNCONFIRMED',
    'VK_READBACK_PARTIAL'
  ]);
  return known.has(code) ? code : 'VK_PUBLISH_UNCLASSIFIED_ERROR';
}

async function main() {
  if (process.env.GITHUB_REPOSITORY !== REPO || process.env.GITHUB_REF !== 'refs/heads/main' ||
      process.env.GITHUB_EVENT_NAME !== 'push' || process.env.GITHUB_ACTOR !== 'lsevmos-gpt' ||
      git('rev-parse', 'HEAD') !== process.env.GITHUB_SHA) throw new Error('UNAUTHORIZED_RUN_CONTEXT');
  const requestBlob = git('rev-parse', `HEAD:${REQUEST}`);
  checkCurrentRequest(requestBlob);
  const request = readApprovedRequest();
  const groupToken = process.env.VK_GROUP_TOKEN?.trim();
  if (!groupToken) throw new Error('MISSING_VK_GROUP_TOKEN');

  const userToken = await refreshVkRunnerAuthorization();
  process.env.VK_USER_TOKEN = userToken;
  await verifyVkPublisherGroup(groupToken);
  const { vkCall, uploadWallVideo, publishWallPost } = await import('../src/vk.js');
  await checkForDuplicates(vkCall, request, userToken);
  requirePublishWindow(request);

  git('config', 'user.name', 'ls-vk-approved-once');
  git('config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com');
  const receipt = {
    id: ID, status: 'reserved_before_provider_upload', createdAtUTC: now(), groupId: GROUP,
    videoSHA256: VIDEO_HASH, coverSHA256: COVER_HASH, videoResolution: '1440x2560',
    publishAt: request.publishAt, publishNow: false, originalCoverSHA256: request.originalCoverSHA256,
    runId: process.env.GITHUB_RUN_ID, videoId: null, wallPostId: null, coverStatus: 'not_attempted',
    noRetries: true, noBlindRetries: true
  };
  await checkpoint(receipt, requestBlob);
  try {
    requirePublishWindow(request);
    receipt.status = 'upload_started';
    await checkpoint(receipt);
    const video = await uploadWallVideo(
      { path: VIDEO, originalname: 'ls-approved-reel.mp4', mimetype: 'video/mp4' },
      { name: request.title, description: request.caption }
    );
    const videoId = Number(video?.video?.id);
    const ownerId = Number(video?.video?.owner_id);
    if (!Number.isSafeInteger(videoId) || videoId <= 0 || ownerId !== -GROUP || !video.attachment) {
      throw new Error('VK_VIDEO_SAVE_UNCONFIRMED');
    }
    Object.assign(receipt, {
      status: 'video_api_accepted', videoId, videoOwnerId: ownerId, videoAttachment: video.attachment,
      videoURL: `https://vk.com/video${ownerId}_${videoId}`
    });
    await checkpoint(receipt);

    const thumb = await vkCall('video.getThumbUploadUrl', { owner_id: ownerId }, userToken);
    if (!thumb?.upload_url) throw new Error('VK_THUMB_UPLOAD_URL_MISSING');
    const thumbJSON = await uploadThumb(thumb.upload_url);
    if (!await vkCall('video.saveUploadedThumb', {
      owner_id: ownerId, thumb_json: thumbJSON, video_id: videoId, set_thumb: 1
    }, userToken)) throw new Error('VK_THUMB_SAVE_UNCONFIRMED');
    receipt.coverStatus = 'api_accepted';
    receipt.status = 'cover_api_accepted';
    await checkpoint(receipt);

    requirePublishWindow(request);
    receipt.status = 'wall_post_call_started';
    await checkpoint(receipt);
    const post = await publishWallPost({ text: request.caption, attachments: [video.attachment], publishAt: request.publishAt });
    const postId = Number(post?.post_id);
    if (!Number.isSafeInteger(postId) || postId <= 0) throw new Error('VK_WALL_POST_ID_UNCONFIRMED');
    Object.assign(receipt, {
      status: 'vk_api_accepted', wallPostId: postId, wallURL: `https://vk.com/wall-${GROUP}_${postId}`
    });
    await checkpoint(receipt);

    const readback = await verifyReadback(vkCall, receipt, groupToken, userToken, request);
    receipt.wallReadbackConfirmed = readback.wall;
    receipt.videoReadbackConfirmed = readback.video;
    receipt.status = readback.wall && readback.video ? 'scheduled_verified_by_vk' : 'vk_api_accepted_readback_partial';
    receipt.schedulingVerified = readback.wall && readback.video;
    await checkpoint(receipt);
  } catch (error) {
    receipt.failedAt = receipt.status;
    receipt.status = 'manual_reconciliation_required';
    receipt.error = safeCampaignStatus(error);
    try { await checkpoint(receipt); } catch { /* Earlier checkpoints remain in Git. */ }
    throw error;
  }
  if (receipt.status === 'vk_api_accepted_readback_partial') throw new Error('VK_READBACK_PARTIAL');
  console.log(`VK_SCHEDULE_VERIFIED;VIDEO_ID=${receipt.videoId};WALL_POST_ID=${receipt.wallPostId}`);
}

main().catch(error => {
  console.error('::error::LS_VK ' + safeCampaignStatus(error));
  process.exitCode = 1;
});
