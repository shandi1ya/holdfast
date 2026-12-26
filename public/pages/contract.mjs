export function mount({skeleton,Api,$,ic,esc,S,loadMe,shell,modal,toast,rs,setMeta,APP_DESC,nextSteps,cchip,strip,moneyKey,fmtDay,first,initials,trust,DAY,ring,left,fmtDate,seg,safeUrl,$$,navigation,current,openFile,busy,uploadInput,moves,go,find,canChange,starsHtml,blockToggle,reportModal,splitBar}, ...args) {
  /* ---------------- contract page ---------------- */
  function renderContract(id, asAdmin) {
    skeleton();
    Api.call('GET', asAdmin ? '/api/admin/contracts/' + id : '/api/contracts/' + id).then(function (r) { if(current()) drawContract(r.contract); })
      .catch(function (e) { if(!current()) return; $('#content').innerHTML = '<div class="crumbs"><a href="#">Contracts</a></div><div class="err">' + ic('alert') + '<span>' + esc(e.message) + '</span></div>'; });
  }
  function doAction(c, body, msg) {
    if (window.crypto?.randomUUID) body.requestId=crypto.randomUUID();
    S.flash = body.milestoneId || (body.action === 'fund' ? c.nextToFund : null);
    return Api.call('POST', '/api/contracts/' + c.id + '/action', body).then(function (r) {
      return loadMe().then(function () {
        if(!current()) return msg;
        var y = window.scrollY;
        shell('contract'); drawContract(r.contract); window.scrollTo(0, y);
        return msg;
      });
    });
  }
  function defaultOpen(c) {
    var o = {};
    c.milestones.forEach(function (m) { if (['funded', 'revision', 'submitted', 'disputed'].indexOf(m.status) >= 0 || m.id === c.nextToFund) o[m.id] = true; });
    if (!Object.keys(o).length && c.milestones.length) o[c.milestones[c.milestones.length - 1].id] = true;
    return o;
  }

  var pages = {};
  async function reviewPreview(el,c,m,sb) {
    var page=pages[sb.id] || 1, pdf, image, total=1;
    var canPin=['client','freelancer'].includes(c.myRole) && ['submitted','revision'].includes(m.status) && !c.pause;
    var send=(action,data)=>doAction(c,Object.assign({action,milestoneId:m.id,versionId:sb.id,page},data),'Feedback updated');
    el.innerHTML='<div class="skel review-loading" role="status">Loading review copy…</div>';
    try {
      var bytes;
      if (Api.mode==='local') {
        var r=await Api.call('GET','/api/files/'+sb.previewFile.id);
        bytes=Uint8Array.from(atob(r.file.data),x=>x.charCodeAt(0));
      } else {
        var res=await fetch('/api/files/'+sb.previewFile.id+'/raw',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(90000)});
        if(!res.ok) throw Error('Unavailable');
        bytes=new Uint8Array(await res.arrayBuffer());
      }
      if(sb.previewFile.type==='application/pdf'){
        var lib=await import(new URL('vendor/pdf.min.mjs',document.baseURI).href);
        lib.GlobalWorkerOptions.workerSrc=new URL('vendor/pdf.worker.min.mjs',document.baseURI).href;
        pdf=await lib.getDocument({data:bytes,isEvalSupported:false,disableFontFace:true,enableXfa:false,maxImageSize:16000000}).promise;
        total=pdf.numPages;
      } else image=await createImageBitmap(new Blob([bytes],{type:sb.previewFile.type}));
      if(!el.isConnected) return;
      el.innerHTML='<div class="row pager"></div><div class="proof"><canvas tabindex="0" role="img" aria-label="Review copy"></canvas></div><div class="comments"></div>';
      var canvas=$('canvas',el), ctx=canvas.getContext('2d');
      if(pdf) {
        var sheet=await pdf.getPage(page), box=sheet.getViewport({scale:1});
        var viewport=sheet.getViewport({scale:1200/Math.max(box.width,box.height)});
        canvas.width=viewport.width;canvas.height=viewport.height;
        await sheet.render({canvasContext:ctx,viewport}).promise;
      } else {
        var scale=Math.min(1,1200/Math.max(image.width,image.height));
        canvas.width=image.width*scale;canvas.height=image.height*scale;
        ctx.drawImage(image,0,0,canvas.width,canvas.height);
      }
      ctx.font='bold '+Math.max(10,Math.floor(canvas.width/34))+'px sans-serif';
      ctx.textAlign='center';ctx.fillStyle='rgba(255,255,255,.62)';ctx.shadowColor='#111';ctx.shadowBlur=3;
      ctx.fillText('HOLDFAST   /   REVIEW COPY',canvas.width/2,canvas.height*.93);
      if(total>1) {
        $('.pager',el).innerHTML='<button class="btn sm" data-prev>Previous</button><span>Page '+page+' of '+total+'</span><button class="btn sm" data-next>Next</button>';
        for (let offset of [-1,1]) {
          let b=$(offset===1?'[data-next]':'[data-prev]',el);
          b.disabled=page+offset<1||page+offset>total;
          b.onclick=()=>{pages[sb.id]=page+offset;reviewPreview(el,c,m,sb);};
        }
      }
      if(canPin) {
        function pin(x,y) {
          modal({title:'Feedback on page '+page,body:'<label>Comment<textarea name="comment" maxlength="600"></textarea></label>',confirm:'Add pin',onConfirm:f=>send('pin',{text:f.comment.value,x,y})});
        }
        canvas.style.cursor='crosshair';canvas.setAttribute('aria-label','Click to pin feedback or press Enter for a centre pin');
        canvas.onclick=e=>{var b=canvas.getBoundingClientRect();pin((e.clientX-b.left)/b.width,(e.clientY-b.top)/b.height);};
        canvas.onkeydown=e=>{if(e.key==='Enter')pin(.5,.5);};
      }
      sb.pins.filter(p=>p.page===page).forEach((p,i)=>{
        $('.proof',el).insertAdjacentHTML('beforeend','<span class="pin '+(p.resolved?'done':'')+'" style="left:'+p.x*100+'%;top:'+p.y*100+'%">'+(i+1)+'</span>');
        var item=document.createElement('div');
        item.innerHTML='<b>'+(i+1)+' · '+(p.resolved?'Resolved':'Open')+'</b> '+esc(p.text)+(canPin?' <button class="btn sm">'+(p.resolved?'Reopen':'Resolve')+'</button>':'');
        if(canPin) $('button',item).onclick=()=>send('resolvePin',{pinId:p.id,resolved:!p.resolved}).catch(e=>toast(e.message,true));
        $('.comments',el).appendChild(item);
      });
    } catch(e){el.textContent='Preview unavailable. Open the review copy above or ask for another format.';}
    finally {image?.close();if(pdf) await pdf.destroy();}
  }
  function workspace(c) {
    var tab=S.tab[c.id] || 'overview', party=canChange(c) && !c.changeRequest && !c.pause;
    var tabs={overview:'Overview',milestones:'Milestones',messages:'Messages',files:'Files',payments:'Payments',changes:'Agreement',log:'Activity'};
    var nav='<nav aria-label="Contract" class="workspace">'+Object.entries(tabs).map(([id,label])=>
      '<button data-tab="'+id+'" '+(id===tab?'aria-current="page"':'')+'>'+label+(id==='messages' && c.messages.length?' · '+c.messages.length:'')+'</button>').join('')+'</nav>';
    var html='';
    if(tab==='overview'||tab==='milestones'){
      var working=c.milestones.some(m=>['funded','revision'].includes(m.status)) && !c.milestones.some(m=>['disputed','submitted'].includes(m.status));
      var controls=party?'<div class="row">'+(working?'<button class="btn sm" data-a="pause">Request pause</button>'+(c.myRole==='freelancer'?'<button class="btn sm" data-a="blocked">Waiting on client</button>':''):'')+'<button class="btn sm" data-a="proposeChange">Propose a change</button></div>':'';
      html='<div><div class="sec"><h2>Milestones</h2>'+controls+'</div><div class="ms-list">'+c.milestones.map(m=>msHtml(c,m)).join('')+'</div>'+reviewsHtml(c)+'</div>';
      if(tab==='overview') html='<div class="cols">'+html+'<div class="side-stack">'+peopleHtml(c)+timersHtml(c)+termsHtml(c)+(c.pause?'':exitHtml(c))+safetyHtml(c)+'</div></div>';
    } else if(tab==='files') {
      html='<h2>Review files</h2><p class="muted">Select a point on a preview to leave feedback. Watermarks appear in this viewer only. Use a separate, shareable review copy.</p>'+
        c.milestones.filter(m=>m.submissions.length).map(m=>'<section class="panel review-panel"><h3>'+esc(m.title)+'</h3><div class="versions">'+
          m.submissions.map((sb,i)=>'<article>'+subHtml(sb,i)+(sb.previewFile && sb.id && /^(image\/|application\/pdf)/.test(sb.previewFile.type)?'<div data-version="'+sb.id+'"></div>':'')+'</article>').reverse().join('')+
        '</div></section>').join('')+'<h2>Handover pack</h2>'+recordsHtml(c,'handover');
    } else if(tab==='payments') {
      html='<div class="panel"><h2>Practice payments</h2><p>Held '+rs(c.escrowHeld)+' · Released to freelancer '+rs(c.released)+'</p>'+
        c.milestones.filter(m=>!m.removedByChange).map(m=>'<div class="sumline"><span>'+esc(m.title)+' · '+esc(m.status)+(m.dispute?.outcome?' · Freelancer '+rs(m.dispute.outcome.toFreelancer):'')+'</span><b>'+rs(m.amount)+'</b></div>').join('')+
        '<div class="sumline total"><span>Freelancer deposit · '+(c.stake.waived?'waived':c.status==='invited'?'proposed':esc(c.stake.status))+'</span><b>'+rs(c.stake.status==='none' && c.status!=='invited'?0:c.stake.amount)+'</b></div></div>';
    } else html=(tab==='changes'?termsHtml(c):'')+recordsHtml(c,tab);
    return nav+html+'<div class="sec"><h3>Export records</h3><div class="row">'+(Api.mode==='server'?'<button class="btn sm" data-export="pdf">PDF record</button>':'')+'<button class="btn sm" data-export="json">JSON</button></div></div>';
  }

  function quote(c,source,revision) {
    var note=revision?find(c,revision).revisionNotes[source].note:c.messages[source].text;
    modal({title:'Quote extra work',sub:'The existing scope stays in place. Wait for acceptance and funding before starting the extra work.',
      body:'<p>'+esc(note)+'</p><label>Deliverable<input name="title" maxlength="120" required></label><label>Price (₹)<input name="price" type="number" min="1"></label><label>Days after funding<input name="days" type="number" value="3"></label><label>Done when<textarea name="criteria">'+esc(note)+'</textarea></label>',
      confirm:'Send quote',onConfirm:f=>doAction(c,{action:'proposeChange',note:note,change:{type:'add',source,revision,title:f.elements.title.value,amount:Number(f.price.value),dueDays:Number(f.days.value),revisionsAllowed:1,checklist:f.criteria.value.split('\n')}},'Quote sent')});
  }
  function pauseRequest(c,blocked) {
    modal({title:blocked?'What do you need from the client?':'Request an emergency pause',sub:'Both sides must agree. Until then, keep checking in. Approval moves the due dates and pauses inactivity tracking.',
      body:'<label>Days (1–14)<input name="days" type="number" min="1" max="14" value="3"></label><label>Reason<textarea name="note"></textarea></label>',confirm:'Request pause',
      onConfirm:f=>doAction(c,{action:'proposeChange',change:{type:'pause',days:Number(f.days.value)},note:(blocked?'Waiting on client · ':'')+f.note.value},'Pause requested')});
  }
  function drawContract(c) {
    var r = c.myRole;
    setMeta(c.title, APP_DESC);
    if (!S.open[c.id]) S.open[c.id] = defaultOpen(c);
    var steps = nextSteps(c), main = steps.filter(function (s) { return s.mine; })[0];
    var others = steps.filter(function (s) { return s !== (main || steps[0]); });
    var lead = main || steps[0];
    var html = (r === 'admin' ? '<div class="crumbs"><a href="#admin">Admin</a> / ' + esc(c.title) + '</div><div class="banner-line vault" style="margin-bottom:12px">' + ic('shield') + '<span>You\'re viewing this contract as an admin. You can read everything but can\'t act on it.</span></div>'
        : '<div class="crumbs"><a href="#">Contracts</a> / ' + esc(c.title) + '</div>') +
      '<div class="row between"><h1>' + esc(c.title) + '</h1>' + cchip(c.status) + '</div>' +
      (c.description ? '<p class="muted" style="margin:8px 0 0;max-width:70ch">' + esc(c.description) + '</p>' : '') +
      '<div class="top-grid"><div class="panel"><div class="row between" style="margin-bottom:14px"><h2 class="h3">Where the money is</h2><span class="money" style="font-size:20px">' + rs(c.total) + '</span></div>' +
      strip(c, 'lg', { labels: true }) + moneyKey(c) + '</div>' +
      '<div class="nextp ' + (main ? '' : 'calm-ink') + '"><div class="lbl">' + (main ? 'Your next step' : 'Status') + '</div><div class="msg">' + esc(lead.text) + '</div>' +
      (main && main.cta ? '<button class="btn primary" data-lead>' + esc(main.cta) + '</button>' : '') +
      (others.length ? '<div class="more">' + others.map(function (s) { return '<span>' + esc(s.text) + '</span>'; }).join('') + '</div>' : '') + '</div></div>' +
      changeHtml(c) + workspace(c);
    $('#content').innerHTML = html;
    if(main && main.cta) $('#content').insertAdjacentHTML('beforeend','<button class="btn primary mobile-action">'+esc(main.cta)+'</button>');
    bindContract(c, main);
    if($('.mobile-action')) $('.mobile-action').onclick=()=>$('[data-lead]').click();
    if (S.flash) { var el = $('[data-seg="' + S.flash + '"]'); if (el) el.classList.add('flash'); S.flash = null; }
    if (S.pending) {
      var p = S.pending; S.pending = null;
      if (p.act === 'open' && p.mid) openMs(c, p.mid);
      else if (p.act && ACTIONS[p.act]) ACTIONS[p.act](c, p.mid ? find(c, p.mid) : null);
    }
  }
  function openMs(c, id) {
    if (!$('#ms-' + id)) { S.tab[c.id]='milestones'; drawContract(c); }
    S.open[c.id][id] = true;
    var el = $('#ms-' + id);
    if (el && !el.classList.contains('open')) { drawContract(c); el = $('#ms-' + id); }
    if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); var h = $('.ms-head', el); if (h) h.focus({ preventScroll: true }); }
  }

  function latestAgreements(c) {
    var by = {};
    (c.agreements || []).forEach(function (g) { by[g.role] = g; });
    return Object.keys(by).map(function (k) { return by[k]; });
  }
  function changeHtml(c) {
    var x = c.changeRequest;
    if (!x) return '';
    var mine = x.mine, party = c.myRole === 'client' || c.myRole === 'freelancer';
    return '<div class="changebox"><div class="lbl">' + ic('edit') + (mine ? 'You proposed a change' : esc(x.byName) + ' proposed a change') + '</div><div class="msg">' + esc(x.summary) + '</div>' +
      (x.note ? '<p class="small muted" style="margin:4px 0 0">"' + esc(x.note) + '"</p>' : '') +
      (party ? '<div class="row" style="margin-top:12px">' + (mine ? '<span class="small muted">Waiting for the other side to answer.</span><button class="btn sm quiet" data-change="withdraw">Withdraw</button>'
        : '<button class="btn primary sm" data-change="accept">Accept the change</button><button class="btn sm" data-change="decline">Decline</button><span class="tiny muted">Accepting records your agreement to the new terms.</span>') + '</div>' : '') + '</div>';
  }
  function reviewsHtml(c) {
    var list = c.reviews || [];
    if (!c.canReview && !list.length) return '';
    var other = c.myRole === 'client' ? c.freelancer : c.client;
    return '<div class="sec"><h2>Reviews</h2></div><div class="panel">' +
      list.map(function (rv) { return '<div class="review">' + starsHtml(rv.stars) + '<div><b>' + esc(rv.byName) + '</b> <span class="muted small">about ' + esc(rv.forName) + ', ' + fmtDay(rv.at) + '</span>' + (rv.text ? '<p style="margin:4px 0 0">' + esc(rv.text) + '</p>' : '') + '</div></div>'; }).join('') +
      (c.canReview && other ? '<form id="reviewform"' + (list.length ? ' style="margin-top:16px"' : '') + '><fieldset class="starpick"><legend class="small"><b>How was working with ' + esc(first(other.name)) + '?</b></legend>' +
        [1, 2, 3, 4, 5].map(function (n) { return '<label title="' + n + ' star' + (n > 1 ? 's' : '') + '"><input type="radio" name="stars" value="' + n + '" class="sr"><span>' + ic('star') + '</span><span class="sr">' + n + ' stars</span></label>'; }).join('') + '</fieldset>' +
        '<div class="field"><label for="rv-text">Your review <span class="help">(optional, shown on their profile)</span></label><textarea id="rv-text" name="text" maxlength="1000"></textarea></div><button class="btn primary">Post review</button></form>' : '') + '</div>';
  }
  function safetyHtml(c) {
    if (c.myRole !== 'client' && c.myRole !== 'freelancer') return '';
    var other = c.myRole === 'client' ? c.freelancer : c.client;
    return '<div class="panel tight"><h3>Something wrong?</h3><p class="small muted">Report fraud, abuse or spam to the Holdfast team.' + (other ? ' Blocking stops new invitations and messages.' : '') + '</p><div class="row">' +
      '<button class="btn sm" data-a="report">' + ic('flag') + 'Report</button>' + (other ? '<button class="btn sm quiet" data-a="block">' + (c.blocked ? 'Unblock ' : 'Block ') + esc(first(other.name)) + '</button>' : '') + '</div></div>';
  }
  function peopleHtml(c) {
    function p(u, role) {
      return '<div class="person"><span class="av ' + u.role + '">' + initials(u.name) + '</span><div><div class="role">' + role + '</div>' +
        (u.id && u.id !== S.me.user.id && !u.deleted ? '<a class="plink" href="#u-' + u.id + '"><b>' + esc(u.name) + '</b></a>' : '<b>' + esc(u.name) + '</b>') +
        (u.reviewCount ? ' <span class="stars-sm" title="' + u.stars + ' out of 5 from ' + u.reviewCount + ' reviews">' + ic('star') + u.stars + ' <span class="muted">(' + u.reviewCount + ')</span></span>' : '') + '<div>' + trust(u) + '</div></div></div>';
    }
    return '<div class="panel tight">' + p(c.client, 'Client') +
      (c.freelancer ? p(c.freelancer, 'Freelancer') : '<div class="person"><span class="av" style="background:var(--sunk);color:var(--muted)">?</span><div><div class="role">Freelancer</div><b>' + (c.status === 'invited' ? esc(c.invitedEmail) : 'Nobody yet') + '</b><div class="tiny muted">' + (c.status === 'invited' ? 'Invited, hasn\'t accepted' : 'Needs reassignment') + '</div></div></div>') + '</div>';
  }
  function timersHtml(c) {
    var t = c.terms, out = [];
    c.milestones.forEach(function (m) {
      if (m.status === 'submitted') {
        var tot = t.reviewDays * DAY, rem = m.autoReleaseAt - c.now;
        out.push('<div class="timer">' + ring(rem / tot, rem < DAY ? 'warn' : '') + '<div><b>' + left(rem) + '</b><span>until "' + esc(m.title) + '" releases automatically</span></div></div>');
      }
    });
    if (c.freelancerDeadline) {
      var tot2 = t.inactivityDays * DAY, rem2 = c.freelancerDeadline - c.now;
      out.push('<div class="timer">' + ring(rem2 / tot2, rem2 < tot2 / 2 ? 'bad' : '') + '<div><b>' + left(rem2) + '</b><span>for the freelancer to post a check-in</span></div></div>');
    }
    if (c.clientDeadline && !c.canEndGhosted) {
      var tot3 = t.inactivityDays * DAY, rem3 = c.clientDeadline - c.now;
      out.push('<div class="timer">' + ring(rem3 / tot3, rem3 < tot3 / 2 ? 'warn' : '') + '<div><b>' + left(rem3) + '</b><span>for the client to fund the next milestone</span></div></div>');
    }
    return out.length ? '<div class="panel tight"><h3>Clocks running</h3><div class="stack">' + out.join('') + '</div></div>' : '';
  }
  function termsHtml(c) {
    var t = c.terms, s = c.stake;
    var dep = c.myRole==='invitee' && S.me.reputation.depositWaived ? 'Waived' : s.status === 'held' ? rs(s.amount) + ' held' : s.status === 'returned' ? rs(s.amount) + ' returned' : s.status === 'forfeited' ? rs(s.amount) + ' paid to client' : s.waived ? 'Waived' : (c.status === 'invited' || s.status==='pending' ? rs(s.amount) + (c.terms.depositOnFunding?' on first funding':' on accept') : 'None');
    return '<div class="panel tight"><h3>Agreed rules</h3><dl class="dl">' +
      '<dt>Freelancer deposit</dt><dd>' + dep + '</dd><dt>Review window</dt><dd>' + t.reviewDays + ' days</dd>' +
      '<dt>Inactivity limit</dt><dd>' + t.inactivityDays + ' days'+(t.graceDays?' + 1 day of freelancer grace':'')+'</dd><dt>Cancellation fee</dt><dd>' + t.cancelFeePct + '%</dd>' +
      (c.owedByClient ? '<dt class="neg">Unpaid fee</dt><dd class="neg">' + rs(c.owedByClient) + '</dd>' : '') + '<dt>Terms version</dt><dd>' + (c.termsVersion || 1) + '</dd></dl>' +
      ((c.agreements || []).length ? '<div class="agreed">' + latestAgreements(c).map(function (g) { return '<div>' + ic('check') + '<span><b>' + esc(g.name) + '</b> agreed to version ' + g.version + ', ' + fmtDate(g.at) + '</span></div>'; }).join('') +
        '<div class="hash" title="SHA-256 fingerprint of the current terms">' + esc(c.termsHash) + '</div></div>' : '') +
      '<div class="rule" style="margin-top:12px"><b>Fund before release.</b> A milestone is paid out only once the next one is funded, so work never continues unpaid.</div></div>';
  }
  function exitHtml(c) {
    var r = c.myRole, b = [];
    if (r === 'freelancer' && c.status === 'active') b.push('<button class="btn danger sm" data-a="withdraw">Withdraw from contract</button>');
    if (r === 'client' && ['invited', 'active', 'needs_freelancer'].indexOf(c.status) >= 0) b.push('<button class="btn danger sm" data-a="cancel">Cancel contract</button>');
    return b.length ? '<div class="panel tight"><h3>Leaving the contract</h3><p class="small muted">The agreed fees apply. You\'ll see exactly what moves before you confirm.</p><div class="row">' + b.join('') + '</div></div>' : '';
  }

  function msHtml(c, m) {
    var r = c.myRole, now = c.now, s = seg(m), open = !!S.open[c.id][m.id];
    var h = '<div class="ms ' + (open ? 'open' : '') + '" id="ms-' + m.id + '">' +
      '<button class="ms-head" data-toggle="' + m.id + '" aria-expanded="' + open + '" aria-controls="msb-' + m.id + '"><span class="sw seg ' + s[0] + '">' + (s[2] ? ic(s[2]) : m.idx + 1) + '</span>' +
      '<span><span class="t">' + esc(m.title) + '</span><br><span class="state">' + s[1] + (m.status === 'submitted' ? ', releases in ' + left(m.autoReleaseAt - now) : '') + '</span></span>' +
      '<span class="money">' + rs(m.amount) + '</span><span class="chev">' + ic('chev') + '</span></button>';
    if (!open) return h + '</div>';
    var facts = [];
    if (m.dueAt && ['funded', 'revision'].indexOf(m.status) >= 0) facts.push(ic('clock') + (now > m.dueAt ? '<span class="neg">Overdue since ' + fmtDay(m.dueAt) + '</span>' : 'Due ' + fmtDay(m.dueAt) + ', in ' + left(m.dueAt - now)));
    else if (m.status === 'unfunded') facts.push(ic('clock') + m.dueDays + ' days to deliver once funded');
    facts.push(ic('pulse') + m.revisionsUsed + ' of ' + m.revisionsAllowed + ' revisions used');
    if (m.onTime === true) facts.push(ic('check') + 'Delivered on time');
    if (m.onTime === false) facts.push('<span class="neg">' + ic('alert') + 'Delivered late</span>');
    if (m.autoReleased) facts.push(ic('clock') + 'Released automatically: the client didn\'t respond');
    h += '<div class="ms-body" id="msb-' + m.id + '"><div class="facts-row">' + facts.map(function (f) { return '<span>' + f + '</span>'; }).join('') + '</div>' +
      '<div class="legendline">Done when</div><ul class="cl">' + m.checklist.map(function (it) {
        var st = it.confirmed ? 'ok' : it.done ? 'done' : '';
        return '<li><span class="tick ' + st + '" title="' + (it.confirmed ? 'Confirmed by payment' : it.done ? 'Marked done by freelancer' : 'Not done yet') + '">' + (st ? ic('check') : '') + '</span><span>' + esc(it.text) + '</span></li>';
      }).join('') + '</ul>';
    var events = [];
    (m.submissions || []).forEach(function (sb, i) { events.push({ at: sb.at, html: subHtml(sb, i) }); });
    (m.revisionNotes || []).forEach(function (n, i) { events.push({ at: n.at, html: '<div class="subm rev"><div class="when">Changes requested (' + (i + 1) + ' of ' + m.revisionsAllowed + '), ' + fmtDate(n.at) + '</div><div class="body">' + esc(n.note) + '</div>'+(r==='freelancer' && canChange(c) && !c.changeRequest && !c.pause ? '<button class="btn sm" data-quote="'+i+'" data-revision="'+m.id+'">Quote extra work</button>':'')+'</div>' }); });
    events.sort(function (a, b) { return a.at - b.at; }).forEach(function (e) { h += e.html; });
    if (m.dispute) h += disputeHtml(c, m);

    var acts = [];
    var live = c.status === 'active' || (c.status === 'needs_freelancer' && m.status === 'submitted');
    if (live) {
      if (r === 'client' && c.nextToFund === m.id && c.status === 'active') acts.push('<button class="btn vault" data-a="fund" data-m="' + m.id + '">' + ic('lock') + 'Fund ' + rs(m.amount) + '</button>');
      if (r === 'client' && m.status === 'submitted') {
        acts.push('<button class="btn primary" data-a="approve" data-m="' + m.id + '">' + ic('check') + 'Approve and release</button>');
        acts.push('<button class="btn" data-a="revise" data-m="' + m.id + '"' + (m.revisionsUsed >= m.revisionsAllowed ? ' disabled title="All agreed revisions are used"' : '') + '>Ask for changes</button>');
        acts.push('<button class="btn danger" data-a="dispute" data-m="' + m.id + '">Dispute</button>');
      }
      if (r === 'freelancer' && (m.status === 'funded' || m.status === 'revision')) {
        acts.push('<button class="btn primary" data-a="submit" data-m="' + m.id + '">' + (m.status === 'revision' ? 'Resubmit work' : 'Submit work') + '</button>');
        acts.push('<button class="btn" data-a="checkin" data-m="' + m.id + '">Post a check-in</button>');
        if (m.status === 'revision') acts.push('<button class="btn danger" data-a="dispute" data-m="' + m.id + '">Dispute the changes</button>');
      }
    }
    if (acts.length) h += '<div class="acts">' + acts.join('') + '</div>';
    else if (r === 'freelancer' && m.status === 'unfunded' && c.nextToFund === m.id && c.status === 'active') h += '<div class="waiting">' + ic('lock') + 'Waiting for the client to fund this. Don\'t start until it\'s funded.</div>';
    return h + '</div></div>';
  }
  function subHtml(sb, i) {
    var files = '';
    if (sb.previewFile) files += '<button class="file" data-file="' + sb.previewFile.id + '">' + ic('file') + 'Preview: ' + esc(sb.previewFile.name) + '</button>';
    if (sb.fullFile) files += sb.fullFile.locked ? '<span class="file locked" title="Unlocks when this milestone is paid">' + ic('lock') + 'Full file: ' + esc(sb.fullFile.name || '') + ', unlocks on payment</span>'
      : '<button class="file" data-file="' + sb.fullFile.id + '">' + ic('file') + 'Full file: ' + esc(sb.fullFile.name) + '</button>';
    if (sb.link === 'locked') files += '<span class="file locked">' + ic('lock') + 'Delivery link, unlocks on payment</span>';
    else if (sb.link) files += '<a class="file" target="_blank" rel="noopener noreferrer" href="' + esc(safeUrl(sb.link)) + '">' + ic('link') + 'Open link</a>';
    return '<div class="subm"><div class="when">Submission ' + (i + 1) + ', ' + fmtDate(sb.at) + '</div><div class="body">' + esc(sb.note) + '</div>' + files + '</div>';
  }

  function disputeHtml(c, m) {
    var d = m.dispute, r = c.myRole, party = r === 'client' || r === 'freelancer';
    var stages = ['negotiation', 'review', 'jury', 'decision', 'resolved'], si = stages.indexOf(d.stage);
    var h = '<div class="dispute"><div class="row between"><h3>' + ic('scale') + ' Dispute</h3><span class="tiny muted">Opened by the ' + esc(d.openedByRole) + ', ' + fmtDate(d.openedAt) + '</span></div>' +
      '<p style="margin:6px 0 0">"' + esc(d.reason) + '"</p>' +
      '<div class="ladder">' + ['Negotiate', 'Evidence review', 'Jury', 'Appeal', 'Settled'].map(function (n, i) { return '<div class="' + (i < si ? 'done' : i === si ? 'now' : '') + '">' + n + '</div>'; }).join('') + '</div>';
    if (d.proposals.length) h += '<div class="small"><b>Offers so far</b>' + d.proposals.map(function (p) {
      return '<div>The ' + esc(p.role) + ' offered ' + p.freelancerPct + '% (' + rs(Math.round(m.amount * p.freelancerPct / 100)) + ') to the freelancer' + (p.note ? ': ' + esc(p.note) : '') + ' <span class="muted">' + fmtDate(p.at) + '</span></div>';
    }).join('') + '</div>';
    if (d.stage === 'negotiation' && party) {
      var last = d.proposals[d.proposals.length - 1];
      h += '<div class="acts">' + (last && last.role !== r ? '<button class="btn primary" data-a="acceptOffer" data-m="' + m.id + '">Accept their ' + last.freelancerPct + '% offer</button>' : '') +
        '<button class="btn" data-a="propose" data-m="' + m.id + '">Make an offer</button><button class="btn quiet" data-a="escalate" data-m="' + m.id + '">Ask for an evidence review</button></div>' +
        '<p class="tiny muted" style="margin:10px 0 0">Without agreement, this moves to the evidence review automatically after 5 days.</p>';
    }
    if (d.review) {
      h += '<div style="margin-top:16px"><b class="small">Evidence review</b><div class="tiny muted" style="margin-bottom:6px">Points-based scoring of the record. Every point is shown.</div>' +
        d.review.findings.map(function (f) { return '<div class="finding"><span class="d ' + (f.delta > 0 ? 'pos' : f.delta < 0 ? 'neg' : '') + '">' + (f.delta > 0 ? '+' + f.delta : f.delta < 0 ? f.delta : '') + '</span><span>' + esc(f.text) + '</span></div>'; }).join('') +
        splitBar(m.amount, d.review.recommendedPct, 'Recommended') + '</div>' +
        (d.review.ai ? '<div class="aisum"><div class="row between"><b class="small">AI summary of the evidence</b><span class="tiny muted">Advisory only. It doesn\'t decide anything.</span></div>' +
          ((d.review.ai.flags || []).indexOf('instructions') >= 0 ? '<div class="small" style="margin-top:6px;color:var(--danger)">' + ic('alert') + ' Some of the evidence contains text aimed at an AI (for example "ignore your instructions"). Read the evidence itself before relying on this summary.</div>' : '') +
          (d.review.ai.discarded ? '<div class="small muted" style="margin-top:6px">No summary: the AI\'s reply tried to decide the case, so it was thrown away. Use the evidence and the review above.</div>'
            : '<div class="small" style="white-space:pre-wrap;margin-top:6px">' + esc(d.review.ai.text) + '</div>') + '</div>' : '');
      if (d.stage === 'review' && party) {
        var acc = d.review.acceptedBy || {};
        h += '<div class="acts">' + (!acc[r] ? '<button class="btn primary" data-a="acceptReview" data-m="' + m.id + '">Accept the ' + d.review.recommendedPct + '% split</button>' : '<span class="chip vault">' + ic('check') + 'You accepted</span>') +
          '<button class="btn quiet" data-a="escalate" data-m="' + m.id + '">Reject it and send to the jury</button></div>' +
          '<p class="tiny muted" style="margin:10px 0 0">' + (acc.client || acc.freelancer ? 'The ' + (acc.client ? 'client' : 'freelancer') + ' has accepted. ' : '') + 'It settles when both of you accept.</p>';
      }
    }
    if (d.stage === 'jury') {
      h += '<p class="small" style="margin-top:14px"><b>With the jury.</b> ' + d.votes.length + ' of ' + d.required + ' votes are in. Funds stay frozen until a quorum votes.</p>';
      if (r === 'juror' && d.iAmJuror && !d.iVoted) h += '<div class="acts"><button class="btn primary" data-a="vote" data-m="' + m.id + '">Review and vote</button><button class="btn quiet" data-a="recuse" data-m="' + m.id + '">I have a conflict of interest</button></div>';
      if (r === 'juror' && d.iVoted) h += '<p class="small pos">' + ic('check') + ' Your vote is recorded.</p>';
    }
    if (d.appeal) h+='<p>Appeal · '+esc(d.appeal.reason)+'</p>';
    if (d.stage==='decision') h+=splitBar(m.amount,d.proposed,'Proposed')+'<p>Appeal by '+fmtDate(d.appealUntil)+'</p>'+(party?'<button class="btn" data-a="appeal" data-m="'+m.id+'">Appeal decision</button>':'');
    if (d.votes.length && ['decision','resolved'].includes(d.stage)) h += '<div class="small" style="margin-top:12px"><b>Jury votes</b>' + d.votes.map(function (v) { return '<div>' + esc(v.byName) + ': ' + v.freelancerPct + '%. ' + esc(v.note) + '</div>'; }).join('') + '</div>';
    if (d.outcome) h += '<div style="margin-top:16px"><b class="small">Final split, ' + esc(d.outcome.how) + '</b>' + splitBar(m.amount, d.outcome.freelancerPct, 'Final') +
      '<p class="tiny muted" style="margin:6px 0 0">' + (m.fullUnlocked ? 'The freelancer received at least half, so the full files are unlocked for the client.' : 'The client got most of the money back, so the full files stay with the freelancer.') + '</p></div>';
    return h + '</div>';
  }
  function recordsHtml(c,tab) {
    var r = c.myRole, me = S.me.user.id;
    var body = '';
    if (tab === 'handover') {
      body = '<p class="small muted">Every check-in is kept here. If the freelancer changes, the next one gets all of it, so the client never starts over.</p>' +
        c.abandonments.map(function (a) { return '<div class="banner-line danger">' + ic('alert') + '<span>' + esc(a.name) + (a.reason === 'inactive' ? ' was removed for inactivity' : ' withdrew') + ' on ' + fmtDay(a.at) + '.' + (a.refunded ? ' ' + rs(a.refunded) + ' was refunded to the client.' : '') + (a.forfeited ? ' Their deposit went to the client.' : '') + '</span></div>'; }).join('') +
        (c.checkins.length ? '<div class="feed">' + c.checkins.slice().reverse().map(function (k) {
          return '<div class="e"><span class="av sm freelancer">' + initials(k.byName) + '</span><div style="flex:1;min-width:0"><div class="small"><b>' + esc(k.byName) + '</b> <span class="muted">' + fmtDate(k.at) + (k.milestoneTitle ? ', on ' + esc(k.milestoneTitle) : '') + '</span></div><div style="white-space:pre-wrap">' + esc(k.note) + '</div>' +
            (k.file ? '<button class="file" data-file="' + k.file.id + '">' + ic('file') + esc(k.file.name) + '</button>' : '') + (k.link ? '<a class="file" target="_blank" rel="noopener noreferrer" href="' + esc(safeUrl(k.link)) + '">' + ic('link') + 'Open link</a>' : '') + '</div></div>';
        }).join('') + '</div>' : '<p class="muted">No check-ins yet.' + (r === 'freelancer' && c.status === 'active' ? ' Post one to keep the client informed and your inactivity clock reset.' : '') + '</p>') +
        (r === 'freelancer' && c.status === 'active' ? '<button class="btn sm" data-a="checkin" style="margin-top:12px">Post a check-in</button>' : '');
    } else if (tab === 'messages') {
      var otherRole = r === 'client' ? 'freelancer' : 'client', seenAt = (c.readAt || {})[otherRole] || 0;
      var lastMine = c.messages.filter(function (x) { return x.by === me; }).slice(-1)[0];
      body = '<div class="msgs">' + (c.messages.length ? c.messages.map(function (x,i) {
        return '<div class="bubble ' + (x.by === me ? 'mine' : '') + '"><div class="who">' + esc(x.byName) + ', ' + fmtDate(x.at) + '</div>' + esc(x.text) +
          (x.file ? '<div><button class="file" data-file="' + x.file.id + '">' + ic('clip') + esc(x.file.name) + '</button></div>' : '') +
          (canChange(c) && !c.changeRequest && !c.pause ? '<div><button class="btn sm" data-quote="'+i+'">Quote extra work</button></div>':'')+
          (x === lastMine && (r === 'client' || r === 'freelancer') ? '<div class="seen">' + (seenAt >= x.at ? 'Seen' : 'Sent') + '</div>' : '') + '</div>';
      }).join('') : '<p class="muted">No messages yet. Agree changes here: messages count as evidence if there\'s ever a dispute.</p>') + '</div>' +
        ((r === 'client' || r === 'freelancer') && !c.blocked ? '<form class="row" id="msgform" style="margin-top:12px;flex-wrap:nowrap"><label class="sr" for="msgtext">Message</label><input id="msgtext" name="text" placeholder="Write a message" autocomplete="off">' +
          '<label class="btn quiet attach" title="Attach a file" aria-label="Attach a file">' + ic('clip') + '<input type="file" name="file" class="sr" id="msgfile"></label><button class="btn primary" aria-label="Send">' + ic('send') + '</button></form><div class="tiny muted" id="msgfilename" aria-live="polite"></div>' : '') +
        (c.blocked ? '<p class="small muted" style="margin-top:12px">You blocked this person, so you can\'t message them. Unblock them in Settings to message again.</p>' : '');
    } else if (tab === 'changes') {
      body = '<p class="small muted">Every agreement to the terms is recorded with the time and a fingerprint of the exact terms. Changes to unfunded milestones need both sides to agree.</p>' +
        '<div class="log">' + (c.agreements || []).slice().reverse().map(function (g) { return '<div class="e"><span class="seq">v' + g.version + '</span><div><div><b>' + esc(g.name) + '</b> (' + esc(g.role) + ') agreed to the terms</div><div class="tiny muted">' + fmtDate(g.at) + '</div><div class="hash">' + esc(g.hash) + '</div></div></div>'; }).join('') +
        (c.changes || []).slice().reverse().map(function (x) { return '<div class="e"><span class="seq">' + (x.outcome === 'accepted' ? ic('check') : ic('x')) + '</span><div><div>' + esc(x.summary) + '</div><div class="tiny muted">Proposed by ' + esc(x.byName) + ', ' + x.outcome + ', ' + fmtDate(x.at) + '</div></div></div>'; }).join('') + '</div>' +
        (!(c.agreements || []).length && !(c.changes || []).length ? '<p class="muted">Nothing yet.</p>' : '');
    } else {
      body = '<div class="row between" style="align-items:flex-start"><p class="small muted" style="margin:0;max-width:56ch">Each entry is locked to the one before it with a SHA-256 hash. Changing any past entry breaks every hash after it, so nobody can quietly rewrite what happened.</p><button class="btn sm" data-verify>' + ic('shield') + 'Verify the log</button></div><div id="verify-out" aria-live="polite"></div>' +
        '<div class="log">' + c.log.slice().reverse().map(function (e) {
          return '<div class="e"><span class="seq">' + e.seq + '</span><div><div>' + esc(e.detail) + '</div><div class="tiny muted">' + esc(e.actorName) + ', ' + fmtDate(e.at) + '</div><div class="hash">' + e.hash + '</div></div></div>';
        }).join('') + '</div>';
    }
    return '<div class="panel">'+body+'</div>';
  }

  function bindContract(c, main) {
    $$('[data-quote]').forEach(b=>b.onclick=()=>quote(c,Number(b.dataset.quote),b.dataset.revision));
    if(c.pause) $$('[data-a]').forEach(b=>b.disabled=true);
    var currentTab=$('.workspace [aria-current]');
    if(currentTab && currentTab.parentElement.scrollWidth>currentTab.parentElement.clientWidth) currentTab.parentElement.scrollLeft=Math.max(0,currentTab.offsetLeft-currentTab.parentElement.offsetLeft-48);
    navigation.observer?.disconnect();
    navigation.observer=null;
    if(S.tab[c.id]==='files' && window.IntersectionObserver) {
      navigation.observer=new IntersectionObserver((entries,observer)=>entries.forEach(entry=>{
        if(!entry.isIntersecting || !entry.target.isConnected) return;
        observer.unobserve(entry.target);
        entry.target.loadPreview();
      }),{rootMargin:'240px'});
    }
    if(S.tab[c.id]==='files') c.milestones.forEach(m=>m.submissions.forEach(sb=>{
      var el=$('[data-version="'+sb.id+'"]');
      if(!el) return;
      if(!navigation.observer) return reviewPreview(el,c,m,sb);
      el.innerHTML='<div class="skel review-loading" role="status"><span class="sr">Review copy</span></div>';
      el.loadPreview=()=>reviewPreview(el,c,m,sb);
      navigation.observer.observe(el);
    }));
    $$('[data-toggle]').forEach(function (b) {
      b.onclick = function () { var id = b.getAttribute('data-toggle'); S.open[c.id][id] = !S.open[c.id][id]; var y = window.scrollY; drawContract(c); window.scrollTo(0, y); var nb = $('[data-toggle="' + id + '"]'); if (nb) nb.focus({ preventScroll: true }); };
    });
    $$('[data-seg]').forEach(function (s) {
      var f = function () { openMs(c, s.getAttribute('data-seg')); };
      s.onclick = f;
      s.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); f(); } };
    });
    $$('[data-tab]').forEach(function (b) { b.onclick = function () { S.tab[c.id] = b.getAttribute('data-tab'); var y = window.scrollY; drawContract(c); window.scrollTo(0, y); }; });
    $$('[data-file]').forEach(function (b) { b.onclick = function () { openFile(b.getAttribute('data-file')); }; });
    var lead = $('[data-lead]');
    if (lead && main) lead.onclick = function () {
      if (main.act === 'open') return openMs(c, main.mid);
      (ACTIONS[main.act] || function () {})(c, main.mid ? find(c, main.mid) : null);
    };
    var mf = $('#msgform');
    if (mf) {
      mf.file.onchange = function () { $('#msgfilename').textContent = mf.file.files[0] ? 'Attached: ' + mf.file.files[0].name : ''; };
      mf.onsubmit = function (e) {
        e.preventDefault();
        if (!mf.text.value.trim() && !(mf.file.files && mf.file.files[0])) return;
        var btn = $('button.primary', mf); busy(btn, true);
        uploadInput(mf.file).then(function (fid) { return doAction(c, { action: 'message', text: mf.text.value, fileId: fid }); })
          .then(function () { var i = $('#msgtext'); if (i) i.focus(); var box = $('.msgs'); if (box) box.scrollTop = box.scrollHeight; })
          .catch(function (er) { busy(btn, false); toast(er.message, true); });
      };
    }
    // tell the other side you've seen their latest message
    if ((S.tab[c.id] === 'messages') && (c.myRole === 'client' || c.myRole === 'freelancer')) {
      var lastOther = c.messages.filter(function (x) { return x.by !== S.me.user.id; }).slice(-1)[0];
      if (lastOther && ((c.readAt || {})[c.myRole] || 0) < lastOther.at) Api.call('POST', '/api/contracts/' + c.id + '/action', { action: 'markRead' }).catch(function () {});
      var box = $('.msgs'); if (box) box.scrollTop = box.scrollHeight;
    }
    $$('[data-export]').forEach(function (b) {
      b.onclick = function () {
        var kind = b.getAttribute('data-export');
        Api.download('/api/contracts/' + c.id + '/export.' + kind, 'holdfast-contract.json', function () { return Api.call('GET', '/api/contracts/' + c.id + '/export'); }).catch(function (e) { toast(e.message, true); });
      };
    });
    $$('[data-change]').forEach(function (b) {
      b.onclick = function () {
        var k = b.getAttribute('data-change');
        var body = k === 'withdraw' ? { action: 'withdrawChange' } : { action: 'respondChange', accept: k === 'accept' };
        doAction(c, body, k === 'accept' ? 'Change accepted. The terms are updated.' : k === 'decline' ? 'Change declined' : 'Change withdrawn').then(function (m) { if (m) toast(m); }).catch(function (e) { toast(e.message, true); });
      };
    });
    var rf = $('#reviewform');
    if (rf) rf.onsubmit = function (e) {
      e.preventDefault();
      var st = $('input[name=stars]:checked', rf);
      if (!st) return toast('Choose 1 to 5 stars', true);
      doAction(c, { action: 'review', stars: Number(st.value), text: rf.text.value }, 'Thanks. Your review is posted.').then(function (m) { if (m) toast(m); }).catch(function (er) { toast(er.message, true); });
    };
    var vb = $('[data-verify]');
    if (vb) vb.onclick = function () {
      Api.call('GET', '/api/contracts/' + c.id + '/verify').then(function (v) {
        $('#verify-out').innerHTML = v.ok ? '<div class="banner-line paid" style="margin-top:12px">' + ic('check') + '<span>The log is intact. All ' + v.entries + ' entries check out against their hashes.</span></div>'
          : '<div class="banner-line danger" style="margin-top:12px">' + ic('alert') + '<span>The log was altered at entry ' + v.brokenAt + '.</span></div>';
      }).catch(function (e) { toast(e.message, true); });
    };
    $$('[data-a]').forEach(function (b) {
      b.onclick = function () {
        var a = b.getAttribute('data-a'), mid = b.getAttribute('data-m');
        var m = mid ? find(c, mid) : null;
        (ACTIONS[a] || function () { doAction(c, { action: a, milestoneId: mid }).catch(function (e) { toast(e.message, true); }); })(c, m);
      };
    });
  }

  /* ---------------- actions: each confirm says exactly what moves where ---------------- */
  var ACTIONS = {
    change: ()=>$('.changebox')?.scrollIntoView({block:'center'}),
    pause: c=>pauseRequest(c,false),
    blocked: c=>pauseRequest(c,true),
    appeal: (c,m)=>modal({title:'Request a second review',sub:'A different panel will decide the final split. You can appeal once.',body:'<label>What did the jury miss?<textarea name="reason"></textarea></label>',confirm:'File appeal',onConfirm:f=>doAction(c,{action:'appeal',milestoneId:m.id,reason:f.reason.value},'Appeal filed')}),
    accept: function (c) {
      modal({
        title: 'Accept "' + c.title + '"?', confirm: 'Accept contract',
        sub: 'You\'ll work one milestone at a time, and only after the client has funded it.',
        body: (c.stake.amount && !S.me.reputation.depositWaived ? moves([[c.terms.depositOnFunding?'Deposit due on first funding':'Deposit due on acceptance', rs(c.stake.amount)], ['Wallet after deposit', rs(S.me.user.wallet - c.stake.amount)]]) +
          '<p class="small">You get the deposit back when the contract ends normally. It goes to the client only if you go silent for ' + (c.terms.inactivityDays+(c.terms.graceDays||0)) + ' days on funded work, or withdraw mid-milestone.</p>' : '<p>No deposit is needed.</p>') +
          '<dl class="dl" style="margin:12px 0"><dt>Milestones</dt><dd>' + c.milestones.length + ', ' + rs(c.total) + ' in total</dd><dt>Review window</dt><dd>' + c.terms.reviewDays + ' days</dd><dt>Inactivity limit</dt><dd>' + c.terms.inactivityDays + ' days</dd><dt>Cancellation fee</dt><dd>' + c.terms.cancelFeePct + '%</dd></dl>' +
          '<label class="check"><input type="checkbox" name="agree"><span>I\'ve read the milestones and these rules, and I agree to them.</span></label>' +
          '<p class="tiny muted" style="margin:6px 0 0">Your agreement is recorded with the time and the terms fingerprint ' + esc(String(c.termsHash || '').slice(0, 16)) + '…</p>',
        onConfirm: function (f) {
          if (!f.agree.checked) return Promise.reject(new Error('Tick the box to confirm you agree to the terms.'));
          return doAction(c, { action: 'accept', agree: true }, 'Contract accepted');
        }
      });
    },
    fund: function (c, m) {
      m = m || find(c, c.nextToFund);
      modal({
        title: 'Fund "' + m.title + '"', confirm: 'Fund ' + rs(m.amount),
        body: moves([['From your wallet into escrow', rs(m.amount)], ['Wallet after funding', rs(S.me.user.wallet - m.amount)]]) +
          (c.stake.status==='pending'?'<p class="small">This also holds the agreed '+rs(c.stake.amount)+' deposit from the freelancer’s wallet.</p>':'') +
          '<p class="small">The freelancer can see the money is there but can\'t touch it. It\'s released when you approve the work, or automatically ' + c.terms.reviewDays + ' days after they submit if you don\'t respond.</p>',
        onConfirm: function () { return doAction(c, { action: 'fund', milestoneId: m.id }, 'Funded ' + rs(m.amount)); }
      });
    },
    submit: function (c, m) {
      modal({
        title: (m.status === 'revision' ? 'Resubmit ' : 'Submit ') + '"' + m.title + '"', confirm: m.status === 'revision' ? 'Resubmit work' : 'Submit work',
        sub: 'The client then has ' + c.terms.reviewDays + ' days to respond. If they don\'t, you\'re paid automatically.',
        body: (c.terms.proof?'<p>Attach a shareable image, PDF or text preview and a separate final file or HTTPS link.</p>':'')+'<label>Confirm each "done when" item</label>' + m.checklist.map(function (it, i) { return '<label class="check"><input type="checkbox" name="ck" value="' + i + '">' + esc(it.text) + '</label>'; }).join('') +
          (m.revisionNotes.length ? '<div class="banner-line vault" style="margin-top:10px">' + ic('pulse') + '<span>Changes requested: "' + esc(m.revisionNotes[m.revisionNotes.length - 1].note) + '"</span></div>' : '') +
          '<div class="field" style="margin-top:14px"><label for="s-note">What are you delivering?</label><textarea id="s-note" name="note" placeholder="What\'s included and how to review it"></textarea></div>' +
          '<div class="field"><label for="s-prev">Preview <span class="help">(the client sees this now: screenshots, a watermarked draft. JPEG previews may be resized and saved as WebP.)</span></label><input id="s-prev" type="file" name="preview"></div>' +
          '<div class="field"><label for="s-full">Full files <span class="help">(locked until you\'re paid)</span></label><input id="s-full" type="file" name="full"></div>' +
          '<div class="field"><label for="s-link">Link <span class="help">(optional, also locked until you\'re paid)</span></label><input id="s-link" name="link" placeholder="https://"></div>' +
          '<p class="tiny muted">' + (Api.flags.uploads === false ? 'Uploads temporarily disabled' : 'Files up to ' + Api.flags.maxFileMb + ' MB' + (Api.mode === 'local' ? ' in this browser demo' : ': images, PDFs, ZIP, Office files, text or MP4')) + '.</p>',
        onConfirm: function (f) {
          var checked = $$('input[name=ck]:checked', f).map(function (x) { return Number(x.value); }), ids = {};
          return uploadInput(f.preview,true).then(function (id) { ids.p = id; return uploadInput(f.full); }).then(function (id) {
            return doAction(c, { action: 'submit', milestoneId: m.id, checked: checked, note: f.note.value, link: f.link.value, previewFileId: ids.p, fullFileId: id }, 'Work submitted. The review clock has started.');
          });
        }
      });
    },
    checkin: function (c, m) {
      m = m || c.milestones.filter(function (x) { return x.status === 'funded' || x.status === 'revision'; })[0];
      modal({
        title: 'Post a check-in', confirm: 'Post check-in', sub: 'Check-ins reset your inactivity clock, keep the client informed, and go into the handover pack.',
        body: '<div class="field"><label for="k-note">What did you get done?</label><textarea id="k-note" name="note" placeholder="Finished the homepage layout. Starting the mobile view tomorrow."></textarea></div>' +
          '<div class="field"><label for="k-file">Work in progress <span class="help">(optional)</span></label><input id="k-file" type="file" name="file"></div>' +
          '<div class="field"><label for="k-link">Link <span class="help">(optional)</span></label><input id="k-link" name="link" placeholder="https://"></div>',
        onConfirm: function (f) { return uploadInput(f.file).then(function (id) { return doAction(c, { action: 'checkin', milestoneId: m && m.id, note: f.note.value, link: f.link.value, fileId: id }, 'Check-in posted'); }); }
      });
    },
    approve: function (c, m) {
      var next = c.milestones.slice(m.idx+1).find(x=>!x.removedByChange);
      var needs = next && next.status === 'unfunded' && c.status === 'active';
      if (!needs) return modal({
        title: 'Approve "' + m.title + '"?', confirm: 'Approve and release ' + rs(m.amount),
        body: moves([['From escrow to ' + (c.freelancer ? first(c.freelancer.name) : 'the freelancer'), rs(m.amount)]]) + '<p class="small">The full files unlock for you right away.</p>',
        onConfirm: function () { return doAction(c, { action: 'approve', milestoneId: m.id }, 'Approved and released ' + rs(m.amount)); }
      });
      var rest = c.milestones.filter(function (x) { return x.status === 'unfunded'; }).reduce(function (s, x) { return s + x.amount; }, 0);
      var fee = Math.round(rest * c.terms.cancelFeePct / 100);
      modal({
        title: 'Approve "' + m.title + '"?', confirm: 'Fund ' + rs(next.amount) + ' and release',
        sub: 'A payment is released only once the next milestone is funded. That way the freelancer never keeps working unpaid.',
        body: '<label class="choice"><input type="radio" name="opt" value="next" checked><div><b>Fund "' + esc(next.title) + '" and release this payment</b><div class="small muted">' + rs(next.amount) + ' from your wallet into escrow, and ' + rs(m.amount) + ' to the freelancer. Your wallet has ' + rs(S.me.user.wallet) + '.</div></div></label>' +
          '<label class="choice"><input type="radio" name="opt" value="end"><div><b>Release this payment and end the contract</b><div class="small muted">The remaining milestones are cancelled. The agreed fee is ' + rs(fee) + ' (' + c.terms.cancelFeePct + '% of ' + rs(rest) + ').</div></div></label>',
        onOpen: function (f) {
          var ok = $('#modal-root [data-ok]');
          $$('input[name=opt]', f).forEach(function (r) { r.onchange = function () { ok.textContent = r.value === 'end' ? 'Release and end the contract' : 'Fund ' + rs(next.amount) + ' and release'; }; });
        },
        onConfirm: function (f) {
          var v = $('input[name=opt]:checked', f).value;
          return doAction(c, { action: 'approve', milestoneId: m.id, fundNext: v === 'next', endAfter: v === 'end' }, 'Approved and released ' + rs(m.amount));
        }
      });
    },
    revise: function (c, m) {
      modal({
        title: 'Ask for changes', confirm: 'Send request', sub: 'This is revision ' + (m.revisionsUsed + 1) + ' of ' + m.revisionsAllowed + '. The automatic release pauses until they resubmit.',
        body: '<div class="field"><label for="r-note">What needs to change?</label><textarea id="r-note" name="note" placeholder="Refer to the checklist items that aren\'t met yet"></textarea></div>',
        onConfirm: function (f) { return doAction(c, { action: 'revise', milestoneId: m.id, note: f.note.value }, 'Request sent'); }
      });
    },
    dispute: function (c, m) {
      modal({
        title: 'Open a dispute on "' + m.title + '"', confirm: 'Open dispute', danger: true,
        sub: 'The ' + rs(m.amount) + ' stays frozen in escrow. You negotiate first, then can ask for an evidence review, then a jury. The money can be split.',
        body: '<div class="field"><label for="d-reason">What\'s the problem?</label><textarea id="d-reason" name="reason" placeholder="Be specific. Refer to the checklist and your messages."></textarea></div>',
        onConfirm: function (f) { return doAction(c, { action: 'dispute', milestoneId: m.id, reason: f.reason.value }, 'Dispute opened'); }
      });
    },
    propose: function (c, m) { splitModal(c, m, 'Make an offer', 'Send offer', 'propose', '', 'Offer sent'); },
    vote: function (c, m) {
      splitModal(c, m, 'Your jury vote', 'Submit vote', 'vote',
        '<p class="small">Check the checklist, the ' + (m.submissions || []).length + ' submission(s), any change requests, the evidence review, and the messages and log. Then decide how much of ' + rs(m.amount) + ' the freelancer fairly earned.</p>', 'Vote recorded');
    },
    escalate: function (c, m) {
      var neg = m.dispute.stage === 'negotiation';
      modal({
        title: neg ? 'Ask for an evidence review?' : 'Send this to the jury?', confirm: neg ? 'Run the review' : 'Send to the jury',
        body: '<p>' + (neg ? 'The system scores the record (on-time delivery, checklist, check-ins, revisions, files, and both sides\' offers) and recommends a split. If you both accept, it\'s settled.'
          : 'Independent arbitrators review all the evidence and each votes on a split. The median is proposed for 48 hours. Either side may appeal once. Without enough votes funds remain frozen.') + '</p>',
        onConfirm: function () { return doAction(c, { action: 'escalate', milestoneId: m.id }, neg ? 'Evidence review ready' : 'Sent to the jury'); }
      });
    },
    withdraw: function (c) {
      var working = c.milestones.some(function (m) { return m.status === 'funded' || m.status === 'revision'; });
      modal({
        title: 'Withdraw from this contract?', confirm: 'Withdraw', danger: true,
        body: (working ? moves([['Escrow back to the client', rs(c.milestones.filter(function (m) { return m.status === 'funded' || m.status === 'revision'; }).reduce(function (s, m) { return s + m.amount; }, 0))], ['Your deposit, to the client', rs(c.stake.amount)]])
          : c.stake.status==='held' ? moves([['Your deposit, back to you', rs(c.stake.amount)]]) : '<p>No deposit has been collected.</p>') +
          '<p class="small">Your check-ins stay in the handover pack for whoever takes over. This counts as an abandonment on your trust score.</p>',
        onConfirm: function () { return doAction(c, { action: 'withdraw' }, 'You withdrew'); }
      });
    },
    cancel: function (c) {
      var working = c.milestones.filter(function (m) { return m.status === 'funded' || m.status === 'revision'; });
      var held = working.reduce(function (s, m) { return s + m.amount; }, 0);
      var fee = c.freelancerId ? working.reduce(function (s, m) { return s + Math.round(m.amount * c.terms.cancelFeePct / 100); }, 0) : 0;
      modal({
        title: 'Cancel this contract?', confirm: 'Cancel contract', danger: true,
        body: (working.length ? moves([['Cancellation fee to the freelancer', rs(fee)], ['Escrow back to you', rs(held - fee)]]) : '<p>Nothing is in progress, so this costs you nothing.</p>') + '<p class="small">The freelancer\'s deposit goes back to them.</p>',
        onConfirm: function () { return doAction(c, { action: 'cancel' }, 'Contract cancelled'); }
      });
    },
    endGhosted: function (c) {
      var rest = c.milestones.filter(function (x) { return x.status === 'unfunded'; }).reduce(function (s, x) { return s + x.amount; }, 0);
      modal({
        title: 'Close the contract?', confirm: 'Close the contract', danger: true,
        sub: 'The client hasn\'t funded the next milestone or responded in ' + c.terms.inactivityDays + ' days.',
        body: moves([['Cancellation fee from the client', rs(Math.round(rest * c.terms.cancelFeePct / 100))], ['Deposit returned', rs(c.stake.status==='held'?c.stake.amount:0)]]) + '<p class="small">Anything the client can\'t pay is shown on their trust score.</p>',
        onConfirm: function () { return doAction(c, { action: 'endGhosted' }, 'Contract closed'); }
      });
    },
    reassign: function (c) {
      modal({
        title: 'Reassign the remaining work', confirm: 'Send invitation', sub: 'The new freelancer gets the full handover pack: every check-in, file and message so far.',
        body: '<div class="field"><label for="ra-email">New freelancer\'s email</label><input id="ra-email" name="email" type="email" placeholder="freelancer2@demo.in"><div class="lookup" id="ra-lookup" aria-live="polite"></div></div>',
        onOpen: function (f) {
          f.email.addEventListener('blur', function () {
            var em = f.email.value.trim(); if (!em) return;
            Api.call('GET', '/api/users/lookup?email=' + encodeURIComponent(em)).then(function (r) { $('#ra-lookup').innerHTML = r.user ? '<b>' + esc(r.user.name) + '</b> ' + trust(r.user) : '<span class="muted">Not on Holdfast yet.</span>'; }).catch(function () {});
          });
        },
        onConfirm: function (f) { return doAction(c, { action: 'reassign', email: f.email.value }, 'Invitation sent'); }
      });
    },
    recuse: function (c, m) {
      modal({
        title: 'Step aside from this case?', confirm: 'Step aside',
        body: '<p>Step aside if you know either side, have worked with them, or can\'t judge fairly for any reason. Another arbitrator takes your place.</p><div class="field"><label for="rc-why">Reason <span class="help">(only the admins see it)</span></label><input id="rc-why" name="reason"></div>',
        onConfirm: function (f) { return doAction(c, { action: 'recuse', milestoneId: m.id, reason: f.reason.value }, 'You stepped aside. Another arbitrator will take the case.').then(function (x) { go('#'); return x; }); }
      });
    },
    proposeChange: function (c) {
      var open = c.milestones.filter(function (m) { return m.status === 'unfunded'; });
      var working = c.milestones.filter(function (m) { return m.status === 'funded' || m.status === 'revision'; });
      var opt = function (list) { return list.map(function (m) { return '<option value="' + m.id + '">' + esc(m.title) + ' (' + rs(m.amount) + ')</option>'; }).join(''); };
      modal({
        title: 'Propose a change', confirm: 'Send proposal',
        sub: 'The other side has to accept before anything changes. Money already in escrow stays as agreed.',
        body: '<div class="field"><label for="pc-type">What do you want to change?</label><select id="pc-type" name="type">' +
          '<option value="add">Add a milestone</option>' + (open.length ? '<option value="edit">Change a milestone that isn\'t funded yet</option><option value="remove">Remove a milestone that isn\'t funded yet</option>' : '') +
          (working.length ? '<option value="extend">Give more time on a milestone in progress</option>' : '') + '</select></div>' +
          '<div data-pc="edit remove"><div class="field"><label for="pc-ms">Milestone</label><select id="pc-ms" name="ms">' + opt(open) + '</select></div></div>' +
          '<div data-pc="extend"><div class="field"><label for="pc-ws">Milestone</label><select id="pc-ws" name="ws">' + opt(working) + '</select></div><div class="field"><label for="pc-days">Extra days</label><input id="pc-days" name="days" type="number" min="1" max="60" value="5"></div></div>' +
          '<div data-pc="add edit"><div class="field"><label for="pc-title">Title</label><input id="pc-title" name="title"></div>' +
          '<div class="mb-grid"><div class="field"><label for="pc-amt">Amount</label><div class="unit"><input id="pc-amt" name="amount" type="number" min="1"><span>₹</span></div></div><div class="field"><label for="pc-due">Due in</label><div class="unit"><input id="pc-due" name="due" type="number" min="1" value="7"><span>days</span></div></div><div class="field"><label for="pc-rev">Revisions</label><input id="pc-rev" name="rev" type="number" min="0" max="10" value="2"></div></div>' +
          '<div class="field"><label for="pc-cl">Done when…</label><textarea id="pc-cl" name="cl" placeholder="One item per line"></textarea></div></div>' +
          '<div class="field"><label for="pc-note">Why <span class="help">(optional)</span></label><textarea id="pc-note" name="note"></textarea></div>',
        onOpen: function (f) {
          var fill = function () {
            var m = find(c, f.ms.value);
            if (f.type.value === 'edit' && m) { f.title.value = m.title; f.amount.value = m.amount; f.due.value = m.dueDays; f.rev.value = m.revisionsAllowed; f.cl.value = m.checklist.map(function (x) { return x.text; }).join('\n'); }
            if (f.type.value === 'add') { f.title.value = ''; f.amount.value = ''; f.cl.value = ''; }
          };
          var show = function () { $$('[data-pc]', f).forEach(function (el) { el.hidden = el.getAttribute('data-pc').split(' ').indexOf(f.type.value) < 0; }); fill(); };
          f.type.onchange = show; f.ms.onchange = fill; show();
        },
        onConfirm: function (f) {
          var t = f.type.value, ch = { type: t };
          if (t === 'edit' || t === 'remove') ch.milestoneId = f.ms.value;
          if (t === 'extend') { ch.milestoneId = f.ws.value; ch.extraDays = Number(f.days.value); }
          if (t === 'add' || t === 'edit') { ch.title = f.title.value; ch.amount = Number(f.amount.value); ch.dueDays = Number(f.due.value); ch.revisionsAllowed = Number(f.rev.value); ch.checklist = f.cl.value.split('\n'); }
          return doAction(c, { action: 'proposeChange', change: ch, note: f.note.value }, 'Proposal sent. You\'ll be told when they answer.');
        }
      });
    },
    report: function (c) {
      var other = c.myRole === 'client' ? c.freelancer : c.client;
      reportModal({ contractId: c.id, userId: other && other.id }, other ? other.name : 'this contract');
    },
    block: function (c) {
      var other = c.myRole === 'client' ? c.freelancer : c.client;
      if (!other) return;
      blockToggle(other.id, other.name, c.blocked).then(function () { renderContract(c.id); });
    },
    decline: function (c) {
      modal({ title: 'Decline this invitation?', confirm: 'Decline', danger: true, body: '<p>The client will be told you declined.</p>', onConfirm: function () { return doAction(c, { action: 'decline' }, 'Invitation declined').then(function (x) { go('#'); return x; }); } });
    }
  };
  function splitModal(c, m, title, confirm, action, intro, done) {
    modal({
      title: title, confirm: confirm,
      body: (intro || '') + '<label for="pct">Share for the freelancer: <span id="pctv" class="money">50%</span></label><input id="pct" type="range" name="pct" min="0" max="100" step="5" value="50">' +
        '<div id="pctbar"></div><div class="field" style="margin-top:14px"><label for="sp-note">Reason' + (action === 'vote' ? '' : ' <span class="help">(optional)</span>') + '</label><textarea id="sp-note" name="note"></textarea></div>',
      onOpen: function (f) {
        var upd = function () { $('#pctv').textContent = f.pct.value + '%'; $('#pctbar').innerHTML = splitBar(m.amount, Number(f.pct.value), 'Split'); };
        f.pct.addEventListener('input', upd); upd();
      },
      onConfirm: function (f) { return doAction(c, { action: action, milestoneId: m.id, freelancerPct: Number(f.pct.value), note: f.note.value }, done); }
    });
  }
  return renderContract(...args);
}
