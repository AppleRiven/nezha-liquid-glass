const $=s=>document.querySelector(s),fmt=(n,d=1)=>{if(!Number.isFinite(+n)||+n<=0)return"0 B";let u=["B","KB","MB","GB","TB"],i=Math.min(Math.floor(Math.log(n)/Math.log(1024)),4);return(n/1024**i).toFixed(i?d:0)+" "+u[i]},short=n=>{if(!Number.isFinite(+n)||+n<=0)return"0";let u=["","K","M","G","T"],i=Math.min(Math.floor(Math.log(n)/Math.log(1024)),4);return(n/1024**i).toFixed(i>1?1:0)+u[i]},rate=n=>fmt(n)+"/s",pct=(a,b)=>b?Math.min(100,a/b*100):0,online=s=>Date.now()/1000-s.last_active<180;
const svgIcon=k=>`<img src="/assets/os/${k}.svg" alt="">`,os=s=>{let p=(s.platform||"").toLowerCase();return p.includes("ubuntu")?["Ubuntu","ubuntu"]:p.includes("debian")?["Debian","debian"]:p.includes("windows")?["Windows","windows"]:p.includes("alpine")?["Alpine","alpine"]:[p||"Linux","linux"]};
const duration=n=>{let d=Math.floor(n/86400),h=Math.floor(n%86400/3600),m=Math.floor(n%3600/60);return d?`${d}天 ${h}小时`:`${h}小时 ${m}分`},remaining=s=>{if(!s.end_date)return"长期";let d=Math.ceil((Date.parse(s.end_date)-Date.now())/86400000);return d<0?`已过期 ${-d}天`:d?`${d}天`:"今天到期"};
const palette=v=>v<30?"#4cd964":v<50?"#a0e045":v<70?"#ffd60a":v<85?"#ff9500":"#ff5b71";
const metric=(n,v,unit="%")=>`<div class="detail-metric"><div><span>${n}</span><strong>${v.toFixed? v.toFixed(1):v}${unit}</strong></div><div class="detail-bar"><i style="width:${Math.min(100,+v||0)}%;background:${palette(+v||0)}"></i></div></div>`;
function flag(cc){return cc?`<span class="flag-badge"><img src="/assets/flags/${cc.toLowerCase()}.svg" alt="${cc}"></span>`:""}
function item(k,v){return `<div class="spec"><small>${k}</small><strong>${v||"—"}</strong></div>`}

/* ---------- rolling history: 1 sample/3s, 1200 points ≈ 1h, localStorage (browser-side only) ---------- */
const CAP=1200,STEP=3,PAD={l:40,r:10,t:8,b:6};
let SID=location.pathname.split("/").filter(Boolean).pop();
let hist={t:[],cpu:[],mem:[],disk:[],down:[],up:[]};
try{let saved=JSON.parse(localStorage.getItem("nz-hist-v3-"+SID)||"null");if(saved&&Array.isArray(saved.t)&&Array.isArray(saved.cpu)&&saved.t.length===saved.cpu.length)hist=saved}catch{}
if(!Array.isArray(hist.disk)||hist.disk.length!==hist.t.length)hist.disk=new Array(hist.t.length).fill(0);
function push(s){
  const now=Math.floor(Date.now()/1000);
  if(hist.t.length&&now-hist.t[hist.t.length-1]<STEP-2)return;
  hist.t.push(now);hist.cpu.push(+(+s.cpu||0).toFixed(2));hist.mem.push(+pct(s.mem_used,s.mem_total).toFixed(2));hist.disk.push(+pct(s.disk_used,s.disk_total).toFixed(2));hist.down.push(Math.round(+s.net_in_speed||0));hist.up.push(Math.round(+s.net_out_speed||0));
  for(const k in hist)if(hist[k].length>CAP)hist[k].splice(0,hist[k].length-CAP);
  try{localStorage.setItem("nz-hist-v3-"+SID,JSON.stringify(hist))}catch{}
}
const hhmm=t=>{const d=new Date(t*1000);return `${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}:${String(d.getSeconds()).padStart(2,"0")}`};

/* ---------- dependency-free canvas charts with crosshair interaction ---------- */
function niceMax(v){const p=10**Math.floor(Math.log10(v));const m=v/p;return(m<=1?1:m<=2?2:m<=5?5:10)*p}
const G={};
function drawOne(st){
  const cv=st.cv,dpr=devicePixelRatio||1,W=cv.clientWidth,H=cv.clientHeight;if(!W)return;
  if(cv.width!==Math.round(W*dpr)){cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr)}
  const g=cv.getContext("2d");g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,W,H);
  const iw=W-PAD.l-PAD.r,ih=H-PAD.t-PAD.b,len=st.series[0].data.length;
  let max=st.opt.max;
  if(!max){max=0;for(const s of st.series)for(const v of s.data)if(v>max)max=v;max=niceMax(max||1)}
  st._max=max;st._iw=iw;st._ih=ih;st._len=len;
  const dark=document.body.classList.contains("dark");
  g.strokeStyle=dark?"rgba(255,255,255,.1)":"rgba(120,140,175,.2)";g.fillStyle=dark?"rgba(210,222,245,.55)":"rgba(90,105,135,.75)";g.font="9.5px Inter,system-ui";g.textAlign="right";g.lineWidth=1;
  for(let i=0;i<=2;i++){const y=PAD.t+ih*i/2,val=max*(1-i/2);g.beginPath();g.moveTo(PAD.l,y+.5);g.lineTo(W-PAD.r,y+.5);g.stroke();g.fillText(st.opt.fmt?st.opt.fmt(val):Math.round(val)+(st.opt.unit||""),PAD.l-5,y+3.5)}
  const X=i=>PAD.l+iw*(CAP-len+i)/(CAP-1),Y=v=>PAD.t+ih*(1-Math.min(v,max)/max);
  for(const s of st.series){
    const d=s.data;if(d.length<2)continue;
    g.beginPath();g.moveTo(X(0),Y(d[0]));
    for(let i=1;i<d.length;i++){const xm=(X(i-1)+X(i))/2;g.bezierCurveTo(xm,Y(d[i-1]),xm,Y(d[i]),X(i),Y(d[i]))}
    if(s.fill){g.save();g.lineTo(X(d.length-1),PAD.t+ih);g.lineTo(X(0),PAD.t+ih);g.closePath();const gr=g.createLinearGradient(0,PAD.t,0,PAD.t+ih);gr.addColorStop(0,s.fill);gr.addColorStop(1,"rgba(255,255,255,0)");g.fillStyle=gr;g.fill();g.restore()}
    g.beginPath();g.moveTo(X(0),Y(d[0]));
    for(let i=1;i<d.length;i++){const xm=(X(i-1)+X(i))/2;g.bezierCurveTo(xm,Y(d[i-1]),xm,Y(d[i]),X(i),Y(d[i]))}
    g.strokeStyle=s.color;g.lineWidth=1.8;g.lineJoin="round";g.stroke();
    const lx=X(d.length-1),ly=Y(d[d.length-1]);
    g.beginPath();g.arc(lx,ly,3,0,7);g.fillStyle=s.color;g.fill();
    g.beginPath();g.arc(lx,ly,3,0,7);g.strokeStyle=dark?"rgba(10,16,32,.9)":"#fff";g.lineWidth=1.4;g.stroke();
  }
  /* crosshair + tooltip */
  if(st.hover!=null&&st.hover>=0&&st.hover<len&&len>1){
    const i=st.hover,cx=X(i);
    g.beginPath();g.moveTo(cx+.5,PAD.t);g.lineTo(cx+.5,PAD.t+ih);g.strokeStyle=dark?"rgba(255,255,255,.35)":"rgba(60,80,120,.4)";g.lineWidth=1;g.setLineDash([3,3]);g.stroke();g.setLineDash([]);
    for(const s of st.series){g.beginPath();g.arc(cx,Y(s.data[i]),3.4,0,7);g.fillStyle=s.color;g.fill();g.beginPath();g.arc(cx,Y(s.data[i]),3.4,0,7);g.strokeStyle="#fff";g.lineWidth=1.2;g.stroke()}
    const ti=hist.t.length-len+i,lines=[ti>=0?hhmm(hist.t[ti]):"—"];
    for(const s of st.series)lines.push(`${s.label} ${st.opt.tip?st.opt.tip(s.data[i]):s.data[i].toFixed(1)+(st.opt.unit||"")}`);
    g.font="10.5px Inter,system-ui";let tw=0;for(const l of lines)tw=Math.max(tw,g.measureText(l).width);
    const bw=tw+18,bh=lines.length*15+10,bx=cx+10+bw>W-PAD.r?cx-10-bw:cx+10,by=Math.max(PAD.t,Math.min(PAD.t+14,PAD.t+ih-bh));
    g.fillStyle=dark?"rgba(16,24,44,.94)":"rgba(255,255,255,.96)";g.strokeStyle=dark?"rgba(255,255,255,.14)":"rgba(120,140,175,.35)";g.lineWidth=1;
    g.beginPath();g.roundRect(bx,by,bw,bh,8);g.fill();g.stroke();
    g.textAlign="left";
    lines.forEach((l,n)=>{g.fillStyle=n===0?(dark?"rgba(200,214,240,.8)":"rgba(90,105,135,.9)"):(dark?"#eef4ff":"#1b2438");g.fillText(l,bx+9,by+17+n*15)});
  }
}
function bindChart(st){
  const cv=st.cv;
  const toIdx=e=>{const r=cv.getBoundingClientRect(),mx=e.clientX-r.left;const len=st._len||0;if(len<2)return null;let i=Math.round((mx-PAD.l)/st._iw*(CAP-1)-(CAP-len));return i<0||i>=len?null:i};
  cv.addEventListener("pointermove",e=>{st.hover=toIdx(e);drawOne(st)});
  cv.addEventListener("pointerdown",e=>{st.hover=toIdx(e);drawOne(st)});
  cv.addEventListener("pointerleave",()=>{st.hover=null;drawOne(st)});
}
function drawCharts(){
  if(!$("#cv-cpu"))return;
  if(!G.cpu){
    G.cpu={cv:$("#cv-cpu"),series:[{data:hist.cpu,label:"CPU",color:"#34c759",fill:"rgba(52,199,89,.22)"}],opt:{max:100,unit:"%"},hover:null};
    G.mem={cv:$("#cv-mem"),series:[{data:hist.mem,label:"内存",color:"#1d8fff",fill:"rgba(29,143,255,.2)"}],opt:{max:100,unit:"%"},hover:null};
    G.disk={cv:$("#cv-disk"),series:[{data:hist.disk,label:"磁盘",color:"#ff9f0a",fill:"rgba(255,159,10,.2)"}],opt:{max:100,unit:"%"},hover:null};
    G.net={cv:$("#cv-net"),series:[{data:hist.down,label:"下载",color:"#1d9fcb",fill:"rgba(29,159,203,.16)"},{data:hist.up,label:"上传",color:"#7b63e8"}],opt:{fmt:v=>short(v)+"/s",tip:v=>rate(v)},hover:null};
    for(const k in G)bindChart(G[k]);
  }
  G.cpu.series[0].data=hist.cpu;G.mem.series[0].data=hist.mem;G.disk.series[0].data=hist.disk;G.net.series[0].data=hist.down;G.net.series[1].data=hist.up;
  for(const k in G)drawOne(G[k]);
}
function chartsSkeleton(){
  return `<section class="glass detail-panel charts-wide"><h2>历史趋势 <small>每 3 秒采样 · 浏览器本地缓存约 1 小时 · 悬停/点击查看数值</small></h2><div class="charts-grid">
  <div class="chart-block"><div class="chart-head"><span>CPU</span><b id="c-cpu-now">—</b></div><canvas id="cv-cpu"></canvas></div>
  <div class="chart-block"><div class="chart-head"><span>内存</span><b id="c-mem-now">—</b></div><canvas id="cv-mem"></canvas></div>
  <div class="chart-block"><div class="chart-head"><span>磁盘</span><b id="c-disk-now">—</b></div><canvas id="cv-disk"></canvas></div>
  <div class="chart-block"><div class="chart-head"><span>网络</span><b id="c-net-now">—</b></div><canvas id="cv-net"></canvas><div class="net-legend"><span><i style="background:#1d9fcb"></i>下载</span><span><i style="background:#7b63e8"></i>上传</span></div></div>
  </div></section>`;
}
async function load(){try{
  let r=await fetch(`/theme-api/servers/${encodeURIComponent(SID)}`,{cache:"no-store"}),j=await r.json();if(!j.success)throw 0;
  let s=j.data,[oname,oslug]=os(s),mem=pct(s.mem_used,s.mem_total),disk=pct(s.disk_used,s.disk_total);
  document.title=`${s.name} · ${(window.THEME_CONFIG&&window.THEME_CONFIG.title)||"Server Status"}`;
  const st=$("#detailStatus");if(st)st.remove();
  if(online(s))push(s);
  if(!$("#charts-host")){$("#detail").innerHTML=`<div id="info-host"></div><div id="charts-host">${chartsSkeleton()}</div><div id="lat-host"></div><div id="grid-host"></div>`}
  $("#info-host").innerHTML=`<section class="glass hero-detail"><div class="detail-title">${flag(s.country_code)}<div><h1>${s.name}</h1><p>${oname} ${s.platform_version||""} · ${s.arch||"—"}</p></div><span class="badge ${online(s)?"":"off"}"><i></i>${online(s)?"在线":"离线"}</span></div><div class="hero-stats">${item("剩余时间",remaining(s))}${item("运行时间",online(s)?duration(s.uptime):"离线")}${item("Agent",s.version?`v${String(s.version).replace(/^v/,"")}`:"—")}${item("自动续费",s.auto_renewal==="1"?"是":"否")}</div></section>`;
  $("#grid-host").innerHTML=`<section class="detail-grid"><article class="glass detail-panel"><h2>实时资源</h2>${metric("CPU",s.cpu)}${metric("内存",mem)}${metric("磁盘",disk)}<div class="dual">${item("负载 1m",(+s.load1||0).toFixed(2))}${item("进程数",s.process_count||"—")}</div></article><article class="glass detail-panel"><h2>系统信息</h2><div class="os-large"><span class="os-icon os-${oslug}">${svgIcon(oslug)}</span><b>${oname}</b></div><div class="spec-grid">${item("系统版本",s.platform_version)}${item("架构",s.arch)}${item("虚拟化",s.virtualization)}${item("CPU",s.cpu_model||"—")}</div></article><article class="glass detail-panel"><h2>容量与流量</h2><div class="spec-grid">${item("内存",`${fmt(s.mem_used)} / ${fmt(s.mem_total)}`)}${item("磁盘",`${fmt(s.disk_used)} / ${fmt(s.disk_total)}`)}${item("总下载",fmt(s.net_in_transfer))}${item("总上传",fmt(s.net_out_transfer))}${trafficRows(TRAFFIC.data)}</div></article><article class="glass detail-panel"><h2>实时网络</h2><div class="network-big"><span class="down">↓ ${rate(s.net_in_speed)}</span><span class="up">↑ ${rate(s.net_out_speed)}</span></div><div class="spec-grid">${item("国家/地区",(s.country_code||"—").toUpperCase())}${item("最后上报",new Date(s.last_active*1000).toLocaleString())}${item("套餐价格",s.amount||"—")}${item("到期日",s.end_date?s.end_date.slice(0,10):"长期")}</div></article></section>`;
  $("#c-cpu-now").textContent=(+s.cpu||0).toFixed(1)+"%";
  $("#c-mem-now").textContent=mem.toFixed(1)+"% · "+fmt(s.mem_used,1);
  $("#c-disk-now").textContent=disk.toFixed(1)+"% · "+fmt(s.disk_used,1);
  $("#c-net-now").textContent=`↓ ${rate(s.net_in_speed)} · ↑ ${rate(s.net_out_speed)}`;
  drawCharts();
  initLatency(s);
  loadTraffic(s);
}catch(e){const st=$("#detailStatus");if(st)st.textContent="服务器不存在，或暂时无法读取详情。"}}
function setupBg(){let c=window.THEME_CONFIG.background,slot=Math.floor(Date.now()/600000),url=c.urls[0]+`?nezha_bg=${slot}`,i=new Image;i.onload=()=>{document.documentElement.style.setProperty("--wallpaper",`url(${url})`);document.body.classList.add("has-wallpaper")};i.src=url}
/* ---------- 流量统计：服务端 10 分钟快照，近24h / 本月 ( /theme-api/traffic/<id> ) ---------- */
let TRAFFIC={t:0,data:null};
function trafficRows(d){
  const row=(k,v,id)=>`<div class="spec"${id?` id="${id}"`: ""}><small>${k}</small><strong>${v}</strong></div>`;
  if(!d)return row("近24h","…")+row("本月","…");
  const ok=d.points>1;
  return row("近24h",ok&&d.h24?`↓ ${fmt(d.h24[0],1)} · ↑ ${fmt(d.h24[1],1)}`:"积累中…","tf-h24")+row("本月",ok&&d.month?`↓ ${fmt(d.month[0],1)} · ↑ ${fmt(d.month[1],1)}`:"积累中…","tf-mon");
}
async function loadTraffic(s){
  if(!s||s.id==null||Date.now()-TRAFFIC.t<60000)return;
  TRAFFIC.t=Date.now();
  try{
    const r=await fetch(`/theme-api/traffic/${s.id}`,{cache:"no-store"}),j=await r.json();
    if(j.success&&j.data){TRAFFIC.data=j.data;applyTraffic()}
  }catch(e){}
}
function applyTraffic(){
  if(!TRAFFIC.data)return;
  const ok=TRAFFIC.data.points>1,h=$("#tf-h24"),m=$("#tf-mon");
  if(h)h.innerHTML=ok&&TRAFFIC.data.h24?`↓ ${fmt(TRAFFIC.data.h24[0],1)} · ↑ ${fmt(TRAFFIC.data.h24[1],1)}`:"积累中…";
  if(m)m.innerHTML=ok&&TRAFFIC.data.month?`↓ ${fmt(TRAFFIC.data.month[0],1)} · ↑ ${fmt(TRAFFIC.data.month[1],1)}`:"积累中…";
}
/* ---------- 三网延迟：服务端 ICMP 监控历史 ( /theme-api/server-service/<id> ) ---------- */
const LPAD={l:44,r:10,t:8,b:18};
const LAT={numId:null,period:"1d",data:[],hover:null,timer:null,err:false,_geom:null};
const ISP_COLOR={"电信":"#1d8fff","联通":"#ff453a","移动":"#34c759"},LAT_EXTRA=["#ff9f0a","#7b63e8","#1d9fcb","#ffd60a"];
const latColor=(name,i)=>ISP_COLOR[name]||LAT_EXTRA[i%LAT_EXTRA.length];
const latTime=t=>{const d=new Date(t),p=n=>String(n).padStart(2,"0");return LAT.period==="1d"?`${p(d.getHours())}:${p(d.getMinutes())}`:`${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`};
function initLatency(s){
  if(LAT.numId!=null||s.id==null||!$("#lat-host"))return;
  LAT.numId=s.id;
  $("#lat-host").innerHTML=`<section class="glass detail-panel charts-wide"><h2>三网延迟 <small>ICMP 监控 · 每分钟采样 · 服务端历史</small><span class="period-tabs" id="lat-tabs"><button data-p="1d" class="on">24小时</button><button data-p="7d">7天</button><button data-p="30d">30天</button></span></h2><div class="chart-block wide"><canvas id="cv-lat"></canvas><div class="net-legend" id="lat-legend"></div><div class="lat-empty" id="lat-empty" hidden>暂无延迟数据 — 监控刚创建时需要几分钟积累数据</div></div></section>`;
  $("#lat-tabs").addEventListener("click",e=>{const b=e.target.closest("button");if(!b)return;LAT.period=b.dataset.p;for(const x of $("#lat-tabs").children)x.classList.toggle("on",x===b);loadLatency()});
  const cv=$("#cv-lat");
  const toT=e=>{const g=LAT._geom;if(!g)return null;const r=cv.getBoundingClientRect(),mx=e.clientX-r.left;if(mx<LPAD.l||mx>r.width-LPAD.r)return null;return g.t0+(mx-LPAD.l)/g.iw*(g.t1-g.t0)};
  cv.addEventListener("pointermove",e=>{LAT.hover=toT(e);drawLat()});
  cv.addEventListener("pointerdown",e=>{LAT.hover=toT(e);drawLat()});
  cv.addEventListener("pointerleave",()=>{LAT.hover=null;drawLat()});
  loadLatency();LAT.timer=setInterval(loadLatency,60000);
}
async function loadLatency(){
  if(LAT.numId==null)return;
  try{const r=await fetch(`/theme-api/server-service/${LAT.numId}?period=${LAT.period}`,{cache:"no-store"}),j=await r.json();if(!j.success)throw 0;LAT.data=j.data||[];LAT.err=false}catch(e){LAT.err=true}
  drawLat();
}
const latNearest=(arr,t)=>{let lo=0,hi=arr.length-1;while(lo<hi){const m=(lo+hi)>>1;arr[m]<t?lo=m+1:hi=m}return lo>0&&Math.abs(arr[lo-1]-t)<Math.abs(arr[lo]-t)?lo-1:lo};
function drawLat(){
  const cv=$("#cv-lat");if(!cv)return;
  const series=(LAT.data||[]).filter(m=>m.t&&m.t.length);
  const empty=$("#lat-empty");if(empty)empty.hidden=!!series.length;
  const legend=$("#lat-legend");if(legend)legend.innerHTML=(LAT.data||[]).map((m,i)=>`<span><i style="background:${latColor(m.name,i)}"></i>${m.name}</span>`).join("");
  const dpr=devicePixelRatio||1,W=cv.clientWidth,H=cv.clientHeight;if(!W)return;
  if(cv.width!==Math.round(W*dpr)){cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr)}
  const g=cv.getContext("2d");g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,W,H);
  if(!series.length){LAT._geom=null;return}
  const iw=W-LPAD.l-LPAD.r,ih=H-LPAD.t-LPAD.b;
  let t0=Infinity,t1=-Infinity,max=0;
  for(const m of series){t0=Math.min(t0,m.t[0]);t1=Math.max(t1,m.t[m.t.length-1]);for(const v of m.d)if(v>max)max=v}
  if(t1<=t0)t1=t0+60000;
  max=niceMax(max||1);
  LAT._geom={t0,t1,iw,ih};
  const X=t=>LPAD.l+iw*(t-t0)/(t1-t0),Y=v=>LPAD.t+ih*(1-Math.min(v,max)/max);
  const dark=document.body.classList.contains("dark");
  g.strokeStyle=dark?"rgba(255,255,255,.1)":"rgba(120,140,175,.2)";g.fillStyle=dark?"rgba(210,222,245,.55)":"rgba(90,105,135,.75)";g.font="9.5px Inter,system-ui";g.textAlign="right";g.lineWidth=1;
  for(let i=0;i<=2;i++){const y=LPAD.t+ih*i/2,val=max*(1-i/2);g.beginPath();g.moveTo(LPAD.l,y+.5);g.lineTo(W-LPAD.r,y+.5);g.stroke();g.fillText(Math.round(val)+"ms",LPAD.l-5,y+3.5)}
  g.textAlign="center";
  for(let i=0;i<=3;i++){const tx=t0+(t1-t0)*i/3,x=Math.min(Math.max(LPAD.l+iw*i/3,LPAD.l+26),W-LPAD.r-26);g.fillText(latTime(tx),x,LPAD.t+ih+13)}
  const gapMs=LAT.period==="1d"?5*60000:(LAT.period==="7d"?60*60000:4*3600000);
  series.forEach((m,i)=>{
    const col=latColor(m.name,(LAT.data||[]).indexOf(m));
    g.beginPath();let pen=false;
    for(let k=0;k<m.t.length;k++){
      if(k>0&&m.t[k]-m.t[k-1]>gapMs)pen=false;
      const x=X(m.t[k]),y=Y(m.d[k]||0);
      pen?g.lineTo(x,y):g.moveTo(x,y);pen=true;
    }
    g.strokeStyle=col;g.lineWidth=1.6;g.lineJoin="round";g.stroke();
  });
  /* crosshair + tooltip */
  if(LAT.hover!=null){
    const cx=X(Math.min(Math.max(LAT.hover,t0),t1));
    g.beginPath();g.moveTo(cx+.5,LPAD.t);g.lineTo(cx+.5,LPAD.t+ih);g.strokeStyle=dark?"rgba(255,255,255,.35)":"rgba(60,80,120,.4)";g.lineWidth=1;g.setLineDash([3,3]);g.stroke();g.setLineDash([]);
    const lines=[],pts=[];let tRef=null;
    for(const m of series){
      const k=latNearest(m.t,LAT.hover);
      if(Math.abs(m.t[k]-LAT.hover)>gapMs)continue;
      if(tRef==null)tRef=m.t[k];
      pts.push({x:X(m.t[k]),y:Y(m.d[k]||0),col:latColor(m.name,(LAT.data||[]).indexOf(m))});
      lines.push(`${m.name} ${m.d[k]?m.d[k].toFixed(1)+" ms":"超时/离线"}`);
    }
    for(const p of pts){g.beginPath();g.arc(p.x,p.y,3.4,0,7);g.fillStyle=p.col;g.fill();g.beginPath();g.arc(p.x,p.y,3.4,0,7);g.strokeStyle="#fff";g.lineWidth=1.2;g.stroke()}
    if(lines.length){
      lines.unshift(latTime(tRef!=null?tRef:LAT.hover));
      g.font="10.5px Inter,system-ui";let tw=0;for(const l of lines)tw=Math.max(tw,g.measureText(l).width);
      const bw=tw+18,bh=lines.length*15+10,bx=cx+10+bw>W-LPAD.r?cx-10-bw:cx+10,by=Math.max(LPAD.t,Math.min(LPAD.t+14,LPAD.t+ih-bh));
      g.fillStyle=dark?"rgba(16,24,44,.94)":"rgba(255,255,255,.96)";g.strokeStyle=dark?"rgba(255,255,255,.14)":"rgba(120,140,175,.35)";g.lineWidth=1;
      g.beginPath();g.roundRect(bx,by,bw,bh,8);g.fill();g.stroke();
      g.textAlign="left";
      lines.forEach((l,n)=>{g.fillStyle=n===0?(dark?"rgba(200,214,240,.8)":"rgba(90,105,135,.9)"):(dark?"#eef4ff":"#1b2438");g.fillText(l,bx+9,by+17+n*15)});
    }
  }
}
$("#theme").onclick=()=>{document.body.classList.toggle("dark");drawCharts();drawLat()};
if(matchMedia("(prefers-color-scheme:dark)").matches)document.body.classList.add("dark");
addEventListener("resize",()=>{drawCharts();drawLat()});
setupBg();load();setInterval(load,3000);
