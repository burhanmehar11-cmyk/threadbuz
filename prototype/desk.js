'use strict'
const $=id=>document.getElementById(id),dlg=$('window'),key='threadbuz.preview.v1',uid=()=>crypto.randomUUID(),esc=x=>String(x||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const g=(k,size=18)=>`<svg width="${size}" height="${size}" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" fill="none" aria-hidden="true">${icons[k]}</svg>`
const b=(cmd,body,id='',cls='',label='')=>`<button type="button" data-do="${cmd}" data-id="${esc(id)}" class="${cls}" ${label?'title="'+esc(label)+'" aria-label="'+esc(label)+'"':''}>${body}</button>`
const ic=(cmd,k,label,id,cls='')=>b(cmd,g(k),id,'icon '+cls,label),item=(k,label,cmd,id='')=>b(cmd,g(k)+esc(label),id,'option')
const short=n=>esc(n.trim().split(/\s+/).map(w=>w[0]).join('').slice(0,2).toUpperCase())
const names={maya:'Maya Chen',ayaan:'Ayaan Malik',zoe:'Zoe Williams',leo:'Leo Park',me:'Burhan Javed'},ids=Object.keys(names)
function seed(){
 const rooms=['announcements','general','sola-launch','design','marketing','client-updates','random'].map((id,i)=>({id,name:id,private:i===5,star:i===2,unread:({0:1,3:2})[i]||0}))
 ids.forEach(w=>rooms.push({id:w,dm:true}))
 const date=new Date();date.setHours(9,0,0,0)
 const m=(r,w,t,min,extra={})=>({r,w,t,id:r+min,time:+date+60000*min,...extra}),r='sola-launch'
 const posts=[m('announcements','zoe','The studio review has moved to Friday at 2 PM.',1),m('general','ayaan','Morning! What’s everyone working on today?',2),m('design','maya','The brand guide is ready for a final look.',4),m('design','zoe','I’ll check the type on mobile.',6),m('marketing','ayaan','Let’s lead with the citrus launch.',3),m('client-updates','me','Keeping internal account notes here.',5),m('random','leo','What’s on your studio playlist? 🎧',7),m('maya','maya','Can you take a look at the new launch creative?',11),m('ayaan','ayaan','The client likes the Friday launch date.',12),m('zoe','zoe','Let’s review the creative after lunch.',8),m('leo','leo','I have two more options for the headline.',10),m('me','me','Private notes and links go here.',9),
 m(r,'zoe','Good morning, team! ☀️ Can we get the final Sola assets ready for Friday?',12,{pin:true,react:{'🙌':3}}),
 m(r,'maya','Here’s the updated hero for the launch. I went a little bolder with the orange.',18,{img:'sola.png',filename:'Sola — Launch hero.png',react:{'🔥':5,'🧡':3}}),
 m(r,'ayaan','Love the citrus slices. Can we use this for the landing page too?',21,{root:r+18}),m(r,'maya','Definitely. I’ll export a wider crop for the site.',23,{root:r+18}),
 m(r,'leo','That color really pops. I’d keep the copy short: **A little sunshine in every sip.**',27,{react:{'👍':2}}),m(r,'ayaan','@Burhan can you review the creative before we send it to the client?',35)]
 return {rooms,posts,names,room:r,team:'Northstar Studio',reviews:[],drafts:{},dark:false,compact:false,status:''}
}
let d=seed(),dirty=false
try{d=JSON.parse(localStorage.getItem(key))||d}catch{}
let tab='Messages',thread='',hist=[d.room],at=0,fold=new Set(),target='',pending={},timer,opened=false
const room=()=>d.rooms.find(r=>r.id===d.room),post=id=>d.posts.find(p=>p.id===id),person=w=>d.names[w],title=r=>r.dm?person(r.id):'#'+r.name
const av=(w,n=38,dot=false)=>`<span title="${esc(person(w))}" style="width:${n}px;height:${n}px;font-size:${n*.37}px" class="ava a${ids.indexOf(w)}">${w==='me'?short(person(w)):''}${dot?'<i class="'+(w==='leo'?'away':'')+'"></i>':''}</span>`
const fmt=t=>new Date(t).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'}),date=t=>new Date(t).toDateString()===new Date().toDateString()?'Today':new Date(t).toLocaleDateString()
const roomIcon=r=>r.dm?av(r.id,22,true):g(r.private?'LockKeyhole':'Hash',17)
const rich=t=>esc(t).replace(/\*\*([^\n*]+)\*\*/g,'<b>$1</b>').replace(/_([^\n_]+)_/g,'<i>$1</i>').replace(/~([^\n~]+)~/g,'<s>$1</s>').replace(/`([^`\n]+)`/g,'<code>$1</code>').replace(/(@\w+)/g,'<mark>$1</mark>')
const emojis=['👍','🙌','❤️','🔥','👀','✅','😂','👏','🎉','🚀','😊','🙏']
function notify(t){clearTimeout(timer);$('toast').textContent=t;$('toast').hidden=false;timer=setTimeout(()=>$('toast').hidden=true,3200)}
function save(){try{localStorage.setItem(key,JSON.stringify(d));dirty=false}catch{dirty=true;notify('Storage full or unavailable. Export before leaving.')}}
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=''}})
window.addEventListener('storage',e=>{if(e.key===key&&e.newValue&&!dirty){const n=JSON.parse(e.newValue);if(n.rooms.some(r=>r.id===d.room))n.room=d.room;d=n;render()}})
function rail(k,label,action,id='',on=false,num=0){return b(action,`<span>${g(k,22)}${num?'<i>'+num+'</i>':''}</span>${label}`,id,on?'sel':'',label)}
function row(r){return b('room',roomIcon(r)+'<span>'+esc(r.dm?person(r.id):r.name)+(r.id==='me'?' (you)':'')+'</span>'+(r.unread?'<b>'+r.unread+'</b>':''),r.id,'channel '+(r.id===d.room&&local()?'selected ':'')+(r.unread?'unread':''))}
function group(label,isDM){
 return `<div class="group"><div class="caption">${b('fold',g(fold.has(label)?'ChevronRight':'ChevronDown',16)+label,label)}${ic(isDM?'dm':'create','Plus',isDM?'New direct message':'New channel')}</div>${fold.has(label)?'':d.rooms.filter(r=>!!r.dm===isDM).map(row).join('')}</div>`
}
function tabs(){return ['Messages','Files','Pins',...(room().dm?[]:['Reviews'])]}
function local(){return tabs().includes(tab)}
function draw(p,side=false){
 const rr=d.posts.filter(x=>x.root===p.id), reactions=Object.entries(p.react||{}).filter(([,n])=>n>0),v=d.reviews.find(v=>v.src===p.id)
 return `<article id="${side?'reply':'message'}-${p.id}">
 ${b('profile',av(p.w,side||d.compact?31:39),p.w,'portrait','Profile of '+person(p.w))}
 <div class="body"><div class="by">${b('profile',esc(person(p.w)),p.w)}<time>${fmt(p.time)}${p.edited?' · edited':''}</time>${p.saved?g('BookmarkCheck',14):''}</div>
 <div class="copy">${rich(p.t)}</div>
 ${p.img?b('image',esc(p.filename)+g('ChevronDown',13),p.id,'filelink')+b('image','<img alt="'+esc(p.filename)+'" src="'+esc(p.img)+'">',p.id,'art','Open image'):''}
 <div class="pills">${reactions.map(([e,n])=>b('react',e+' <span>'+n+'</span>',p.id+':'+e,p.mine?.includes(e)?'mine':'')).join('')}${reactions.length?b('reactions',g('Smile',15),p.id,'','Add emoji'):''}${v?b('decision',g('ClipboardCheck',14)+'v'+v.ver+' · '+v.state,v.id):''}</div>
 ${rr.length&&!side?b('thread',[...new Set(rr.map(x=>x.w))].slice(0,3).map(w=>av(w,21)).join('')+`<b>${rr.length} ${rr.length===1?'reply':'replies'}</b><small>Last reply ${fmt(rr.at(-1).time)}</small>`,p.id,'replies'):''}</div>
 <div class="actions">${ic('reactions','Smile','Add reaction',p.id)}${side?'':ic('thread','MessageSquare','Reply in thread',p.id)}${ic('bookmark','Bookmark',p.saved?'Remove from Later':'Save for later',p.id,p.saved?'active':'')}${ic('options','Ellipsis','Message options',p.id)}</div></article>`
}
function compose(k,side=false){
 const a=pending[k]
 return `<div class="composer" data-for="${k}"><div class="tools bar" ${side?'hidden':''}>${[['Bold','**'],['Italic','_'],['Strikethrough','~'],['CodeXml','`'],['List','• '],['Link2','https://']].map(([i,v])=>ic('insert',i,i,v)).join('')}</div>
 <textarea aria-label="${side?'Reply':'Message'}" id="draft-${k}" rows="1" maxlength="4000" placeholder="${side?'Reply…':'Message '+esc(title(room()))}">${esc(d.drafts[k])}</textarea>
 ${a?'<div class="attached">'+g('FileImage')+esc(a.filename)+ic('detach','X','Remove image',k)+'</div>':''}
 <div class="bar bottom">${ic('upload','Plus','Attach image',k)}${ic('format','Type','Formatting',k,side?'':'active')}${ic('emoji','Smile','Emoji',k)}${ic('mention','AtSign','Mention',k)}
 <button class="send" data-do="submit" data-id="${k}" aria-label="${side?'Send reply':'Send message'}" ${d.drafts[k]?.trim()||a?'':'disabled'}>${g('SendHorizontal')}</button></div></div>`
}

function result(p){return b('jump',av(p.w,32)+`<span><b>${esc(person(p.w))}</b><small>${esc(title(d.rooms.find(r=>r.id===p.r)))} · ${date(p.time)} ${fmt(p.time)}</small><span>${esc(p.t||p.filename)}</span></span>`,p.id,'result')}
function collection(){
 let list=[],empty='Updates will appear here.'
 if(tab==='Pins'){list=d.posts.filter(p=>p.r===d.room&&p.pin).map(result);empty='Use message options to pin something.'}
 if(tab==='Later'){list=d.posts.filter(p=>p.saved).map(result);empty='Bookmark a message to find it here.'}
 if(tab==='Activity')list=d.posts.filter(p=>p.w!=='me'&&(p.t.includes('@')||p.root||d.rooms.find(r=>r.id===p.r).unread)).reverse().map(result)
 if(tab==='Threads')list=d.posts.filter(p=>d.posts.some(r=>r.root===p.id)).map(p=>item('MessageCircle',p.t||p.filename,'thread',p.id))
 if(tab==='Drafts')list=Object.keys(d.drafts).filter(k=>d.drafts[k]?.trim()).map(k=>item('PenLine',d.drafts[k].slice(0,75),'draft',k))
 if(tab==='Starred')list=d.rooms.filter(r=>r.star).map(r=>item('Star',title(r),'room',r.id))
 if(tab.endsWith('iles'))list=d.posts.filter(p=>p.img&&(tab==='All files'||p.r===d.room)).map(p=>b('image','<img src="'+esc(p.img)+'" alt="">'+esc(p.filename),p.id,'result'))
 if(tab.endsWith('eviews')){
 list=d.reviews.filter(v=>tab==='All reviews'||post(v.src)?.r===d.room).map(v=>item('ClipboardCheck','v'+v.ver+' · '+v.state+' — '+v.text.slice(0,72),'decision',v.id))
 empty='Choose Request review from a channel message to preview a version.'
 }
 return '<div class="items">'+(list.join('')||`<div class="empty">${g('MessageSquareText',34)}<h3>No ${tab.toLowerCase()} yet</h3>${empty}</div>`)+'</div>'
}
function render(bottom=false){
 const r=room(),members=r.dm?[...new Set(['me',r.id])]:r.private?['me']:ids,roots=d.posts.filter(p=>p.r===d.room&&!p.root),active=post(thread),old=$('feed')?.scrollTop||0,oldSide=$('conversation')?.scrollTop||0,sy=$('channels')?.scrollTop||0
 document.documentElement.className=d.dark?'dark':''
 $('app').className=(opened?'expanded ':'')+(active?'opened ':'')+(d.compact?'compact':'')
 $('app').innerHTML=`<div class="top">${b('settings','<img src="../brand/ThreadBuz.svg" alt="">ThreadBuz','','brand','Workspace settings')}${b('drawer',g('Menu',23),'','mobile','Show sidebar')}
 <div class="searchbar"><button data-do="back" aria-label="Back" ${at===0?'disabled':''}>${g('ArrowLeft')}</button><button data-do="next" aria-label="Forward" ${at===hist.length-1?'disabled':''}>${g('ArrowRight')}</button>${ic('history','History','History')}${b('search',g('Search')+'<span>Search '+esc(d.team)+'</span><kbd>⌘ K</kbd>','','find','Search workspace')}</div>${ic('help','CircleHelp','Help')}</div>
 ${opened?b('drawer','','','backdrop','Dismiss navigation'):''}
 <nav>${b('settings',short(d.team),'','ws',d.team)}${rail('House','Home','room',d.room,local()&&!r.dm)}${rail('MessagesSquare','DMs','dm','',r.dm&&local())}${rail('Bell','Activity','tab','Activity',tab==='Activity',d.rooms.reduce((s,r)=>s+(r.unread||0),0))}${rail('File','Files','tab','All files',tab==='All files')}${rail('Bookmark','Later','tab','Later',tab==='Later')}${rail('Ellipsis','More','more')}<div class="push"></div>${b('create',g('Plus',21),'','round','Create a channel')}${b('profile',av('me',37,true),'me','self','Your profile')}</nav>
 <aside><div class="workspace">${b('settings','<b>'+esc(d.team)+'</b>'+g('ChevronDown',16))}${ic('search','SquarePen','New message')}</div>
 <div id="channels">${[['Threads','MessageSquareText'],['Drafts','SquarePen'],['All reviews','ClipboardCheck']].map(([t,i])=>b('tab',g(i)+t,t,'channel '+(t===tab?'selected':''))).join('')}
 <hr>${group('Channels',false)}${b('create',g('Plus')+'Add channels','','channel add')}${group('Direct messages',true)}</div>
 ${b('settings',g('Settings2',17)+'Preferences','','prefs')}</aside>
 <main><header>${local()?ic('star','Star',r.star?'Unstar':'Star','',r.star?'active':'')+b('details',roomIcon(r)+'<span>'+esc(r.dm?title(r):r.name)+'</span>'+g('ChevronDown',16),'','heading','Channel details')+'<div class="push"></div>'+b('members',members.filter(w=>w!=='me').slice(0,3).map(w=>av(w,24)).join('')+members.length,'','members','Members')+ic('search','Search','Find a message')+ic('details','Ellipsis','Conversation options'):'<h2>'+tab+'</h2><div class="push"></div>'+ic('room','X','Back to messages',r.id)}</header>
 ${local()?'<div class="tabs">'+tabs().map((t,i)=>b('tab',g(['MessageCircle','File','Pin','ClipboardCheck'][i],16)+t,t,tab===t?'chosen':'')).join('')+'</div>':''}
 <div id="feed" class="timeline">${tab==='Messages'?(roots.map((p,i)=>(i===0||date(p.time)!==date(roots[i-1].time)?'<div class="date"><span>'+date(p.time)+'</span></div>':'')+draw(p)).join('')||'<div class="empty"><h3>'+esc(title(r))+'</h3>Send the first message in this conversation.</div>'):collection()}</div>
 ${tab==='Messages'?compose(d.room):''}</main>
 ${active?`<section class="thread"><header><h2>Thread</h2><small>${esc(title(r))}</small><div class="push"></div>${ic('closeThread','X','Close thread')}</header><div class="timeline" id="conversation">${draw(active,true)}<div class="count">${d.posts.filter(p=>p.root===thread).length} replies</div>${d.posts.filter(p=>p.root===thread).map(p=>draw(p,true)).join('')}</div>${compose(thread,true)}</section>`:''}`
 $('channels').scrollTop=sy;$('feed').scrollTop=bottom?$('feed').scrollHeight:old
 if($('conversation'))$('conversation').scrollTop=bottom?$('conversation').scrollHeight:oldSide
}
function openBox(name,body){
 dlg.innerHTML='<section><header><h2>'+esc(name)+'</h2>'+ic('close','X','Close')+'</header>'+body+'</section>'
 if(!dlg.open)dlg.showModal()
 dlg.querySelector('input,textarea')?.focus()
}
function search(dm){
 openBox(dm?'Direct messages':'Search','<input id="find" placeholder="Find people, messages or channels"><div id="results"></div>')
 const run=()=>{const t=$('find').value.toLowerCase(),r=d.rooms.filter(r=>(!dm||r.dm)&&title(r).toLowerCase().includes(t)).map(r=>b('room',roomIcon(r)+esc(title(r)),r.id,'option'))
 if(t&&!dm)r.push(...d.posts.filter(p=>(p.t+' '+(p.filename||'')).toLowerCase().includes(t)).reverse().map(result))
 $('results').innerHTML=r.join('')||'<p>No matches found.</p>'}
 $('find').oninput=run;$('find').onkeydown=e=>{if(e.key==='Enter')$('results').querySelector('button')?.click()};run()
}
function edit(title,value,run,extra='',long=false){
 openBox(title,`<form>${extra}${long?'<textarea id="edit" required maxlength="4000">'+esc(value)+'</textarea>':'<input id="edit" required maxlength="64" placeholder="'+esc(title)+'" value="'+esc(value)+'">'}<div class="buttons">${b('close','Cancel')}<button class="primary">${long?'Save':'Confirm'}</button></div><small id="error"></small></form>`)
 dlg.querySelector('form').onsubmit=e=>{e.preventDefault();const t=$('edit').value.trim();if(!t){$('error').textContent='Enter a value.';return}
 const result=run(t);if(typeof result==='string'){$('error').textContent=result;return}
 dlg.close();save();render();if(typeof result==='function')result()}
}
function navigate(id,record=true){
 d.room=id;thread='';opened=false;tab='Messages';room().unread=0
 if(record&&id!==hist[at]){hist=hist.slice(0,at+1).concat(id);at++}
 dlg.close();save();render(true)
}
function send(k){
 const t=(d.drafts[k]||'').trim();if(!t&&!pending[k])return
 d.posts.push({id:uid(),r:post(k)?.r||k,root:post(k)?k:undefined,w:'me',t,time:Date.now(),...pending[k]})
 delete pending[k];delete d.drafts[k];save();render(true);$('draft-'+k)?.focus()
}
function decision(v){
 const live=d.reviews.find(x=>x.src===v.src)===v
 openBox('Review · Version '+v.ver,'<p>Private rehearsal · No email sent</p>'+(v.img?'<img class="large" src="'+esc(v.img)+'" alt="Review image">':'')+'<p class="copy">'+esc(v.text)+'</p><b>'+esc(v.state)+'</b> · '+date(v.time)+' '+fmt(v.time)+(!live?'<p>Superseded by a newer version.</p>'+esc(v.note):v.state==='Waiting'?'<textarea id="feedback" placeholder="Feedback (required to request changes)"></textarea><div class="buttons">'+b('request','Request changes',v.id)+b('approve','Approve',v.id,'primary')+'</div><small id="error"></small>':'<p>'+esc(v.note)+'</p>'+item('PenLine','Prepare next version','review',v.src)))
}
function insert(k,t,end=''){
 const el=$('draft-'+k);if(!el)return
 const {selectionStart:i,selectionEnd:j}=el
 el.setRangeText(t+el.value.slice(i,j)+end,i,j,'end');el.setSelectionRange(i+t.length,j+t.length);el.dispatchEvent(new Event('input',{bubbles:true}));el.focus()
}
document.addEventListener('input',e=>{
 const el=e.target,k=el.closest('.composer')?.dataset.for
 if(k){d.drafts[k]=el.value;el.closest('.composer').querySelector('.send').disabled=!el.value.trim()&&!pending[k];save()}
})
document.addEventListener('keydown',e=>{
 if((e.metaKey||e.ctrlKey)&&e.key==='k'){e.preventDefault();search(false);return}
 if(dlg.open)return
 if(e.key==='Escape'){thread='';opened=false;render()}
 if(e.target.closest('.composer')&&e.target.tagName==='TEXTAREA'&&e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();send(e.target.closest('.composer').dataset.for)}
})
$('file').onchange=async e=>{
 const f=e.target.files[0],k=target;e.target.value='';if(!f)return
 if(!['image/jpeg','image/png','image/webp'].includes(f.type)||f.size>1048576)return notify('Choose a PNG, JPEG or WebP under 1 MB.')
 const reader=new FileReader();reader.onload=()=>{pending[k]={img:reader.result,filename:f.name};render()};reader.readAsDataURL(f)
}

document.addEventListener('click',e=>{
 if(e.target===dlg){dlg.close();return}
 const el=e.target.closest('button[data-do]');if(!el)return
 const {do:cmd,id:k=''}=el.dataset,p=post(k),r=room(),v=d.reviews.find(x=>x.id===k)
 function finish(){dlg.close();save();render()}
 function settings(){openBox('Preferences','<p><b>ThreadBuz</b> · Private preview</p>'+item('PenLine',d.team,'name')+item('UserRound','Edit your name','myname')+item(d.dark?'Sun':'Moon',d.dark?'Use light mode':'Use dark mode','theme')+item('ListFilter',d.compact?'Comfortable spacing':'Compact spacing','compact')+item('Download','Export messages and reviews','export')+'<p class="sub">Sample teammates. Messages and review decisions stay in this browser. No external delivery.</p>')}
 switch(cmd){
 case 'close':dlg.close();return
 case 'drawer':opened=!opened;render();return
 case 'fold':fold.has(k)?fold.delete(k):fold.add(k);render();return
 case 'room':navigate(k);return
 case 'tab':tab=k;thread='';opened=false;dlg.close();render();$('feed').scrollTop=0;return
 case 'back':if(at)navigate(hist[--at],false);return
 case 'next':if(at<hist.length-1)navigate(hist[++at],false);return
 case 'history':return openBox('History',[...new Set(hist)].reverse().map(i=>item('History',title(d.rooms.find(r=>r.id===i)),'room',i)).join(''))
 case 'help':return openBox('Help & shortcuts','<p>Ctrl or ⌘ K opens search. Enter sends a message and Shift+Enter adds a new line. Escape closes the active panel.</p><p>Choose an image and Request review to try the decision flow. Open the message menu to pin, save or reply.</p><p>Only you can use this sample workspace. All changes stay in this browser. No external invitations, messages or emails are sent. Use test data only.</p>')
 case 'dm':case 'search':return search(cmd==='dm')
 case 'settings':return settings()
 case 'theme':d.dark=!d.dark;save();render();return settings()
 case 'compact':d.compact=!d.compact;save();render();return settings()
 case 'name':return edit('Workspace name',d.team,t=>{d.team=t})
 case 'myname':return edit('Display name',person('me'),t=>{d.names.me=t})
 case 'status':return edit('Update status',d.status,t=>{d.status=t})
 case 'export':{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(d,null,2)],{type:'application/json'}));a.download='ThreadBuz-data.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);return}
 case 'profile':return openBox(person(k),'<div class="person">'+av(k,60,true)+esc(k==='me'?d.status||'Workspace owner':'Sample teammate')+'</div>'+item('MessageCircle','Message','room',k)+(k==='me'?item('Smile','Set status','status')+item('Settings2','Preferences','settings'):''))
 case 'members':return openBox('Members',(r.dm?[...new Set(['me',r.id])]:r.private?['me']:ids).map(w=>b('profile',av(w,30)+esc(person(w)),w,'option')).join('')+'<small>Sample workspace</small>')
 case 'more':return openBox('More',item('ClipboardCheck','All reviews','tab','All reviews')+item('Star','Starred conversations','tab','Starred')+item('Hash','Browse conversations','search')+item('Settings2','Preferences','settings')+item('CircleHelp','Help & shortcuts','help'))
 case 'create':return edit('New channel','',t=>{
 const name=t.toLowerCase().replace(/\s+/g,'-').replace(/[^a-z0-9_-]/g,'')
 if(!name||d.rooms.some(x=>x.name===name))return 'Choose a unique name using letters and numbers.'
 const id=uid();d.rooms.push({id,name,private:$('private').checked});return ()=>navigate(id)
 },'<label><input id="private" type="checkbox"> Private channel</label>')
 case 'star':r.star=!r.star;break
 case 'details':return openBox(title(r),'<p>'+esc(r.topic||'No topic yet')+'</p>'+item('PenLine','Edit topic','topic')+item('Users','Members','members')+item('Star',r.star?'Unstar conversation':'Star conversation','star')+item('Pin','View pins','tab','Pins'))
 case 'topic':return edit('Set topic',r.topic,t=>{r.topic=t})
 case 'thread':case 'draft':case 'jump':{
 navigate(p?.r||k);if(cmd==='thread'||cmd==='draft'&&p)thread=p.root||k;else thread=p?.root||'';render()
 if(cmd==='jump'){const node=$((p.root?'reply-':'message-')+k);node?.scrollIntoView({block:'center'});node?.animate([{backgroundColor:'#b799ff66'},{backgroundColor:'transparent'}],1600)}
 else $('draft-'+(thread||d.room))?.focus();return}
 case 'closeThread':thread='';render();return
 case 'options':return openBox('Message options',item('MessageSquare','Reply in thread','thread',k)+item('Smile','React','reactions',k)+item('Bookmark',p.saved?'Remove from Later':'Save for later','bookmark',k)+item('Pin',p.pin?'Unpin message':'Pin message','pin',k)+(!r.dm&&!p.removed?item('ClipboardCheck','Request review','review',k):'')+(p.w==='me'&&!p.removed?item('PenLine','Edit message','edit',k)+item('Trash2','Delete message','delete',k):''))
 case 'bookmark':p.saved=!p.saved;notify(p.saved?'Saved for later':'Removed from Later');break
 case 'pin':p.pin=!p.pin;notify(p.pin?'Pinned':'Unpinned');break
 case 'edit':return edit('Edit message',p.t,t=>{p.t=t;p.edited=true},'',true)
 case 'delete':return openBox('Remove message?','<p>Replies and submitted reviews will remain.</p>'+b('remove','Remove message',k,'primary'))
 case 'remove':Object.assign(p,{t:'Message removed',img:null,filename:null,removed:true,saved:false,pin:false,react:{}});break
 case 'image':return openBox('Image preview','<img class="large" alt="Selected creative" src="'+esc(p.img)+'"><p>'+esc(p.filename)+'</p><a class="option" download="'+esc(p.filename)+'" href="'+esc(p.img)+'">'+g('Download')+'Download image</a>'+(!d.rooms.find(r=>r.id===p.r).dm?item('ClipboardCheck','Request review','review',p.id):''))
 case 'review':{
 const prior=d.reviews.filter(x=>x.src===p.id)
 return edit('Request review',prior[0]?.text||p.t,t=>{
 const x={id:uid(),text:t,img:p.img,src:p.id,ver:prior.length+1,state:'Waiting',time:Date.now()};d.reviews.unshift(x);return ()=>decision(x)
 },'<p>Only this caption and image enter the review. No client will be contacted.</p>'+(p.img?'<img class="large" alt="Creative" src="'+esc(p.img)+'">':''),true)}
 case 'decision':return decision(v)
 case 'approve':case 'request':
 if(!v||v.state!=='Waiting'||d.reviews.find(x=>x.src===v.src)!==v){dlg.close();notify('This version is no longer open.');return}
 if(cmd==='request'&&!$('feedback').value.trim()){$('error').textContent='Add a comment explaining the change.';return}
 v.state=cmd==='approve'?'Approved':'Changes requested';v.time=Date.now();v.note=$('feedback').value.trim();notify('Decision saved to Reviews');break
 case 'submit':return send(k)
 case 'format':{let tools=el.closest('.composer').querySelector('.tools');tools.hidden=!tools.hidden;el.classList.toggle('active');return}
 case 'insert':return insert(el.closest('.composer').dataset.for,k,['• ','https://'].includes(k)?'':k)
 case 'upload':target=k;$('file').click();return
 case 'detach':delete pending[k];render();return
 case 'emoji':case 'reactions':return openBox(cmd==='emoji'?'Emoji':'React','<div class="emojis">'+emojis.map(em=>b(cmd==='emoji'?'add':'react',em,k+':'+em)).join('')+'</div>')
 case 'mention':return openBox('Mention',ids.map(w=>b('add',av(w,28)+esc(person(w)),k+':@'+person(w).split(' ')[0]+' ','option')).join(''))
 case 'add':{dlg.close();const i=k.indexOf(':');insert(k.slice(0,i),k.slice(i+1));return}
 case 'react':{const [id,em]=k.split(':'),m=post(id);m.mine??=[];m.react??={};const on=m.mine.includes(em);m.mine=on?m.mine.filter(x=>x!==em):[...m.mine,em];m.react[em]=(m.react[em]||0)+(on?-1:1);break}
 default:return
 }
 finish()
})
render()
if(d.posts.some(x=>x.w==='me'&&x.r===d.room&&x.id.includes('-')))requestAnimationFrame(()=>$('feed').scrollTop=$('feed').scrollHeight)

