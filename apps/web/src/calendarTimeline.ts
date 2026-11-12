import { HOUR_HEIGHT, timeAtOffset, timeTop } from './calendarHours';

export const HOUR_WIDTH=160;
export const DEADLINE_WIDTH=116;
export const LANE_HEIGHT=42;

/** 窄屏（手机）使用更紧凑的列宽与卡片宽，让一屏能看到更多时段。 */
export const NARROW_HOUR_WIDTH=112;
export const NARROW_DEADLINE_WIDTH=92;

export const timelineOffset=(time:string,hours:number[],hourWidth=HOUR_WIDTH)=>timeTop(time,hours)*hourWidth/HOUR_HEIGHT;
export const timelineTime=(offset:number,hours:number[],hourWidth=HOUR_WIDTH)=>timeAtOffset(offset*HOUR_HEIGHT/hourWidth,hours);

export function hiddenHourRanges(hours:number[]) {
  return hours.flatMap((hour,index)=>index&&hour>hours[index-1]+1?[{index,from:`${String(hours[index-1]+1).padStart(2,'0')}:00`,to:`${String(hour-1).padStart(2,'0')}:59`}]:[]);
}

export function offscreenDirection(left:number,right:number,visibleLeft:number,visibleRight:number) {
  return right<=visibleLeft?'left':left>=visibleRight?'right':undefined;
}

/** Each card labels one instant. Pack colliding labels into lanes without moving its anchor. */
export function timelineMarkers(items:{key:string;time:string}[],hours:number[],hourWidth=HOUR_WIDTH,cardWidth=DEADLINE_WIDTH) {
  const ends:number[]=[];
  return new Map([...items].sort((a,b)=>a.time.localeCompare(b.time)||a.key.localeCompare(b.key)).map(item=>{
    const anchor=timelineOffset(item.time,hours,hourWidth);
    let lane=ends.findIndex(end=>end+8<=anchor);
    if(lane<0)lane=ends.length;
    ends[lane]=anchor+cardWidth;
    return [item.key,{anchor,lane}];
  }));
}

export const snapTimelineMinutes=(minutes:number)=>Math.min(1425,Math.max(0,Math.round(minutes/15)*15));
