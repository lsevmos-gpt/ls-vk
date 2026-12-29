import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {checkPhotoClient,verifyVkPublisherGroup,refreshVkRunnerAuthorization} from './vk-photo-refresh-lib.mjs'
const {JOB,PHOTOS='',MODE}=process.env
function check(ok,msg){if(!ok)throw Error(msg)}
check(/^[a-z0-9-]{5,60}$/.test(JOB),'Invalid request ID')
const {id,caption,images}=JSON.parse(readFileSync('requests/photos/'+JOB+'.json','utf8'))
check(id===JOB&&caption.trim()&&images.length>=1&&images.length<=10,'Invalid request')
const group_id=48198173,owner_id=-group_id
const attachments=PHOTOS?PHOTOS.split(','):[]
check(!PHOTOS||(attachments.length===images.length&&attachments.every(x=>/^photo-48198173_[0-9]+$/.test(x))),'Only community photos in approved order')
for(const {url,sha256} of images)check(/^[0-9a-f]{64}$/.test(sha256)&&url==='https://ls-social-media-bridge.ls-evmos.workers.dev/media/'+id+'/'+sha256+'.jpg','Check media source')
if(MODE==='validate')process.exit(0)
check(['check','publish','preflight'].includes(MODE),'Unknown mode')
async function media(image){
 const response=await fetch(image.url,{redirect:'error',signal:AbortSignal.timeout(30000)})
 check(response.ok,'Media unavailable')
 const bytes=new Uint8Array(await response.arrayBuffer())
 check(bytes[0]===255&&bytes[1]===216&&createHash('sha256').update(bytes).digest('hex')===image.sha256,'Image mismatch')
 return bytes
}
if(MODE==='preflight'){
 for(const image of images)await media(image)
 console.log('PHOTO_MEDIA_VERIFIED',id,images.length)
 const client=(process.env.VK_PHOTO_CLIENT_ID||'').trim()
 console.log('PHOTO_CLIENT',!client?'MISSING':client==='54806879'?'SHARED_BLOCKED':'CONFIGURED')
 console.log('PHOTO_PAIR',process.env.HAS_PAIR==='true'?'CONFIGURED':'MISSING')
 console.log('PHOTO_STANDALONE_KEY',process.env.HAS_PHOTO_KEY==='true'?'PRESENT':'ABSENT')
 console.log('PHOTO_WALL_KEY',process.env.HAS_WALL_KEY==='true'?'PRESENT':'ABSENT')
 await verifyVkPublisherGroup(process.env.VK_GROUP_TOKEN)
 const r=await (await fetch('https://api.vk.com/method/photos.getWallUploadServer',{method:'POST',redirect:'error',body:new URLSearchParams({group_id,access_token:process.env.VK_GROUP_TOKEN,v:'5.199'})})).json()
 console.log('PHOTO_GROUP_WALL_UPLOAD',r.response?.upload_url?'AVAILABLE':Number(r.error?.error_code)||'UNAVAILABLE')
 process.exit(0)
}
checkPhotoClient()
check(process.env.VK_PHOTO_REFRESH_TOKEN && process.env.VK_PHOTO_DEVICE_ID,'Photo authorization is not configured. Video credentials are separate.')
const community=process.env.VK_GROUP_TOKEN
await verifyVkPublisherGroup(community)
const token=await refreshVkRunnerAuthorization()
async function api(method,params){
 const r=await (await fetch('https://api.vk.com/method/'+method,{method:'POST',redirect:'error',body:new URLSearchParams({...params,v:'5.199',access_token:method==='wall.post'?community:token})})).json()
 if(r.error)throw Error(method+' VK '+Number(r.error.error_code)+(method==='photos.getWallUploadServer'?' Check photo permissions or use existing community photos. Do not repeat video-only login.':''))
 return r.response
}
async function duplicate(){
 for(const filter of ['owner','postponed']){
  const page=await api('wall.get',{owner_id,count:100,filter})
  check(Array.isArray(page?.items),'Cannot check wall')
  const match=page.items.find(x=>x.text?.trim()===caption.trim()||x.text?.startsWith(caption.split('\n')[0]))
  check(!(match&&filter==='postponed'),'Already scheduled, review before retry')
  if(match)return match
  if(filter==='postponed')check(page.count<=page.items.length,'Review additional scheduled posts')
 }
}
const prior=await duplicate()
if(prior){
 console.log('Existing post, no new publication',prior.id)
 check(prior.owner_id===owner_id&&prior.text===caption&&prior.attachments?.length===images.length&&prior.attachments.every(a=>a.type==='photo'),'Review existing post before retry')
 process.exit(0)
}
if(!PHOTOS){
 const mask=await api('account.getAppPermissions',{})
 console.log('Photo permission:',!!(mask&4))
 for(const image of images){
 const {upload_url}=await api('photos.getWallUploadServer',{group_id})
 const u=new URL(upload_url)
 check(u.protocol==='https:'&&/(^|\.)(vk\.com|vk\.ru|userapi\.com|vkuserphoto\.ru)$/.test(u.hostname),'Unexpected upload destination')
 
 const bytes=await media(image)
 if(MODE!=='publish') continue
 const body=new FormData()
 body.append('photo',new Blob([bytes],{type:'image/jpeg'}),'photo.jpg')
 const {photo,server,hash}=await (await fetch(u,{method:'POST',body,redirect:'error'})).json()
 check(hash&&photo&&photo!=='[]','No upload receipt')
 const [p]=await api('photos.saveWallPhoto',{group_id,photo,server,hash})
 check(Number.isSafeInteger(p.id)&&p.id>0&&Number.isSafeInteger(p.owner_id)&&p.owner_id!==0,'No photo ID')
 attachments.push('photo'+p.owner_id+'_'+p.id)
 }
}
if(MODE!=='publish')process.exit(0)
check(attachments.length===images.length&&new Set(attachments).size===images.length,'Photo count mismatch')
check(!(await duplicate()),'Duplicate detected')
const {post_id}=await api('wall.post',{owner_id,from_group:1,message:caption,attachments:attachments.join(','),guid:id})
check(Number.isSafeInteger(post_id)&&post_id>0,'Check wall before retrying')
console.log('Post ID',post_id)
const result=await api('wall.getById',{posts:owner_id+'_'+post_id})
const x=(result.items||result)[0]
check(x.id===post_id&&x.owner_id===owner_id&&x.text===caption&&x.attachments.map(a=>'photo'+a.photo.owner_id+'_'+a.photo.id).join(',')===attachments.join(','),'Verify manually before any retry')
console.log('Verified https://vk.com/wall'+owner_id+'_'+post_id)