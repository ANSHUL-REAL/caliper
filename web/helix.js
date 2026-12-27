const canvas = document.getElementById('helix');
const context = canvas.getContext('2d');
const motion = document.getElementById('motion');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let paused = reduced.matches;
let phase = 0, last = 0, pointer = 0, target = 0, visible = true;
let width, height;
let spread=0, destination=0, alternate=0, selected=0;
const lens=document.querySelector('.lens');
function changeRule(choice){
  selected=choice;
  document.getElementById('rule-a').setAttribute('aria-pressed',String(!choice));
  document.getElementById('rule-b').setAttribute('aria-pressed',String(!!choice));
  document.getElementById('lens-caption').textContent=choice
    ? 'Same-day 6.1% joins. Next-day 5.9% leaves.'
    : 'Next-day 5.9% qualifies. Same-day 6.1% stays out.';
  if(paused){alternate=selected;draw();}
}
function unfold(open){
  destination=Number(open);
  lens.hidden=!open;
  document.querySelector(".hero").classList.toggle("inspecting",open);
  canvas.classList.toggle('expanded',open);
  spread=destination;
  changeRule(0);
  document.querySelector('.hero').scrollIntoView({block:'center'});
}
document.getElementById('inspect').onclick=()=>unfold(true);
document.getElementById('fold').onclick=()=>unfold(false);
document.getElementById('rule-a').onclick=()=>changeRule(0);
document.getElementById('rule-b').onclick=()=>changeRule(1);
function resize() {
  const scale = Math.min(2, devicePixelRatio);
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  canvas.width = width * scale;
  canvas.height = height * scale;
  context.setTransform(scale, 0, 0, scale, 0, 0);
  draw();
}
function draw() {
  context.clearRect(0,0,width,height);
  const unit = Math.min(width/670,height/535);
  context.save();
  context.translate(width*.55,height*.49);
  context.scale(unit,unit);
  context.rotate(-.91);
  const strands=[];
  for(let index=-114; index<=114; index++){
    const x=index*3.7;
    const angle=x*.013+phase+pointer;
    const wave=28*Math.sin(x*.008+phase*.35);
    const y=145*Math.sin(angle);
    const depth=Math.cos(angle);
    if(index%4===0 && spread<.6){
      context.beginPath();
      context.moveTo(x,wave-y);
      context.lineTo(x,wave+y);
      context.strokeStyle='rgba(35,72,117,.17)';
      context.lineWidth=.9;
      context.stroke();
    }
    for(const sign of [-1,1]){
      strands.push({x,y:wave+sign*y,depth:depth*sign,angle,index,sign});
    }
  }
  strands.sort((a,b)=>a.depth-b.depth);
  for(const point of strands){
    const {x,y,depth,angle,index,sign}=point;
    const size=1+depth*.24;
    for(let j=0;j<28;j++){
      const twist=j*Math.PI/14+angle*.48;
      const dx=22*Math.cos(twist)*size;
      const dy=35*Math.sin(twist)*size;
      const z=Math.sin(twist)*.5+.5;
      context.beginPath();
      const cell=(index+114)%12;
      const longitude=(index+114)*2.39996+j*3.88322;
      const latitude=(j+.5)/14-1;
      const radius=43*Math.sqrt(1-latitude*latitude);
      const gx=(cell%4-1.5)*126+radius*Math.cos(longitude+phase);
      const gy=(Math.floor(cell/4)-1)*116+43*latitude;
      const rotation=.91;
      const tx=gx*Math.cos(rotation)-gy*Math.sin(rotation);
      const ty=gx*Math.sin(rotation)+gy*Math.cos(rotation);
      context.arc((x+dx)*(1-spread)+tx*spread,(y+dy)*(1-spread)+ty*spread,
        (1.35+z*.85)*size*(1-.24*spread),0,Math.PI*2);
      context.fillStyle=sign===1 && index>-22 && index<8
        ? 'rgba(173,104,30,'+(.42+.5*z)+')'
        : 'rgba(25,63,119,'+(.39+.24*depth+.29*z)+')';
      if(spread>.45){
        const strength=cell===10?1-alternate:cell===11?alternate:1;
        context.fillStyle=cell<10?'rgba(24,63,112,.69)':strength>.5?'rgba(180,108,25,.9)':'rgba(90,115,142,.15)';
      }
      context.fill();
    }
  }
  context.restore();
}
function frame(time) {
  if(destination && !paused && visible && time-last>32) {
    spread+=(destination-spread)*.15;
    alternate+=(selected-alternate)*.25;
    phase+=Math.min(65,time-last)*.00036;
    pointer+=(target-pointer)*.08;
    last=time;
    draw();
  }
  requestAnimationFrame(frame);
}
function syncMotion() {
  motion.textContent=paused?'Play':'Pause';
  motion.setAttribute('aria-label',paused?'Play animation':'Pause animation');
}
motion.onclick=()=>{paused=!paused;if(paused){spread=destination;alternate=selected;draw();}syncMotion();};
canvas.onpointermove=event=>{target=(event.offsetX/width-.5)*1.7;};
canvas.onpointerleave=()=>{target=0;};
new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;}).observe(canvas);
new ResizeObserver(resize).observe(canvas);
syncMotion();
requestAnimationFrame(frame);
// A local image atlas keeps the three strips independent of network access.
const gallery = document.getElementById('marquee');
const paint = gallery.getContext('2d');
const atlas = new Image();
const rows = [0,1,2].map(index=>({index, offset:index*107, speed:index===1?-32:26, velocity:0}));
let galleryWidth=0, galleryHeight=0, band=0, tile=0, gap=0;
let drag=null, previous=0, onScreen=true;

function prepareRows(){
  if(!atlas.naturalWidth) return;
  const dpr=Math.min(devicePixelRatio,1.5);
  galleryWidth=gallery.clientWidth;
  galleryHeight=gallery.clientHeight;
  if(!galleryWidth || !galleryHeight) return;
  gallery.width=galleryWidth*dpr;
  gallery.height=galleryHeight*dpr;
  paint.setTransform(gallery.width/galleryWidth,0,0,gallery.height/galleryHeight,0,0);
  gap=galleryWidth<700?12:22;
  band=(galleryHeight+gap)/3;
  tile=Math.round(Math.min(350,band*1.29))+gap;
  for(const row of rows){
    const sheet=document.createElement('canvas');
    const ctx=sheet.getContext('2d');
    sheet.width=4*tile*dpr;
    sheet.height=Math.ceil(band*dpr);
    ctx.scale(dpr,dpr);
    const side=atlas.naturalWidth/4;
    for(let i=0;i<4;i++){
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(i*tile,0,tile-gap,band-gap,gap);
      ctx.clip();
      const crop=(side-10)*(band-gap)/(tile-gap);
      ctx.drawImage(atlas,i*side+5,row.index*side+(side-crop)/2,side-10,crop,
                    i*tile,0,tile-gap,band-gap);
      ctx.restore();
    }
    row.sheet=sheet;
    const blur=document.createElement('canvas');
    blur.width=sheet.width;
    blur.height=sheet.height;
    const soft=blur.getContext('2d');
    soft.filter='blur('+Math.round(9*dpr)+'px)';
    soft.drawImage(sheet,0,0);
    row.blur=blur;
  }
  renderRows();
}
function renderRows(){
  if(!rows[0].sheet || !galleryWidth) return;
  const w=galleryWidth, h=galleryHeight;
  paint.clearRect(0,0,w,h);
  for(const row of rows){
    const scale=row.sheet.width/(4*tile);
    const period=4*tile;
    for(let x=0;x<w;){
      const edge=Math.max(0,(Math.abs(x/w-.5)*2-.46)/.54);
      const warp=edge*edge;
      const source=((x-row.offset)%period+period)%period;
      const step=Math.min(w-x,Math.max(1,Math.floor(period-source)),edge>0?2:16);
      const stretch=1+.42*warp;
      const y=h/2+((row.index-1)*band-(band-gap)/2)*stretch;
      const ratio=gallery.width/w;
      const start=Math.round(x*ratio)/ratio;
      const end=Math.round((x+step)*ratio)/ratio;
      const args=[source*scale,0,step*scale,row.sheet.height,start,y,end-start,band*stretch];
      paint.globalAlpha=1-warp*.9;
      paint.drawImage(row.sheet,...args);
      if(warp>0){
        paint.globalAlpha=Math.min(1,warp*1.7);
        paint.drawImage(row.blur,...args);
      }
      x+=step;
    }
  }
  paint.globalAlpha=1;
}
function animateRows(time){
  const elapsed=Math.min(50,time-previous);
  if(onScreen && !paused && !destination && elapsed>=30){
    previous=time;
    for(const row of rows){
      if(drag?.row===row) continue;
      row.offset+=(row.speed+row.velocity)*elapsed/1000;
      row.velocity*=Math.exp(-elapsed/340);
    }
    renderRows();
  }
  requestAnimationFrame(animateRows);
}
gallery.onpointerdown=event=>{
  if(event.button!==0 || !band) return;
  const row=rows[Math.max(0,Math.min(2,Math.floor(event.offsetY/band)))];
  gallery.setPointerCapture(event.pointerId);
  drag={row,x:event.clientX,time:event.timeStamp};
};
gallery.onpointermove=event=>{
  if(!drag || !gallery.hasPointerCapture(event.pointerId)) return;
  const delta=event.clientX-drag.x;
  drag.row.velocity=Math.max(-800,Math.min(800,delta*1000/Math.max(12,event.timeStamp-drag.time)));
  drag.row.offset+=delta;
  drag.time=event.timeStamp;
  drag.x=event.clientX;
  renderRows();
};
gallery.onlostpointercapture=()=>{drag=null;};
reduced.onchange=()=>{paused=reduced.matches;syncMotion();};
new IntersectionObserver(entries=>{onScreen=entries[0].isIntersecting;}).observe(gallery);
new ResizeObserver(prepareRows).observe(gallery);
atlas.onload=prepareRows;
atlas.src='/lab.webp';
requestAnimationFrame(animateRows);
