import { svgEl } from './geography';
export function facade(svg: SVGElement, type: string): void{
 svg.replaceChildren();svg.setAttribute('viewBox','0 0 200 130');
 function rect(x: number,y: number,w: number,h: number,fill: string,extra: Record<string,string|number>={}){svg.append(svgEl('rect',{x,y,width:w,height:h,fill,...extra}));}
 function path(d: string,fill: string,extra: Record<string,string|number>={}){svg.append(svgEl('path',{d,fill,...extra}));}
 function circle(x: number,y: number,r: number,fill: string){svg.append(svgEl('circle',{cx:x,cy:y,r,fill}));}
 const cream='#e5d7af',trim='#e7e4d7',roof='#496a64',glass='#28464f',lamp='#dfcc91';
 const windows=(x: number,y: number,n: number,step=17,w=9,h=15)=>{for(let i=0;i<n;i++){rect(x+i*step,y,w,h,glass,{rx:1});rect(x+i*step+1,y+1,w-2,3,lamp,{opacity:.65});}};
 const arch=(x: number,y: number,w: number,h: number)=>path(`M${x} ${y+h}V${y+w/2}a${w/2} ${w/2} 0 0 1 ${w} 0V${y+h}Z`,glass);
 const clock=(x: number,y: number,r=8)=>{circle(x,y,r,trim);circle(x,y,r-2,'#304b4b');path(`M${x} ${y-4}V${y}l4 2`,'none',{stroke:trim,'stroke-width':1.4});};
 rect(12,117,176,3,'#506b66');
 if(type==='yaroslav'){
  rect(20,77,160,40,'#b8c5b4');rect(38,60,27,57,cream);rect(80,52,61,65,cream);path('M75 53L85 42L88 26Q108 16 132 27L136 42L148 53Z',roof);rect(78,57,65,7,'#719c89');arch(94,76,32,41);windows(147,88,2,15);windows(25,88,1);rect(40,44,23,20,'#b9c9b9');path('M34 45L51 13L69 45Z',roof);rect(47,30,7,10,glass);circle(51,11,2,cream);
 }else if(type==='kazan'){
  rect(15,86,170,31,'#cfbca3');rect(127,39,31,78,'#cfbca3');rect(131,22,23,20,'#d7c8ad');rect(137,9,12,16,cream);path('M134 10L143 0L152 10Z',roof);rect(124,48,37,5,trim);rect(127,68,31,5,trim);arch(134,88,17,29);for(let x=23;x<122;x+=23)arch(x,94,15,23);path('M15 85L42 67L68 85L91 71L116 85Z',roof);clock(99,80,7);
 }else if(type==='moskov'){
  const fill='#d8bd81';rect(17,70,166,47,fill);rect(80,30,40,87,fill);rect(76,29,48,8,trim);rect(85,12,30,18,fill);rect(82,9,36,5,roof);clock(100,50,12);rect(14,72,172,4,trim);rect(15,95,170,3,trim);windows(24,79,4,15,7,12);windows(123,79,4,15,7,12);arch(90,86,20,31);windows(24,101,4,15,7,13);windows(123,101,4,15,7,13);
 }else if(type==='kiev'){
  rect(12,79,176,38,'#d2be92');rect(130,24,28,93,'#d2be92');rect(126,21,36,7,trim);path('M129 21Q144 -2 159 21Z',roof);clock(144,44,10);rect(128,58,32,6,trim);for(let x=20;x<120;x+=23){arch(x,86,15,31);rect(x-3,81,3,36,trim);}path('M20 78Q70 38 122 78Z','#7e9791');path('M22 78Q70 44 120 78','none',{stroke:trim,'stroke-width':2});
 }else if(type==='vitebsk'){
  rect(29,70,154,47,'#d3c5a1');rect(28,38,25,79,'#c4b897');path('M24 39L40 17L57 39Z',roof);clock(40,53,8);rect(85,59,61,58,'#d3c5a1');path('M83 60Q112 9 148 60Z',roof);path('M115 60V33','none',{stroke:trim,'stroke-width':1.5});arch(96,71,39,46);for(let x of [61,151,166])arch(x,82,11,35);rect(112,22,3,10,trim);
 }else if(type==='finland'){
  rect(15,80,170,37,'#babfb0');rect(21,86,158,24,glass);for(let x=29;x<177;x+=12)rect(x,86,2,24,trim);rect(85,45,29,72,'#b5bca9');rect(88,38,23,10,trim);clock(99.5,58,12);path('M94 37L99 0L105 37Z','#91a9a0');
 }else if(type==='vlad'){
  rect(14,75,173,42,'#d7c9a8');rect(72,57,63,60,'#d7c9a8');path('M65 58L83 38L93 12L113 12L125 40L143 58Z',roof);rect(77,63,55,5,'#7f9890');for(let x of [23,148]){rect(x,62,28,55,'#d7c9a8');path(`M${x-5} 63L${x+14} 25L${x+34} 63Z`,roof);arch(x+7,81,14,36);}arch(88,78,31,39);windows(56,93,1);windows(133,93,1);rect(16,111,169,5,trim);circle(103,36,6,trim);
 }else{
  const colors: Record<string,string>={second:'#c8c6b3',ugol:'#a2b4a1'};rect(22,81,156,36,colors[type]||cream);path('M17 81L100 54L183 81Z','#647f82');windows(31,91,4,24,13,16);rect(143,89,20,28,glass);rect(19,113,162,4,trim);if(type==='second'||type==='ugol'){rect(34,65,48,14,'#bdcac3');rect(37,69,42,6,glass);}
 }
}
