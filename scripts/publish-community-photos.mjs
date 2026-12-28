import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {verifyVkPublisherGroup,refreshVkRunnerAuthorization} from './vk-photo-refresh-lib.mjs'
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
check(process.env.VK_PHOTO_REFRESH_TOKEN && process.env.VK_PHOTO_DEVICE_ID,'Photo authorization is not configured. Video credentials are separate.')
const community=process.env.VK_GROUP_TOKEN
await verifyVkPublisherGroup(community)
const token=await refreshVkRunnerAuthorization()
async function api(method,params){
 const r=await (await fetch('https://api.vk.com/method/'+method,{method:'POST',body:new URLSearchParams({...params,v:'5.199',access_token:method==='wall.post'?community:token})})).json()
 if(r.error)throw Error(method+' VK '+Number(r.error.error_code)+(method==='photos.getWallUploadServer'?' Check photo permissions or use existing community photos. Do not repeat video-only login.':''))
 return r.response
}
const duplicate=async()=> (await api('wall.get',{owner_id,count:100,filter:'owner'})).items.find(x=>x.text.trim()===caption.trim()||x.text.startsWith(caption.split('\n')[0])&&x.text.includes(caption.slice(0,100)))
check(['publish','check'].includes(MODE),'Unknown mode')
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
 
 const bytes=new Uint8Array(await (await fetch(image.url,{redirect:"error"})).arrayBuffer())
 check(createHash('sha256').update(bytes).digest('hex')===image.sha256,'Image mismatch')
 if(MODE!=='publish') continue
 const body=new FormData()
 body.append('photo',new Blob([bytes],{type:'image/jpeg'}),'photo.jpg')
 const {photo,server,hash}=await (await fetch(u,{method:'POST',body,redirect:'error'})).json()
 check(hash&&photo&&photo!=='[]','No upload receipt')
 const [p]=await api('photos.saveWallPhoto',{group_id,photo,server,hash})
 check(p.id&&p.owner_id,'No photo ID')
 attachments.push('photo'+p.owner_id+'_'+p.id)
 }
}
if(MODE!=='publish')process.exit(0)
check(!(await duplicate()),'Duplicate detected')
const {post_id}=await api('wall.post',{owner_id,from_group:1,message:caption,attachments:attachments.join(','),guid:id})
check(Number.isSafeInteger(post_id)&&post_id>0,'Check wall before retrying')
console.log('Post ID',post_id)
const result=await api('wall.getById',{posts:owner_id+'_'+post_id})
const x=(result.items||result)[0]
check(x.id===post_id&&x.owner_id===owner_id&&x.text===caption&&x.attachments.map(a=>'photo'+a.photo.owner_id+'_'+a.photo.id).join(',')===attachments.join(','),'Verify manually before any retry')
console.log('Verified https://vk.com/wall'+owner_id+'_'+post_id)