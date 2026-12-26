export function mount({S,go,skeleton,Api,$,esc,fmtDate,ic,fmtDay,rs,$$,modal,toast,errBox,current}, ...args) {
  /* ---------------- admin console ---------------- */
  var adminRequest=0;
  function renderAdmin(searching) {
    if(!current()) return;
    if (!S.me.isAdmin) { go('#'); return; }
    if (!searching) skeleton();
    var tab = S.adminTab || 'reports', request=++adminRequest;
    var query='?page='+(S.adminPage||1)+(tab==='users'?'&q='+encodeURIComponent(S.adminQ||''):'');
    Promise.all([Api.call('GET', '/api/admin/stats'), Api.call('GET','/api/admin/'+tab+query)]).then(function (res) {
      if (!current() || request!==adminRequest) return;
      var focus=searching && document.activeElement===$('#aqi');
      var st = res[0], d = res[1], body = '';
      if (tab === 'reports') body = d.reports.length ? d.reports.map(function (x) {
        return '<div class="arow"><div><b>' + esc(x.reason.replace(/-/g, ' ')) + '</b> <span class="chip ' + (x.status === 'open' ? 'signal' : 'paid') + '">' + x.status + '</span><div class="small">' + esc(x.details || 'No details') + '</div>' +
          '<div class="tiny muted">From ' + esc(x.byName) + (x.userName ? ' about ' + esc(x.userName) : '') + (x.contractTitle ? ', contract "' + esc(x.contractTitle) + '"' : '') + ', ' + fmtDate(x.at) + (x.resolution ? '. Outcome: ' + esc(x.resolution) : '') + '</div></div>' +
          '<div class="row" style="gap:6px">' + (x.contractId ? '<a class="btn sm quiet" href="#ac-' + x.contractId + '">Contract</a>' : '') + (x.userId ? '<button class="btn sm quiet" data-freeze="' + x.userId + '" data-name="' + esc(x.userName) + '">Suspend user</button>' : '') +
          (x.status === 'open' ? '<button class="btn sm" data-resolve="' + x.id + '">Resolve</button>' : '') + '</div></div>';
      }).join('') : '<p class="muted">No reports.</p>';
      if (tab === 'users') body = '<form class="searchbox" id="aq" role="search" style="margin-bottom:12px"><label class="sr" for="aqi">Search users</label>' + ic('search') + '<input id="aqi" name="q" placeholder="Name or email" value="' + esc(S.adminQ || '') + '"></form>' +
        d.users.map(function (x) {
          return '<div class="arow"><div><b>' + esc(x.name) + '</b> <span class="chip">' + x.role + '</span>' + (x.frozen ? ' <span class="chip danger">Suspended</span>' : '') + (x.emailVerified ? '' : ' <span class="chip signal">Unconfirmed email</span>') +
            '<div class="tiny muted">' + esc(x.email) + ', joined ' + fmtDay(x.createdAt) + (x.frozen ? '. Reason: ' + esc(x.frozen.reason) : '') + '</div></div><div class="row" style="gap:6px"><a class="btn sm quiet" href="#u-' + x.id + '">Profile</a>' +
            (x.id === S.me.user.id ? '' : x.frozen ? '<button class="btn sm" data-unfreeze="' + x.id + '">Lift suspension</button>' : '<button class="btn sm quiet" data-freeze="' + x.id + '" data-name="' + esc(x.name) + '">Suspend</button>') + '</div></div>';
        }).join('');
      if(tab==='users' && !d.users.length) body+='<p class="muted" role="status">No matching people. Try a shorter name or email.</p>';
      if (tab === 'visits') {
        var most = Math.max.apply(null, d.days.map(function (x) { return x.total; }).concat([1]));
        var total30 = d.days.reduce(function (n, x) { return n + x.total; }, 0);
        body = '<p class="small muted" style="margin-top:0">' + (Api.mode === 'local' ? 'The browser demo doesn\'t count visits. The full version counts them here.'
          : 'Page visits from people who chose "Allow" on the cookie notice. Nothing about the visitor is stored, only the page and the day. Counts are kept for ' + d.keptDays + ' days, and each day runs on UTC time.') + '</p>' +
          (total30 ? '<div class="tscroll"><table class="vtable"><caption class="sr">Visits per day, last 30 days</caption><thead><tr><th scope="col">Day</th><th scope="col">Visits</th><th scope="col">Most opened</th></tr></thead><tbody>' + d.days.map(function (x) {
            var top = Object.keys(x.pages).sort(function (a, b) { return x.pages[b] - x.pages[a]; }).slice(0, 3).map(function (k) { return esc(k) + ' ' + x.pages[k]; }).join(', ');
            return '<tr><th scope="row">' + fmtDay(Date.parse(x.day + 'T12:00:00Z')) + '</th><td>' + (x.total ? '<span class="vbar" style="width:' + Math.round(x.total / most * 120) + 'px"></span>' : '') + x.total + '</td><td class="muted">' + (top || 'None') + '</td></tr>';
          }).join('') + '</tbody></table></div>' : '<p class="muted">No visits counted in the last 30 days.</p>');
      }
      if (tab === 'disputes') body = d.disputes.length ? d.disputes.map(function (x) {
        return '<div class="arow"><div><b>' + esc(x.contractTitle) + '</b>, ' + esc(x.milestone) + ' <span class="money">' + rs(x.amount) + '</span> <span class="chip ' + (x.stage === 'resolved' ? 'paid' : 'danger') + '">' + x.stage + '</span>' +
          '<div class="small">"' + esc(x.reason) + '"</div><div class="tiny muted">' + esc(x.client) + ' and ' + esc(x.freelancer) + ', opened ' + fmtDate(x.openedAt) + (x.stage === 'jury' ? ', jury: ' + esc(x.jurors.join(', ') || 'waiting for arbitrators') + ', ' + x.votes + ' votes' : '') + (x.outcome ? ', settled at ' + x.outcome.freelancerPct + '% to the freelancer' : '') + '</div></div>' +
          '<a class="btn sm quiet" href="#ac-' + x.contractId + '">Open</a></div>';
      }).join('') : '<p class="muted">No disputes.</p>';
      if (d.pages>1) body+='<div class="pager"><button class="btn sm" data-apage="'+(d.page-1)+'" '+(d.page<=1?'disabled':'')+'>Previous</button><span>Page '+d.page+' of '+d.pages+'</span><button class="btn sm" data-apage="'+(d.page+1)+'" '+(d.page>=d.pages?'disabled':'')+'>Next</button></div>';
      var recent=st.errors?.length ? '<details class="panel operations"><summary>Recent errors · Since restart</summary>'+
        st.errors.map(x=>'<div class="arow"><span>'+esc(x.source==='api'?'API':'Browser')+' · '+esc(x.area)+' · '+esc(x.kind)+'</span>'+
          '<span class="muted">'+x.count+' occurrences · '+fmtDate(x.lastAt)+'</span></div>').join('')+'</details>' : '';
      $('#content').innerHTML = '<h1>Admin</h1><div class="summary">' + [['People', st.users], ['Contracts running', st.activeContracts], ['In escrow', rs(st.escrowHeld)], ['Open disputes', st.openDisputes], ['Open reports', st.openReports], ['Suspended', st.frozen], ['Visits, last 7 days', st.visits7 || 0]].concat(st.latency ? [['API p95',st.latency.p95Ms==null?'—':st.latency.p95Ms+' ms']] : []).map(function (x) { return '<div><div class="k">' + x[0] + '</div><div class="v">' + x[1] + '</div></div>'; }).join('') + '</div>' +
        recent + '<div class="panel" style="margin-top:24px"><div class="tabs" role="tablist">' + [['reports', 'Reports'], ['disputes', 'Disputes'], ['users', 'People'], ['visits', 'Visits']].map(function (t) { return '<button role="tab" aria-selected="' + (t[0] === tab) + '" class="' + (t[0] === tab ? 'on' : '') + '" data-atab="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div>' + body + '</div>';
      $$('[data-atab]').forEach(function (b) { b.onclick = function () { S.adminPage=1; S.adminTab = b.getAttribute('data-atab'); renderAdmin(); }; });
      $$('[data-apage]').forEach(b=>b.onclick=()=>{S.adminPage=Number(b.dataset.apage);renderAdmin();});
      var aq=$('#aq'), timer;
      if(aq) {
        if(focus) aq.q.focus({preventScroll:true});
        function search() {
          if(!aq.isConnected) return;
          S.adminPage=1; S.adminQ=aq.q.value; renderAdmin(true);
        }
        aq.q.oninput=()=>{adminRequest++; clearTimeout(timer);timer=setTimeout(search,300);};
        aq.onsubmit=e=>{e.preventDefault();clearTimeout(timer);search();};
      }
      $$('[data-resolve]').forEach(function (b) {
        b.onclick = function () { modal({ title: 'Resolve this report', confirm: 'Mark resolved', body: '<div class="field"><label for="rs-n">What did you do? <span class="help">(the reporter is told)</span></label><textarea id="rs-n" name="note"></textarea></div>', onConfirm: function (f) { return Api.call('POST', '/api/admin/reports/' + b.getAttribute('data-resolve') + '/resolve', { note: f.note.value }).then(function () { renderAdmin(); return 'Report resolved'; }); } }); };
      });
      $$('[data-freeze]').forEach(function (b) {
        b.onclick = function () { modal({ title: 'Suspend ' + b.getAttribute('data-name') + '?', confirm: 'Suspend', danger: true, sub: 'They\'re signed out and can\'t log in. Their contracts keep their money in escrow.', body: '<div class="field"><label for="fz-r">Reason <span class="help">(they\'ll see it)</span></label><input id="fz-r" name="reason"></div>', onConfirm: function (f) { return Api.call('POST', '/api/admin/users/' + b.getAttribute('data-freeze') + '/freeze', { reason: f.reason.value }).then(function () { renderAdmin(); return 'Account suspended'; }); } }); };
      });
      $$('[data-unfreeze]').forEach(function (b) { b.onclick = function () { Api.call('POST', '/api/admin/users/' + b.getAttribute('data-unfreeze') + '/unfreeze').then(function () { toast('Suspension lifted'); renderAdmin(); }).catch(function (e) { toast(e.message, true); }); }; });
    }).catch(function (e) { if(!current() || request!==adminRequest) return; $('#content').innerHTML = errBox(e.message); });
  }
  return renderAdmin(...args);
}
