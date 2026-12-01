// Render the website's six-line favicon at packaging resolution.
const { PNG } = require('pngjs');
const fs = require('node:fs');
const path = require('node:path');
const png = new PNG({ width: 512, height: 512 });
const lines = [false, true, false, true, false, true];
for (let y=0;y<512;y++) for(let x=0;x<512;x++) {
  const X=x/16,Y=y/16;
  const rx=Math.max(0,9-X,X-23), ry=Math.max(0,9-Y,Y-23);
  const inside=rx*rx+ry*ry<=64;
  let c=inside?[35,56,50,255]:[0,0,0,0];
  for(let i=0;i<6;i++) {
    const ly=6+i*4, segments=lines[i]?[[8,14],[18,24]]:[[8,24]];
    if(segments.some(([a,b])=>Math.hypot(Math.max(a-X,0,X-b),Y-ly)<=1))
      c=i===3?[226,160,144,255]:[245,240,229,255];
  }
  const k=(y*512+x)*4; png.data.set(c,k);
}
fs.mkdirSync(path.join(__dirname,'build'),{recursive:true});
fs.writeFileSync(path.join(__dirname,'build/icon.png'),PNG.sync.write(png));
