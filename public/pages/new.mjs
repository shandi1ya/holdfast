export function mount({S,go,rs,Api,Store,$,$$,modal,esc,validate,filled,isEmail,fieldError,strip,ic,errBox,busy,identify,toast,initials,trust}, ...args) {
  function renderNew() {
    var submission={},lookupTimer,removed=[];
    if (S.me.user.role !== 'client') { go('#'); return; }
    var ms = [
      { title: 'Design', amount: 15000, dueDays: 7, revisionsAllowed: 2, checklist: 'Homepage design approved in Figma\nMobile layout included' },
      { title: 'Build', amount: 30000, dueDays: 14, revisionsAllowed: 2, checklist: 'All pages built and responsive\nContact form sends email' },
      { title: 'Launch', amount: 10000, dueDays: 5, revisionsAllowed: 1, checklist: 'Site live on client domain\nSource code handed over' }
    ];
    var terms = { proof: true, stakePct: 5, reviewDays: 7, inactivityDays: 7, cancelFeePct: 20 };
    var TERMS = [
      ['stakePct', 'Freelancer deposit', '%', 0, 30, function (v, tot) { return 'At first funding the freelancer locks ' + rs(Math.round(tot * v / 100)) + ' while working. It goes to you if they abandon funded work, and back to them when the contract ends normally. Freelancers with 3+ clean completions skip it.'; }],
      ['reviewDays', 'Review window', 'days', 1, 30, function (v) { return 'After each submission you have ' + v + ' days to approve, ask for changes or dispute. If you don\'t respond, the payment releases to the freelancer.'; }],
      ['inactivityDays', 'Inactivity limit', 'days', 2, 60, function (v) { return 'If the freelancer posts nothing for ' + v + ' days plus a day of grace on funded work, they\'re removed and you get the escrow and their deposit. If you leave the next milestone unfunded for ' + v + ' days, they can close the contract.'; }],
      ['cancelFeePct', 'Cancellation fee', '%', 0, 50, function (v) { return v + '% of the unfinished work goes to the freelancer if you end the contract early, or if they close it because you stopped responding.'; }]
    ];
    var saved = { title: '', desc: '', email: '' };
    var templates = {
      'Graphic design': ['Visual direction|Two distinct concept boards', 'Identity kit|Vector logo and colour specifications', 'Handover|Editable artwork and export pack'],
      'UI/UX': ['User flow|Main journey and exception states', 'Interface|Desktop and mobile screens', 'Prototype|Clickable prototype and component library'],
      'Website': ['Design|Homepage and mobile layout', 'Build|Responsive pages and working forms', 'Launch|Deployment and repository handover'],
      'Video editing': ['Rough cut|Storyboard sequence and audio', 'Final edit|Colour grading, captions and master export'],
      'Social media': ['Content calendar|Topics and posting dates', 'Campaign assets|Approved formats and editable templates'],
      'Writing': ['Outline|Structure and research sources', 'Manuscript|Edited draft with citations'],
      'Photography': ['Contact sheet|Shortlist and usage rights', 'Final selects|Retouched high-resolution files'],
      'Software': ['Specification|Acceptance tests and interface contract', 'Implementation|Source, tests and working build', 'Handover|Deployment guide and walkthrough'],
      'Custom': ['|']
    };
    var key = 'hf-draft-v1-' + Api.mode + '-' + S.me.user.id, stage = 0, selected = '';
    var steps = ['Template','Participants','Milestones','Protection','Review'];
    function persist() {
      if (!Api.tour) Store.set(key, JSON.stringify({ stage, selected, saved, terms, ms }));
    }
    if (!Api.tour) {
      try {
        var draft = JSON.parse(Store.get(key));
        if (draft && Array.isArray(draft.ms) && draft.ms.length && steps[draft.stage] && templates[draft.selected]) {
          ({stage, selected, saved, terms, ms} = draft);
        }
      } catch (e) { Store.del(key); }
    }
    function choose(name) {
      selected = name; removed=[];
      ms = templates[name].map(function (line, i) {
        var parts = line.split('|');
        return { title: parts[0], amount: name === 'Custom' ? '' : [5000,10000,5000][i], dueDays: 7, revisionsAllowed: 2, checklist: parts[1] };
      });
      show(1);
    }
    function show(i) {
      stage = i; persist(); draw(); window.scrollTo(0,0);
    }
    function participantChecks() {
      return [[$('#f-title'),v=>filled(v) && v.trim().length<=120,'Enter a title of up to 120 characters.'],
        [$('#f-desc'),v=>v.trim().length<=3000,'Keep the description within 3,000 characters.'],
        [$('#f-email'),v=>isEmail(v) && v.trim().length<=200,'Enter a valid freelancer email.'],
        [$('#f-email'),v=>v.trim().toLowerCase()!==S.me.user.email.toLowerCase(),'Use the freelancer’s email instead of your own.']];
    }
    function milestoneChecks() {
      var checks=[];
      var whole=(min,max)=>v=>v.trim()!=='' && Number.isInteger(Number(v)) && Number(v)>=min && Number(v)<=max;
      $$('.mb').forEach(el=>{
        var field=k=>$('[data-k="'+k+'"]',el);
        checks.push([field('title'),v=>filled(v) && v.trim().length<=120,'Enter a milestone title of up to 120 characters.'],
          [field('amount'),whole(1,10000000),'Use whole rupees from ₹1 to ₹1,00,00,000.'],
          [field('dueDays'),whole(1,365),'Choose a whole number of days from 1 to 365.'],
          [field('revisionsAllowed'),whole(0,10),'Choose 0 to 10 revisions.'],
          [field('checklist'),v=>v.split('\n').map(x=>x.trim()).filter(Boolean).length<=15 && filled(v),
            'Add 1 to 15 acceptance criteria, one per line.'],
          [field('checklist'),v=>v.split('\n').every(line=>line.trim().length<=200),'Use at most 200 characters per criterion.']);
      });
      return checks;
    }
    function stageUI() {
      var wrapper = $('.builder'), form = wrapper.firstElementChild;
      var n = 0;
      Array.from(form.children).forEach(function (el) {
        if (el.matches('.step-h')) { n++; $('.n',el).textContent = n+1; }
        el.hidden = n !== stage;
      });
      wrapper.insertAdjacentHTML('beforebegin','<div class="steps">' + steps.map(function (label,i) {
        return '<span '+(i === stage ? 'aria-current="step"' : '')+'>' + (i+1) + ' · ' + label + '</span>';
      }).join('') + '</div>');
      if (stage === 0) {
        wrapper.lastElementChild.hidden = true; wrapper.style.display = 'block';
        form.insertAdjacentHTML('afterbegin','<h2>Start with a template</h2><p>Adjust the sample prices and deliverables to fit your project.</p><div class="templates">' +
          Object.keys(templates).map(function (name) { return '<button data-template="'+name+'"><b>'+name+'</b><span>'+ (name === 'Custom' ? 'Build your own' : templates[name].map(x=>x.split('|')[0]).join(' · '))+'</span></button>'; }).join('')+'</div>');
        $$('[data-template]').forEach(b=>b.onclick = function () {
          if (selected === b.dataset.template) return show(1);
          if (selected) return modal({title:'Replace your milestones?',body:'Your project and protection terms stay saved.',confirm:'Replace milestones',onConfirm:()=>choose(b.dataset.template)});
          choose(b.dataset.template);
        });
      }
      if (stage === 3) {
        var stake = $('[data-term=stakePct]');
        stake.closest('.term').insertAdjacentHTML('afterend','<div class="row presets">'+[0,5,10].map(v=>'<button class="btn sm" data-pct="'+v+'">'+v+'%</button>').join('')+'</div>');
        $$('[data-pct]').forEach(b=>b.onclick=()=>{stake.value=b.dataset.pct; capture(); refresh(); persist();});
      }
      if (stage === 4) {
        form.insertAdjacentHTML('afterbegin','<div class="panel"><h2>'+esc(saved.title)+'</h2><p>'+esc(S.me.user.name)+' → '+esc(saved.email)+'</p><p>'+esc(saved.desc)+'</p>'+
          ms.map(m=>'<hr><b>'+esc(m.title)+' · '+rs(m.amount)+'</b><p>'+esc(m.dueDays)+' days · '+esc(m.revisionsAllowed)+' revisions</p><p style="white-space:pre-line">'+esc(m.checklist)+'</p>').join('')+
          '<hr><h3>Protection</h3><p>Each submission requires a review copy and a separate final file or secure link.</p>'+
          TERMS.map(t=>'<p><b>'+t[1]+'</b> · '+esc(terms[t[0]])+' '+t[2]+'<br>'+esc(t[5](terms[t[0]],total()))+'</p>').join('')+'</div>');
      }
      $('[data-create]').hidden = stage !== 4;
      if (stage) {
        form.insertAdjacentHTML('beforeend','<div class="row wizard-foot"><button class="btn" data-back>Back</button>'+(stage<4?'<button class="btn primary" data-next>Continue</button>':'')+
          (Api.tour ? '' : '<span class="tiny muted">Draft saved on this device</span><button class="btn quiet sm" data-discard>Discard</button>')+'</div>');
        $('[data-back]').onclick=()=>{ capture(); show(stage-1); };
        if ($('[data-discard]')) $('[data-discard]').onclick=()=>modal({title:'Discard this draft?',body:'Your saved project details and milestones will be deleted.',confirm:'Discard',onConfirm:()=>{Store.del(key);renderNew();}});
        if (stage<4) $('[data-next]').onclick=()=>{
          capture();
          if (stage===1 && !validate(form,participantChecks())) return;
          if (stage===2 && !validate(form,milestoneChecks())) return;
          var fields = stage===3 ? $$('[data-term]') : [];
          for (var field of fields) {
            field.required=true;
            if (!field.value.trim() || !field.checkValidity()) { fieldError(field, 'Enter a whole number from '+field.min+' to '+field.max+'.'); field.focus(); return; }
          }
          show(stage+1);
        };
      }
      wrapper.oninput = ()=>{ capture(); refresh(); persist(); };
      persist();
    }
    function total() { return ms.reduce(function (s, m) { return s + (Number(m.amount) || 0); }, 0); }
    function summaryHtml() {
      var tot = total();
      var preview = { milestones: ms.map(function (m, i) { return { id: 'p' + i, title: m.title || 'Milestone ' + (i + 1), amount: Number(m.amount) || 1, status: i === 0 ? 'funded' : 'unfunded' }; }) };
      return strip(preview, 'md') +
        '<div style="margin-top:14px">' + ms.map(function (m, i) { return '<div class="sumline"><span>' + esc(m.title || 'Milestone ' + (i + 1)) + '</span><span class="num">' + rs(m.amount) + '</span></div>'; }).join('') +
        '<div class="sumline total"><span>Total</span><span class="money" style="font-size:20px">' + rs(tot) + '</span></div>' +
        '<div class="sumline"><span class="muted">You fund first</span><span class="num">' + rs(ms[0] ? ms[0].amount : 0) + '</span></div>' +
        '<div class="sumline"><span class="muted">Freelancer deposit</span><span class="num">' + rs(Math.round(tot * terms.stakePct / 100)) + '</span></div></div>';
    }
    // after a value changes: update the summary and the plain-words explanation of each term, leaving the form in place
    function refresh() {
      var tot = total(), sum = $('#f-sum');
      if (sum) sum.innerHTML = summaryHtml();
      TERMS.forEach(function (t) { var h = $('[data-termhelp="' + t[0] + '"]'); if (h) h.textContent = t[5](terms[t[0]], tot); });
    }
    function draw() {
      var tot = total();
      $('#content').innerHTML = '<div class="crumbs"><a href="#">Contracts</a> / New</div><h1>New contract</h1>' +
        '<p class="muted" style="margin:8px 0 0;max-width:62ch">You fund one milestone at a time. Each payment is locked in escrow before work starts and released when you approve the work.</p>' +
        '<div class="builder"><div>' +
        '<div class="step-h"><span class="n">1</span><h2>Project and freelancer</h2></div><div class="panel">' +
        '<div class="field"><label for="f-title">Project title</label><input id="f-title" placeholder="Portfolio website redesign"></div>' +
        '<div class="field"><label for="f-desc">What you need <span class="help">(optional)</span></label><textarea id="f-desc" placeholder="Goals, links, anything the freelancer should know"></textarea></div>' +
        '<div class="field" style="margin:0"><label for="f-email">Freelancer\'s email</label><input id="f-email" type="email" placeholder="freelancer@demo.in"><div class="lookup" id="f-lookup" aria-live="polite"></div></div></div>' +
        '<div class="step-h"><span class="n">2</span><h2>Milestones</h2></div>' +
        ms.map(function (m, i) {
          return '<div class="mb" data-i="' + i + '"><div class="row between" style="margin-bottom:12px"><h3>Milestone ' + (i + 1) + '</h3>' +
            (ms.length > 1 ? '<button class="btn quiet sm" data-del="' + i + '">Remove</button>' : '') + '</div>' +
            '<div class="mb-grid"><div class="field wide"><label for="m' + i + '-title">Title</label><input id="m' + i + '-title" data-k="title" value="' + esc(m.title) + '"></div>' +
            '<div class="field"><label for="m' + i + '-amount">Amount</label><div class="unit"><input id="m' + i + '-amount" data-k="amount" type="number" min="1" value="' + esc(m.amount) + '" inputmode="numeric"><span>₹</span></div></div>' +
            '<div class="field"><label for="m' + i + '-due">Due in</label><div class="unit"><input id="m' + i + '-due" data-k="dueDays" type="number" min="1" value="' + esc(m.dueDays) + '"><span>days</span></div></div>' +
            '<div class="field"><label for="m' + i + '-rev">Revisions</label><input id="m' + i + '-rev" data-k="revisionsAllowed" type="number" min="0" max="10" value="' + esc(m.revisionsAllowed) + '"></div></div>' +
            '<div class="field" style="margin:14px 0 0"><label for="m' + i + '-check">Done when…</label><textarea id="m' + i + '-check" data-k="checklist" placeholder="One item per line">' + esc(m.checklist) + '</textarea>' +
            '<div class="help">One item per line. You\'ll judge the work against this list, and so will anyone settling a dispute.</div></div></div>';
        }).join('') +
        (removed.length?'<div class="undo-line" role="status"><span>Removed '+esc(removed.at(-1).item.title || 'untitled milestone')+'</span><button class="btn sm" data-undo>Undo</button></div>':'')+
        '<button class="btn" data-add>' + ic('plus') + 'Add milestone</button>' +
        '<div class="step-h"><span class="n">3</span><h2>Protection terms</h2></div><div class="panel">' +
        TERMS.map(function (t) {
          return '<div class="term field"><div><b>' + t[1] + '</b><div class="help" data-termhelp="' + t[0] + '">' + esc(t[5](terms[t[0]], tot)) + '</div></div><div class="unit"><input aria-label="' + t[1] + '" data-term="' + t[0] + '" type="number" min="' + t[3] + '" max="' + t[4] + '" value="' + esc(terms[t[0]]) + '"><span>' + t[2] + '</span></div></div>';
        }).join('') + '</div></div>' +
        '<div class="sticky"><div class="panel"><h3 style="margin-bottom:12px">Summary</h3><div id="f-sum" aria-live="polite">' + summaryHtml() + '</div>' +
        '<p class="help" style="margin:10px 0 14px">Your wallet has ' + rs(S.me.user.wallet) + '. Nothing is charged until the freelancer accepts and you fund milestone 1.</p>' +
        '<button class="btn primary block" data-create>Send invitation</button><div id="f-err" aria-live="assertive"></div></div></div></div>';
      bind(); stageUI();
    }
    function capture() {
      var t = $('#f-title'); if (!t) return;
      saved.title = t.value; saved.desc = $('#f-desc').value; saved.email = $('#f-email').value;
      $$('.mb').forEach(function (el) { var i = Number(el.getAttribute('data-i')); $$('[data-k]', el).forEach(function (inp) { ms[i][inp.getAttribute('data-k')] = inp.value; }); });
      $$('[data-term]').forEach(function (inp) { terms[inp.getAttribute('data-term')] = Number(inp.value); });
    }
    function bind() {
      $('#f-title').value = saved.title; $('#f-desc').value = saved.desc; $('#f-email').value = saved.email;
      if (saved.email && stage === 1) lookup();
      $$('[data-k], [data-term]').forEach(function (inp) {
        inp.addEventListener('change', function () { capture(); refresh(); });
      });
      $('#f-email').addEventListener('input', function () {
        clearTimeout(lookupTimer);
        $('#f-lookup').textContent='';
        if (isEmail(this.value)) lookupTimer=setTimeout(()=>{if(this.isConnected) lookup();},300);
      });
      $('[data-add]').disabled = ms.length >= 12;
      $('[data-add]').onclick = function () { capture(); ms.push({ title: '', amount: 10000, dueDays: 7, revisionsAllowed: 2, checklist: '' }); draw(); var last = $$('.mb'); last[last.length - 1].querySelector('input').focus(); };
      $$('[data-del]').forEach(b=>b.onclick=()=>{
        capture();
        var index=Number(b.dataset.del);
        removed.push({index,item:ms.splice(index,1)[0]});
        if(removed.length>12) removed.shift();
        draw();
        $('[data-undo]').focus();
      });
      var undo=$('[data-undo]');
      if(undo) {
        undo.disabled=ms.length>=12;
        undo.onclick=()=>{
          if(ms.length>=12 || !removed.length) return;
          capture();
          var {index,item}=removed.pop();
          ms.splice(index,0,item);
          draw();
          $('#m'+index+'-title').focus();
          toast('Milestone restored');
        };
      }
      $('[data-create]').onclick = function () {
        capture();
        $('#f-err').innerHTML = '';
        if (participantChecks().some(([input,test])=>!test(input.value))) {
          show(1);
          validate($('#content'),participantChecks());
          return;
        }
        if (milestoneChecks().some(([input,test])=>!test(input.value))) {
          show(2);
          validate($('#content'),milestoneChecks());
          return;
        }
        var createBtn = $('[data-create]'); busy(createBtn, true);
        var body = {
          title: saved.title, description: saved.desc, freelancerEmail: saved.email, terms: terms,
          milestones: ms.map(function (m) { return { title: m.title, amount: Number(m.amount), dueDays: Number(m.dueDays), revisionsAllowed: Number(m.revisionsAllowed), checklist: String(m.checklist).split('\n') }; })
        };
        identify(submission,body);
        Api.call('POST', '/api/contracts', body).then(function (r) { if (!Api.tour) Store.del(key); toast('Invitation sent'); go('#c-' + r.contract.id); })
          .catch(function (e) { if(!createBtn.isConnected) return; busy(createBtn, false); $('#f-err').innerHTML = errBox(e.message); });
      };
    }
    function lookup() {
      var em = $('#f-email').value.trim();
      saved.email = em;
      if (!em) { $('#f-lookup').innerHTML = ''; return; }
      Api.call('GET', '/api/users/lookup?email=' + encodeURIComponent(em)).then(function (r) {
        if (!$('#f-lookup') || $('#f-email').value.trim() !== em) return;
        var u = r.user;
        $('#f-lookup').innerHTML = !u ? '<span class="muted">Not on Holdfast yet. They\'ll see the invitation when they sign up with this email.</span>'
          : u.role !== 'freelancer' ? '<span class="neg">That account isn\'t a freelancer account.</span>'
            : '<div class="row" style="gap:10px"><span class="av sm freelancer">' + initials(u.name) + '</span><b>' + esc(u.name) + '</b>' + trust(u) + (u.reputation.depositWaived ? '<span class="chip vault">Deposit waived, trusted</span>' : '') + '</div>';
      }).catch(function () {});
    }
    draw();
  }
  return renderNew(...args);
}
